"""Synthetic Surat municipal register fixtures. No network requests."""

from __future__ import annotations

from datetime import datetime, timedelta
from unittest.mock import create_autospec

import pytest

from scrapers.adapters import surat
from scrapers.core.dates import IST
from scrapers.core.http import FetchResult, HttpClient, RobotsDisallowedError
from scrapers.core.registry import SourceConfig, build_adapter, load_configs

NOW = datetime(2026, 12, 26, 11, 0, tzinfo=IST)
BASE = "https://www.suratmunicipal.gov.in"
LIST = BASE + "/Information/Tender/Tenders"
DETAIL = BASE + "/Information/Tender/TenderInformation"


@pytest.fixture
def cfg() -> SourceConfig:
    return next(c for c in load_configs() if c.id == "surat_municipal")


def row(key: int, start: str = "26-12-2026 11:00", end: str = "13-01-2027 18:00") -> str:
    return f"""
    <li><form method="post" action="/Information/Tender/TenderInformation">
      <input type="hidden" name="hdnCustomerId" value="{key}">
      <p class="tender-description">Bus depot(Through e- tendering only check  https://SMCTENDER.nprocure.com) WORK {key}</p>
    </form>
    <span><span class="tender-startdate">Start Date: </span>{start}</span>
    <span><span class="tender-enddate">End Date: </span>{end}</span>
    </li>"""


def page(*rows: str) -> str:
    return '<div id="activetenders"><ol class="list">' + "".join(rows) + "</ol></div>"


def detail(key: int) -> str:
    fields = {
        "Tender Title": f"Bus depot WORK {key}",
        "Tender Notice Number": "TRANSIT/1",
        "Tender Notice Date": "<span></span>Tuesday , 22 December , 2026",
        "Tender Fees (in Rupees)": "₹ 1,000",
        "Estimated Amount (in Rupees)": "<span>₹ </span>12,34,567.87",
        "Earnest Money Deposit (in Rupees)": "₹ 25000",
        "Prebid Conference Date": "11:00 AM - Saturday, 02 January, 2027.",
        "Probable Date of opening": "Wednesday, 27 January, 2027",
        "Required Category of Agency": "&quot;AA&quot;",
        "Documents Required": "1. Certificates\n2. Registration",
        "Prebid Conference Venue": "someone@example.org",
    }
    return "".join(
        f'<div class="list-group-item"><div class="row"><div>{k}</div><div>{v}</div></div></div>'
        for k, v in fields.items()
    )


def response(url: str, text: str, status: int = 200) -> FetchResult:
    return FetchResult(url, status, text.encode(), elapsed_ms=50)


def test_config_registered(cfg):
    adapter = build_adapter(cfg)
    assert isinstance(adapter, surat.SuratAdapter)
    try:
        assert adapter.meta.crawl_delay >= 4
        assert adapter.meta.region == "Gujarat"
        assert cfg.declared_status == "EXPERIMENTAL"
        assert adapter.max_details == 5
    finally:
        adapter.close()


def test_start_and_end_boundaries_and_work_ids(cfg):
    html = page(row(1), row(2, start="28-12-2026 10:00"), row(3, "01-12-2026 11:00", "26-12-2026 11:00"), row(1))
    result = surat.parse_listing(html, cfg, NOW)
    assert result.ok
    assert [r.status for r in result.tenders] == ["active", "unknown", "closed"]
    assert len({r.canonical_id for r in result.tenders}) == 3
    first = result.tenders[0]
    assert first.dates.bid_submission_start == NOW
    assert first.dates.bid_submission_end == datetime(2027, 1, 13, 18, tzinfo=IST)
    assert first.dates.published_at is None
    assert first.procurement.title == "Bus depot WORK 1"
    assert "SMCTENDER" in first.procurement.description
    assert first.identity.source_tender_id == "bid:1"
    assert first.identity.tender_number is first.identity.reference_number is None
    assert first.organization.authority == "Surat Municipal Corporation"
    assert first.geography.city == "Surat"
    assert first.provenance.official_source_url == LIST
    assert first.provenance.content_hash == first.compute_content_hash()
    later = surat.parse_listing(html, cfg, NOW + timedelta(days=2))
    assert later.tenders[1].status == "active"
    assert later.tenders[1].canonical_id == result.tenders[1].canonical_id


