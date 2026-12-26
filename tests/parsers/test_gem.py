"""GeM adapter: pagination, field mapping, deep links (offline, fixture based)."""

from __future__ import annotations

import json
from datetime import date, datetime, timedelta
from pathlib import Path

import httpx
import pytest

from scrapers.adapters.gem import (
    CANCELLED,
    CLOSING,
    NEWEST,
    ONGOING,
    GemAdapter,
    _gem_ts,
    _reference_window,
    _unwrap_solr,
)
from scrapers.core.adapter import FetchOutcome
from scrapers.core.dates import IST
from scrapers.core.registry import SourceConfig
from scrapers.core.store import TenderStore

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "gem"


def _adapter(**opts) -> GemAdapter:
    cfg = SourceConfig.from_dict({
        "id": "gem_bids", "family": "gem", "name": "GeM",
        "base_url": "https://bidplus.gem.gov.in", "region": "India",
        "crawl_delay": 0.0, "max_pages": 5, **opts,
    })
    return GemAdapter(cfg)


def _docs() -> list[dict]:
    return json.loads((FIXTURES / "all-bids-data-solr.json").read_text())


def _mk(n: int, **extra) -> dict:
    d = {"b_id": [1000 + n], "b_bid_number": [f"GEM/2026/B/{n}"], "b_category_name": [f"Item {n}"],
         "b_bid_type": [1], "b_buyer_status": [0], "b_eval_type": [0],
         "final_start_date_sort": ["2026-10-01T10:00:00Z"], "final_end_date_sort": ["2026-10-09T09:00:00Z"]}
    d.update(extra)
    return d


class FakePages:
    """Stands in for _get_csrf_token/_fetch_page; records requested pages."""

    def __init__(self, pages: list[list[dict]], total=None, fail_at=None):
        self.pages, self.total, self.fail_at, self.calls = pages, total, fail_at, []

    def install(self, ad: GemAdapter) -> None:
        ad._get_csrf_token = lambda outcome: "t" * 32

        def fetch(page, token, outcome, *, listing, sort):
            assert listing == ONGOING and sort == NEWEST
            self.calls.append(page)
            if page == self.fail_at:
                outcome.errors.append("boom")
                return [], None, True
            docs = self.pages[page - 1] if page <= len(self.pages) else []
            return docs, self.total, False

        ad._fetch_page = fetch


def test_stops_on_empty_page():
    ad = _adapter(max_pages=10)
    fp = FakePages([[_mk(i) for i in range(10)], [_mk(i) for i in range(10, 20)]])
    fp.install(ad)
    out = ad.fetch_outcome()
    assert len(out.tenders) == 20 and fp.calls == [1, 2, 3]


def test_stops_on_short_last_page_and_numfound():
    ad = _adapter(max_pages=10)
    fp = FakePages([[_mk(i) for i in range(10)], [_mk(i) for i in range(10, 14)]])
    fp.install(ad)
    assert len(ad.fetch_outcome().tenders) == 14 and fp.calls == [1, 2]
    ad = _adapter(max_pages=10)
    fp = FakePages([[_mk(i + p * 10) for i in range(10)] for p in range(5)], total=20)
    fp.install(ad)
    result = ad.fetch_outcome()
    assert result.ok and fp.calls == [1, 2]
    assert any("sampled 20/20" in note for note in result.notes)


def test_stops_when_pagination_does_not_advance():
    ad = _adapter(max_pages=10)
    same = [_mk(i) for i in range(10)]
    fp = FakePages([same, same, same])
    fp.install(ad)
    out = ad.fetch_outcome()
    assert len(out.tenders) == 10 and fp.calls == [1, 2]
    assert out.degraded and "repeated earlier bids" in out.notes[0]


def test_stops_on_error_and_keeps_earlier_pages():
    ad = _adapter(max_pages=10)
    fp = FakePages([[_mk(i) for i in range(10)], [_mk(i) for i in range(10, 20)]], fail_at=2)
    fp.install(ad)
    out = ad.fetch_outcome()
    assert len(out.tenders) == 10 and out.errors and fp.calls == [1, 2]


def test_respects_max_pages_cap():
    ad = _adapter(max_pages=2)
    fp = FakePages([[_mk(i + 10 * p) for i in range(10)] for p in range(5)])
    fp.install(ad)
    assert len(ad.fetch_outcome().tenders) == 20 and fp.calls == [1, 2]


