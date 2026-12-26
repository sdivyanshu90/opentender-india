"""Optional buyer evidence from SECI's public tender list, keyed by CPPP ID.

The caller owns persistence. Only observations from this scan are returned, so
an unavailable page cannot refresh an older observation's timestamp.
"""

from __future__ import annotations

import hashlib
import io
import logging
import re
from collections.abc import Iterable
from datetime import datetime
from urllib.parse import unquote, urljoin, urlsplit

import httpx
from bs4 import BeautifulSoup
from pypdf import PdfReader

from scrapers.core.amounts import parse_amount, parse_plain_number
from scrapers.core.dates import IST, now_ist, parse_datetime
from scrapers.core.http import HttpClient, RobotsDisallowedError, detect_captcha
from scrapers.core.models import CorrigendumRef, TenderDocument
from scrapers.core.parsers.documents import validate_document
from scrapers.core.textutil import clean_text

log = logging.getLogger("opentender.seci")
LISTING = "https://www.seci.co.in/tenders"
AUTHORITY = "Solar Energy Corporation of India Limited"
_CPPP = re.compile(r"\d{4}_SECI_\d+_\d+")
_GEM = re.compile(r"GEM/\d{4}/(?:B|R)/\d+")
_AMENDMENT = re.compile(r"(?:^|[\W_])(?:corr(?:igenda|igendum)?|amendment|addendum)(?=[\W_\d]|$)", re.I)
_DATES = {
    "published_at": "tender publication date",
    "pre_bid_meeting_at": "pre bid meeting date",
    "online_at": "bid submission end date (online)",
    "offline_at": "bid submission end date (offline)",
    "opening_at": "bid open date",
}
_GEM_CRITERIA = {
    "experience_requirement": r"Years of Past Experience Required for same/similar service \d+ Years?(?: \(s\))?",
    "turnover_requirement": (
        r"Minimum Average Annual Turnover of the bidder \(For the last \d+ Financial Years\) "
        r"[\d,.]+ (?:Lakh|Crore)s?(?: \(s\))?"
    ),
    "experience_relaxation": r"(?:MSE|Startup) Relaxation for Years of Experience and Turnover (?:Yes|No)",
    "purchase_preference": r"(?:MSE|MII) Purchase Preference (?:Yes|No)",
}


def _link(raw: str, *, document: bool = False) -> str | None:
    """Fetch only SECI detail pages and buyer-hosted attachments."""
    try:
        url = urljoin(LISTING, raw)
        parsed = urlsplit(url)
    except ValueError:
        return None
    if parsed.scheme != "https" or parsed.netloc != "www.seci.co.in" or parsed.query or parsed.fragment:
        return None
    pattern = r"/uploads/tenders/(?:corrigendums/)?[^/\\%?#]+" if document else r"/tender-details/[\w-]+"
    path = unquote(parsed.path)
    if re.fullmatch(pattern, path) and not path.endswith("."):
        return url
    return None


def _timestamp(value: str) -> datetime | None:
    dt: datetime | None
    try:
        dt = datetime.strptime(value, "%d/%m/%Y %H:%M:%S").replace(tzinfo=IST)
    except ValueError:
        dt = parse_datetime(value) if ":" in value else None
    # SECI represents absent meetings as the Unix epoch (05:30 local).
    return dt if dt and dt.year > 1970 else None


def _amount(raw: str) -> tuple[float | None, str]:
    text = re.sub(r"/-\s*$", "", raw).strip().lower()
    if re.fullmatch(r"(?:not required|not applicable|nil|exempt|no|0+(?:\.0+)?)", text):
        return 0, "exempt"
    if re.search(r"%|(?<!as )\bper\b|/\s*mw|\bgst\b|\bif\b", text):
        return None, "conditional"
    number = re.sub(r"^(?:inr|rs\.?|₹)\s*", "", text)
    value = parse_plain_number(number)
    if re.fullmatch(r"[\d,.]+\s*(?:lakhs?|crores?)", number):
        value = parse_amount(number)
    return (value, "fixed") if value is not None else (None, "unknown")


