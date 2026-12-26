import gzip
import json
import sqlite3
from contextlib import closing
from datetime import datetime, timedelta, timezone

import pytest
from opentender_services.alerts import dispatch
from opentender_services.catalog import Catalog

NOW = datetime(2026, 12, 26, 6, tzinfo=timezone.utc)
BASE = {"id": "early", "source": "cppp_epublish", "title": "Power systems", "state": "Goa",
        "status": "active", "closing_at": "2027-01-05T13:00:00+05:30", "first_seen_at": NOW.isoformat(),
        "url": "https://example.org/1", "aliases": ["GEM/2026/B/123", "Gov-A"],
        "document_text": "Cable insulation", "boq_text": "Aluminium conductors", "emd": 0}


def publish(path, rows):
    index = path / "indexes"
    index.mkdir(exist_ok=True)
    (index / "search-docs.json.gz").write_bytes(gzip.compress(json.dumps(rows).encode()))


def subscriptions(path, **options):
    config = path / "private.json"
    config.write_text(json.dumps([{"name": "Cables", "recipient": "example@example.org", "query": "cable",
                                   "source": "gem_bids", **options}]))
    return config


def test_catalog_search_mirror_references_and_previous_evidence(tmp_path):
    publish(tmp_path, [dict(BASE, id="current", previous_ids=["early"]),
                       dict(BASE, id="alt", aliases=[], title="Utilities GEM-2026-RA-9876"),
                       dict(BASE, id="other", aliases=[], title="Gem stones")])
    chunks = tmp_path / "indexes/chunks"
    chunks.mkdir()
    (chunks / "early.json.gz").write_bytes(gzip.compress(b'[{"doc":"BOQ","page":1,"text":"Poles"}]'))
    catalog = Catalog(tmp_path)
    assert catalog.tender("early")["id"] == "current"
    assert catalog.tender("Gov-A") is None
    assert catalog.search("early")["total"] == 1
    assert catalog.search("Gov-A aluminium cable", "GOA", "gem_bids")["total"] == 1
    assert catalog.search("", "goa", "gem_bids")["total"] == 2
    assert catalog.search("GEM/2026/B/12")["total"] == 0
    assert catalog.search("GEM/2026/RA/9876")["items"][0]["id"] == "alt"
    with closing(catalog.index_evidence()) as conn:
        assert catalog.search_evidence(conn, "poles")[0]["tender_id"] == "current"


def test_changes_use_last_delivered_values_and_retry_without_advancing_preview(tmp_path):
    publish(tmp_path, [BASE])
    cfg = subscriptions(tmp_path, changes=True)
    inbox = []
    assert dispatch(tmp_path, cfg, now=NOW, delivery=inbox.append, send=True) == (1, 1)
    later = NOW + timedelta(days=9)
    amended = dict(BASE, closing_at="2027-01-15T13:00:00+05:30", emd=3200, change_count=1,
                   latest_change_at=later.isoformat())
    publish(tmp_path, [amended])
    assert dispatch(tmp_path, cfg, now=later, delivery=inbox.append) == (1, 1)
    assert len(inbox) == 1

    def fail(_message):
        raise ConnectionError("Offline")

    with pytest.raises(ConnectionError):
        dispatch(tmp_path, cfg, now=later, delivery=fail, send=True)
    assert dispatch(tmp_path, cfg, now=later, delivery=inbox.append, send=True) == (1, 1)
    text = inbox[-1].get_content()
    assert "EMD (INR) · 0 → 3200" in text
    assert f"Deadline · {BASE['closing_at']} → {amended['closing_at']}" in text
    assert dispatch(tmp_path, cfg, now=later, delivery=inbox.append, send=True) == (0, 0)
    # A new observation with no substantive changes is silent.
    publish(tmp_path, [dict(amended, last_seen_at=later.isoformat())])
    assert dispatch(tmp_path, cfg, now=later, send=True, delivery=inbox.append) == (0, 0)
    # Distinct later amendment at the same capped change count.
    publish(tmp_path, [dict(amended, latest_change_at=(later + timedelta(minutes=5)).isoformat())])
    assert dispatch(tmp_path, cfg, now=later + timedelta(minutes=10), send=True, delivery=inbox.append) == (1, 1)
    publish(tmp_path, [])
    assert dispatch(tmp_path, cfg, now=later, send=True, delivery=inbox.append) == (0, 0)
    # Cancellation no longer matches the query or source. It still updates the delivered bid.
    publish(tmp_path, [dict(amended, status="cancelled", aliases=[], document_text="", replaced_by="GEM/2026/B/234")])
    assert dispatch(tmp_path, cfg, now=later, send=True, delivery=inbox.append) == (1, 1)
    assert "active → cancelled" in inbox[-1].get_content()
    assert "GEM/2026/B/234" in inbox[-1].get_content()


@pytest.mark.parametrize("changes", [False, True])
def test_reconciled_id_does_not_duplicate_delivery(tmp_path, changes):
    publish(tmp_path, [BASE])
    cfg = subscriptions(tmp_path, **({"changes": True} if changes else {}))
    inbox = []
    assert dispatch(tmp_path, cfg, now=NOW, delivery=inbox.append, send=True) == (1, 1)
    publish(tmp_path, [dict(BASE, id="resolved", previous_ids=["early"])])
    assert dispatch(tmp_path, cfg, now=NOW, delivery=inbox.append, send=True) == (0, 0)
    publish(tmp_path, [dict(BASE, id="resolved")])
    assert dispatch(tmp_path, cfg, now=NOW, delivery=inbox.append, send=True) == (0, 0)
    publish(tmp_path, [dict(BASE, id="resolved", status="retendered", replaced_by="GEM/2026/B/456")])
    result = dispatch(tmp_path, cfg, now=NOW, delivery=inbox.append, send=True)
    assert result == ((1, 1) if changes else (0, 0))


def test_legacy_delivery_snapshot_migration_without_false_alerts(tmp_path):
    publish(tmp_path, [BASE])
    cfg = subscriptions(tmp_path, changes=True)
    inbox = []
    assert dispatch(tmp_path, cfg, now=NOW, send=True, delivery=inbox.append) == (1, 1)
    with closing(sqlite3.connect(tmp_path / "alert-delivery.sqlite3")) as db, db:
        db.execute("ALTER TABLE delivered RENAME TO fresh")
        db.execute("CREATE TABLE delivered (subscription TEXT, tender_id TEXT, PRIMARY KEY(subscription,tender_id))")
        db.execute("INSERT INTO delivered SELECT subscription, tender_id FROM fresh")
        db.execute("DROP TABLE fresh")
    assert dispatch(tmp_path, cfg, now=NOW, send=True, delivery=inbox.append) == (0, 0)
    publish(tmp_path, [dict(BASE, corrigenda_count=1)])
    assert dispatch(tmp_path, cfg, now=NOW, send=True, delivery=inbox.append) == (1, 1)
    assert "Corrigenda · 0 → 1" in inbox[-1].get_content()
    assert dispatch(tmp_path, cfg, now=NOW, send=True, delivery=inbox.append) == (0, 0)
