"""Buyer evidence from IREL's public tender tables for exact CPPP/GeM matches."""

from __future__ import annotations

import logging
import re
from collections import defaultdict
from collections.abc import Iterable
from datetime import datetime
from itertools import islice
from urllib.parse import unquote_plus, urljoin, urlsplit

import httpx
from bs4 import BeautifulSoup

from scrapers.core.amounts import parse_plain_number
from scrapers.core.dates import now_ist
from scrapers.core.http import HttpClient, RobotsDisallowedError, detect_captcha
from scrapers.core.models import CorrigendumRef, TenderDocument
from scrapers.core.reconcile import gem_number
from scrapers.core.textutil import clean_text

log = logging.getLogger("opentender.irel")
LISTING = "https://www.irel.co.in/tender-information"
AUTHORITY = "IREL (India) Limited"
_CPPP_ID = re.compile(r"\d{4}_IRELD?_\d+_\d+")
_DETAIL = re.compile(r"https://www\.irel\.co\.in/tender-view\?Id=(\d+)")
_DOCUMENT = re.compile(r"/documents/\d+/\d+/([^/\\%?#]+)/([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})", re.I)


def _reference(text: str | None) -> str | None:
    """Do not match a shorter bid when an extra lot or revision suffix follows it."""
    number = gem_number(text)
    if number and not re.search(re.escape(number) + r"[/_-]\w", text or "", re.I):
        return number
    return None


def _mirrors(candidates: Iterable[dict]) -> dict[str, str]:
    """Distinct lots must not share buyer evidence, even if they cite the same bid."""
    ids: dict[str, set[str]] = defaultdict(set)
    refs: dict[str, set[str]] = defaultdict(set)
    for candidate in candidates:
        if candidate.get("source") != "cppp_epublish":
            continue
        cppp = candidate.get("tender_number") or ""
        gem = _reference(candidate.get("ref"))
        if cppp and gem:
            ids[gem].add(cppp)
            refs[cppp].add(gem)
    matches = {}
    for gem, numbers in ids.items():
        if len(numbers) == 1:
            cppp = next(iter(numbers))
            if _CPPP_ID.fullmatch(cppp) and len(refs[cppp]) == 1:
                matches[gem] = cppp
    return matches


def _detail_links(html: str) -> dict[str, str]:
    pages: dict[str, set[str]] = defaultdict(set)
    for tr in BeautifulSoup(html, "lxml").find_all("tr"):
        cells = tr.find_all("td", recursive=False)
        if len(cells) != 8 or not (gem := _reference(cells[1].get_text(" ", strip=True))):
            continue
        for link in cells[-1].find_all("a", href=True):
            try:
                url = urljoin(LISTING, str(link["href"]))
            except ValueError:
                continue
            if _DETAIL.fullmatch(url):
                pages[gem].add(url)
    if not pages:
        raise ValueError("IREL returned no public GeM detail links")
    return {gem: next(iter(urls)) for gem, urls in pages.items() if len(urls) == 1}


def _attachment(raw: str) -> tuple[str, str, str] | None:
    try:
        url = urljoin(LISTING, raw)
        parsed = urlsplit(url)
    except ValueError:
        return None
    if parsed.scheme != "https" or parsed.netloc != "www.irel.co.in" or parsed.fragment:
        return None
    if parsed.query and not re.fullmatch(r"t=\d+", parsed.query):
        return None
    match = _DOCUMENT.fullmatch(unquote_plus(parsed.path))
    if not match or match[1] in (".", ".."):
        return None
    return url, clean_text(match[1], max_len=250) or "Attachment", match[2]


def _rupees(text: str) -> str:
    raw = re.sub(r"^(?:rs\.?|inr|₹)\s*", "", text.removesuffix("/-").strip(), flags=re.I)
    # IREL occasionally inserts whitespace after a grouping comma.
    return re.sub(r"(?<=\d),\s+(?=\d)", ",", raw)