def _fallback_id(row: dict, candidates: Iterable[dict]) -> str | None:
    """CPPP sometimes spells C&P as CNP and drops a final parenthetical acronym."""
    ref = row["reference"].upper().replace("/C&P/", "/CNP/")
    if not re.fullmatch(r"SECI/CNP/[A-Z]+/\d+/\d+/\d{2,4}-\d{2}", ref):
        return None
    title = row["title"].casefold()
    titles = {title, re.sub(r"\s+\([a-z0-9-]+\)$", "", title)}
    deadlines = {v[:16] for v in (row["online_at"], row["offline_at"]) if v}
    matches = set()
    for candidate in candidates:
        number = candidate.get("tender_number") or ""
        if not _CPPP.fullmatch(number) or candidate.get("source") not in {"cppp_epublish", "gepnic_central_eprocure"}:
            continue
        if (candidate.get("authority") or "").casefold() != AUTHORITY.casefold():
            continue
        if (candidate.get("ref") or "").upper().replace("/C&P/", "/CNP/") != ref:
            continue
        close = parse_datetime(candidate.get("closing_at"))
        if close and close.isoformat()[:16] in deadlines and (candidate.get("title") or "").casefold() in titles:
            matches.add(number)
    return next(iter(matches)) if len(matches) == 1 else None


def _cite(row: dict, field: str, text: str, url: str | None = None) -> None:
    row["evidence"].append({"field": field, "text": text, "url": url or row["url"]})


def parse_detail(html: str, url: str, candidates: Iterable[dict] = ()) -> dict | None:
    """Parse paired label cells and separately collect documents and announcements."""
    if not _link(url) or detect_captcha(html):
        return None
    fields, documents, amendments = {}, {}, {}
    for tr in BeautifulSoup(html, "lxml").find_all("tr"):
        cells = tr.find_all(["td", "th"], recursive=False)
        if len(cells) not in (2, 4):
            continue
        values = [clean_text(" ".join(cell.stripped_strings)) or "" for cell in cells]
        link = cells[-2].find("a", href=True)
        if not link:
            for i in range(0, len(cells), 2):
                fields[values[i].casefold().rstrip(":")] = values[i + 1]
            continue
        if not (href := _link(str(link["href"]), document=True)):
            continue
        filename = unquote(href.rsplit("/", 1)[-1])
        title = values[1] if len(cells) == 4 else filename
        amended = bool(_AMENDMENT.search(f"{title} {filename} {values[-2]}"))
        kind = "corrigendum" if amended else "announcement" if len(cells) == 4 else "tender"
        documents[href] = TenderDocument(title=title, source_url=href, type=kind).model_dump(exclude_none=True)
        if amended:
            amendments[href] = CorrigendumRef(
                title=title, source_ref=filename, source_url=href, published_at=_timestamp(values[-1])
            ).model_dump(mode="json", exclude_none=True)

    buyer_id = fields.get("tender id", "").upper()
    ref = fields.get("tender reference no", "")
    title = fields.get("tender title", "")
    if not re.fullmatch(r"SECI\d+", buyer_id) or not title or not ref:
        return None
    gem = ref.upper() if _GEM.fullmatch(ref.upper()) else None
    ets = fields.get("tsc on ets portal", "").upper()
    aliases = [buyer_id, gem or ref]
    if re.fullmatch(r"SECI-\d{4}-TN\d+", ets):
        aliases.append(ets)
    row: dict = {
        "title": title,
        "authority": AUTHORITY,
        "seci_id": buyer_id,
        "reference": ref,
        "gem_number": gem,
        "aliases": aliases,
        "url": url,
        "observed_at": now_ist().isoformat(timespec="seconds"),
        "documents": list(documents.values()),
        "corrigenda": list(amendments.values()),
        "evidence": [],
    }
    for key, label in _DATES.items():
        raw = fields.get(label, "")
        stamp = _timestamp(raw)
        row[key] = stamp.isoformat() if stamp else None
        if stamp:
            _cite(row, key, f"{label.capitalize()}: {raw}")
    if gem and row["offline_at"] == row["online_at"]:
        # A duplicated date on GeM listings is not a second reminder.
        row["offline_at"] = None
    if not (row["online_at"] or row["offline_at"]):
        return None
    cppp = fields.get("tender id on cppp", "").upper()
    if cppp in {"", "-", "NA", "N/A"}:
        matched = _fallback_id(row, candidates)
        if not matched:
            return None
        cppp = matched
        row["match_method"] = "buyer_reference_title_date"
    elif _CPPP.fullmatch(cppp):
        row["match_method"] = "cppp_id"
        _cite(row, "tender_number", f"Tender ID on CPPP: {cppp}")
    else:
        return None
    row["tender_number"] = cppp
    _cite(row, "gem_number" if gem else "reference", f"Tender ID: {buyer_id}. Tender reference: {ref}")
    for field, label in (("emd", "EMD"), ("fee", "Tender Fee/Bid Processing Fee"), ("rfs_cost", "Cost of RfS")):
        value = fields.get(label.casefold(), "")
        row[field], row[f"{field}_status"] = _amount(value)
        if value and value != "-":
            _cite(row, field, f"{label}: {value}")
    pbg = fields.get("pbg", "")
    if (m := re.fullmatch(r"(\d+(?:\.\d+)?)\s*%", pbg)) and float(m[1]) <= 100:
        row["performance_security_pct"] = float(m[1])
    if pbg and pbg != "-":
        _cite(row, "performance_security_pct", f"PBG: {pbg}")
    return row


