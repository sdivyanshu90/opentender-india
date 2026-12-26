"""Generic NIC GePNIC adapter (spec #77).

One parser + per-deployment configuration covers ~40 verified portals
(MahaTenders, CPPP ePublishing/eProcurement, state eProcurement systems,
PSU portals). See docs/source-research.md for the verified portal matrix.

Technical model (verified across deployments):
- Apache Tapestry-style URLs: {base}{app_path}?page=<Page>&service=page
- Actionable links are session-bound ($DirectLink ... sp= tokens): we keep one
  cookie jar per run and resolve details immediately.
- Listing row grammar: Sl.No | Published | Closing | Opening |
  Title/Ref/TenderID (+detail link) | Organisation Chain.
- Tender ID is the stable key: YYYY_ORGSITE_NNNNNNN_corrseq.
- Runtime CAPTCHA guard: never proceed past a challenge - flag and stop.
- Many deployments now CAPTCHA-gate the full listing pages; the app root's
  "Latest Tenders" widget (table#activeTenders) stays open and is harvested
  via the `home_widget` strategy, with Tender IDs recovered from detail pages.
"""

from __future__ import annotations

import logging
import os
import re
from collections.abc import Iterator
from datetime import datetime
from urllib.parse import parse_qs, urljoin, urlsplit

from selectolax.lexbor import LexborHTMLParser as HTMLParser

from scrapers.core.adapter import AdapterMeta, FetchOutcome
from scrapers.core.amounts import parse_amount, parse_plain_number
from scrapers.core.dates import IST, parse_datetime
from scrapers.core.http import HttpClient, detect_captcha
from scrapers.core.models import (
    CanonicalTender,
    CorrigendumRef,
    DateInfo,
    GeographyInfo,
    OrganizationInfo,
    ProcurementInfo,
    ProvenanceInfo,
    Status,
    TenderDocument,
    TenderIdentity,
    gepnic_provisional_id,
)
from scrapers.core.registry import SourceConfig
from scrapers.core.textutil import clean_text

log = logging.getLogger("opentender.gepnic")

# Keep portal casing: UBoI, MoRTH and pwd all occur in published IDs.
TENDER_ID_RE = re.compile(r"\[(\d{4}_[A-Za-z0-9]+_\d+_\d+)\]")
REF_RE = re.compile(r"\[([^\[\]]{3,60})\]")
WIDGET_SERIAL_RE = re.compile(r"^\d+\.\s*")

PAGE_LATEST_ACTIVE = "FrontEndLatestActiveTenders"
PAGE_CLOSING_BY_DATE = "FrontEndListTendersbyDate"
PAGE_LATEST_CORRIGENDA = "FrontEndLatestActiveCorrigendums"
PAGE_BY_ORGANISATION = "FrontEndTendersByOrganisation"
BRACKET_RE = re.compile(r"\[([^\[\]]+)\]")

