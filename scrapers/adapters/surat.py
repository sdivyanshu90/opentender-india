"""Surat Municipal Corporation's public register and read-only detail forms."""

from __future__ import annotations

import re
from collections.abc import Iterator
from datetime import datetime

from bs4 import BeautifulSoup, Tag

from scrapers.core.adapter import AdapterMeta, FetchOutcome, TenderSourceAdapter
from scrapers.core.amounts import parse_plain_number
from scrapers.core.dates import IST, now_ist
from scrapers.core.http import FetchResult, HttpClient, detect_captcha
from scrapers.core.models import (
    CanonicalTender,
    DateInfo,
    GeographyInfo,
    OrganizationInfo,
    ProcurementInfo,
    ProvenanceInfo,
    TenderIdentity,
)
from scrapers.core.registry import SourceConfig
from scrapers.core.textutil import clean_text

LISTING = "/Information/Tender/Tenders"
DETAIL = "/Information/Tender/TenderInformation"
PARSER_VERSION = "surat-0.1.0"
_INSTRUCTIONS = re.compile(r"\(Through e-\s*tendering only check\s+https://SMCTENDER\.nprocure\.com\)", re.I)


def _title(text: str) -> str:
    # Work numbers can appear AFTER the stock directions.
    return " ".join(_INSTRUCTIONS.sub(" ", text).split())


def _parse_time(value: str, fmt: str) -> datetime | None:
    try:
        return datetime.strptime(value, fmt).replace(tzinfo=IST)
    except ValueError:
        return None


def _window_date(item: Tag, selector: str) -> datetime | None:
    label = item.select_one(selector)
    if not label or not label.parent:
        return None
    value = label.parent.get_text(" ", strip=True).removeprefix(label.get_text(strip=True)).strip()
    return _parse_time(value, "%d-%m-%Y %H:%M")


def _row(item: Tag, cfg: SourceConfig, now: datetime) -> CanonicalTender | None:
    form = item.select_one(f'form[method="post"][action="{DETAIL}"]')
    if not form:
        return None
    field = form.select_one('input[type="hidden"][name="hdnCustomerId"]')
    key = str(field.get("value", "")) if field else ""
    desc = form.select_one(".tender-description")
    description = clean_text(desc.get_text(" ", strip=True)) if desc else None
    title = _title(description or "")
    start = _window_date(item, ".tender-startdate")
    end = _window_date(item, ".tender-enddate")
    if not (re.fullmatch(r"[0-9]{1,16}", key) and title and start and end and start < end):
        return None

    # The hidden form key identifies the work. The notice number may cover multiple works.
    work_id = f"bid:{key}"
    listing_url = cfg.base_url + LISTING
    tender = CanonicalTender(
        canonical_id=CanonicalTender.make_canonical_id(cfg.id, work_id),
        identity=TenderIdentity(source=cfg.id, source_portal=cfg.base_url, source_tender_id=work_id),
        procurement=ProcurementInfo(title=title, description=description),
        organization=OrganizationInfo(authority=cfg.name),
        geography=GeographyInfo(state=cfg.region, district="Surat", city="Surat"),
        dates=DateInfo(bid_submission_start=start, bid_submission_end=end),
        status="closed" if now >= end else "active" if now >= start else "unknown",
        provenance=ProvenanceInfo(
            official_source_url=listing_url,
            source_listing_url=listing_url,
            scraped_at=now,
            first_seen_at=now,
            last_seen_at=now,
            parser_version=PARSER_VERSION,
            content_hash="pending",
        ),
    )
    tender.provenance.content_hash = tender.compute_content_hash()
    return tender


def parse_listing(html: str, cfg: SourceConfig, now: datetime) -> FetchOutcome:
    outcome = FetchOutcome()
    works: dict[str, CanonicalTender] = {}
    conflicts: set[str] = set()
    unreadable = 0
    for item in BeautifulSoup(html, "lxml").select("#activetenders ol.list > li"):
        tender = _row(item, cfg, now)
        if not tender:
            unreadable += 1
            continue
        key = tender.identity.source_tender_id
        if key in works and works[key] != tender:
            conflicts.add(key)
        works[key] = tender
    outcome.tenders = [work for key, work in works.items() if key not in conflicts]
    if not outcome.tenders or unreadable or conflicts:
        outcome.degraded = True
        outcome.notes.append(
            f"Surat register: {len(outcome.tenders)} usable works, {unreadable} unreadable rows, "
            f"{len(conflicts)} conflicting work IDs."
        )
    return outcome