def _gem_evidence(row: dict, pages: list[str], url: str) -> None:
    # Old documents can remain attached after a buyer replaces the GeM bid.
    bid = re.search(r"Bid Number\s*:\s*(GEM/\d{4}/(?:B|R)/\d+)(?=\s|$)", pages[0], re.I)
    if not bid or bid[1].upper() != row["gem_number"]:
        return
    if "-corr-" in url.lower():
        # Corroborate the current buyer schedule. An older attachment must not
        # change the meeting date or imply a change to the bid deadline.
        meeting = re.search(r"Pre-Bid Date and Time Pre-Bid Venue\s+(\d+-\d+-\d{4} \d+:\d+:\d+)", pages[0])
        if "Bid Corrigendum" in pages[0] and meeting and row.get("pre_bid_meeting_at"):
            date = _timestamp(meeting[1].replace("-", "/"))
            if date and date.isoformat() == row["pre_bid_meeting_at"]:
                _cite(row, "pre_bid_meeting_at", f"Bid corrigendum. Pre-bid meeting: {meeting[1]}", url + "#page=1")
        return
    for page, text in enumerate(pages, start=1):
        source = f"{url}#page={page}"
        normalized = " ".join(text.split())
        for field, pattern in _GEM_CRITERIA.items():
            for entry in re.finditer(rf"\b{pattern}(?=\s|$)", normalized, re.I):
                if field.endswith("_requirement"):
                    row[field] = entry[0]
                _cite(row, field, entry[0], source)
        if m := re.search(r"Total Quantity\s+(\d+)\s*(?:\n|$)", text, re.I):
            row["quantity"] = int(m[1])
            _cite(row, "quantity", f"Total Quantity: {m[1]}", source)
        if m := re.search(r"ePBG Percentage\s*\(%\)\s+(\d+(?:\.\d+)?)", text, re.I):
            key = "performance_security_pct"
            pct = float(m[1])
            existing = next((e["text"] for e in row["evidence"] if e["field"] == key), "")
            html_pct = re.match(r"PBG: (\d+(?:\.\d+)?)\s*%", existing)
            if html_pct and float(html_pct[1]) != pct:
                row.pop(key, None)
            elif 0 <= pct <= 100:
                row[key] = pct
            _cite(row, key, f"ePBG Percentage: {m[1]}%", source)
        # Restrict "Required No" to the EMD section. The following ePBG
        # and purchase preference sections have identically named fields.
        section = re.search(r"EMD Details?\s*\n(.{1,300}?)(?:ePBG Detail|\Z)", text, re.I | re.S)
        if not section:
            continue
        amount: float | None
        if re.match(r"(?:[^\n/]{1,40}/)?Required\s+No\s*$", section[1], re.I | re.M):
            amount, status = 0, "exempt"
            description = "EMD Detail — Required: No"
        elif m := re.search(r"EMD Amount\s+([\d,.]+)\s*$", section[1], re.I | re.M):
            amount, status = _amount(m[1])
            description = f"EMD Amount: {m[1]}"
        else:
            continue
        if row["emd_status"] == "unknown":
            row["emd"], row["emd_status"] = amount, status
        elif row["emd"] != amount:
            row["emd"], row["emd_status"] = None, "conditional"
        _cite(row, "emd", description, source)


