"""Reduced public SCCL register and negative cases. No network access."""

from datetime import datetime, timezone
from unittest.mock import Mock

import pytest

from scrapers.adapters.sccl import ScclAdapter, parse_listing
from scrapers.core.dates import IST
from scrapers.core.http import HttpClient, RobotsDisallowedError
from scrapers.core.models import CanonicalTender
from scrapers.core.registry import build_adapter, load_configs

CFG = next(c for c in load_configs() if c.id == "sccl_civil")
NOW = datetime(2026, 12, 26, 12, 22, tzinfo=IST)
HEADER = """<h1>Civil Tenders</h1><div class="inner_content"><table><tbody><tr>
<td><strong>Tender notice</strong></td><td>Name of the work</td><td>Enquiry Date</td><td>Closing Date</td></tr>"""
AREA = '<tr><td colspan="4"><font>Area:&nbsp;</font><font>MANUGURU</font></td></tr>'
MNG = """<tr><td><!-- <a href="../uploads/not-used.pdf">Ignored</a> -->
<a href="aTen.asp?cvt=132412202601.PDF">MNG CVL TN 21 SC-81 2026 27</a></td>
<td>MR works to old C-type quarters</td><td>24-Dec-2026</td><td>11-Jan-2027</td></tr>"""
KGM = """<tr><td colspan="4">Area: KOTHAGUDEM (CORPORATE)</td></tr>
<tr><td><a href="aTen.asp?cvt=032612202601.PDF">CW-KGM-e-17-2026-27, DT-24-12-2026</a></td>
<td>Modification of existing two-wheeler parking shed</td><td>26-Dec-2026</td><td>11-Jan-2027</td></tr>"""
END = "</tbody></table></div>"
LISTING = HEADER + AREA + MNG + KGM + END


def test_civil_register_preserves_area_notice_and_calendar_days():
    outcome = parse_listing(LISTING, CFG, NOW)
    assert outcome.ok
    a, b = outcome.tenders
    assert a.identity.tender_number == "MNG CVL TN 21 SC-81 2026 27"
    assert a.organization.department == "MANUGURU"
    assert b.organization.department == "KOTHAGUDEM (CORPORATE)"
    assert b.identity.tender_number == "CW-KGM-e-17-2026-27"
    assert b.identity.reference_number == "CW-KGM-e-17-2026-27, DT-24-12-2026"
    assert b.canonical_id == CanonicalTender.make_canonical_id(CFG.id, "CW-KGM-E-17-2026-27")
    assert a.procurement.title == "MR works to old C-type quarters"
    assert b.dates.published_at == datetime(2026, 12, 26, tzinfo=IST)
    assert a.dates.bid_submission_end == datetime(2027, 1, 11, tzinfo=IST)
    assert a.status == b.status == "active"
    assert a.dates.bid_opening_at is None and b.dates.bid_submission_start is None
    assert not a.corrigenda and a.financial.emd_amount is None
    assert a.provenance.source_listing_url == CFG.base_url
    assert a.provenance.official_source_url == "https://scclmines.com/scclnew/aTen.asp?cvt=132412202601.PDF"
    assert a.documents[0].source_url == a.provenance.official_source_url
    assert a.compute_content_hash() == a.provenance.content_hash


def test_ist_closing_day_has_no_fabricated_cutoff():
    before = parse_listing(LISTING, CFG, datetime(2027, 1, 10, 18, 29, tzinfo=timezone.utc))
    same_day = parse_listing(LISTING, CFG, datetime(2027, 1, 10, 18, 30, tzinfo=timezone.utc))
    after = parse_listing(LISTING, CFG, datetime(2027, 1, 12, tzinfo=IST))
    assert before.tenders[0].status == "active"
    assert same_day.tenders[0].status == "unknown"
    assert after.tenders[0].status == "closed"
    assert parse_listing(LISTING, CFG, datetime(2026, 12, 25, tzinfo=IST)).tenders[1].status == "unknown"


@pytest.mark.parametrize(
    ("old", "new"),
    [
        ("11-Jan-2027", "11-Jan-2026"),
        ("24-Dec-2026", "31-Nov-2026"),
        ("aTen.asp?", "https://example.invalid/aTen.asp?"),
        ("132412202601.PDF", "132412202601.PDF&foo=unsafe"),
        ("MNG CVL TN 21 SC-81 2026 27", ""),
        ("MR works to old C-type quarters", ""),
        ("Area:", "Unit:"),
        ("colspan=\"4\"", "colspan=\"3\""),
    ],
)
def test_malformed_row_cannot_leak_area_or_poison_next_record(old, new):
    outcome = parse_listing(LISTING.replace(old, new, 1), CFG, NOW)
    assert outcome.degraded
    assert [t.identity.tender_number for t in outcome.tenders] == ["CW-KGM-e-17-2026-27"]


@pytest.mark.parametrize(
    "change",
    [
        MNG.replace("MNG CVL", "1) MNG CVL"),
        MNG.replace("2026 27", "2026 27 CORRIGENDUM-II"),
        MNG.replace("MR works", "AUTO EXTENSION-II MR works"),
        MNG.replace("MR works", "GEM/2026/B/1234567"),
    ],
)
def test_bundles_revisions_and_gem_mirrors_are_never_new_bids(change):
    outcome = parse_listing(HEADER + AREA + change + KGM + END, CFG, NOW)
    assert outcome.ok and outcome.notes
    assert len(outcome.tenders) == 1
    assert outcome.tenders[0].identity.tender_number == "CW-KGM-e-17-2026-27"


def test_repeated_and_conflicting_references():
    outcome = parse_listing(HEADER + AREA + MNG * 2 + KGM + END, CFG, NOW)
    assert outcome.ok and len(outcome.tenders) == 2
    conflict = MNG.replace("11-Jan", "12-Jan")
    outcome = parse_listing(HEADER + AREA + MNG + conflict + KGM + END, CFG, NOW)
    assert outcome.degraded and len(outcome.tenders) == 1
    assert outcome.tenders[0].identity.tender_number == "CW-KGM-e-17-2026-27"


def test_challenges_unexpected_forms_empty_and_changed_tables_stop():
    for html in ('<input name="captchaText">', '<div class="cf-turnstile">'):
        outcome = parse_listing(LISTING + html, CFG, NOW)
        assert outcome.captcha_hit and not outcome.tenders
    for html in ("", HEADER + END, LISTING.replace("Enquiry", "Opening"), LISTING + "<form></form>"):
        outcome = parse_listing(html, CFG, NOW)
        assert outcome.degraded and not outcome.tenders


def test_registry_rate_limit_single_bounded_listing_and_failure_reporting():
    adapter = build_adapter(CFG)
    try:
        assert isinstance(adapter, ScclAdapter)
        assert adapter.meta.crawl_delay >= 5 and adapter.http.respect_robots
    finally:
        adapter.close()
    client = Mock(spec=HttpClient)
    client.download.return_value = LISTING.encode()
    parser = ScclAdapter(CFG, http=client)
    assert len(list(parser.fetch_incremental())) == 2
    client.download.assert_called_once_with(CFG.base_url, max_bytes=1_000_000)
    assert parser.healthcheck()["ok"] is True
    client.download.side_effect = RobotsDisallowedError(CFG.base_url)
    failed = parser.fetch_outcome()
    assert not failed.tenders and "RobotsDisallowedError" in failed.errors[0]
    assert parser.healthcheck()["ok"] is False