def test_newest_first_sort_default_and_payload():
    assert _adapter().sort == "Bid-Start-Date-Latest"
    ad = _adapter()
    sent = {}

    class R:
        status_code = 200
        text = json.dumps({"code": 200, "response": {"response": {"numFound": 1, "docs": [_mk(1)]}}})

    def post(url, data=None, headers=None):
        sent.update(json.loads(data["payload"]))
        return R()

    ad._http.post = post
    docs, found, err = ad._fetch_page(2, "t", FetchOutcome())
    assert sent["page"] == 2 and sent["filter"]["sort"] == "Bid-Start-Date-Latest"
    assert found == 1 and len(docs) == 1 and not err


def test_blocked_network_fails_fast_with_clear_message():
    ad = _adapter()

    def boom(url, **kw):
        raise httpx.ConnectError("refused")

    ad._http.get = boom
    out = ad.fetch_outcome()
    assert out.tenders == [] and "blocked from this network" in out.errors[0]


def test_field_mapping_and_deep_link():
    ad = _adapter()
    t = ad._doc_to_tender(_docs()[0])
    assert t.identity.tender_number == "GEM/2026/B/7845020"
    assert t.provenance.official_source_url == "https://bidplus.gem.gov.in/showbidDocument/9673281"
    assert t.provenance.source_listing_url == "https://bidplus.gem.gov.in/all-bids"
    assert t.documents[0].source_url == t.provenance.official_source_url
    assert t.procurement.tender_type == "open"
    assert t.procurement.procurement_type == "services"
    assert t.organization.ministry == "Ministry of Defence"
    assert "Quantity: 1" in t.procurement.description
    assert t.status == "active"


def test_dates_are_ist_wall_clock():
    t = _adapter()._doc_to_tender(_docs()[0])
    assert t.dates.bid_submission_end.isoformat() == "2026-10-05T09:00:00+05:30"
    assert _gem_ts("2026-10-05T09:00:00Z") == "2026-10-05T09:00:00"


def test_reverse_auction_mapping():
    ra = _mk(7, b_bid_type=[2], b_bid_number=["GEM/2026/R/7"], b_id_parent=[555],
             b_bid_number_parent=["GEM/2026/B/55"], b_total_quantity=[129328])
    t = _adapter()._doc_to_tender(ra)
    assert t.provenance.official_source_url.endswith("/showradocumentPdf/1007")
    assert t.procurement.tender_type == "ra" and t.procurement.procurement_type == "auction"
    assert t.identity.reference_number == "GEM/2026/B/55"
    assert t.documents[1].source_url.endswith("/showbidDocument/555")
    assert "Quantity: 129328" in t.procurement.description
    direct = _adapter().doc_url(_unwrap_solr(_mk(8, b_bid_type=[5])))
    assert direct.endswith("/showdirectradocumentPdf/1008")


def test_missing_values_are_not_invented():
    t = _adapter()._doc_to_tender({"b_bid_number": ["GEM/2026/B/9"]})
    assert t.procurement.description is None and t.dates.bid_submission_end is None
    assert t.provenance.official_source_url.endswith("/bidlists")
    assert t.documents == []


@pytest.mark.parametrize("bad", [None, {}, {"foo": 1}])
def test_unusable_docs_skipped(bad):
    assert _adapter()._doc_to_tender(bad or {}) is None


def test_live_ra_fixture_maps():
    docs = json.loads((FIXTURES / "all-bids-data-solr-ra.json").read_text())
    t = _adapter()._doc_to_tender(docs[0])
    assert t.procurement.tender_type == "ra"
    assert t.provenance.official_source_url.endswith(f"/showradocumentPdf/{docs[0]['b_id'][0]}")
    assert t.identity.reference_number == docs[0]["b_bid_number_parent"][0]


def _mock_listing(ad, responses, *, sorts=None):
    """Run the actual form and response parser without contacting GeM."""
    ad._get_csrf_token = lambda outcome: "a" * 32
    calls = []
    responses = iter(responses)

    def post(url, data, headers):
        assert url == ad.data_url
        assert headers["Referer"] == ad.listing_url
        assert data["csrf_bd_gem_nk"] == "a" * 32
        payload = json.loads(data["payload"])
        if sorts is not None:
            sorts.append(payload["filter"]["sort"])
        tab = payload["filter"]["bidStatusType"]
        if tab == CANCELLED:
            assert payload["filter"]["byStatus"] == ""
        calls.append((tab, payload["page"], payload["param"]["searchBid"]))
        response = next(responses)
        if isinstance(response, Exception):
            raise response
        if isinstance(response, httpx.Response):
            return response
        return httpx.Response(200, json={"code": 200, "response": {"response": {"docs": response}}})

    ad._http.post = post
    return calls