# Label aliases on GePNIC tender-detail pages (tolerant to version skew).
_LABEL_MAP = {
    "title": ("procurement.title",),
    "tender title": ("procurement.title",),
    "tender ref no": ("identity.reference_number",),
    "tender reference number": ("identity.reference_number",),
    "tender id": ("identity.source_tender_id",),
    "organisation name": ("organization.authority",),
    "organisation chain": ("organization.authority",),
    "tender category": ("procurement.category",),
    "product category": ("procurement.subcategory",),
    "tender type": ("procurement.tender_type",),
    "form of contract": ("procurement.contract_type",),
    "tender value": ("financial.estimated_value",),
    "tender value in": ("financial.estimated_value",),
    "emd amount in": ("financial.emd_amount",),
    "tender fee in": ("financial.tender_fee",),
    "tender value in rupees": ("financial.estimated_value",),
    "emd amount": ("financial.emd_amount",),
    "emd fee": ("financial.emd_amount",),
    "earnest money deposit": ("financial.emd_amount",),
    "tender fee": ("financial.tender_fee",),
    "document fee": ("financial.tender_fee",),
    "work item description": ("work.scope",),
    "work description": ("work.scope",),
    "nda/pre qualification": ("eligibility.prequalification_text",),
    "work item title": ("procurement.title",),
    "bid submission start date": ("dates.bid_submission_start",),
    "bid submission end date": ("dates.bid_submission_end",),
    "bid opening date": ("dates.bid_opening_at",),
    "pre-bid meeting date": ("dates.pre_bid_meeting_at",),
    "pre bid meeting date": ("dates.pre_bid_meeting_at",),
    "pre bid meeting place": (None,),
    "publish date": ("dates.published_at",),
    "published date": ("dates.published_at",),
    "clarification start date": ("dates.clarification_start",),
    "clarification end date": ("dates.clarification_end",),
    "period of work": ("work.period_of_work_days",),
    "period of work(days)": ("work.period_of_work_days",),
    "contract period": ("work.period_of_work_days",),
    "bid validity days": ("work.bid_validity_days",),
    "bid validity(days)": ("work.bid_validity_days",),
    "location": ("geography.location_text",),
    "pincode": ("geography.pincode",),
}


class _GatedDetail(Exception):
    """No more requests after a CAPTCHA, including to other organisations."""


class _UnavailableDetail(Exception):
    """The host refused detail reads. Retain the already downloaded rows."""


def _portal_problem(html: str) -> str | None:
    """Some retired GePNIC routes return HTTP 200 with a sign-in or error page."""
    if "GePNIC_2X_Home_UI" in html:
        return "GePNIC 2X returned a JavaScript application without listing data"
    if "nggepnic_home_service" in html and "WebRightMenuLogin" in html and "activeTenders" not in html:
        return "GePNIC 2X returned a login page at the legacy listing URL"
    if "redirectError()" in html and "page=CommonErrorPage" in html:
        return "GePNIC redirected the legacy listing to an error page"
    if re.search(r"session\s+in\s+the\s+client\s+area\s+has\s+expired|stale session", html, re.I):
        return "GePNIC reported an expired session at the legacy listing URL"
    if re.search(r"<title[^>]*>\s*Portal (?:Under )?Maintenance\s*</title>", html, re.I):
        return "Portal under maintenance"
    if re.search(r">\s*Unauthori[sz]ed Access[.!]?\s*<", html, re.I):
        return "GePNIC denied access to the listing"
    return None


def _challenge(html: str) -> bool:
    return detect_captcha(html) or bool(re.search(r"""<input\b[^>]*\bname\s*=\s*['"]?captchaText\b""", html, re.I))


def _set_path(tender: CanonicalTender, path: str, value: object) -> None:
    section, key = path.split(".", 1)
    target = getattr(tender, section)
    try:
        setattr(target, key, value)
    except ValueError:
        log.debug("rejected %s=%r for %s", key, value, section)


