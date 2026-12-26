"""First page of each public open-tender search on SAIL Tenders."""

from __future__ import annotations

import json
import re
from collections import defaultdict
from collections.abc import Iterator
from datetime import datetime
from urllib.parse import urljoin

from bs4 import BeautifulSoup

from scrapers.core.adapter import AdapterMeta, FetchOutcome, TenderSourceAdapter
from scrapers.core.dates import IST, now_ist
from scrapers.core.http import HttpClient, detect_captcha
from scrapers.core.models import (
    CanonicalTender,
    DateInfo,
    OrganizationInfo,
    ProcurementInfo,
    ProvenanceInfo,
    TenderIdentity,
)
from scrapers.core.registry import SourceConfig
from scrapers.core.textutil import clean_text

PARSER_VERSION = "sail-0.1.0"
_SEARCH = "/Home/GetTendDet"
_DETAIL = "/Home/TendDetails?hTend="
_MODES = {"Open-Indigenous": "Open - Indigenous", "Open-Global": "Open - Global"}
_PAGE_SIZE = 151
_BID = re.compile(r"\bGEM/20[0-9]{2}/B/[0-9]{6,10}\b")
_HEADERS = (
    "Tender Title",
    "Tender No & date",
    "Plant/Unit",
    "Tender issue date and time",
    "Bid Submission Closing date and Time",
    "Action",
)


def _check_search(html: str, outcome: FetchOutcome) -> bool:
    page = BeautifulSoup(html, "lxml")
    form = page.select_one("#tabNonIntegrated")
    # The vendor and staff login CAPTCHA fields live outside the anonymous search.
    login = page.select_one("form#LoginValidate")
    if form and login and not form.find_parent("form"):
        login.decompose()
    for script in page.select("script, style"):
        script.decompose()
    public = str(page)
    if detect_captcha(public) or re.search(r"captcha|cf-turnstile", public, re.I):
        outcome.captcha_hit = True
        outcome.notes.append("SAIL search challenge encountered. Stopped.")
        return False
    if (
        not form
        or form.find_parent("form")
        or page.select_one('input[type="password"]')
        or not form.select_one('#DocType option[value="T"]')
        or not form.select_one("#btnTendSrch")
        or any(not form.select_one(f'#tenderType option[value="{mode}"]') for mode in _MODES)
        or tuple(c.get_text(" ", strip=True) for c in form.select("#tblTendet thead th")) != _HEADERS
        or f"'{_SEARCH}'" not in html
        or _DETAIL not in html
    ):
        outcome.degraded = True
        outcome.notes.append("Expected SAIL public tender search or field labels missing.")
        return False
    return True


def _query(mode: str) -> dict[str, str | int]:
    # Match the public form's ordinary search criteria and initial range.
    return {
        "fromDt": "",
        "toDt": "",
        "tenderNo": "",
        "tenderDetails": "",
        "tenderType": mode,
        "tenderCategory": "0",
        "tenderItemCategory": "0",
        "deptId": "",
        "ifrom": 1,
        "ito": _PAGE_SIZE,
        "DocType": "T",
    }


def _date(value: str) -> datetime:
    return datetime.strptime(" ".join(value.split()), "%b %d %Y %I:%M:%S:%f%p").replace(tzinfo=IST)


def _field(row: dict, key: str) -> str:
    raw = row.get(key)
    if not isinstance(raw, str) or len(raw) > 2000 or not (value := clean_text(raw)):
        raise ValueError("Invalid SAIL field")
    return value


def _record(row: dict, cfg: SourceConfig, mode: str, now: datetime, closes: datetime) -> CanonicalTender:
    key = _field(row, "procurementId")
    title = _field(row, "NameOfProject")
    unit = _field(row, "Circle_Division")
    ref = _field(row, "TenderNo")
    # The public table maps this field to issue time. Bid opening is a separate detail-only field.
    issued = _date(_field(row, "TenderOpeningDate"))
    if not re.fullmatch(r"[0-9]{1,16}", key) or issued > now or issued >= closes:
        raise ValueError("Invalid identifier or chronology")
    text = f"{ref} {title}".upper()
    bids = set(_BID.findall(text))
    if len(bids) > 1 or (re.search(r"\bGEM\b", text) and not _BID.search(ref.upper())):
        raise ValueError("Ambiguous GeM reference")
    if re.search(r"\b(?:CANCELLED|CANCELLATION|WITHDRAWN|CORRIGENDUM|CORRIGENDA|AMENDMENT)\b", text):
        raise ValueError("Possible amendment or withdrawal")
    tender = CanonicalTender(
        canonical_id=CanonicalTender.make_canonical_id(cfg.id, key),
        identity=TenderIdentity(
            source=cfg.id,
            source_portal=cfg.base_url,
            source_tender_id=key,
            tender_number=key,
            reference_number=next(iter(bids), ref),
        ),
        procurement=ProcurementInfo(title=title, tender_type=_MODES[mode]),
        organization=OrganizationInfo(authority=f"{cfg.name} › {unit}", organization=cfg.name, department=unit),
        dates=DateInfo(published_at=issued, bid_submission_end=closes),
        status="active",
        provenance=ProvenanceInfo(
            official_source_url=urljoin(cfg.base_url, _DETAIL + key),
            source_listing_url=cfg.base_url,
            scraped_at=now,
            first_seen_at=now,
            last_seen_at=now,
            parser_version=PARSER_VERSION,
            content_hash="pending",
        ),
    )
    tender.provenance.content_hash = tender.compute_content_hash()
    return tender