def _rfs_evidence(row: dict, pages: list[str], url: str) -> None:
    """Keep capacity formulas and caps as cited terms, never as lump sums."""
    ref = re.sub(r"\s+", "", row["reference"].upper())
    if not ref.startswith("SECI/") or not re.search(rf"(?<![\w/]){re.escape(ref)}(?![\w/-])", pages[0], re.I):
        return
    for page, text in enumerate(pages, start=1):
        line = " ".join(text.split())
        for field, label in (("emd", r"EARNEST MONEY DEPOSIT \(EMD\)"), ("fee", "BID PROCESSING FEE")):
            match = re.search(rf"{label}\s*Amount:\s*(INR [\d,.]+(?:/-)?\s*(?:per |/)MW\b[^()]{{0,160}})", line, re.I)
            if not match:
                continue
            terms = re.split(r"\s+(?:for the response|to be submitted)\b", match[1], maxsplit=1, flags=re.I)
            row[field] = None
            row[field + "_status"] = "conditional"
            _cite(row, field, f"{field.upper()}: {terms[0].strip()}", f"{url}#page={page}")


def _read_terms(client: HttpClient, row: dict, doc: dict) -> None:
    """Use only the first five pages of a size-limited, buyer-hosted PDF."""
    url = doc["source_url"]
    try:
        data = client.download(url, max_bytes=5 * 1024 * 1024)
        if validate_document(data) != "pdf":
            return
        reader = PdfReader(io.BytesIO(data))
        pages = [clean_text(page.extract_text(), max_len=20000) or "" for page in reader.pages[:5]]
        if any(pages):
            doc.update(text_extracted=True, file_size=len(data), hash="sha256:" + hashlib.sha256(data).hexdigest())
            (_gem_evidence if row["gem_number"] else _rfs_evidence)(row, pages, url)
    except Exception as exc:  # an unavailable or unreadable attachment does not invalidate the HTML
        log.warning("SECI document %s: %s", url, exc)


def _documents(client: HttpClient, row: dict) -> None:
    """Inspect one main document and at most one corresponding GeM amendment."""
    pattern = r"GeM-Bidding-\d+\.pdf" if row["gem_number"] else r"RfS[_ -].*\.pdf"
    docs = row["documents"]
    main = next((d for d in docs if d["type"] == "tender" and re.fullmatch(pattern, d["title"], re.I)), None)
    if not main:
        return
    _read_terms(client, row, main)
    if row["gem_number"]:
        number = main["title"].split("-")[-1].split(".")[0]
        amendments = [
            (int(m[1]), doc)
            for doc in docs
            if (m := re.fullmatch(rf"GeM-Bidding-Corr-{number}-(\d{{1,5}})\.pdf", doc["title"], re.I))
        ]
        if amendments:
            _read_terms(client, row, max(amendments, key=lambda a: a[0])[1])


def _get_html(client: HttpClient, url: str) -> str:
    response = client.get(url)
    if response.status_code != 200 or response.url != url or detect_captcha(response.text):
        raise ValueError(f"SECI page unavailable: {url} (HTTP {response.status_code})")
    return response.text


def fetch_seci(
    candidates: Iterable[dict] = (),
    *,
    limit: int = 20,
    client: HttpClient | None = None,
) -> dict[str, dict]:
    """Return fresh buyer observations only. Never infer cancellation from a missing notice."""
    if limit <= 0:
        return {}
    http = client or HttpClient()
    try:
        listing = BeautifulSoup(_get_html(http, LISTING), "lxml")
        urls = dict.fromkeys(url for a in listing.find_all("a", href=True) if (url := _link(str(a["href"]))))
        if not urls:
            raise ValueError("SECI returned no public detail links")
        eligible = [r for r in candidates if _CPPP.fullmatch(r.get("tender_number") or "")]
        results: dict[str, dict] = {}
        ambiguous: set[str] = set()
        for url in list(urls)[:limit]:
            try:
                row = parse_detail(_get_html(http, url), url, eligible)
            except (httpx.HTTPError, RobotsDisallowedError, ValueError) as exc:
                log.warning("SECI detail %s: %s", url, exc)
                continue
            if row:
                number = row["tender_number"]
                if number in results or number in ambiguous:
                    log.warning("SECI published multiple notices with CPPP ID %s", number)
                    ambiguous.add(number)
                    results.pop(number, None)
                else:
                    results[number] = row
        for row in results.values():
            _documents(http, row)
        return results
    finally:
        if client is None:
            http.close()