def parse_detail(html: str, url: str, *, cppp: str, gem: str) -> dict | None:
    """Check the reference again on the detail page. Date-only expiry is not a bid deadline."""
    page = _DETAIL.fullmatch(url)
    if not page or not _CPPP_ID.fullmatch(cppp) or detect_captcha(html):
        return None
    fields: dict[str, str] = {}
    publication_dates: set[str] = set()
    documents, amendments = {}, {}
    for tr in BeautifulSoup(html, "lxml").find_all("tr"):
        cells = tr.find_all("td", recursive=False)
        if len(cells) not in (2, 4):
            continue
        for i in range(0, len(cells), 2):
            label = (clean_text(cells[i].get_text(" ", strip=True)) or "").casefold().rstrip(":")
            cell = cells[i + 1]
            if label == "publication date":
                publication_dates.add(cell.get_text(" ", strip=True))
                continue
            if label in ("tender reference number", "tender title", "estimated cost", "emd"):
                value = clean_text(cell.get_text(" ", strip=True)) or ""
                if fields.setdefault(label, value) != value:
                    return None
            if label not in ("tender attachments", "corrigendum attachments"):
                continue
            for link in cell.find_all("a", href=True):
                if not (attachment := _attachment(str(link["href"]))):
                    continue
                href, title, uid = attachment
                kind = "corrigendum" if label == "corrigendum attachments" else "tender"
                documents[uid] = TenderDocument(title=title, source_url=href, type=kind).model_dump(exclude_none=True)
                if kind == "corrigendum":
                    amendments[uid] = CorrigendumRef(
                        source_ref=uid, title=title, source_url=href
                    ).model_dump(mode="json", exclude_none=True)

    reference = fields.get("tender reference number", "")
    if not fields.get("tender title") or _reference(reference) != gem:
        return None
    deposit = _rupees(fields.get("emd", ""))
    emd: float | None = parse_plain_number(deposit)
    status = "fixed" if emd is not None else "unknown"
    if re.fullmatch(r"nil|0+(?:\.0+)?|exempt|not required", deposit, re.I):
        emd, status = 0, "exempt"
    elif "%" in deposit or re.search(r"\bper\b", deposit, re.I):
        status = "conditional"
    evidence = [
        {"field": key, "text": f"{label}: {fields[label.casefold()]}", "url": url}
        for key, label in (("gem_number", "Tender Reference Number"), ("value", "Estimated Cost"), ("emd", "EMD"))
        if fields.get(label.casefold())
    ]
    # Keep the buyer's calendar date separate from any timed CPPP publication.
    published_at = None
    if len(publication_dates) == 1:
        raw = publication_dates.pop()
        try:
            published_at = datetime.strptime(raw, "%d/%m/%Y").date().isoformat()
        except ValueError:
            pass
        else:
            evidence.append({"field": "published_at", "text": f"Publication Date: {raw}", "url": url})
    return {
        "title": fields["tender title"], "authority": AUTHORITY, "irel_id": page[1],
        "tender_number": cppp, "reference": reference, "gem_number": gem, "match_method": "gem_number",
        "aliases": list(dict.fromkeys([gem, reference])), "url": url, "observed_at": now_ist().isoformat(timespec="seconds"),
        "published_at": published_at,
        "value": parse_plain_number(_rupees(fields.get("estimated cost", ""))),
        "emd": emd, "emd_status": status, "fee": None, "fee_status": "unknown",
        "documents": list(documents.values()), "corrigenda": list(amendments.values()), "evidence": evidence,
    }


def _html(client: HttpClient, url: str) -> str:
    result = client.get(url)
    if result.status_code != 200 or result.url != url or detect_captcha(result.text):
        raise ValueError(f"IREL page unavailable: {url} (HTTP {result.status_code})")
    return result.text


def fetch_irel(
    candidates: Iterable[dict], *, limit: int = 20, client: HttpClient | None = None,
) -> dict[str, dict]:
    """Read one listing and at most limit matched details. Never request the files themselves."""
    if limit <= 0 or not (mirrors := _mirrors(candidates)):
        return {}
    http = client or HttpClient()
    try:
        links = _detail_links(_html(http, LISTING))
        matches = ((gem, url) for gem, url in links.items() if gem in mirrors)
        rows = {}
        for gem, url in islice(matches, limit):
            cppp = mirrors[gem]
            try:
                row = parse_detail(_html(http, url), url, cppp=cppp, gem=gem)
            except (httpx.HTTPError, RobotsDisallowedError, ValueError) as exc:
                log.warning("Stopping IREL scan at %s: %s", url, exc)
                break
            if row:
                rows[cppp] = row
        return rows
    finally:
        if client is None:
            http.close()
