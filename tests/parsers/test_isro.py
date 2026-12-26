"""Offline checks for the public ISRO register."""

from datetime import datetime
from pathlib import Path
from unittest.mock import Mock

import pytest

from scrapers.adapters.isro import IsroAdapter, parse_listing
from scrapers.core.dates import IST
from scrapers.core.http import HttpClient, RobotsDisallowedError
from scrapers.core.models import CanonicalTender
from scrapers.core.registry import build_adapter, load_configs

CFG = next(c for c in load_configs() if c.id == "isro_tenders")
HTML = (Path(__file__).parents[1] / "fixtures/isro/listing.html").read_text("utf-8")
NOW = datetime(2026, 12, 26, 12, 15, tzinfo=IST)
VENDOR_FORM = '<form id="loginform" action="perform_login"><input name="captchaCode" /></form>'


def test_public_tenders_keep_number_centre_times_and_explicit_links():
    outcome = parse_listing(HTML + VENDOR_FORM, CFG, NOW)
    assert outcome.ok
    ursc, istrac = outcome.tenders
    number = "IS202600118901"
    assert ursc.identity.tender_number == ursc.identity.source_tender_id == number
    assert ursc.canonical_id == CanonicalTender.make_canonical_id(CFG.id, number)
    assert ursc.organization.department == "URSC"
    assert ursc.procurement.title == "HMC Power Packages-H15 and Matching Lid"
    assert ursc.dates.bid_submission_end == datetime(2027, 1, 21, 14, tzinfo=IST)
    assert ursc.dates.bid_opening_at == datetime(2027, 1, 21, 14, 30, tzinfo=IST)
    assert ursc.status == istrac.status == "active"
    assert ursc.dates.published_at is None and ursc.financial.emd_amount is None
    assert ursc.provenance.source_listing_url == CFG.base_url
    assert ursc.provenance.official_source_url == f"https://eproc.isro.gov.in/homeTenderView?tenderId={number}"
    assert [doc.source_url for doc in ursc.documents] == [f"https://eproc.isro.gov.in/viewDocumentPT?tenderId={number}"]
    assert ursc.provenance.content_hash == ursc.compute_content_hash()
    assert istrac.documents[1].source_url == "https://eproc.isro.gov.in/viewCorrigendum?tenderId=TR202600031201"
    assert not istrac.corrigenda  # The register links to an index without an amendment count.
    later = parse_listing(HTML, CFG, datetime(2027, 1, 13, 14, tzinfo=IST))
    assert [t.status for t in later.tenders] == ["active", "closed"]
    assert later.tenders[0].provenance.content_hash == ursc.provenance.content_hash


@pytest.mark.parametrize(
    ("old", "new"),
    [
        ("21-January-2027 14:00", ""),
        ("21-January-2027 14:30", "21-January-2027 13:30"),
        ("<td>IS202600118901</td>", "<td></td>"),
        ('href="/viewDocumentPT', 'href="https://example.invalid/viewDocumentPT'),
        ("homeTenderView?tenderId=IS202600118901", "homeTenderView?tenderId=TR202600031201"),
    ],
)
def test_bad_row_isolated(old, new):
    outcome = parse_listing(HTML.replace(old, new, 1), CFG, NOW)
    assert outcome.degraded
    assert [t.identity.tender_number for t in outcome.tenders] == ["TR202600031201"]


def test_duplicates_are_stable_and_conflicting_rows_are_quarantined():
    body = HTML.split("<tbody>")[1].split("</tbody>")[0]
    same = parse_listing(HTML.replace("</tbody>", body + "</tbody>"), CFG, NOW)
    assert same.ok and len(same.tenders) == 2
    conflict = body.replace("21-January-2027 14:00", "21-January-2027 13:30")
    outcome = parse_listing(HTML.replace("</tbody>", conflict + "</tbody>"), CFG, NOW)
    assert outcome.degraded and len(outcome.tenders) == 1
    assert outcome.tenders[0].identity.tender_number == "TR202600031201"


def test_access_walls_and_table_drift_fail_closed():
    for html in (VENDOR_FORM, HTML + '<input name="captchaCode">', '<form name="f">' + HTML + VENDOR_FORM + "</form>"):
        outcome = parse_listing(html, CFG, NOW)
        assert outcome.captcha_hit and not outcome.tenders
    for html in ("", HTML.replace("Closing", "Opening"), HTML + '<input type="password">'):
        outcome = parse_listing(html, CFG, NOW)
        assert outcome.degraded and not outcome.tenders


def test_registry_and_one_bounded_request_per_run():
    configured = build_adapter(CFG)
    try:
        assert isinstance(configured, IsroAdapter)
        assert configured.meta.crawl_delay >= 5 and configured.http.respect_robots
    finally:
        configured.close()
    client = Mock(spec=HttpClient)
    client.download.return_value = HTML.encode()
    adapter = IsroAdapter(CFG, http=client)
    assert len(list(adapter.fetch_incremental())) == 2
    client.download.assert_called_once_with(CFG.base_url, max_bytes=2_000_000)
    assert adapter.healthcheck()["ok"] is True
    client.download.return_value = b""
    assert adapter.healthcheck()["ok"] is False
    client.download.side_effect = RobotsDisallowedError(CFG.base_url)
    failed = adapter.fetch_outcome()
    assert not failed.tenders and "RobotsDisallowedError" in failed.errors[0]