class GePNICAdapter:
    """Config-driven adapter shared by all GePNIC deployments."""

    family = "gepnic"

    def __init__(self, cfg: SourceConfig):
        self.cfg = cfg
        opts = cfg.options
        self.app_path = str(opts.get("app_path", "/nicgep/app"))
        self.harvest = list(opts.get("harvest", ["latest_active"]))
        self.max_detail_per_run = int(opts.get("max_detail_per_run", 40))
        self.max_pages = int(opts.get("max_pages", 2))
        # the weekly reconcile walks every organisation (OPEN_TENDER_MAX_ORGS=100000)
        self.max_orgs = int(os.environ.get("OPEN_TENDER_MAX_ORGS") or opts.get("max_orgs", 60))
        # single-state deployments: every tender belongs to this State/UT
        self.state = opts.get("state")
        base = cfg.base_url
        self.app_url = f"{base}{self.app_path}"
        self.meta = AdapterMeta(
            source_code=cfg.id,
            source_name=cfg.name,
            portal_family="gepnic",
            base_url=base,
            region=cfg.region,
            crawl_delay=cfg.crawl_delay,
            supports_corrigenda=True,
            policy_notes=cfg.policy_notes,
        )
        self._http = HttpClient(min_delay=self.meta.crawl_delay)

    # -- public API ----------------------------------------------------------

    def fetch_incremental(self, *, since: datetime | None = None) -> Iterator[CanonicalTender]:
        outcome = self.fetch_outcome()
        yield from outcome.tenders

    def fetch_outcome(self) -> FetchOutcome:
        """Full-run orchestration used by the CLI (needs aggregate stats)."""
        outcome = FetchOutcome()
        seen: set[str] = set()
        attempts = 0
        detail_failures = 0
        try:
            for row in self._listing_rows(outcome):
                tid = row.get("tender_id")
                if tid and tid in seen:
                    continue
                tender = self._row_to_tender(row)
                if tender is None:
                    outcome.degraded = True
                    outcome.notes.append(f"unparseable row: {(row.get('title') or '')[:80]}")
                    continue
                if (
                    not outcome.captcha_hit
                    and not outcome.errors
                    and detail_failures < 3
                    and attempts < self.max_detail_per_run
                    and row.get("detail_href")
                    and row.get("read_detail", True)
                ):
                    attempts += 1
                    try:
                        enriched = self._fetch_detail(row["detail_href"], tender)
                        if enriched is not None:
                            tender = enriched
                            detail_failures = 0
                        else:
                            detail_failures += 1
                    except _GatedDetail:
                        outcome.captcha_hit = True
                        outcome.notes.append("Tender details are CAPTCHA-gated. Kept the public listing.")
                    except _UnavailableDetail as exc:
                        outcome.errors.append(str(exc))
                    except Exception as exc:  # noqa: BLE001
                        # failure isolation: the listing-level record still ships
                        detail_failures += 1
                        outcome.notes.append(
                            f"detail failed for {tender.identity.source_tender_id}: {type(exc).__name__}"
                        )
                    if detail_failures == 3:
                        outcome.degraded = True
                        outcome.notes.append("Stopped detail reads after three consecutive failures.")
                if tender.identity.source_tender_id in seen:
                    continue
                seen.add(tender.identity.source_tender_id)
                outcome.tenders.append(tender)
        except Exception as exc:
            outcome.errors.append(f"listing failed: {type(exc).__name__}: {exc}")
        if attempts:
            outcome.notes.append(
                f"detail reads: {attempts}, "
                f"{sum(t.financial.estimated_value is not None for t in outcome.tenders)} estimates, "
                f"{sum(t.financial.emd_amount is not None for t in outcome.tenders)} EMD amounts, "
                f"{sum(len(t.corrigenda) for t in outcome.tenders)} corrigenda"
            )
        return outcome

    def _listing_rows(self, outcome: FetchOutcome) -> Iterator[dict]:
        for strategy in self.harvest:
            if strategy == "latest_active":
                yield from self._fetch_listing(PAGE_LATEST_ACTIVE, outcome)
            elif strategy == "closing_by_date":
                yield from self._fetch_closing_by_date(outcome)
            elif strategy == "home_widget":
                yield from self._fetch_home_widget(outcome)
            elif strategy == "org_walk":
                yield from self._fetch_org_walk(outcome)
            else:
                outcome.notes.append(f"unknown harvest strategy {strategy}")
            if outcome.captcha_hit or outcome.errors:
                break

    def healthcheck(self) -> dict[str, object]:
        started = datetime.now()
        ok, error = False, None
        try:
            res = self._http.get(self.app_url)
            html = res.text
            if res.status_code != 200:
                error = f"GePNIC landing page HTTP {res.status_code}"
            elif _challenge(html):
                error = "captcha on landing page"
            else:
                error = _portal_problem(html)
                if not error:
                    ok = any(marker in html.lower() for marker in ("tapestry", "nicgep", "gepnic"))
                    if not ok:
                        error = "expected GePNIC markers missing"
        except Exception as exc:  # noqa: BLE001
            error = f"{type(exc).__name__}: {exc}"
        return {
            "source": self.meta.source_code,
            "ok": ok,
            "error": error,
            "checked_at": started.astimezone().isoformat(),
            "latency_ms": int((datetime.now() - started).total_seconds() * 1000),
        }

    def close(self) -> None:
        self._http.close()

    # -- harvest strategies ---------------------------------------------------

    def _fetch_listing(self, page_name: str, outcome: FetchOutcome) -> list[dict]:
        url = f"{self.app_url}?page={page_name}&service=page"
        res = self._http.get(url)
        if res.status_code != 200:
            outcome.errors.append(f"{page_name}: HTTP {res.status_code}")
            return []
        html = res.text
        if _challenge(html):
            outcome.captcha_hit = True
            outcome.notes.append(f"{page_name} is CAPTCHA-gated; skipped politely")
            return []
        if problem := _portal_problem(html):
            outcome.errors.append(problem)
            return []
        rows = self._parse_listing(html, outcome)
        if not rows:
            outcome.degraded = True
        return rows

    def _fetch_closing_by_date(self, outcome: FetchOutcome) -> list[dict]:
        """CAPTCHA-free window verified on CPPP ePublishing."""
        return self._fetch_listing(PAGE_CLOSING_BY_DATE, outcome)

    def _fetch_home_widget(self, outcome: FetchOutcome) -> list[dict]:
        """Check the latest tenders widget where the portal still publishes it."""
        res = self._http.get(self.app_url)
        if res.status_code != 200:
            outcome.errors.append(f"home: HTTP {res.status_code}")
            return []
        html = res.text
        if _challenge(html):
            outcome.captcha_hit = True
            return []
        if problem := _portal_problem(html):
            outcome.errors.append(problem)
            return []
        rows = self._parse_home_widget(html)
        if not rows:
            outcome.degraded = True
            outcome.notes.append("GePNIC returned no public Latest Tenders table")
        return rows

    def _fetch_org_walk(self, outcome: FetchOutcome) -> Iterator[dict]:
        """Full-coverage harvest via the open "Tenders by Organisation" pages.

        The organisation list (name + live tender count) and each organisation's
        tender list are public. The page also carries a separate CAPTCHA search
        form, which we never touch; the walk stops if a tender list itself is
        ever gated. Largest organisations are visited first so a capped run
        still covers most tenders.
        """
        list_url = f"{self.app_url}?page={PAGE_BY_ORGANISATION}&service=page"
        res = self._http.get(list_url)
        if res.status_code != 200:
            outcome.errors.append(f"{PAGE_BY_ORGANISATION}: HTTP {res.status_code}")
            return
        orgs = self._parse_org_list(res.text)
        if not orgs:
            if _challenge(res.text):
                outcome.captcha_hit = True
                outcome.notes.append("organisation list is CAPTCHA-gated; skipped politely")
            elif problem := _portal_problem(res.text):
                outcome.errors.append(problem)
            else:
                # Some deployments return the public home page at this URL.
                # Keep any open notices without declaring full coverage.
                widget = self._parse_home_widget(res.text) or self._fetch_home_widget(outcome)
                if widget:
                    outcome.degraded = True
                    outcome.notes.append("GePNIC organisation list missing. Only the Latest Tenders widget was available.")
                    yield from widget
            return
        orgs.sort(key=lambda o: o["count"], reverse=True)
        visit = orgs[: self.max_orgs]
        # Sample across the whole walk and rotate through the listing each
        # day. Spending the full budget on the first organisation left every
        # other buyer permanently without details. The walk remains in order
        # so each selected session link is used before opening the next list.
        advertised_visit = max(1, sum(o["count"] for o in visit))
        rotation = datetime.now(tz=IST).date().toordinal()
        row_count = 0
        failures = 0
        visited = 0
        for org in visit:
            if outcome.captcha_hit or outcome.errors:
                break
            visited += 1
            try:
                res = self._http.get(org["href"])
            except Exception as exc:  # noqa: BLE001 - one dropped connection must not lose the whole portal
                outcome.degraded = True
                failures += 1
                outcome.notes.append(f"org {org['name'][:40]}: {type(exc).__name__}, skipped")
                if failures >= 3:
                    outcome.notes.append("3 consecutive organisation failures, walk stopped")
                    break
                continue
            failures = 0
            html = res.text
            if res.status_code != 200:
                outcome.degraded = True
                outcome.notes.append(f"org {org['name'][:40]}: HTTP {res.status_code}, walk stopped")
                break
            org_rows = self._parse_listing(html, outcome)
            if not org_rows:
                if _challenge(html):
                    outcome.captcha_hit = True
                    outcome.notes.append("organisation tender list is CAPTCHA-gated; walk stopped")
                    break
                if problem := _portal_problem(html):
                    outcome.errors.append(problem)
                    break
                if org["count"]:
                    outcome.degraded = True
                    outcome.notes.append(f"org {org['name'][:40]}: no rows for {org['count']} advertised notices")
            for index, r in enumerate(org_rows, start=row_count):
                r["source_url"] = list_url
                r["read_detail"] = _sample_detail(index, advertised_visit, self.max_detail_per_run, rotation)
            row_count += len(org_rows)
            yield from org_rows  # resolve session-bound detail links before visiting the next organisation
        advertised = sum(o["count"] for o in orgs)
        outcome.notes.append(
            f"org_walk: visited {visited}/{len(orgs)} organisations, "
            f"{row_count} of {advertised} advertised tenders"
        )
        if not row_count:
            outcome.degraded = True

    # -- parsing ----------------------------------------------------------------

    def _parse_org_list(self, html: str) -> list[dict]:
        """Rows of S.No | Organisation (+DirectLink) | Tender count."""
        orgs: list[dict] = []
        seen: set[str] = set()
        for tr in HTMLParser(html).css("tr"):
            if tr.css("table"):  # layout rows wrap whole nested tables
                continue
            cells = tr.css("td")
            if len(cells) < 3:
                continue
            texts = [_cell_text(c) for c in cells]
            link = _first_link(tr)
            if not (link and texts[0].isdigit() and texts[2].isdigit()):
                continue
            href = _portal_link(self.app_url, link.attributes.get("href"))
            if not href or href in seen:
                continue
            seen.add(href)
            orgs.append({"name": texts[1], "count": int(texts[2]), "href": href})
        return orgs

    def _parse_listing(self, html: str, outcome: FetchOutcome) -> list[dict]:
        tree = HTMLParser(html)
        rows: list[dict] = []
        for table in tree.css("table"):
            header_cells = [
                _cell_text(th).lower()
                for th in table.css("thead th") or table.css("tr:first-child th")
            ]
            if not header_cells:
                # live portals: <tr class="list_header"><td>S.No</td>... as the table's own first row
                first = table.css_first("tr")
                if first is not None and "list_header" in (first.attributes.get("class") or ""):
                    header_cells = [_cell_text(td).lower() for td in first.css("td")]
            joined = " ".join(header_cells).replace(" ", "")
            if "sl.no" not in joined and "s.no" not in joined:
                continue
            for tr in table.css("tr"):
                cells = tr.css("td")
                if len(cells) < 5:
                    continue
                texts = [_cell_text(c) for c in cells]
                if not re.match(r"\d+", texts[0]):  # header / layout rows
                    continue
                link_node = _first_link(tr)
                title_block = texts[4]
                row = {
                    "published_raw": texts[1],
                    "closing_raw": texts[2],
                    "opening_raw": texts[3],
                    "title_block": title_block,
                    "org_chain": texts[-1] if len(texts) > 5 else None,
                    "detail_href": _portal_link(self.app_url, link_node.attributes.get("href"))
                    if link_node
                    else None,
                }
                m_tid = TENDER_ID_RE.search(title_block)
                if m_tid:
                    row["tender_id"] = m_tid.group(1)
                row["title"], row["reference_number"] = _split_title_block(title_block)
                rows.append(row)
        return rows

    def _parse_home_widget(self, html: str) -> list[dict]:
        """Latest Tenders widget: Title (+detail link) | Reference No | Closing | Opening."""
        tree = HTMLParser(html)
        rows: list[dict] = []
        for tr in tree.css("table#activeTenders tr"):
            cells = tr.css("td")
            if len(cells) < 4:
                continue
            texts = [_cell_text(c) for c in cells]
            title = clean_text(WIDGET_SERIAL_RE.sub("", texts[0]))
            if not title:
                continue
            link_node = _first_link(tr)
            rows.append(
                {
                    "title": title,
                    "reference_number": texts[1] or None,
                    "closing_raw": texts[2],
                    "opening_raw": texts[3],
                    "published_raw": None,
                    "org_chain": None,
                    "detail_href": _portal_link(self.app_url, link_node.attributes.get("href"))
                    if link_node
                    else None,
                }
            )
        return rows

    def _row_to_tender(self, row: dict) -> CanonicalTender | None:
        tender_id = row.get("tender_id")
        title = row.get("title")
        if not tender_id and not title:
            return None
        now = datetime.now(tz=IST)
        source_id = tender_id or gepnic_provisional_id(title, row.get("reference_number"))
        closing = parse_datetime(row.get("closing_raw"))
        status: Status = "active" if (closing and closing > now) else "closed" if closing else "unknown"
        provenance = ProvenanceInfo(
            official_source_url=self.app_url,
            source_listing_url=row.get("source_url"),
            scraped_at=now,
            first_seen_at=now,
            last_seen_at=now,
            parser_version=f"gepnic-{self.cfg.id}-2.0.0",
            content_hash="pending",
        )
        tender = CanonicalTender(
            canonical_id=CanonicalTender.make_canonical_id(self.meta.source_code, source_id),
            identity=TenderIdentity(
                source=self.meta.source_code,
                source_portal=self.meta.base_url,
                source_tender_id=source_id,
                reference_number=clean_text(row.get("reference_number"), max_len=200),
            ),
            procurement=ProcurementInfo(title=title),
            organization=OrganizationInfo(authority=_org_chain(row.get("org_chain"))),
            geography=GeographyInfo(state=self.state),
            dates=DateInfo(
                published_at=parse_datetime(row.get("published_raw")),
                bid_submission_end=closing,
                bid_opening_at=parse_datetime(row.get("opening_raw")),
            ),
            status=status,
            provenance=provenance,
        )
        tender.provenance.content_hash = tender.compute_content_hash()
        return tender

    # -- detail hydration ---------------------------------------------------------

    def _fetch_detail(self, href: str, tender: CanonicalTender) -> CanonicalTender | None:
        """Resolve a session-bound $DirectLink immediately after listing fetch."""
        res = self._http.get(href)
        html = res.text
        if _challenge(html):
            raise _GatedDetail
        if res.status_code in {401, 403, 429, 503}:
            raise _UnavailableDetail(f"GePNIC detail HTTP {res.status_code}. Stopped after the current listing.")
        if res.status_code != 200:
            return None
        if problem := _portal_problem(html):
            raise _UnavailableDetail(problem)
        tree = HTMLParser(html)
        applied = False
        # A stale session can return another valid notice with HTTP 200.
        # Validate its identity before mutating any listing fields.
        pairs: list[tuple[str, str]] = []
        for cell in tree.css("tr > td, tr > th"):
            if cell.css_first("table") is not None:
                continue
            adjacent = cell.next
            while adjacent is not None and adjacent.tag == "-text":
                adjacent = adjacent.next
            if adjacent is None or adjacent.tag not in ("td", "th"):
                continue
            label = " ".join(_cell_text(cell).lower().split()).strip(" :₹*")
            value = _cell_text(adjacent)
            if label not in _LABEL_MAP or value.casefold() in {"", "na", "n/a", "-", "--"}:
                continue
            if label == "tender id":
                actual_id = value.strip(" []")
                if not TENDER_ID_RE.fullmatch(f"[{actual_id}]"):
                    return None
                source_id = tender.identity.source_tender_id
                if not source_id.startswith("hash:") and actual_id != source_id:
                    return None
            pairs.append((label, value))
        for label, value in pairs:
            for path in _LABEL_MAP[label]:
                if path is None:
                    continue
                current = _get_path(tender, path)
                # widget rows carry a provisional hash key until the detail page
                # reveals the real Tender ID
                rekey = path == "identity.source_tender_id" and str(current).startswith("hash:")
                if current is not None and not rekey and not path.startswith("dates."):
                    continue
                parsed_value: object
                if path.startswith("financial."):
                    parsed_value = _rupees(value, allow_zero=path != "financial.estimated_value")
                elif path.startswith("dates."):
                    parsed_value = parse_datetime(value)
                elif path in ("work.period_of_work_days", "work.bid_validity_days"):
                    num = re.search(r"\d+", value.replace(",", ""))
                    parsed_value = int(num.group()) if num else None
                elif path == "identity.source_tender_id":
                    m = TENDER_ID_RE.search(value)
                    parsed_value = m.group(1) if m else value.strip()
                elif path.startswith("geography."):
                    parsed_value = clean_text(value, max_len=300)
                elif label == "organisation chain":
                    parsed_value = _org_chain(value)
                else:
                    parsed_value = clean_text(value)
                if parsed_value in (None, "", "NA"):
                    continue
                _set_path(tender, path, parsed_value)
                if rekey:
                    tender.canonical_id = CanonicalTender.make_canonical_id(
                        self.meta.source_code, tender.identity.source_tender_id
                    )
                applied = True
        docs = self._parse_documents(tree)
        if docs:
            tender.documents = docs
            applied = True
        corr_links = self._parse_corrigenda_links(tree)
        if corr_links:
            tender.corrigenda = [CorrigendumRef(source_ref=ref, title=ref, source_url=url) for ref, url in corr_links]
            applied = True
        if applied:
            if tender.dates.bid_submission_end:
                tender.status = "active" if tender.dates.bid_submission_end > datetime.now(tz=IST) else "closed"
            tender.provenance.content_hash = tender.compute_content_hash()
            return tender
        return None

    def _parse_documents(self, tree: HTMLParser) -> list[TenderDocument]:
        docs: list[TenderDocument] = []
        seen: set[tuple[str, str]] = set()

        def append(title: str, url: str, kind: str) -> None:
            if not title or (title, url) in seen:
                return
            seen.add((title, url))
            docs.append(TenderDocument(title=title, source_url=url, type="boq" if "boq" in title.lower() else kind))

        for node in tree.css("a[href]"):
            href = _portal_link(self.app_url, node.attributes.get("href"))
            if href and any(k in href.lower() for k in ("docdownoad", "docdownload", "downloadtenderdocs")):
                append(_cell_text(node), _public_link(self.app_url, href), "nit")
        # Current portals render file names as plain text beside a popup
        # icon. The portal is the entry point when a fresh session is needed.
        for row in tree.css("table#workItemDocumenttable tr"):
            cells = row.css("td")
            if len(cells) >= 3 and _cell_text(cells[0]).rstrip(".").isdigit():
                append(_cell_text(cells[2]), self.app_url, "other")
        return docs

    def _parse_corrigenda_links(self, tree: HTMLParser) -> list[tuple[str, str]]:
        # The site-wide Corrigendum menu appears even on notices without
        # amendments. A real notice has table entries or a per-notice link.
        out: list[tuple[str, str]] = []
        for row in tree.css("table#corrigendumDocumenttable tr"):
            cells = [_cell_text(cell) for cell in row.css("td")]
            if len(cells) < 3 or not cells[0].rstrip(".").isdigit() or not cells[1]:
                continue
            title = cells[1] + (f" ({cells[2]})" if cells[2] else "")
            out.append((title, self.app_url))
        if out:
            return out
        for node in tree.css("a[href]"):
            text = _cell_text(node)
            href = _portal_link(self.app_url, node.attributes.get("href"))
            if not text or not href:
                continue
            params = parse_qs(urlsplit(href).query)
            if params.get("page") == ["FrontEndTenderCorrigendum"] and params.get("service") == ["direct"]:
                out.append((text, _public_link(self.app_url, href)))
        return out


