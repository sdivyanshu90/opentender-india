import json
from datetime import datetime
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit

import pytest

from scrapers.adapters import world_bank as wb
from scrapers.core.dates import IST
from scrapers.core.registry import build_adapter, load_configs

NOW = datetime(2026, 12, 24, 11, 0, tzinfo=IST)


def notice(**kw):
    return dict(id="OP00400001", bid_description="Village roads", bid_reference_no="IN-WORKS-01",
                notice_type=wb.BID_TYPES[0], project_ctry_name="India", project_name="Kerala Roads",
                contact_organization="Road agency", noticedate="21-Dec-2026",
                submission_deadline_date="2026-12-24T00:00:00Z", submission_deadline_time="11:01") | kw


@pytest.fixture
def adapter(monkeypatch):
    cfg = next(cfg for cfg in load_configs() if cfg.id == "world_bank_india")
    a = build_adapter(cfg)
    monkeypatch.setattr(wb, "now_ist", lambda: NOW)
    yield a
    a.close()


def test_india_filter_and_end_to_end(adapter, monkeypatch):
    calls = []

    def get(url):
        params = parse_qs(urlsplit(url).query)
        calls.append(params)
        kind = params["notice_type"][0]
        records = [notice(id=f"OP0040000{len(calls)}", notice_type=kind)]
        return SimpleNamespace(status_code=200, text=json.dumps({"procnotices": records}))

    monkeypatch.setattr(adapter.http, "get", get)
    outcome = adapter.fetch_outcome()
    assert outcome.ok and len(outcome.tenders) == 2
    assert {q["notice_type"][0] for q in calls} == set(wb.BID_TYPES)
    assert all(q["project_ctry_name"] == ["India"] and "notice_text" not in q["fl"][0] for q in calls)
    tender, eoi = outcome.tenders
    assert tender.identity.reference_number == "IN-WORKS-01"
    assert tender.provenance.official_source_url.endswith("/OP00400001")
    assert tender.provenance.content_hash == tender.compute_content_hash()
    assert tender.dates.bid_submission_end == NOW.replace(minute=1)
    assert eoi.procurement.procurement_type == "eoi"
    assert tender.status == "active"


@pytest.mark.parametrize("changes", [
    {"submission_deadline_time": None},
    {"submission_deadline_time": "25:00"},
    {"submission_deadline_date": ""},
    {"noticedate": "25-Dec-2026"},
    {"project_ctry_name": "Nepal"},
    {"notice_type": "Contract Award"},
    {"notice_type": "General Procurement Notice"},
])
def test_unconfirmed_or_ineligible_never_active(changes):
    with pytest.raises(ValueError):
        wb._india_tender(wb.normalize_notice(notice(**changes)), "world_bank_india", NOW)


def test_closed_or_partial_results(adapter, monkeypatch):
    assert wb._india_tender(wb.normalize_notice(notice(submission_deadline_time="11:00")), "test", NOW) is None

    def read(kind, pages):
        if kind == wb.BID_TYPES[1]:
            raise ValueError("outside requested country")
        return {"A": wb.normalize_notice(notice()), "B": wb.normalize_notice(notice(id="OP2", submission_deadline_time=""))}

    monkeypatch.setattr(adapter, "_read", read)
    outcome = adapter.fetch_outcome()
    assert not outcome.ok and len(outcome.errors) == 2 and len(outcome.tenders) == 1
