"""Public SCCL civil works register. Only the listing is requested."""

from __future__ import annotations

import re
from collections.abc import Iterator
from datetime import datetime
from urllib.parse import urljoin

from bs4 import BeautifulSoup, Tag

from scrapers.core.adapter import AdapterMeta, FetchOutcome, TenderSourceAdapter
from scrapers.core.dates import IST, now_ist
from scrapers.core.http import HttpClient, detect_captcha
from scrapers.core.models import (
    CanonicalTender,
    DateInfo,
    OrganizationInfo,
    ProcurementInfo,
    ProvenanceInfo,
    TenderDocument,
    TenderIdentity,
)
from scrapers.core.registry import SourceConfig
from scrapers.core.textutil import clean_text

PARSER_VERSION = "sccl-0.1.0"
_HEADERS = ("Tender notice", "Name of the work", "Enquiry Date", "Closing Date")
_REVISION = re.compile(
    r"\b(?:corrigendum|corrigenda|addendum|cancell?ation|cancelled|withdrawn|(?:auto |time )extension)\b", re.I
)
_GEM = re.compile(r"\bGEM[\s/_-]+\d{4}[\s/_-]", re.I)


def _text(cell: Tag) -> str:
    return clean_text(" ".join(cell.stripped_strings)) or ""


def _notice(cells: list[Tag], area: str, cfg: SourceConfig, now: datetime) -> CanonicalTender | None:
    links = cells[0].select("a[href]")
    if len(links) != 1 or _text(links[0]) != _text(cells[0]):
        return None
    href = str(links[0]["href"])
    if not re.fullmatch(r"aTen\.asp\?cvt=[0-9]{12}\.PDF", href):
        return None
    reference, title, enquiry, closing = map(_text, cells)
    # A trailing dated suffix is distinct from the register's enquiry date.
    number = re.sub(r",\s*Dt\s*[-:]?\s*\d{1,2}-\d{1,2}-\d{4}$", "", reference, flags=re.I).strip()
    if not title or not re.fullmatch(r"[A-Za-z][A-Za-z0-9 /()._-]{2,179}", number) or not re.search(r"\d", number):
        return None
    try:
        # DateInfo stores datetimes. Midnight represents the calendar day only.
        issued, closes = (datetime.strptime(d, "%d-%b-%Y").replace(tzinfo=IST) for d in (enquiry, closing))
    except ValueError:
        return None
    if closes < issued:
        return None
    today = now.astimezone(IST).date()
    key = re.sub(r"\s+", " ", number.upper())
    url = urljoin(cfg.base_url, href)
    tender = CanonicalTender(
        canonical_id=CanonicalTender.make_canonical_id(cfg.id, key),
        identity=TenderIdentity(
            source=cfg.id, source_portal=cfg.base_url, source_tender_id=key, tender_number=number,
            reference_number=reference if reference != number else None,
        ),
        organization=OrganizationInfo(organization=cfg.name, department=area, authority=f"{cfg.name} › {area}"),
        procurement=ProcurementInfo(title=title, category="Civil Tenders"),
        dates=DateInfo(published_at=issued, bid_submission_end=closes),
        status="closed" if today > closes.date() else "active" if issued.date() <= today < closes.date() else "unknown",
        documents=[TenderDocument(title="Civil tender notice", type="notice", source_url=url)],
        provenance=ProvenanceInfo(
            official_source_url=url,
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


def parse_listing(html: str, cfg: SourceConfig, now: datetime) -> FetchOutcome:
    if detect_captcha(html) or re.search(r"captcha|cf-turnstile|cf-chl-", html, re.I):
        return FetchOutcome(captcha_hit=True, notes=["SCCL access challenge. Stopped."])
    page = BeautifulSoup(html, "lxml")
    if page.select_one("form, input[type=password]"):
        return FetchOutcome(degraded=True, notes=["Unexpected access form on SCCL register."])
    header = page.find("h1")
    tables = page.select("div.inner_content > table")
    if not header or _text(header) != "Civil Tenders" or len(tables) != 1:
        return FetchOutcome(degraded=True, notes=["Expected SCCL civil register missing."])
    rows = tables[0].select(":scope > tbody > tr")
    if not rows or tuple(map(_text, rows[0].find_all("td", recursive=False))) != _HEADERS:
        return FetchOutcome(degraded=True, notes=["Unexpected SCCL table headers."])

    area = ""
    records: dict[str, CanonicalTender] = {}
    conflicts: set[str] = set()
    invalid = excluded = 0
    for row in rows[1:]:
        cells = row.find_all("td", recursive=False)
        if len(cells) == 1 and cells[0].get("colspan") == "4":
            section = re.fullmatch(r"Area:\s*(.+)", _text(cells[0]))
            area = section[1] if section else ""
            if not area:
                invalid += 1
            continue
        if not area or len(cells) != 4:
            invalid += 1
            continue
        # A combined notice can advertise several lots. Revision-only entries
        # also need independent reconciliation before appearing as open bids.
        reference, title = map(_text, cells[:2])
        if (
            re.match(r"^\d+[.)]", reference)
            or _REVISION.search(reference)
            or _REVISION.match(title)
            or _GEM.search(reference)
            or _GEM.search(title)
        ):
            excluded += 1
            continue
        tender = _notice(cells, area, cfg, now)
        if tender is None:
            invalid += 1
            continue
        key = tender.identity.source_tender_id
        if key in records and records[key] != tender:
            conflicts.add(key)
        records[key] = tender
    outcome = FetchOutcome(tenders=[t for key, t in records.items() if key not in conflicts])
    if excluded:
        outcome.notes.append(f"SCCL skipped {excluded} bundled notices, revisions or GeM references.")
    if invalid or conflicts or not outcome.tenders:
        outcome.degraded = True
        outcome.notes.append(f"SCCL returned {len(outcome.tenders)} usable notices, {invalid} invalid rows "
                             f"and {len(conflicts)} conflicting numbers.")
    return outcome


class ScclAdapter(TenderSourceAdapter):
    def __init__(self, cfg: SourceConfig, http: HttpClient | None = None):
        self.cfg = cfg
        self.meta = AdapterMeta(
            source_code=cfg.id,
            source_name=cfg.name,
            portal_family=cfg.family,
            base_url=cfg.base_url,
            region=cfg.region,
            crawl_delay=max(cfg.crawl_delay, 5.0),
            supports_documents=True,
            supports_corrigenda=False,
            supports_incremental=False,
            policy_notes=cfg.policy_notes,
        )
        super().__init__(http)

    def fetch_outcome(self) -> FetchOutcome:
        try:
            raw = self.http.download(self.cfg.base_url, max_bytes=1_000_000)
            return parse_listing(raw.decode("iso-8859-1"), self.cfg, now_ist())
        except Exception as exc:
            return FetchOutcome(errors=[f"SCCL civil register failed ({type(exc).__name__})."])

    def _healthcheck_impl(self) -> bool:
        return self.fetch_outcome().ok

    def fetch_incremental(self, *, since: datetime | None = None) -> Iterator[CanonicalTender]:
        yield from self.fetch_outcome().tenders
