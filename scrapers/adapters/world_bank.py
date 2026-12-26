"""Recent World Bank procurement notices and explicitly named award recipients."""

from __future__ import annotations

import json
import re
from collections.abc import Iterator
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlencode

from bs4 import BeautifulSoup

from scrapers.core.adapter import AdapterMeta, FetchOutcome, TenderSourceAdapter
from scrapers.core.award_store import merge_awards, write_snapshot
from scrapers.core.dates import IST, now_ist
from scrapers.core.http import HttpClient
from scrapers.core.models import (
    CanonicalTender,
    DateInfo,
    GeographyInfo,
    OrganizationInfo,
    ProcurementInfo,
    ProvenanceInfo,
    TenderIdentity,
    canonical_id_for,
)
from scrapers.core.registry import SourceConfig

ENDPOINT = "https://search.worldbank.org/api/v2/procnotices"
FIELDS = (
    "id,bid_description,bid_reference_no,project_ctry_name,project_name,contact_organization,"
    "notice_type,noticedate,submission_deadline_date,submission_deadline_time,notice_text"
)


def _bidders(html: str) -> list[dict]:
    labels = {"awarded bidder(s)": "Awarded", "evaluated bidder(s)": "Evaluated", "rejected bidder(s)": "Rejected",
              "unsuccessful bidders": "Unsuccessful"}
    prices = {"signed contract price": "signed_price", "bid price at opening": "opening_price",
              "evaluated bid price": "evaluated_price"}
    soup = BeautifulSoup(html, "lxml")
    bidders = []
    for label in soup.find_all("u"):
        role = labels.get(label.get_text(" ", strip=True).casefold().rstrip(":"))
        if not role:
            continue
        for element in label.find_all_next(["u", "h4", "b"]):
            if element.name in ("u", "h4"):
                break
            cell = element.find_parent("div", class_="col-sm-5")
            if not cell or not (name := element.get_text(" ", strip=True)):
                continue
            bidder = {"name": name, "role": role}
            row = cell.parent
            if row is not None and len(row.select("div.col-sm-5 b")) == 1:
                parts = list(row.stripped_strings)
                for heading, value in zip(parts, parts[1:], strict=False):
                    field = prices.get(heading.casefold().rstrip(":"))
                    if field and re.search(r"\d", value):
                        bidder[field] = value
            bidders.append(bidder)
    return bidders


def normalize_notice(raw: dict) -> dict | None:
    notice_id = raw.get("id", "")
    if not re.fullmatch(r"OP\d+", notice_id) or not raw.get("bid_description"):
        return None
    kind = raw.get("notice_type")
    bidders = _bidders(raw.get("notice_text") or "") if kind == "Contract Award" else []
    awards = [{"name": b["name"], "signed_price": b.get("signed_price")} for b in bidders if b["role"] == "Awarded"]
    return {
        "id": notice_id, "title": raw["bid_description"], "reference": raw.get("bid_reference_no"),
        "country": raw.get("project_ctry_name"), "buyer": raw.get("contact_organization"),
        "project": raw.get("project_name"), "type": kind, "published": raw.get("noticedate"),
        # The API publishes the calendar date and local time separately.
        "deadline": (raw.get("submission_deadline_date") or "")[:10] or None,
        "time": raw.get("submission_deadline_time"),
        "awards": awards, "bidders": bidders,
        "url": f"https://projects.worldbank.org/en/projects-operations/procurement-detail/{notice_id}",
    }


def _fetch_pages(client: HttpClient, pages: int, start: int = 0, *, fields: str = FIELDS, **filters) -> tuple[dict, int]:
    notices = {}
    next_page = start
    for page in range(start, start + pages):
        params = urlencode({"format": "json", "rows": 50, "os": page * 50, "fl": fields,
                            "srt": "submission_date", "order": "desc", **filters})
        response = client.get(f"{ENDPOINT}?{params}")
        if response.status_code != 200:
            raise ValueError(f"World Bank returned HTTP {response.status_code}")
        payload = json.loads(response.text)
        rows = payload["procnotices"]
        if not isinstance(rows, list):
            raise ValueError("Expected a list of World Bank notices")
        for raw in rows:
            if any(raw.get(key) != value for key, value in filters.items()):
                raise ValueError("World Bank returned records outside the requested filters")
            notice = normalize_notice(raw)
            if notice:
                notices[notice["id"]] = notice
        next_page = page + 1
        if len(rows) < 50:
            next_page = 0
            break
    return notices, next_page


def write_notices(path: Path, *, pages: int = 5) -> int:
    client = HttpClient()
    try:
        notices, _ = _fetch_pages(client, pages)
    finally:
        client.close()
    return write_snapshot(path, {"generated_at": datetime.now(timezone.utc).isoformat(), "notices": list(notices.values())})