@pytest.mark.parametrize("code", [[3], "5"])
def test_cancelled_status_overrides_evaluation_and_persists(tmp_path, code):
    ad = _adapter(cancelled_pages=1)
    bid = _mk(1)
    cancelled = _mk(1, b_status=code, b_buyer_status=[0], b_bid_number=[" gem/2026/b/1 "])
    calls = _mock_listing(ad, [[bid], [cancelled]])
    result = ad.fetch_outcome()
    assert result.ok and calls == [(ONGOING, 1, ""), (CANCELLED, 1, "")]
    [latest] = result.tenders
    original = ad._doc_to_tender(bid)
    assert latest.identity.source_tender_id == latest.identity.tender_number == "GEM/2026/B/1"
    assert latest.status == "cancelled" and latest.canonical_id == original.canonical_id
    store = TenderStore(tmp_path)
    store.upsert(original)
    _, changes, is_new = store.upsert(latest)
    assert not is_new and any(c.field == "status" and c.new == "cancelled" for c in changes)
    store.commit_state()
    reopened = TenderStore(tmp_path)
    assert reopened.existing(original.canonical_id).status == "cancelled"
    # A cached ongoing page from the following run cannot reopen the cancellation.
    merged, _, _ = reopened.upsert(original)
    assert merged.status == "cancelled"


def test_old_reference_lookup_ignores_partial_matches_and_parent_bids_and_respects_budget():
    ad = _adapter(max_pages=0, max_reconcile_refs=2)
    parent, auction = "GEM/2026/B/7", "GEM/2026/R/7"
    ad.reconcile_refs = ["unrelated", " gem/2026/b/7 ", parent, auction, "GEM/2026/B/8-extra"]
    cancelled_ra = _mk(71, b_bid_type=[2], b_bid_number=[auction], b_bid_number_parent=[parent], b_status=[5])
    calls = _mock_listing(ad, [[_mk(70, b_status=[3]), cancelled_ra], [cancelled_ra], [_mk(7)]])
    result = ad.fetch_outcome()
    assert result.ok
    assert calls == [(CANCELLED, 1, parent), (CANCELLED, 1, auction), (ONGOING, 1, parent)]
    assert {t.identity.tender_number: t.status for t in result.tenders} == {parent: "active", auction: "cancelled"}


def test_absence_from_both_searches_does_not_invent_a_cancellation():
    ad = _adapter(max_pages=0)
    ad.reconcile_refs = ["GEM/2026/B/1"]
    _mock_listing(ad, [[], []])
    result = ad.fetch_outcome()
    assert result.ok and not result.tenders


def test_cancelled_bid_is_not_reopened_by_later_ongoing_page():
    ad = _adapter(max_pages=2, cancelled_pages=1)
    calls = _mock_listing(ad, [[_mk(i) for i in range(10)], [_mk(10, b_status=[3])], [_mk(10), _mk(11)]])
    result = ad.fetch_outcome()
    assert result.ok and len(result.tenders) == 12
    assert calls == [(ONGOING, 1, ""), (CANCELLED, 1, ""), (ONGOING, 2, "")]
    assert result.tenders[10].status == "cancelled"


def test_unconfirmed_cancelled_tab_does_not_invalidate_active_bids():
    ad = _adapter(cancelled_pages=2)
    _mock_listing(ad, [[_mk(1)], [_mk(1, b_status=[1])]])
    result = ad.fetch_outcome()
    assert result.degraded and result.tenders[0].status == "active"


def test_dropped_read_only_listing_post_retries_once_and_preserves_partial_data():
    ad = _adapter(cancelled_pages=1)
    dropped = httpx.RemoteProtocolError("server disconnected")
    calls = _mock_listing(ad, [dropped, [_mk(1)], dropped, dropped])
    result = ad.fetch_outcome()
    assert len(result.tenders) == 1 and not result.ok
    assert "RemoteProtocolError" in result.errors[0]
    assert calls == [(ONGOING, 1, "")] * 2 + [(CANCELLED, 1, "")] * 2