def _parse_page(raw: bytes, cfg: SourceConfig, mode: str, now: datetime, outcome: FetchOutcome) -> None:
    payload = json.loads(raw)
    if (
        not isinstance(payload, list)
        or len(payload) != 3
        or payload[2] != "0"  # Public details, not the separate Report routes.
        or not isinstance(payload[0], dict)
        or not isinstance(rows := payload[0].get("Data"), list)
        or type(payload[1]) is not int
        or len(rows) > payload[1]
        or len(rows) > _PAGE_SIZE
    ):
        raise ValueError("Unexpected SAIL search result")
    deadlines: list[datetime] = []
    skipped = 0
    for row in rows:
        try:
            if not isinstance(row, dict):
                raise ValueError("Invalid SAIL row")
            closes = _date(_field(row, "BidSubmissionClosingDate"))
            deadlines.append(closes)
            if closes > now:
                outcome.tenders.append(_record(row, cfg, mode, now, closes))
        except ValueError:
            skipped += 1
    if skipped:
        outcome.degraded = True
        outcome.notes.append(f"Skipped {skipped} malformed or ambiguous SAIL rows in {mode}.")
    if payload[1] > len(rows):
        outcome.notes.append(f"Checked first {len(rows)} of {payload[1]} SAIL {mode} results.")
        if not deadlines or deadlines[-1] > now or deadlines != sorted(deadlines, reverse=True):
            outcome.degraded = True
            outcome.notes.append("The SAIL page limit may exclude open tenders.")


def _deduplicate(outcome: FetchOutcome) -> None:
    """Keep the later posting only for a demonstrably identical tender and deadline."""
    by_ref: dict[tuple[str, str], list[CanonicalTender]] = defaultdict(list)
    by_id: dict[str, set[str]] = defaultdict(set)
    for row in outcome.tenders:
        ref = (row.identity.reference_number or "").upper()
        unit = "" if _BID.fullmatch(ref) else (row.organization.department or "").upper()
        by_ref[unit, ref].append(row)
        by_id[row.canonical_id].add(row.provenance.content_hash)
    outcome.tenders = []
    for same_ref in by_ref.values():
        signatures = {(r.procurement.title, r.organization.department, r.dates.bid_submission_end) for r in same_ref}
        if len(signatures) != 1 or any(len(by_id[r.canonical_id]) != 1 for r in same_ref):
            outcome.degraded = True
            outcome.notes.append("Skipped conflicting SAIL identifiers or references.")
            continue
        latest = max(same_ref, key=lambda r: (r.dates.published_at, r.canonical_id))
        outcome.tenders.append(latest)


class SailAdapter(TenderSourceAdapter):
    def __init__(self, cfg: SourceConfig, http: HttpClient | None = None):
        self.cfg = cfg
        self.meta = AdapterMeta(
            source_code=cfg.id,
            source_name=cfg.name,
            portal_family=cfg.family,
            base_url=cfg.base_url,
            region=cfg.region,
            crawl_delay=max(cfg.crawl_delay, 6.0),
            supports_corrigenda=False,
            supports_incremental=False,
            policy_notes=cfg.policy_notes,
        )
        super().__init__(http)

    def fetch_outcome(self) -> FetchOutcome:
        outcome = FetchOutcome()
        try:
            html = self.http.download(self.cfg.base_url, max_bytes=300_000).decode()
            if not _check_search(html, outcome):
                return outcome
            url = urljoin(self.cfg.base_url, _SEARCH)
            now = now_ist()
            for mode in _MODES:
                result = self.http.post(url, json=_query(mode))
                if result.status_code != 200 or result.url != url or len(result.content) > 3_000_000:
                    outcome.errors.append(f"Unexpected SAIL {mode} response (HTTP {result.status_code}).")
                    break
                if result.content.lstrip().startswith(b"<") and "captcha" in result.text.lower():
                    outcome.captcha_hit = True
                    outcome.notes.append("SAIL returned a search challenge. Stopped.")
                    break
                _parse_page(result.content, self.cfg, mode, now, outcome)
        except Exception as exc:
            outcome.errors.append(f"SAIL search failed ({type(exc).__name__}).")
        _deduplicate(outcome)
        if not outcome.tenders:
            outcome.degraded = True
            outcome.notes.append("SAIL returned no usable open tenders.")
        return outcome

    def _healthcheck_impl(self) -> bool:
        return self.fetch_outcome().ok

    def fetch_incremental(self, *, since: datetime | None = None) -> Iterator[CanonicalTender]:
        yield from self.fetch_outcome().tenders