def test_conflicting_ids_bad_dates_and_external_actions_degrade_without_posting(cfg, monkeypatch):
    monkeypatch.setattr(surat, "now_ist", lambda: NOW)
    http = create_autospec(HttpClient, instance=True)
    http.get.return_value = response(LIST, page(
        row(1), row(2), row(2).replace("Bus depot", "Another lot"),
        row(3, end="26-12-2026 10:59"), row(4, start="unknown"),
        row(5).replace("/Information/Tender/TenderInformation", "https://example.org"),
        row(6).replace('value="6"', 'value="wrong"'),
    ))
    result = surat.SuratAdapter(cfg, http).fetch_outcome()
    assert result.degraded
    assert [t.identity.source_tender_id for t in result.tenders] == ["bid:1"]
    http.post.assert_not_called()


def test_detail_requires_matching_work_and_preserves_partial_coverage(cfg):
    tender = surat.parse_listing(page(row(1)), cfg, NOW).tenders[0]
    original = tender.model_copy(deep=True)
    assert not surat.enrich_detail(tender, detail(2))
    assert tender == original
    assert surat.enrich_detail(tender, detail(1))
    assert tender.dates.published_at == datetime(2026, 12, 22, tzinfo=IST)
    assert tender.dates.pre_bid_meeting_at == datetime(2027, 1, 2, 11, tzinfo=IST)
    assert tender.dates.bid_opening_at is None
    assert tender.financial.estimated_value == 1234567.87
    assert tender.financial.emd_amount == 25000
    assert tender.financial.tender_fee == 1000
    assert 'Category of Agency: "AA"' in tender.eligibility.prequalification_text
    assert "1. Certificates\n2. Registration" in tender.eligibility.prequalification_text
    assert "someone@example.org" not in tender.model_dump_json()
    assert tender.compute_content_hash() == tender.provenance.content_hash != original.provenance.content_hash
    updated, changed = original.merge_preserving_history(tender)
    assert changed and updated.identity.reference_number == "TRANSIT/1"
    later, changed = updated.merge_preserving_history(original)
    assert not changed and later.financial.emd_amount == 25000
    assert later.identity.reference_number == "TRANSIT/1"


def test_healthcheck_listing_only_and_daily_rotation(cfg, monkeypatch):
    http = create_autospec(HttpClient, instance=True)
    http.get.return_value = response(LIST, page(*(row(k) for k in range(12)), row(99, start="30-12-2026 10:00")))
    http.post.side_effect = lambda url, data: response(url, detail(int(data["hdnCustomerId"])))
    cfg.options["max_details"] = 100
    adapter = surat.SuratAdapter(cfg, http)
    assert adapter.healthcheck()["ok"]
    http.get.assert_called_once_with(LIST)
    http.post.assert_not_called()
    for day in (0, 1):
        monkeypatch.setattr(surat, "now_ist", lambda day=day: NOW + timedelta(days=day))
        outcome = adapter.fetch_outcome()
        assert outcome.ok and len(outcome.tenders) == 13
        assert sum(t.financial.emd_amount is not None for t in outcome.tenders) == 5
    assert http.post.call_count == 10
    calls = http.post.call_args_list
    assert all(c.args == (DETAIL,) and list(c.kwargs["data"]) == ["hdnCustomerId"] for c in calls)
    keys = {c.kwargs["data"]["hdnCustomerId"] for c in calls}
    assert len(keys) == 10 and "99" not in keys


@pytest.mark.parametrize("body", [
    "Unexpected site layout",
    page(row(1)) + '<input type="password">',
    page(row(1)) + '<div class="g-recaptcha"></div>',
])
def test_listing_anomalies_stop_before_details(cfg, body):
    http = create_autospec(HttpClient, instance=True)
    http.get.return_value = response(LIST, body)
    adapter = surat.SuratAdapter(cfg, http)
    assert not adapter.healthcheck()["ok"]
    outcome = adapter.fetch_outcome()
    assert not outcome.ok and not outcome.tenders
    http.post.assert_not_called()


@pytest.mark.parametrize("failure", [
    response(DETAIL, "Provide CAPTCHA"),
    response(DETAIL, "", 503),
    response(BASE + "/login", detail(1)),
    response(DETAIL, detail(7)),
    RobotsDisallowedError(DETAIL),
])
def test_detail_failures_stop_without_losing_register(cfg, monkeypatch, failure):
    monkeypatch.setattr(surat, "now_ist", lambda: NOW)
    http = create_autospec(HttpClient, instance=True)
    http.get.return_value = response(LIST, page(row(1), row(2)))
    http.post.side_effect = [failure]
    outcome = surat.SuratAdapter(cfg, http).fetch_outcome()
    assert not outcome.ok and len(outcome.tenders) == 2
    assert all(t.financial.emd_amount is None for t in outcome.tenders)
    http.post.assert_called_once()
