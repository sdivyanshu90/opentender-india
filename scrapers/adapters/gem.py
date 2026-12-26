"""Public GeM BidPlus listings, including the cancelled bids tab.

- listings: POST {base}/all-bids-data with payload=<JSON>&csrf_bd_gem_nk=<token>
  (CSRF token scraped from GET /all-bids; session cookie jar required)
- response: Solr-shaped JSON {response:{response:{numFound,docs[]}}}
- bid documents: GET /showbidDocument/{b_id}
Never access account, participation or CAPTCHA-protected contract searches.
"""

from __future__ import annotations

import json
import os
import re
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta

import httpx

from scrapers.core.adapter import AdapterMeta, FetchOutcome
from scrapers.core.dates import IST, parse_datetime
from scrapers.core.http import HttpClient, detect_captcha
from scrapers.core.models import (
    CanonicalTender,
    DateInfo,
    OrganizationInfo,
    ProcurementInfo,
    ProvenanceInfo,
    Status,
    TenderDocument,
    TenderIdentity,
)
from scrapers.core.registry import SourceConfig
from scrapers.core.textutil import clean_text

CSRF_RE = re.compile(r"csrf_bd_gem_nk[\"'=\s:]+([0-9a-f]{32})", re.I)
GEM_NUMBER = re.compile(r"GEM/[0-9]{4}/[BR]/[0-9]+")
# BidPlus renders these b_status values as "Bid Cancelled". The independent
# b_buyer_status describes evaluation and may still be 0 on a cancelled bid.
CANCELLED_STATUS = {3, 5}
ONGOING = "ongoing_bids"
CANCELLED = "cancelled_bids"
NEWEST = "Bid-Start-Date-Latest"
CLOSING = "Bid-End-Date-Oldest"

BUYER_STATUS: dict[int, Status] = {0: "active", 1: "closed", 2: "closed", 3: "awarded"}


@dataclass
class _Listing:
    """Track pagination independently for each public tab and sort order."""

    tab: str
    sort: str
    limit: int
    seen: set[str] = field(default_factory=set)
    rows: int = 0
    total: int | None = None
    capped: bool = False

    def observe(self, page: int, size: int, ids: set[str], total: int | None, page_size: int) -> str | None:
        self.rows += size
        self.total = total
        stalled = bool(ids) and ids <= self.seen
        self.seen.update(ids)
        incomplete = total is not None and (page - 1) * page_size + size < total
        if stalled or size < page_size or (total is not None and not incomplete):
            self.limit = page
        elif page == self.limit:
            self.capped = True
        if stalled:
            return f"{self.tab} {self.sort} page {page} repeated earlier bids"
        if size < page_size and incomplete:
            return f"{self.tab} {self.sort} page {page} ended before the reported total"
        return None

    def summary(self, bids: dict[str, CanonicalTender], now: datetime) -> str:
        result = f"{self.tab} {self.sort} sampled {len(self.seen)}/{self.total if self.total is not None else '?'}"
        if self.rows > len(self.seen):
            result += f", {self.rows - len(self.seen)} duplicate or unusable rows"
        if self.capped:
            result += ", page cap reached"
        if self.tab == ONGOING and self.sort == NEWEST:
            starts = [ts for key in self.seen if (ts := bids[key].dates.bid_submission_start)]
            if starts:
                result += f", oldest sampled start {min(starts).isoformat()}"
                if self.capped and len(starts) == len(self.seen) and min(starts) > now - timedelta(days=1):
                    result += ", sample ends within the last 24 hours"
        return result


def _reference_window(refs: list[str], budget: int, day: date) -> list[str]:
    """Keep urgent references first and rotate the remaining slots once per IST day."""
    if budget <= 0:
        return []
    if len(refs) <= budget:
        return refs
    pinned = budget // 2
    width = budget - pinned
    tail = refs[pinned:]
    offset = day.toordinal() * width % len(tail)
    return refs[:pinned] + (tail[offset:] + tail[:offset])[:width]


