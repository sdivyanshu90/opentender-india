"""GePNIC regressions from the December 2026 portal migration."""

from pathlib import Path
from types import SimpleNamespace

import pytest
from selectolax.lexbor import LexborHTMLParser

from scrapers.adapters.gepnic import GePNICAdapter, _rupees, _sample_detail
from scrapers.core.registry import SourceConfig

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "gepnic"


def adapter(**options) -> GePNICAdapter:
    return GePNICAdapter(SourceConfig.from_dict({
        "id": "test_nic",
        "family": "gepnic",
        "name": "Test portal",
        "base_url": "https://tenders.example.gov.in",
        "harvest": ["org_walk"],
        **options,
    }))


def test_public_epublish_detail(monkeypatch):
    a = adapter()
    html = (FIXTURES / "epublish_detail.html").read_text()
    monkeypatch.setattr(a._http, "get", lambda _: SimpleNamespace(status_code=200, text=html))
    tender = a._row_to_tender({"title": "Renovation", "closing_raw": "01-Jan-2001 10:00 AM"})
    t = a._fetch_detail(a.app_url, tender)
    assert t.identity.source_tender_id == "2026_SJVNL_860070_1"
    assert t.identity.reference_number == "2992"
    assert t.financial.estimated_value == 3538724
    assert t.financial.emd_amount == 70774
    assert t.financial.tender_fee == 3540
    assert t.dates.published_at.isoformat() == "2026-12-24T11:00:00+05:30"
    assert t.dates.bid_submission_end.isoformat() == "2026-12-30T13:00:00+05:30"
    assert t.dates.bid_opening_at.hour == 14
    assert t.work.period_of_work_days == 270 and t.work.bid_validity_days == 90
    assert "NJHPS Nathpa" in t.work.scope
    assert [c.title for c in t.corrigenda] == ["CorrigendumII (Date)"]
    assert [d.title for d in t.documents] == ["Tendernotice_1.pdf", "2992TenderDoc.pdf"]
    assert "session=" not in t.model_dump_json()
    assert t.provenance.content_hash == t.compute_content_hash()


def test_official_id_preserves_mixed_case():
    a = adapter()
    html = (FIXTURES / "org_tenders.html").read_text().replace("2026_ADAK_868218_2", "2026_UBoI_859798_1")
    row = a._parse_listing(html, None)[0]
    assert a._row_to_tender(row).identity.source_tender_id == "2026_UBoI_859798_1"
    assert row["reference_number"] == "ADAK/RE.CZ/173/2026"


def test_financial_amount_must_be_unconditional():
    assert _rupees("₹1,00,000/-", allow_zero=True) == 100000
    assert _rupees("₹ 1.3 crore", allow_zero=False) == 13000000
    assert _rupees("0.00", allow_zero=True) == 0
    assert _rupees("0.00", allow_zero=False) is None
    assert _rupees("₹100/kW, minimum ₹1 lakh per state", allow_zero=True) is None
    assert _rupees("1.5%", allow_zero=True) is None
    assert _rupees("Refer document", allow_zero=True) is None


def test_menu_alone_is_not_an_amendment():
    tree = LexborHTMLParser(
        '<a href="/app?page=FrontEndLatestActiveCorrigendums&amp;service=page">Corrigendum</a>'
        '<a href="https://another.example.com/">Corrigendum search</a>'
    )
    assert adapter()._parse_corrigenda_links(tree) == []


def test_unrelated_detail_never_fills_another_notice(monkeypatch):
    a = adapter()
    tender = a._row_to_tender({"title": "Different notice", "tender_id": "2026_SJVNL_860070_2"})
    html = (FIXTURES / "epublish_detail.html").read_text()
    monkeypatch.setattr(a._http, "get", lambda _: SimpleNamespace(status_code=200, text=html))
    assert a._fetch_detail(a.app_url, tender) is None
    assert tender.financial.estimated_value is None
    assert tender.identity.reference_number is None
    assert not tender.corrigenda


@pytest.mark.parametrize(
    ("status", "text", "captcha"),
    [(200, '<input name="captchaText">', True), (429, "Too many requests", False), (403, "Denied", False)],
)
def test_challenged_detail_stops_network_and_keeps_public_listing(monkeypatch, status, text, captcha):
    a = adapter()
    responses = [(200, (FIXTURES / f).read_text()) for f in ("org_list.html", "org_tenders.html")]
    responses.append((status, text))
    calls = []

    def get(url):
        calls.append(url)
        code, html = responses.pop(0)
        return SimpleNamespace(status_code=code, text=html)

    monkeypatch.setattr(a._http, "get", get)
    outcome = a.fetch_outcome()
    assert len(calls) == 3 and outcome.captcha_hit == captcha and not outcome.ok
    assert len(outcome.tenders) == 3
    assert all(not t.corrigenda for t in outcome.tenders)