@pytest.mark.parametrize("response", [
    httpx.Response(429),
    httpx.Response(403),
    httpx.Response(200, text="Please provide captcha"),
    httpx.Response(200, json={"code": 200, "response": {"response": {}}}),
])
def test_stops_on_challenge_or_unrecognised_response(response):
    ad = _adapter(cancelled_pages=3)
    ad.reconcile_refs = ["GEM/2026/B/1"]
    calls = _mock_listing(ad, [response])
    result = ad.fetch_outcome()
    assert not result.ok and calls == [(ONGOING, 1, "")]
    assert result.captcha_hit == ("captcha" in response.text)


def test_empty_ongoing_page_reports_a_degraded_feed():
    ad = _adapter()
    _mock_listing(ad, [[]])
    assert ad.fetch_outcome().degraded


def test_healthcheck_verifies_data_after_session_page():
    ad = _adapter()
    calls = _mock_listing(ad, [[_mk(1)], httpx.Response(503)])
    assert ad.healthcheck()["ok"]
    failed = ad.healthcheck()
    assert not failed["ok"] and "503" in failed["error"]
    assert calls == [(ONGOING, 1, ""), (ONGOING, 1, "")]


def test_listing_challenge_stops_before_search_even_if_session_token_present():
    ad = _adapter(cancelled_pages=1)
    ad._http.get = lambda url: httpx.Response(403, text='Provide captcha csrf_bd_gem_nk: ' + "a" * 32)
    ad._http.post = lambda *a, **k: pytest.fail("No listing request after a challenge")
    assert ad.fetch_outcome().captcha_hit


def _page(start: int, total: int, docs: list[dict]) -> httpx.Response:
    return httpx.Response(200, json={
        "code": 200, "response": {"response": {"start": start, "numFound": total, "docs": docs}},
    })


def test_ongoing_sorts_share_the_cap_and_track_overlap_independently():
    ad = _adapter(max_pages=4, closing_pages=2, cancelled_pages=1)
    sorts = []
    same = [_mk(i) for i in range(10)]
    calls = _mock_listing(ad, [
        _page(0, 100, same),
        _page(0, 1, [_mk(20, b_status=[3])]),
        _page(0, 100, same),
        _page(10, 100, [_mk(i) for i in range(10, 20)]),
        _page(10, 100, [_mk(i) for i in range(20, 30)]),
    ], sorts=sorts)
    out = ad.fetch_outcome()
    assert out.ok and len(out.tenders) == 30
    assert calls == [(ONGOING, 1, ""), (CANCELLED, 1, ""), (ONGOING, 1, ""), (ONGOING, 2, ""), (ONGOING, 2, "")]
    assert sorts == [NEWEST, NEWEST, CLOSING, NEWEST, CLOSING]
    assert sum("sampled 20/100, page cap reached" in note for note in out.notes) == 2
    assert any("10 bids occurred in both ongoing sort orders" in note for note in out.notes)
    assert next(t for t in out.tenders if t.identity.tender_number == "GEM/2026/B/20").status == "cancelled"


@pytest.mark.parametrize(("cap", "sorts"), [(0, []), (1, [NEWEST]), (2, [NEWEST, CLOSING])])
def test_lower_page_limit_keeps_newest_first_and_never_overspends(monkeypatch, cap, sorts):
    monkeypatch.setenv("OPENTENDER_GEM_MAX_PAGES", str(cap))
    monkeypatch.setenv("OPENTENDER_GEM_CLOSING_PAGES", "10")
    ad = _adapter()
    observed = []
    _mock_listing(ad, [[_mk(1)], [_mk(2)]], sorts=observed)
    assert ad.fetch_outcome().ok
    assert observed == sorts


def test_explicit_nondefault_order_does_not_repeat_the_same_walk():
    ad = _adapter(max_pages=2, closing_pages=1, sort=CLOSING)
    sorts = []
    calls = _mock_listing(ad, [[_mk(i) for i in range(10)], [_mk(10)]], sorts=sorts)
    assert len(ad.fetch_outcome().tenders) == 11
    assert calls == [(ONGOING, 1, ""), (ONGOING, 2, "")]
    assert sorts == [CLOSING, CLOSING]


def test_no_session_request_when_all_budgets_are_disabled():
    ad = _adapter(max_pages=0, closing_pages=10, cancelled_pages=0, max_reconcile_refs=0)
    ad.reconcile_refs = ["GEM/2026/B/1"]
    ad._http.get = lambda *a, **k: pytest.fail("No network request without a budget")
    assert ad.fetch_outcome().tenders == []