class GemAdapter:
    family = "gem"

    def __init__(self, cfg: SourceConfig):
        self.cfg = cfg
        opts = cfg.options
        self.base = cfg.base_url.rstrip("/")
        self.listing_url = f"{self.base}/all-bids"
        self.data_url = f"{self.base}/all-bids-data"

        def budget(key: str, default: int) -> int:
            return max(0, int(os.environ.get(f"OPENTENDER_GEM_{key.upper()}") or opts.get(key, default)))

        self.max_pages = budget("max_pages", 50)
        self.sort = str(opts.get("sort", NEWEST))
        # A smaller max_pages override still leaves room for the first newest page.
        self.closing_pages = (
            min(budget("closing_pages", 0), max(0, self.max_pages - 1)) if self.sort == NEWEST else 0
        )
        self.cancelled_pages = budget("cancelled_pages", 0)
        self.max_reconcile_refs = budget("max_reconcile_refs", 20)
        # The CLI supplies existing open GeM references in priority order.
        self.reconcile_refs: list[str] = []
        self.page_size = 10  # server-side fixed
        self.meta = AdapterMeta(
            source_code=cfg.id,
            source_name=cfg.name,
            portal_family="gem",
            base_url=self.base,
            region=cfg.region,
            crawl_delay=cfg.crawl_delay,
            supports_documents=True,
            supports_results=False,
            supports_corrigenda=False,
            supports_incremental=False,
            policy_notes=cfg.policy_notes,
        )
        self._http = HttpClient(min_delay=cfg.crawl_delay, extra_headers={"Connection": "close"})

    # -- public API ----------------------------------------------------------

    def fetch_incremental(self, *, since: datetime | None = None) -> Iterator[CanonicalTender]:
        """Resample both tabs. Bid start dates cannot delimit later cancellations."""
        outcome = self.fetch_outcome()
        yield from outcome.tenders

    def fetch_outcome(self) -> FetchOutcome:
        outcome = FetchOutcome()
        if not (self.max_pages or self.cancelled_pages or (self.max_reconcile_refs and self.reconcile_refs)):
            outcome.notes.append("GeM listing and reference budgets allow no requests")
            return outcome
        now = datetime.now(tz=IST)
        token = self._get_csrf_token(outcome)
        if token is None:
            return outcome
        by_number: dict[str, CanonicalTender] = {}
        primary = _Listing(ONGOING, self.sort, self.max_pages - self.closing_pages)
        closing = _Listing(ONGOING, CLOSING, self.closing_pages)
        listings = [primary, _Listing(CANCELLED, self.sort, self.cancelled_pages), closing]
        checked = 0
        # Repeated pages stop only that walk. Give the other listings and
        # cancellation checks a chance before marking the run incomplete.
        warnings: list[str] = []
        page = 1
        while outcome.ok:
            for listing in listings:
                if page > listing.limit:
                    continue
                docs, total, error = self._fetch_page(page, token, outcome, listing=listing.tab, sort=listing.sort)
                if error:
                    break
                ids = self._collect(docs, listing.tab, by_number, outcome)
                warning = listing.observe(page, len(docs), ids, total, self.page_size)
                if warning:
                    warnings.append(warning)
                elif not docs and page == 1 and listing.tab == ONGOING:
                    warnings.append(f"GeM returned an empty ongoing listing for {listing.sort}")
                if not outcome.ok:
                    break
            if page == 1 and outcome.ok:
                checked = self._check_refs(token, by_number, outcome, now.date())
            if page >= max(listing.limit for listing in listings):
                break
            page += 1
        if warnings:
            outcome.degraded = True
            outcome.notes.extend(warnings)
        outcome.notes.extend(listing.summary(by_number, now) for listing in listings if listing.rows)
        overlap = len(primary.seen & closing.seen)
        if overlap:
            outcome.notes.append(f"{overlap} bids occurred in both ongoing sort orders")
        outcome.tenders = list(by_number.values())
        cancelled = sum(t.status == "cancelled" for t in outcome.tenders)
        outcome.notes.append(
            f"gem: {len(outcome.tenders)} unique bids, {cancelled} cancelled, "
            f"{checked} reference lookups"
        )
        return outcome

    def _check_refs(
        self, token: str, by_number: dict[str, CanonicalTender], outcome: FetchOutcome, day: date,
    ) -> int:
        # An older bid cancelled today can be far beyond the newest-started
        # pages. Check known references separately before the long page walk.
        checked = 0
        refs = dict.fromkeys(ref.strip().upper() for ref in self.reconcile_refs if ref)
        candidates = [
            ref for ref in refs
            if GEM_NUMBER.fullmatch(ref) and (ref not in by_number or by_number[ref].status != "cancelled")
        ]
        selected = _reference_window(candidates, self.max_reconcile_refs, day)
        # Complete cancellation checks before optional ongoing lookups. A
        # connection drop during the second pass then loses fewer corrections.
        for listing in (CANCELLED, ONGOING):
            for ref in selected:
                if listing == ONGOING and ref in by_number:
                    continue
                if listing == CANCELLED:
                    checked += 1
                docs, _, error = self._fetch_page(1, token, outcome, listing=listing, query=ref)
                if error:
                    return checked
                self._collect(docs, listing, by_number, outcome, query=ref)
                if not outcome.ok:
                    return checked
        return checked

    def _collect(
        self, docs: list[dict], listing: str, by_number: dict[str, CanonicalTender],
        outcome: FetchOutcome, *, query: str = "",
    ) -> set[str]:
        ids: set[str] = set()
        for doc in docs:
            tender = self._doc_to_tender(doc)
            if not tender:
                continue
            key = tender.identity.source_tender_id
            # GeM's Contains search can also find a parent bid or a longer ID.
            if query and key != query:
                continue
            if listing == CANCELLED and tender.status != "cancelled":
                outcome.degraded = True
                outcome.notes.append(f"Unconfirmed cancellation for {key}; skipped")
                continue
            ids.add(key)
            if key not in by_number or tender.status == "cancelled":
                by_number[key] = tender
        if docs and not ids and not query:
            outcome.degraded = True
            outcome.notes.append(f"No usable bids in {listing} response")
        return ids

    def healthcheck(self) -> dict[str, object]:
        """A usable listing needs both the session page and readable bid data."""
        started = datetime.now()
        outcome = FetchOutcome()
        token = self._get_csrf_token(outcome)
        if token:
            docs, _, error = self._fetch_page(1, token, outcome)
            if not error and not any(doc.get("b_bid_number") or doc.get("b_id") for doc in docs):
                outcome.degraded = True
                outcome.notes.append("GeM returned no usable ongoing bids")
        return {
            "source": self.meta.source_code,
            "ok": outcome.ok,
            "error": next(iter(outcome.errors or outcome.notes), None),
            "checked_at": started.astimezone().isoformat(),
            "latency_ms": int((datetime.now() - started).total_seconds() * 1000),
        }

    def close(self) -> None:
        self._http.close()

    # -- internals -----------------------------------------------------------

    def _get_csrf_token(self, outcome: FetchOutcome) -> str | None:
        try:
            res = self._http.get(self.listing_url)
        except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
            outcome.errors.append(
                f"GeM unavailable or blocked from this network: cannot connect to {self.base} ({type(exc).__name__})."
            )
            return None
        except Exception as exc:  # noqa: BLE001
            outcome.errors.append(f"listing fetch failed: {type(exc).__name__}: {exc}")
            return None
        html = res.text
        if detect_captcha(html):
            outcome.captcha_hit = True
            outcome.notes.append("CAPTCHA on listing page; stopping politely")
            return None
        if res.status_code != 200:
            outcome.errors.append(f"listing HTTP {res.status_code}")
            return None
        m = CSRF_RE.search(html)
        if not m:
            outcome.degraded = True
            outcome.notes.append("CSRF token not found; portal layout may have changed")
            return None
        return m.group(1)

    def _fetch_page(
        self, page: int, token: str, outcome: FetchOutcome, *, listing: str = ONGOING, query: str = "",
        sort: str | None = None,
    ) -> tuple[list[dict], int | None, bool]:
        payload = json.dumps(
            {
                "page": page,
                "param": {"searchBid": query, "searchType": "fullText"},
                "filter": {
                    "bidStatusType": listing,
                    "byType": "all",
                    "highBidValue": "",
                    "byEndDate": {"from": "", "to": ""},
                    "sort": sort or self.sort,
                    **({"byStatus": ""} if listing == CANCELLED else {}),
                },
            },
            separators=(",", ":"),
        )
        headers = {
            "X-Requested-With": "XMLHttpRequest",
            "Origin": self.base,
            "Referer": self.listing_url,
            "Accept": "application/json",
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        }
        try:
            # Retrying is safe only for this read-only listing operation. Every
            # attempt goes through the shared robots check and per-host delay.
            for attempt in range(2):
                try:
                    res = self._http.post(
                        self.data_url,
                        data={"payload": payload, "csrf_bd_gem_nk": token},
                        headers=headers,
                    )
                    break
                except (httpx.RemoteProtocolError, httpx.ReadError, httpx.WriteError):
                    if attempt:
                        raise
        except Exception as exc:  # noqa: BLE001
            outcome.errors.append(f"{listing} page {page} failed: {type(exc).__name__}: {exc}")
            return [], None, True
        if detect_captcha(res.text):
            outcome.captcha_hit = True
            outcome.notes.append(f"CAPTCHA on {listing} page {page}; stopping")
            return [], None, True
        if res.status_code != 200:
            outcome.errors.append(f"data HTTP {res.status_code} (page {page})")
            return [], None, True
        try:
            body = json.loads(res.text)
        except json.JSONDecodeError:
            outcome.degraded = True
            outcome.notes.append(f"page {page}: non-JSON response")
            return [], None, True
        if not isinstance(body, dict) or _to_int(body.get("code")) != 200:
            outcome.errors.append(f"API code={body.get('code') if isinstance(body, dict) else 'n/a'}")
            return [], None, True
        response = body.get("response")
        inner = response.get("response") if isinstance(response, dict) else None
        if not isinstance(inner, dict):
            inner = {}
        docs = inner.get("docs")
        if not isinstance(docs, list) or not all(isinstance(d, dict) for d in docs):
            outcome.degraded = True
            outcome.notes.append(f"{listing} page {page}: unrecognised listing response")
            return [], None, True
        if "start" in inner and _to_int(inner["start"]) != (page - 1) * self.page_size:
            outcome.degraded = True
            outcome.notes.append(f"{listing} page {page} returned an unexpected start offset")
        return docs, _to_int(inner.get("numFound")), False

    def doc_url(self, doc: dict) -> str | None:
        """Public bid-document PDF (verified login-free). Mirrors the portal's own link logic."""
        b_id = doc.get("b_id")
        if not b_id:
            return None
        btype = _to_int(doc.get("b_bid_type"))
        if btype == 5:
            label = "showdirectradocumentPdf"
        elif btype == 2:
            label = "list-ra-schedules" if (_to_int(doc.get("b_eval_type")) or 0) > 0 else "showradocumentPdf"
        else:
            label = "showbidDocument"
        return f"{self.base}/{label}/{b_id}"

    def _doc_to_tender(self, doc: dict) -> CanonicalTender | None:
        doc = _unwrap_solr(doc)
        bid_number = clean_text(doc.get("b_bid_number"), max_len=100)
        if bid_number:
            bid_number = bid_number.upper()
        b_id = doc.get("b_id")
        if not bid_number and not b_id:
            return None
        now = datetime.now(tz=IST)
        source_id = bid_number or f"bid:{b_id}"
        start = parse_datetime(_gem_ts(doc.get("final_start_date_sort")))
        end = parse_datetime(_gem_ts(doc.get("final_end_date_sort")))
        buyer_status = _to_int(doc.get("b_buyer_status")) or 0
        status: Status = BUYER_STATUS.get(buyer_status, "unknown")
        if _to_int(doc.get("b_status")) in CANCELLED_STATUS:
            status = "cancelled"
        categories = doc.get("b_category_name") or []
        btype = _to_int(doc.get("b_bid_type"))
        is_ra = btype in (2, 5)
        doc_url = self.doc_url(doc)
        official = doc_url or f"{self.base}/bidlists"
        provenance = ProvenanceInfo(
            official_source_url=official,
            source_listing_url=self.listing_url,
            scraped_at=now,
            first_seen_at=now,
            last_seen_at=now,
            parser_version="gem-1.3.0",
            content_hash="pending",
        )
        min_name = clean_text(doc.get("ba_official_details_minName"), max_len=200)
        dept_name = clean_text(doc.get("ba_official_details_deptName"), max_len=200)
        parent_no = doc.get("b_bid_number_parent")
        parent_id = doc.get("b_id_parent")
        documents = []
        if doc_url:
            documents.append(
                TenderDocument(
                    title="Reverse auction document (official PDF)" if is_ra else "Bid document (official PDF)",
                    type="nit",
                    source_url=doc_url,
                )
            )
        if is_ra and parent_id:
            documents.append(
                TenderDocument(
                    title=f"Parent bid document ({parent_no})" if parent_no else "Parent bid document",
                    type="nit",
                    source_url=f"{self.base}/showbidDocument/{parent_id}",
                )
            )
        procurement = ProcurementInfo(
            # live API (Oct 2026) no longer sends bbt_title; the item/service name is the title
            title=clean_text(
                doc.get("bbt_title") or doc.get("bd_category_name") or (categories[0] if categories else None),
                max_len=500,
            ),
            description=_description(doc),
            category=clean_text(categories[0], max_len=300) if categories else None,
            tender_type="ra" if is_ra else "open",
        )
        if is_ra:
            procurement.procurement_type = "auction"
        elif str(doc.get("b_cat_id") or "").startswith("services"):
            procurement.procurement_type = "services"
        tender = CanonicalTender(
            canonical_id=CanonicalTender.make_canonical_id(self.meta.source_code, source_id),
            identity=TenderIdentity(
                source=self.meta.source_code,
                source_portal=self.meta.base_url,
                source_tender_id=source_id,
                tender_number=bid_number,
                reference_number=clean_text(parent_no, max_len=100) if is_ra and parent_no else None,
            ),
            procurement=procurement,
            organization=OrganizationInfo(
                ministry=min_name,
                department=dept_name,
                authority=clean_text(
                    " — ".join(x for x in [min_name, dept_name] if x), max_len=400
                ),
            ),
            dates=DateInfo(published_at=start, bid_submission_start=start, bid_submission_end=end),
            documents=documents,
            status=status,
            provenance=provenance,
        )
        tender.provenance.content_hash = tender.compute_content_hash()
        return tender


