from __future__ import annotations

import gzip
import json

import pytest

from scrapers.adapters.world_bank import normalize_notice


def test_world_bank_preserves_award_evidence_and_excludes_other_bidders():
    row = {"id": "OP123", "bid_description": "Road extension", "notice_type": "Contract Award",
           "notice_text": """<div><u><b>Awarded Bidder(s):</b></u>
             <div><div class="col-sm-5"><b>Company A</b></div>
             <div>Signed Contract price<br>USD 9000</div></div>
             <u>Unsuccessful bidders:</u><div class="col-sm-5"><b>Company B</b></div></div>"""}
    doc = normalize_notice(row)
    assert doc["awards"] == [{"name": "Company A", "signed_price": "USD 9000"}]
    assert doc["deadline"] is None
    assert doc["url"].endswith("/OP123")


def test_client_api_and_publisher_isolation(tmp_path):
    pytest.importorskip("fastapi")
    from fastapi.testclient import TestClient
    from opentender_services.api import application, issue_key, revoke_keys

    index = tmp_path / "indexes"
    index.mkdir()
    rows = [{"id": "aba", "title": "Road repairs", "state": "Kerala", "source": "state_portal"}]
    (index / "search-docs.json.gz").write_bytes(gzip.compress(json.dumps(rows).encode()))
    details = tmp_path / "details"
    details.mkdir()
    (details / "ab.json.gz").write_bytes(gzip.compress(b'{"aba":{"fee":500}}'))
    chunks = index / "chunks"
    chunks.mkdir()
    (chunks / "aba.json.gz").write_bytes(gzip.compress(b'[{"doc":"Cable BOQ","page":7,"text":"supply submarine cables"}]'))
    api = TestClient(application(tmp_path))
    assert api.get("/tenders", params={"q": "road", "state": "kerala"}).json()["items"] == rows
    assert api.get("/tenders", params={"limit": 5000}).status_code == 422
    assert api.get("/tenders/missing").status_code == 404
    assert api.get("/tenders/aba").json()["fee"] == 500

    hits = api.get("/evidence", params={"q": "submarine cables"}).json()
    assert len(hits) == 1 and hits[0]["tender_id"] == "aba" and hits[0]["page"] == 7

    notice = {"title": "Supply cables", "reference": "RFQ-1", "url": "https://example.org/t",
              "deadline": "2099-12-01T10:00:00+05:30"}
    assert api.put("/private-notices", json=notice).status_code == 401
    a = {"Authorization": f"Bearer {issue_key(tmp_path, 'Buyer A')}"}
    b = {"Authorization": f"Bearer {issue_key(tmp_path, 'Buyer B')}"}
    assert api.put("/private-notices", json=notice, headers=a).status_code == 200
    assert api.put("/private-notices", json=notice | {"title": "Supply 30 cables"}, headers=a).status_code == 200
    private = api.get("/private-notices", params={"q": "cables"}).json()
    assert len(private) == 1 and private[0]["publisher"] == "Buyer A" and private[0]["title"] == "Supply 30 cables"
    path = f"/private-notices/{private[0]['id']}"
    assert api.delete(path, headers=b).status_code == 404
    assert api.delete(path, headers=a).status_code == 204
    assert api.get("/private-notices").json() == []
    assert revoke_keys(tmp_path, "Buyer A") == 1
    assert api.put("/private-notices", json=notice, headers=a).status_code == 401


def test_search_alerts_retry_only_undelivered_subscriptions(tmp_path):
    from datetime import datetime, timezone

    from opentender_services.alerts import dispatch

    rows = [{"id": str(i), "title": title, "first_seen_at": "2026-11-30T12:30:00+05:30", "status": "active"}
            for i, title in enumerate(["Cable supply", "Cable scrap"])]
    index = tmp_path / "indexes"
    index.mkdir()
    (index / "search-docs.json.gz").write_bytes(gzip.compress(json.dumps(rows).encode()))
    config = tmp_path / "subscriptions.json"
    config.write_text(json.dumps([{"name": "Cables", "recipient": user, "query": "cable", "exclude": ["scrap"]}
                                  for user in ["a@example.org", "b@example.org"]]))
    now = datetime(2026, 12, 1, tzinfo=timezone.utc)
    assert dispatch(tmp_path, config, now=now) == (2, 2)
    delivered = []

    def mail(msg):
        if str(msg["To"]) == "b@example.org":
            raise OSError("SMTP unavailable")
        delivered.append(str(msg["To"]))

    with pytest.raises(OSError, match="SMTP unavailable"):
        dispatch(tmp_path, config, now=now, send=True, delivery=mail)
    assert delivered == ["a@example.org"]
    assert dispatch(tmp_path, config, now=now, send=True, delivery=lambda msg: delivered.append(str(msg["To"]))) == (1, 1)
    assert delivered == ["a@example.org", "b@example.org"]
    assert dispatch(tmp_path, config, now=now) == (0, 0)


def test_indian_awards_resume_backfill_and_keep_previous_snapshot_on_failure(tmp_path, monkeypatch):
    from scrapers.adapters import world_bank

    path = tmp_path / "data" / "india-awards.json"
    calls = []

    def fetch(client, pages, start=0, **filters):
        assert filters == {"project_ctry_name": "India", "notice_type": "Contract Award"}
        calls.append(start)
        return {f"OP{start}": {"id": f"OP{start}"}}, start + pages

    monkeypatch.setattr(world_bank, "_fetch_pages", fetch)
    assert world_bank.write_indian_awards(path, pages=2) == 1
    assert world_bank.write_indian_awards(path, pages=2) == 2
    assert world_bank.write_indian_awards(path, pages=2) == 3
    assert calls == [0, 0, 2, 0, 3]
    old = path.read_bytes()
    monkeypatch.setattr(world_bank, "_fetch_pages", lambda *a, **kw: ({}, 0))
    with pytest.raises(ValueError):
        world_bank.write_indian_awards(path, pages=2)
    assert path.read_bytes() == old


def test_award_search_joins_bidder_and_role_on_same_entry(tmp_path):
    from opentender_services.catalog import Catalog

    (tmp_path / "indexes").mkdir()
    (tmp_path / "indexes/search-docs.json.gz").write_bytes(gzip.compress(b"[]"))
    with pytest.raises(FileNotFoundError):
        Catalog(tmp_path).awards()
    (tmp_path / "public").mkdir()
    row = {"id": "OP1", "title": "Bridge works", "bidders": [{"name": "Company A", "role": "Awarded"},
                                                            {"name": "Company B", "role": "Rejected"}]}
    (tmp_path / "public/india-awards.json").write_text(json.dumps({"notices": [row]}))
    catalog = Catalog(tmp_path)
    assert catalog.awards("bridge", "company b", "rejected")["items"] == [row]
    assert catalog.awards("bridge", "company b", "awarded")["total"] == 0