def test_incremental_entry_point_preserves_older_cancellations():
    ad = _adapter(max_pages=0, cancelled_pages=1)
    _mock_listing(ad, [[_mk(1, b_status=[3])]])
    [cancelled] = ad.fetch_incremental(since=datetime(2026, 10, 7, tzinfo=IST))
    assert not ad.meta.supports_incremental
    assert cancelled.status == "cancelled" and cancelled.dates.bid_submission_start.day == 1


def test_late_cancellation_survives_a_stalled_ongoing_page():
    ad = _adapter(max_pages=4, cancelled_pages=2)
    same = [_mk(i) for i in range(10)]
    calls = _mock_listing(ad, [same, [_mk(i, b_status=[3]) for i in range(10, 20)], same, [_mk(2, b_status=[5])]])
    result = ad.fetch_outcome()
    assert result.degraded and len(result.tenders) == 20
    assert calls[-1] == (CANCELLED, 2, "")
    assert result.tenders[2].status == "cancelled"
    assert any("10 duplicate or unusable rows" in note for note in result.notes)


def test_unexpected_offset_preserves_evidence_and_reports_an_incomplete_run():
    ad = _adapter(max_pages=5)
    calls = _mock_listing(ad, [
        _page(0, 500, [_mk(i) for i in range(10)]),
        _page(0, 500, [_mk(1, b_status=[3])]),
    ])
    result = ad.fetch_outcome()
    assert result.degraded and len(result.tenders) == 10 and len(calls) == 2
    assert "unexpected start offset" in result.notes[0]
    assert result.tenders[1].status == "cancelled"


def test_unexpected_short_page_keeps_rows_and_still_checks_known_references():
    ad = _adapter()
    ad.reconcile_refs = ["GEM/2026/B/3"]
    calls = _mock_listing(ad, [_page(0, 400, [_mk(3)]), [_mk(3, b_status=[3])]])
    result = ad.fetch_outcome()
    assert result.degraded and result.tenders[0].status == "cancelled"
    assert calls[-1] == (CANCELLED, 1, ad.reconcile_refs[0])
    assert "before the reported total" in result.notes[0]


def test_daily_freshness_note_only_when_the_cap_interrupts_the_last_day():
    recent = datetime.now(tz=IST) - timedelta(hours=4)
    for hours, total, expected in [(0, 300, True), (24, 300, False), (0, 10, False)]:
        start = (recent - timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%SZ")
        ad = _adapter(max_pages=1)
        _mock_listing(ad, [_page(0, total, [_mk(i, final_start_date_sort=[start]) for i in range(10)])])
        result = ad.fetch_outcome()
        assert result.ok
        assert any("last 24 hours" in note for note in result.notes) == expected


def test_reference_rotation_keeps_priority_and_covers_the_fixed_queue():
    refs = [f"GEM/2026/B/{i}" for i in range(165)]
    start = date(2026, 12, 26)
    selections = [_reference_window(refs, 20, start + timedelta(days=n)) for n in range(16)]
    assert all(len(set(selected)) == 20 and selected[:10] == refs[:10] for selected in selections)
    assert len(set().union(*selections[:7])) == 80
    assert set().union(*selections) == set(refs)
    assert _reference_window(refs, 20, start) == selections[0]
    assert _reference_window(refs, 0, start) == []
    assert _reference_window(refs[:4], 20, start) == refs[:4]


def test_cancellation_checks_precede_ongoing_searches_even_on_failure():
    ad = _adapter(max_pages=0, cancelled_pages=1, max_reconcile_refs=2)
    ad.reconcile_refs = [f"GEM/2026/B/{i}" for i in range(3)]
    calls = _mock_listing(ad, [[_mk(0, b_status=[3])], [], [_mk(2, b_status=[5])], httpx.Response(429)])
    result = ad.fetch_outcome()
    assert not result.ok
    assert calls == [
        (CANCELLED, 1, ""), (CANCELLED, 1, "GEM/2026/B/1"),
        (CANCELLED, 1, "GEM/2026/B/2"), (ONGOING, 1, "GEM/2026/B/1"),
    ]
    assert {t.identity.tender_number for t in result.tenders if t.status == "cancelled"} == {
        "GEM/2026/B/0", "GEM/2026/B/2",
    }