def _to_int(value) -> int | None:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _description(doc: dict) -> str | None:
    """Facts the public JSON states, joined into one line. Nothing is inferred."""
    parts: list[str] = []
    qty = doc.get("b_total_quantity")
    if isinstance(qty, (int, float)) and qty > 0:
        parts.append(f"Quantity: {int(qty) if float(qty).is_integer() else qty}")
    detail = doc.get("bd_category_name")
    cat = (doc.get("b_category_name") or [None])[0]
    if detail and detail != cat:
        parts.append(f"Item details: {detail}")
    if doc.get("is_high_value") is True:
        parts.append("High-value bid")
    if _to_int(doc.get("ba_is_global_tendering")) == 1:
        parts.append("Global tender enquiry")
    if _to_int(doc.get("is_rc_bid")) == 1:
        parts.append("Rate contract bid")
    if doc.get("b_bid_number_parent"):
        parts.append(f"Reverse auction on bid {doc['b_bid_number_parent']}")
    return clean_text("; ".join(parts), max_len=1000) if parts else None


# Genuinely multi-valued on GeM; everything else is a Solr single-value list.
_GEM_LIST_FIELDS = {"b_category_name", "bid_schedule", "parent_bid_schedule"}


def _unwrap_solr(doc: dict) -> dict:
    """Live all-bids-data returns Solr multivalued fields (``"b_bid_type": [1]``)."""
    out: dict = {}
    for key, value in doc.items():
        if key in _GEM_LIST_FIELDS:
            out[key] = value if isinstance(value, list) else [value]
        elif isinstance(value, list):
            out[key] = value[0] if value else None
        else:
            out[key] = value
    return out


def _gem_ts(value) -> str | None:
    """GeM date fields arrive as epoch-millis or ISO strings depending on API version.

    The portal's own JS renders the ISO value with getUTC*() fields, i.e. the "Z"
    is cosmetic and the wall-clock digits are IST. We therefore drop the suffix
    so downstream parsing treats the digits as IST.
    """
    if value in (None, ""):
        return None
    if isinstance(value, (int, float)):
        seconds = value / 1000 if value > 10**11 else value
        return datetime.fromtimestamp(seconds, tz=IST).isoformat()
    text = str(value)
    return text[:-1] if text.endswith("Z") else text