def enrich_detail(tender: CanonicalTender, html: str) -> bool:
    fields = {}
    for row in BeautifulSoup(html, "lxml").select(".list-group-item > .row"):
        cells = row.find_all("div", recursive=False)
        if len(cells) == 2:
            key = cells[0].get_text(" ", strip=True).casefold()
            value = clean_text(cells[1].get_text(" ", strip=True))
            if value:
                fields[key] = value
    if _title(fields.get("tender title", "")) != tender.procurement.title:
        return False
    tender.identity.reference_number = fields.get("tender notice number")
    tender.financial.estimated_value = parse_plain_number(fields.get("estimated amount (in rupees)"))
    tender.financial.emd_amount = parse_plain_number(fields.get("earnest money deposit (in rupees)"))
    tender.financial.tender_fee = parse_plain_number(fields.get("tender fees (in rupees)"))
    notice = " ".join(fields.get("tender notice date", "").replace(",", " ").split())
    tender.dates.published_at = _parse_time(notice, "%A %d %B %Y")
    prebid = " ".join(fields.get("prebid conference date", "").rstrip(".").replace(",", " ").split())
    tender.dates.pre_bid_meeting_at = _parse_time(prebid, "%I:%M %p - %A %d %B %Y")
    labels = ("Required Category of Agency", "Documents Required")
    tender.eligibility.prequalification_text = "\n".join(
        f"{label}: {fields[label.lower()]}" for label in labels if label.lower() in fields
    ) or None
    tender.provenance.content_hash = tender.compute_content_hash()
    return True


def _checked(response: FetchResult, url: str, outcome: FetchOutcome) -> bool:
    html = response.text
    if detect_captcha(html) or re.search(r"g-recaptcha|h-captcha|cf-turnstile", html, re.I):
        outcome.captcha_hit = True
        outcome.notes.append("Surat CAPTCHA encountered. Stopped reading the register.")
    elif response.status_code != 200:
        outcome.errors.append(f"HTTP {response.status_code} for {url}")
    elif response.url != url or re.search(r"""<input\b[^>]*\btype\s*=\s*['"]?password\b""", html, re.I):
        outcome.errors.append(f"Unexpected redirect or login form for {url}")
    else:
        return True
    return False


class SuratAdapter(TenderSourceAdapter):
    def __init__(self, cfg: SourceConfig, http: HttpClient | None = None):
        self.cfg = cfg
        self.max_details = max(0, min(5, int(cfg.options.get("max_details", 0))))
        self.meta = AdapterMeta(
            source_code=cfg.id, source_name=cfg.name, base_url=cfg.base_url, portal_family="surat",
            region=cfg.region, crawl_delay=max(cfg.crawl_delay, 4.0), supports_corrigenda=False,
            supports_incremental=False, policy_notes=cfg.policy_notes,
        )
        super().__init__(http)

    def _listing(self, now: datetime) -> FetchOutcome:
        url = self.cfg.base_url + LISTING
        response = self.http.get(url)
        outcome = FetchOutcome()
        return parse_listing(response.text, self.cfg, now) if _checked(response, url, outcome) else outcome

    def _healthcheck_impl(self) -> bool:
        return self._listing(now_ist()).ok

    def fetch_outcome(self) -> FetchOutcome:
        now = now_ist()
        outcome = FetchOutcome()
        try:
            outcome = self._listing(now)
            active = [t for t in outcome.tenders if t.status == "active"]
            if not active or not outcome.ok or not self.max_details:
                return outcome
            # Move one batch per IST day over a stable order, regardless of portal sorting.
            active.sort(key=lambda t: t.identity.source_tender_id)
            offset = now.date().toordinal() * self.max_details
            url = self.cfg.base_url + DETAIL
            for i in range(min(self.max_details, len(active))):
                tender = active[(offset + i) % len(active)]
                key = tender.identity.source_tender_id.removeprefix("bid:")
                response = self.http.post(url, data={"hdnCustomerId": key})
                if not _checked(response, url, outcome):
                    break
                if not enrich_detail(tender, response.text):
                    outcome.degraded = True
                    outcome.notes.append("Surat detail title missing or different. Stopped detail requests.")
                    break
        except Exception as exc:  # Keep the register on transport or detail failures.
            outcome.errors.append(f"Surat register: {type(exc).__name__}: {exc}")
        return outcome

    def fetch_incremental(self, *, since: datetime | None = None) -> Iterator[CanonicalTender]:
        yield from self.fetch_outcome().tenders