def test_failure_limit_applies_only_to_details(monkeypatch):
    a = adapter()
    rows = [{"title": "Work", "tender_id": f"2026_AB_{i}_1", "detail_href": a.app_url} for i in range(10)]
    monkeypatch.setattr(a, "_listing_rows", lambda outcome: rows)
    calls = []

    def fail(url):
        calls.append(url)
        raise TimeoutError

    monkeypatch.setattr(a._http, "get", fail)
    outcome = a.fetch_outcome()
    assert len(calls) == 3 and outcome.degraded
    assert len(outcome.tenders) == 10


def test_rotation_spreads_budget_over_buyers_and_days():
    selected = [
        {i for i in range(37) if _sample_detail(i, total=37, budget=10, day=day)}
        for day in range(4)
    ]
    assert all(len(indices) == 10 for indices in selected)
    assert set.union(*selected) == set(range(37))
    assert not _sample_detail(0, total=37, budget=0, day=1)


@pytest.mark.parametrize(("html", "reason"), [
    ((FIXTURES / "2x_home.html").read_text(), "JavaScript application"),
    ((FIXTURES / "2x_login.html").read_text(), "login page"),
    ("<p>Your session in the client area has expired.</p>", "expired session"),
    ('<script>function redirectError(){window.location.replace("/app?page=CommonErrorPage")}</script>', "error page"),
    ("<title>Portal Under Maintenance</title>", "maintenance"),
    ("<h1>Unauthorised Access</h1>", "denied access"),
])
def test_http_200_migration_pages_are_not_healthy_or_retried(monkeypatch, html, reason):
    a = adapter(harvest=["org_walk", "home_widget"])
    calls = []

    def get(url):
        calls.append(url)
        return SimpleNamespace(status_code=200, text=html)

    monkeypatch.setattr(a._http, "get", get)
    outcome = a.fetch_outcome()
    assert not outcome.ok and reason in outcome.errors[0]
    assert not outcome.tenders and not outcome.captcha_hit and len(calls) == 1
    status = a.healthcheck()
    assert not status["ok"] and reason in status["error"]


def test_login_during_walk_keeps_prior_rows_and_stops(monkeypatch):
    a = adapter(max_detail_per_run=0)
    bodies = [(FIXTURES / name).read_text() for name in ("org_list.html", "org_tenders.html", "2x_login.html")]
    monkeypatch.setattr(a._http, "get", lambda _: SimpleNamespace(status_code=200, text=bodies.pop(0)))
    outcome = a.fetch_outcome()
    assert not outcome.ok and "login page" in outcome.errors[0]
    assert len(outcome.tenders) == 3
    assert any("visited 2/" in note for note in outcome.notes)


def test_organisation_redirect_to_public_widget_uses_current_page(monkeypatch):
    a = adapter(max_detail_per_run=0)
    bodies = [(FIXTURES / "home.html").read_text()]
    monkeypatch.setattr(a._http, "get", lambda _: SimpleNamespace(status_code=200, text=bodies.pop(0)))
    outcome = a.fetch_outcome()
    assert outcome.degraded and not outcome.errors and len(outcome.tenders) == 3
    assert "Latest Tenders widget" in outcome.notes[0]


def test_partial_organisation_walk_is_degraded(monkeypatch):
    a = adapter(max_detail_per_run=0)
    bodies = [(FIXTURES / "org_list.html").read_text(), "<html></html>"] + [
        (FIXTURES / "org_tenders.html").read_text()
    ] * 2
    monkeypatch.setattr(a._http, "get", lambda _: SimpleNamespace(status_code=200, text=bodies.pop(0)))
    outcome = a.fetch_outcome()
    assert outcome.degraded and not outcome.errors
    assert len(outcome.tenders) == 3
    assert "no rows" in outcome.notes[0]


def test_challenge_with_single_quotes_stops_before_any_other_harvest(monkeypatch):
    a = adapter(harvest=["org_walk", "latest_active"])
    bodies = ["<form><input type='text' name = 'captchaText'></form>"]
    monkeypatch.setattr(a._http, "get", lambda _: SimpleNamespace(status_code=200, text=bodies.pop(0)))
    outcome = a.fetch_outcome()
    assert outcome.captcha_hit and not outcome.errors and not outcome.tenders