def write_indian_awards(path: Path, *, pages: int = 3) -> int:
    """Refresh recent results and progressively backfill older World Bank awards in India."""
    previous = json.loads(path.read_text("utf-8")) if path.exists() else {}
    cursor = previous.get("next_page", 0)
    client = HttpClient()
    filters = {"notice_type": "Contract Award", "project_ctry_name": "India"}
    try:
        latest, next_page = _fetch_pages(client, pages, 0, **filters)
        if not latest:
            raise ValueError("World Bank returned no usable Indian awards")
        if cursor > 0 and next_page:
            older, next_page = _fetch_pages(client, pages, max(pages, cursor - (1 if pages > 1 else 0)), **filters)
            latest.update({key: value for key, value in older.items() if key not in latest})
    finally:
        client.close()
    return merge_awards(path, "world_bank", latest, next_page=next_page)


OPPORTUNITIES = "https://projects.worldbank.org/en/projects-operations/opportunities"
# No award documents, free-form HTML or contact details needed for bid discovery.
BID_FIELDS = FIELDS.removesuffix(",notice_text")
BID_TYPES = ("Invitation for Bids", "Request for Expression of Interest")


def _india_tender(row: dict, source: str, now: datetime) -> CanonicalTender | None:
    """World Bank submission times are local to the procuring country."""
    if row["country"] != "India" or row["type"] not in BID_TYPES:
        raise ValueError("Unexpected country or notice type")
    deadline = datetime.strptime(f"{row['deadline']} {row['time']}", "%Y-%m-%d %H:%M").replace(tzinfo=IST)
    published = datetime.strptime(row["published"], "%d-%b-%Y").replace(tzinfo=IST)
    if deadline <= now:
        return None
    if published > now or deadline < published:
        raise ValueError("Inconsistent publication date")
    number = row["id"]
    tender = CanonicalTender(
        canonical_id=canonical_id_for(source, number),
        identity=TenderIdentity(source=source, source_portal=OPPORTUNITIES, source_tender_id=number,
                                tender_number=number, reference_number=row["reference"]),
        procurement=ProcurementInfo(title=row["title"], description=row["project"], tender_type=row["type"],
                                    procurement_type="eoi" if row["type"] == BID_TYPES[1] else None),
        organization=OrganizationInfo(authority=row["buyer"]),
        # Project titles are useful for location inference, never an explicit state label.
        geography=GeographyInfo(location_text=row["project"]),
        dates=DateInfo(published_at=published, bid_submission_end=deadline),
        status="active",
        provenance=ProvenanceInfo(official_source_url=row["url"], source_listing_url=OPPORTUNITIES,
                                  scraped_at=now, first_seen_at=now, last_seen_at=now,
                                  parser_version="wb-india-1", content_hash=""),
    )
    tender.provenance.content_hash = tender.compute_content_hash()
    return tender


class WorldBankIndiaAdapter(TenderSourceAdapter):
    """Include current India-specific notices in domestic search alongside the global feed."""

    def __init__(self, cfg: SourceConfig):
        self.meta = AdapterMeta(cfg.id, cfg.name, cfg.family, cfg.base_url, cfg.region, cfg.crawl_delay,
                                supports_corrigenda=False, policy_notes=cfg.policy_notes)
        self.pages = (int(cfg.options["invitation_pages"]), int(cfg.options["expression_pages"]))
        super().__init__()

    def _read(self, kind: str, pages: int) -> dict:
        records, _ = _fetch_pages(self.http, pages, fields=BID_FIELDS, project_ctry_name="India", notice_type=kind)
        return records

    def _healthcheck_impl(self) -> bool:
        return bool(self._read(BID_TYPES[0], 1))

    def fetch_incremental(self, *, since: datetime | None = None) -> Iterator[CanonicalTender]:
        yield from self.fetch_outcome().tenders

    def fetch_outcome(self) -> FetchOutcome:
        outcome = FetchOutcome()
        now = now_ist()
        notices: dict[str, dict] = {}
        for kind, pages in zip(BID_TYPES, self.pages, strict=True):
            try:
                rows = self._read(kind, pages)
                if not rows:
                    outcome.errors.append(f"No {kind} notices returned")
                notices.update(rows)
            except Exception as exc:  # Keep the other type searchable if one query fails.
                outcome.errors.append(f"{kind}: {type(exc).__name__}: {exc}")
        for row in notices.values():
            try:
                tender = _india_tender(row, self.meta.source_code, now)
            except (TypeError, ValueError, KeyError):
                outcome.errors.append(f"Skipped invalid World Bank notice {row.get('id')}")
                continue
            if tender:
                outcome.tenders.append(tender)
        if not outcome.tenders and not outcome.errors:
            outcome.notes.append("No current India opportunities with confirmed submission times")
        return outcome
