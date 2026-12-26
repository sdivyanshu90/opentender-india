"""ISRO's public e-procurement register. No vendor interactions or detail crawl."""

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

PARSER_VERSION = "isro-0.1.0"
_HEADERS = (
    "Tender No",
    "Centre Name",
    "Tender Description",
    "Bid Closing Date (IST)",
    "Bid Opening Date (IST)",
    "Actions",
)


def _text(cell: Tag) -> str:
    return clean_text(cell.get_text(" ", strip=True), max_len=1000) or ""


def _row(row: Tag, cfg: SourceConfig, now: datetime) -> CanonicalTender | None:
    cells = row.find_all("td", recursive=False)
    if len(cells) != len(_HEADERS):
        return None
    number, centre, title, end, opening = map(_text, cells[:5])
    if not re.fullmatch(r"[A-Z]{2}[0-9]{12}", number) or not centre or not title:
        return None
    try:
        closes = datetime.strptime(end, "%d-%B-%Y %H:%M").replace(tzinfo=IST)
        opens = datetime.strptime(opening, "%d-%B-%Y %H:%M").replace(tzinfo=IST)
    except ValueError:
        return None
    if opens < closes:
        return None

    # Only follow the listing's explicit, same-tender actions. No arbitrary hrefs or scripts.
    actions = cells[5]
    detail = f"/homeTenderView?tenderId={number}"
    notice = f"/viewDocumentPT?tenderId={number}"
    changes = f"/viewCorrigendum?tenderId={number}"
    if not actions.find("a", attrs={"data-url": detail}) or not actions.find("a", href=notice):
        return None
    documents = [TenderDocument(title="Tender Document", type="notice", source_url=urljoin(cfg.base_url, notice))]
    if actions.find("a", attrs={"data-url": changes}):
        # A link to an index does not establish how many amendments exist.
        documents.append(
            TenderDocument(
                title="Corrigenda (official list)", type="corrigenda", source_url=urljoin(cfg.base_url, changes)
            )
        )
    tender = CanonicalTender(
        canonical_id=CanonicalTender.make_canonical_id(cfg.id, number),
        identity=TenderIdentity(
            source=cfg.id, source_portal=cfg.base_url, source_tender_id=number, tender_number=number
        ),
        procurement=ProcurementInfo(title=title),
        organization=OrganizationInfo(authority=f"{cfg.name} › {centre}", organization=cfg.name, department=centre),
        dates=DateInfo(bid_submission_end=closes, bid_opening_at=opens),
        status="active" if closes > now else "closed",
        documents=documents,
        provenance=ProvenanceInfo(
            official_source_url=urljoin(cfg.base_url, detail),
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
    page = BeautifulSoup(html, "lxml")
    table = page.select_one("table#tenderListTable")
    # ISRO serves the public table and a separate CAPTCHA-protected vendor form together.
    login = page.select_one('form#loginform[action="perform_login"]')
    if table and login and not table.find_parent("form"):
        login.decompose()
    public = str(page)
    if detect_captcha(public) or re.search(
        r"botdetectcaptcha|captchaCode|g-recaptcha|h-captcha|cf-turnstile", public, re.I
    ):
        return FetchOutcome(captcha_hit=True, notes=["ISRO register requires a challenge. Stopped."])
    if page.select_one('input[type="password"]') or (table and table.find_parent("form")):
        return FetchOutcome(degraded=True, notes=["Unexpected access form on the ISRO register."])
    if not table or tuple(map(_text, table.select("thead th"))) != _HEADERS:
        return FetchOutcome(degraded=True, notes=["Expected ISRO public tender table or headers missing."])

    records: dict[str, CanonicalTender] = {}
    conflicts: set[str] = set()
    skipped = 0
    for row in table.select("tbody > tr"):
        tender = _row(row, cfg, now)
        if not tender:
            skipped += 1
            continue
        number = tender.identity.source_tender_id
        if number in records and records[number] != tender:
            conflicts.add(number)
        records[number] = tender
    outcome = FetchOutcome(tenders=[record for key, record in records.items() if key not in conflicts])
    if skipped or conflicts or not outcome.tenders:
        outcome.degraded = True
        outcome.notes.append(
            f"ISRO register returned {len(outcome.tenders)} usable tenders, {skipped} malformed rows "
            f"and {len(conflicts)} conflicting numbers."
        )
    return outcome


class IsroAdapter(TenderSourceAdapter):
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
            # The portal's response header declares ISO-8859-1. Bound the page and reject redirects.
            raw = self.http.download(self.cfg.base_url, max_bytes=2_000_000)
            return parse_listing(raw.decode("iso-8859-1"), self.cfg, now_ist())
        except Exception as exc:
            return FetchOutcome(errors=[f"ISRO register failed ({type(exc).__name__})."])

    def _healthcheck_impl(self) -> bool:
        return self.fetch_outcome().ok

    def fetch_incremental(self, *, since: datetime | None = None) -> Iterator[CanonicalTender]:
        yield from self.fetch_outcome().tenders