# -- small helpers -------------------------------------------------------------


def _sample_detail(index: int, total: int, budget: int, day: int) -> bool:
    """Space exactly min(budget, total) reads over a stable list, shifting daily."""
    return (index + day) * budget % total < budget


def _rupees(text: str, *, allow_zero: bool) -> float | None:
    """Parse a single INR amount, never an instalment, rate or conditional floor."""
    amount = re.sub(r"^(?:rs\.?|inr|₹)\s*", "", text, flags=re.I).removesuffix("/-").strip()
    if allow_zero and re.fullmatch(r"0+(?:\.0+)?", amount):
        return 0.0
    if re.fullmatch(r"[\d,]+(?:\.\d+)?\s*(?:lakhs?|crores?|cr\.?)", amount, re.I):
        return parse_amount(f"INR {amount}")
    return parse_plain_number(amount)


def _portal_link(base: str, href: str | None) -> str | None:
    if not href or href.startswith("#"):
        return None
    try:
        target = urljoin(base, href)
        parts = urlsplit(target)
    except ValueError:
        return None
    if parts.scheme != urlsplit(base).scheme or parts.netloc != urlsplit(base).netloc:
        return None
    return target


def _public_link(base: str, href: str) -> str:
    """Keep transient session actions out of exported links and content hashes."""
    params = parse_qs(urlsplit(href).query)
    return base if "session" in params or "sp" in params or params.get("service") == ["direct"] else href


