"""Replay only fields publicly shown in SAIL's search table on 26 December 2026."""

import json
from datetime import datetime
from pathlib import Path
from unittest.mock import Mock, patch

import pytest

from scrapers.adapters.sail import SailAdapter
from scrapers.core.dates import IST
from scrapers.core.http import FetchResult, HttpClient, RobotsDisallowedError
from scrapers.core.registry import build_adapter, load_configs

CFG = next(c for c in load_configs() if c.id == "sail_tenders")
DIR = Path(__file__).parents[1] / "fixtures/sail"
FORM = (DIR / "search.html").read_bytes()
ROWS = json.loads((DIR / "results.json").read_text("utf-8"))
NOW = datetime(2026, 12, 26, 12, 25, tzinfo=IST)
URL = "https://sailtenders.co.in/Home/GetTendDet"


def _result(rows: list, total: int | None = None, route: str = "0") -> FetchResult:
    payload = [{"Data": rows}, len(rows) if total is None else total, route]
    return FetchResult(URL, 200, json.dumps(payload).encode(), 1)


def _client(*responses: object) -> Mock:
    client = Mock(spec=HttpClient)
    client.download.return_value = FORM
    client.post.side_effect = responses
    return client


def _fetch(client: Mock):
    with patch("scrapers.adapters.sail.now_ist", return_value=NOW):
        return SailAdapter(CFG, http=client).fetch_outcome()


def test_registry_and_public_search_only():
    adapter = build_adapter(CFG)
    try:
        assert isinstance(adapter, SailAdapter)
        assert adapter.http.respect_robots and adapter.meta.crawl_delay >= 6
    finally:
        adapter.close()
    client = _client(_result(ROWS[:5], total=415), _result(ROWS[5:]))
    client.download.return_value = FORM + b'<form id="LoginValidate"><input name="txtCaptcha"></form>'
    outcome = _fetch(client)
    assert outcome.ok and any("415" in note for note in outcome.notes)
    client.download.assert_called_once_with(CFG.base_url, max_bytes=300_000)
    assert client.post.call_count == 2
    for call, mode in zip(client.post.call_args_list, ("Open-Indigenous", "Open-Global"), strict=True):
        assert call.args == (URL,)
        search = call.kwargs["json"]
        assert search["tenderType"] == mode and search["DocType"] == "T"
        assert (search["ifrom"], search["ito"]) == (1, 151)

    tenders = {r.identity.source_tender_id: r for r in outcome.tenders}
    # 107162 is the older duplicate, 107069 had already closed.
    assert set(tenders) == {"107274", "107163", "107239", "105967"}
    mine = tenders["107274"]
    assert mine.identity.reference_number == ROWS[0]["TenderNo"]
    assert mine.organization.department == "Rourkela Steel Plant"
    assert mine.provenance.official_source_url == "https://sailtenders.co.in/Home/TendDetails?hTend=107274"
    assert mine.provenance.source_listing_url == CFG.base_url
    assert mine.dates.published_at == datetime(2026, 12, 26, 11, 30, tzinfo=IST)
    assert mine.dates.bid_submission_end == datetime(2027, 1, 15, 15, tzinfo=IST)
    assert mine.dates.bid_opening_at is None and mine.financial.estimated_value is None
    assert mine.provenance.content_hash == mine.compute_content_hash()
    assert tenders["107239"].identity.reference_number == "GEM/2026/B/8409971"
    assert tenders["107239"].identity.tender_number == "107239"
    assert tenders["105967"].dates.published_at == datetime(2026, 8, 7, tzinfo=IST)
    assert tenders["105967"].procurement.tender_type == "Open - Global"


@pytest.mark.parametrize(
    "change",
    [
        {"BidSubmissionClosingDate": ""},
        {"TenderOpeningDate": ROWS[0]["BidSubmissionClosingDate"]},
        {"TenderNo": ROWS[3]["TenderNo"] + " & " + ROWS[4]["TenderNo"]},
        {"TenderNo": "GEM/"},
        {"NameOfProject": "Corrigendum"},
        {"procurementId": "../"},
    ],
)
def test_malformed_or_ambiguous_rows_are_isolated(change):
    result = _fetch(_client(_result([ROWS[0] | change, ROWS[3]]), _result([])))
    assert result.degraded
    assert [t.identity.tender_number for t in result.tenders] == ["107239"]


def test_conflicting_duplicates_are_omitted_and_partial_coverage_is_visible():
    mismatch = ROWS[1] | {"NameOfProject": ROWS[0]["NameOfProject"]}
    result = _fetch(_client(_result([mismatch, ROWS[2]]), _result(ROWS[5:], total=10)))
    assert result.degraded and [t.identity.tender_number for t in result.tenders] == ["105967"]
    assert any("conflicting" in note for note in result.notes)
    assert any("page limit" in note for note in result.notes)


def test_form_drift_captcha_and_robots_stop_before_post():
    client = _client()
    client.download.return_value = FORM.replace(b"issue date", b"opening date")
    assert _fetch(client).degraded
    client.download.return_value = FORM.replace(b"Search</button>", b"Provide CAPTCHA</button>")
    assert _fetch(client).captcha_hit
    client.download.return_value = FORM + b'<div class="cf-turnstile"></div>'
    assert _fetch(client).captcha_hit
    client.download.side_effect = RobotsDisallowedError(CFG.base_url)
    assert not SailAdapter(CFG, http=client).healthcheck()["ok"]
    client.post.assert_not_called()


@pytest.mark.parametrize(
    "response",
    [
        FetchResult(URL, 200, b"<html>Provide CAPTCHA</html>", 1),
        FetchResult(URL, 403, b"", 1),
        FetchResult(CFG.base_url, 200, b"", 1),
        FetchResult(URL, 200, b"{}", 1),
        _result(ROWS, route="1"),
        _result(ROWS * 26),
    ],
)
def test_unexpected_post_results_stop_before_second_search(response):
    client = _client(response)
    outcome = _fetch(client)
    assert not outcome.ok and not outcome.tenders
    assert client.post.call_count == 1


def test_second_search_failure_preserves_the_first_page():
    outcome = _fetch(_client(_result(ROWS[:1]), TimeoutError()))
    assert not outcome.ok and "TimeoutError" in outcome.errors[0]
    assert [r.identity.tender_number for r in outcome.tenders] == ["107274"]