def _split_title_block(block: str) -> tuple[str | None, str | None]:
    """Split a listing's title cell into (title, reference number).

    Two layouts are live: ``Title [TenderID] [Ref]`` and the bracketed
    ``[Title] [Ref][TenderID]`` used by current portal versions.
    """
    groups = [g.strip() for g in BRACKET_RE.findall(block)]
    non_id = [g for g in groups if not TENDER_ID_RE.fullmatch(f"[{g}]")]
    outside = (clean_text(BRACKET_RE.sub(" ", block)) or "").strip(" :-")
    title: str | None
    if outside:
        title, refs = outside, non_id
    else:
        title, refs = (non_id[0] if non_id else None), non_id[1:]
    return clean_text(title), (clean_text(refs[0], max_len=200) if refs else None)


def _org_chain(value: str | None) -> str | None:
    """Portals join the hierarchy as "Dept||District||Office"."""
    if not value:
        return None
    return clean_text(" › ".join(p.strip() for p in value.split("||") if p.strip()), max_len=500)


def _cell_text(node) -> str:
    return clean_text(node.text(separator=" ", deep=True), max_len=2000) or ""


def _first_link(node):
    for child in node.css("a[href]"):
        href = child.attributes.get("href") or ""
        if "$directlink" in href.lower():
            return child
    return next((c for c in node.css("a[href]")), None)


def _get_path(obj, path: str):
    section, key = path.split(".", 1)
    return getattr(getattr(obj, section), key, None)
