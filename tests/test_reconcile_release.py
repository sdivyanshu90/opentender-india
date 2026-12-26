"""Public search release tests use fictional records with the same relationships as the reviewed cases."""
import gzip
import json
from datetime import datetime, timedelta

import pytest

import cli
from scrapers.core.dates import IST
from scrapers.core.models import CanonicalTender
from scrapers.core.reconcile import gem_number, read_buyers, recent_mirrors, reconcile, update_buyers
from scrapers.core.store import TenderStore

NOW = datetime.now(IST).replace(microsecond=0, second=0)
CLOSE = NOW + timedelta(days=4)
GEM = "GEM/2026/B/1123456"
NEW = "GEM/2026/B/2123456"
CPPP = "2026_SECI_111111_1"


def row(number=CPPP, ref=GEM, source="cppp_epublish", **kw):
    return dict(id=CanonicalTender.make_canonical_id(source, number or "hash:test"),
                tender_number=number, ref=ref, source=source, authority="Buyer", title="Lighting",
                url="https://example.org", documents=[], changes=[], corrigenda=[], status="active",
                closing_at=CLOSE.isoformat(), published_at=NOW.isoformat(),
                first_seen_at=NOW.isoformat(), last_seen_at=NOW.isoformat()) | kw


def evidence(ref=GEM, **kw):
    return dict(title="Lighting", authority="Buyer", gem_number=ref, reference=ref, url="https://example.org/1",
                aliases=["SECI000007"], online_at=CLOSE.isoformat(), published_at=NOW.isoformat(),
                observed_at=NOW.isoformat()) | kw


def test_replacement_does_not_inherit_old_finances_or_documents(tmp_path):
    update_buyers(tmp_path, {CPPP: evidence(NEW)})
    update_buyers(tmp_path, {CPPP: evidence(NEW, observed_at=(NOW + timedelta(days=1)).isoformat())})
    with pytest.raises(ValueError):
        update_buyers(tmp_path, {})
    old = row(emd=120000, documents=[{"title": "Original", "source_url": "https://example.org/old"}])
    cancelled = row(GEM, None, "gem_bids", status="cancelled")
    rows = reconcile([old, cancelled], read_buyers(tmp_path), NOW)
    assert len(rows) == 2
    old, new = rows
    assert old["status"] == "cancelled" and old["replaced_by"] == NEW
    assert cancelled["id"] in old["previous_ids"]
    assert new["replaces"] == GEM and new["tender_number"] == NEW
    assert new["status"] == "active" and new["documents"] == [] and new["emd"] is None
    assert new["first_seen_at"] == old["latest_change_at"] == NOW.isoformat()
    assert CPPP in new["aliases"] and "SECI000007" in new["aliases"]


def test_reissue_without_direct_status_is_not_labelled_cancelled():
    replacement = row(NEW, None, "gem_bids")
    rows = reconcile([row(), replacement], {CPPP: evidence(NEW)}, NOW)
    assert len(rows) == 2 and rows[0]["status"] == "retendered"
    assert rows[1]["id"] == replacement["id"] and rows[1]["replaces"] == GEM
    assert rows[1]["status"] == "active"


def test_preserve_distinct_lots_and_parent_bid():
    auction = row("GEM/2026/R/4444", GEM, "gem_bids", status="cancelled")
    records = reconcile([row(), auction], {}, NOW)
    assert records[0]["status"] == "active" and len(records) == 2
    assert gem_number(GEM + " and " + NEW) is None
    assert gem_number(f"{GEM} dated yesterday") == GEM
    first = row("lot_1", source="gepnic_state")
    second = row("lot_2", source="gepnic_state")
    provisional = row(None, source="gepnic_state")
    assert len(reconcile([first, second, provisional], {}, NOW)) == 3
    assert len(reconcile([first, second], {}, NOW)) == 2
    [combined] = reconcile([first, provisional], {}, NOW)
    assert combined["id"] == first["id"] and combined["previous_ids"] == [provisional["id"]]


def test_buyer_evidence_is_typed_and_supported_without_the_mirror():
    notice = evidence(emd=0, emd_status="exempt", quantity=55, performance_security_pct=3,
                      pre_bid_meeting_at=NOW.isoformat(), corrigenda=[{"source_ref": "meeting"}])
    [direct] = reconcile([], {CPPP: notice}, NOW)
    assert direct["id"] == row()["id"] and direct["tender_number"] == CPPP
    assert direct["emd"] is None and direct["emd_status"] == "exempt"
    assert direct["quantity"] == 55 and direct["performance_security_pct"] == 3
    assert direct["pre_bid_meeting_at"] == NOW.isoformat() and direct["corrigenda_count"] == 1
    [dual] = reconcile([row(emd=10000)], {CPPP: evidence(emd_status="conditional", offline_at=CLOSE.isoformat(),
                       online_at=(CLOSE - timedelta(days=2)).isoformat())}, NOW)
    assert dual["emd"] is None and dual["offline_at"] > dual["closing_at"] and dual["change_count"] == 1


def test_release_parts_attachments_revision_and_retention(tmp_path, monkeypatch):
    monkeypatch.setattr(cli, "DATA_DIR", tmp_path)
    monkeypatch.setattr(cli, "STATUS_DIR", tmp_path / "status")
    store = TenderStore(tmp_path)
    for i, status in enumerate(["active", "cancelled"]):
        tender = CanonicalTender(
            canonical_id=f"{i:024x}", status=status,
            identity={"source": "cppp_epublish", "source_tender_id": f"{CPPP}{i}",
                      "source_portal": "https://example.org", "reference_number": GEM},
            procurement={"title": "Cable works"}, dates={"bid_submission_end": CLOSE},
            documents=[{"title": "BOQ.xlsx", "source_url": "https://example.org/items"}],
            corrigenda=[{"source_ref": "menu", "source_url": "https://example.org/?page=FrontEndLatestActiveCorrigendums"}],
            provenance={"official_source_url": "https://example.org", "scraped_at": NOW,
                        "first_seen_at": NOW, "last_seen_at": NOW, "parser_version": "test", "content_hash": "x"},
        )
        store.upsert(tender)
        tender.dates.bid_submission_end = CLOSE + timedelta(days=1)
        tender.dates.bid_opening_at = CLOSE + timedelta(days=2)
        store.upsert(tender)
    assert len(recent_mirrors(store)) == 2
    pages = tmp_path / "extracted-text"
    pages.mkdir()
    (pages / f"{0:024x}.json.gz").write_bytes(gzip.compress(b'[{"doc":"BOQ.xlsx","text":"copper glands"}]'))
    cli._write_search_docs(store, retention_days=30, max_drop=0.5, force=False)
    index = tmp_path / "indexes"
    manifest = json.loads((index / "manifest.json").read_text())
    active, history = (json.loads(gzip.decompress((index / manifest["parts"][k]["file"]).read_bytes()))
                       for k in ("active", "history"))
    assert active + history == json.loads(gzip.decompress((index / "search-docs.json.gz").read_bytes()))
    assert history[0]["status"] == "cancelled" and len(active) == len(history) == 1
    assert "copper glands" in active[0]["boq_text"]
    assert active[0]["change_count"] == 1 and active[0]["corrigenda_count"] == 0
    assert active[0]["latest_change_at"] and active[0]["document_count"] == 1
    assert (tmp_path / "feeds/changes.xml").exists()


def test_buyer_refresh_preserves_evidence_across_outages_and_keeps_health(tmp_path, monkeypatch):
    from typer.testing import CliRunner

    from scrapers.adapters import irel, seci

    monkeypatch.setattr(cli, "DATA_DIR", tmp_path)
    monkeypatch.setattr(cli, "STATUS_DIR", tmp_path / "status")
    update_buyers(tmp_path, {CPPP: evidence()})

    def fail(candidates, limit):
        raise ValueError("unavailable")

    monkeypatch.setattr(seci, "fetch_seci", fail)
    monkeypatch.setattr(irel, "fetch_irel", lambda candidates, limit: {"IREL1": evidence(value=11000)})
    runner = CliRunner()
    result = runner.invoke(cli.app, ["refresh-buyers"])
    assert result.exit_code == 0, result.output
    assert set(read_buyers(tmp_path)) == {CPPP, "IREL1"}
    health = json.loads((tmp_path / "public/status-sources.json").read_text())["sources"]
    assert health["seci"]["status"] == "TEMPORARILY_BROKEN"
    assert health["irel"]["status"] == "ACTIVE" and health["irel"]["portal_url"] == irel.LISTING
    monkeypatch.setattr(irel, "fetch_irel", fail)
    result = runner.invoke(cli.app, ["refresh-buyers"])
    assert result.exit_code == 3, result.output
    assert read_buyers(tmp_path)["IREL1"]["value"] == 11000


def test_buyer_timestamps_and_stale_replacement():
    [current] = reconcile([row()], {CPPP: evidence(NEW, observed_at=(NOW - timedelta(days=1)).isoformat())}, NOW)
    assert current["status"] == "active" and "replaced_by" not in current
    [current] = reconcile([row()], {CPPP: evidence(published_at="2026-03-15")}, NOW)
    assert current["buyer_published_at"] == "2026-03-15" and current["published_at"] == NOW.isoformat()


def test_atom_feed_distinguishes_modifications_from_rechecks():
    changed = (NOW + timedelta(hours=2)).isoformat()
    doc = row(latest_change_at=changed, last_seen_at=(NOW + timedelta(days=1)).isoformat())
    feed = cli._atom_feed("Changed", "changes", [doc]).decode()
    assert feed.count(f"<updated>{changed}</updated>") == 2
    assert doc["last_seen_at"] not in feed


def test_buyer_history_is_stable_across_rechecks(tmp_path):
    original = evidence(emd=10000, emd_status="fixed")
    changed = (NOW + timedelta(hours=1)).isoformat()
    corrected = evidence(emd=20000, emd_status="fixed", observed_at=changed,
                         online_at=(CLOSE + timedelta(days=1)).isoformat())
    update_buyers(tmp_path, {CPPP: original})
    update_buyers(tmp_path, {CPPP: corrected})
    update_buyers(tmp_path, {CPPP: dict(corrected, observed_at=(NOW + timedelta(hours=2)).isoformat())})
    [current] = reconcile([row()], read_buyers(tmp_path), NOW)
    assert current["change_count"] == 1 and current["latest_change_at"] == changed
    assert {event["field"] for event in current["changes"]} == {"online_at", "emd"}
    assert current["emd"] == 20000


def test_digest_excludes_old_numbers_and_uses_ist(tmp_path, monkeypatch):
    monkeypatch.setattr(cli, "STATUS_DIR", tmp_path)
    records = reconcile([row(title="Withdrawn")], {CPPP: evidence(NEW, title="Replacement")}, NOW)
    cli._write_digest(records, NOW)
    body = (tmp_path / "feeds/daily-digest.md").read_text()
    assert "Withdrawn" not in body and "Replacement" in body
    assert "Closing Soon (7 days) (1)" in body
    assert CLOSE.strftime("%d %b %H:%M IST") in body


@pytest.mark.parametrize("a,b", [("cppp_state", "gepnic_kerala"), ("gepnic_gsl", "gepnic_bel")])
def test_known_portal_mirrors_keep_links_and_lots(a, b):
    number = "2026_PWD_5555_7"
    direct = row(number, "PWD-22", b, state="Kerala")
    mirror = row(number, "PWD-22", a, state="Kerala", emd=1200)
    lot = row("2026_PWD_5555_8", "PWD-22", b, state="Kerala")
    result = reconcile([mirror, direct, lot], {}, NOW)
    assert result == [direct, lot]
    assert direct["mirror_source"] == a and direct["previous_ids"] == [mirror["id"]]
    assert direct["emd"] == 1200
    unrelated = row(number, "PWD-22", a, state="Kerala", title="Different work")
    assert len(reconcile([unrelated, direct], {}, NOW)) == 2


def test_isro_uses_exact_centre_reference_and_submission_deadline():
    code = "SA202600122201"
    portal = row(code, None, "isro_tenders", url="https://eproc.isro.gov.in/notice")
    published = row(ref="SAC/APUR/SA2026001222 01", authority="Indian Space Research Organisation",
                    status="closed", closing_at=(NOW - timedelta(days=1)).isoformat())
    result = reconcile([portal, published], {}, NOW)
    assert result == [published]
    assert published["aliases"] == [code] and published["previous_ids"] == [portal["id"]]
    assert published["buyer_source"] == "isro_tenders" and published["submission_url"] == portal["url"]
    assert published["status"] == "active" and published["closing_at"] == CLOSE.isoformat()
    assert published["change_count"] == 1


def test_isro_ambiguous_mirrors_and_similar_numeric_refs_stay_separate():
    code = "SH202600111101"
    direct = row(code, None, "isro_tenders")
    wrong = row(ref="URSC/PURCHASE/RO/2026001111", authority="Indian Space Research Organisation")
    assert len(reconcile([wrong, direct], {}, NOW)) == 2
    first = row(ref="SDSC SHAR/ROPURCHASE/RO/2026001111", authority="Satish Dhawan Space Centre (SHAR)")
    second = row("2026_ISRO_5555_2", code, authority="ISRO")
    assert len(reconcile([direct, first, second], {}, NOW)) == 3
    assert len(reconcile([direct, first], {}, NOW)) == 1


def test_isro_late_mirror_recheck_does_not_hide_extension_or_buyer_title():
    code = "LE202600062301"
    buyer = row(code, None, "isro_tenders", title="Germanium substrates")
    title = "LEOS/LEOS/" + code
    published = row(None, title, authority="ISRO", title=title, status="closed",
                    last_seen_at=(NOW + timedelta(hours=2)).isoformat(), closing_at=(NOW - timedelta(days=4)).isoformat())
    result = reconcile([buyer, published], {}, NOW)
    assert len(result) == 1 and published["closing_at"] == CLOSE.isoformat()
    assert published["title"] == buyer["title"] and published["tender_number"] == code


def test_sail_and_gem_ids_link_cancelled_bid_without_losing_attachments():
    sail = row("SAIL-100", GEM, "sail_tenders", documents=[{"source_url": "https://example.org", "title": "BOQ.xls"}])
    publication = row(documents=[{"source_url": "https://example.org", "title": "NIT.pdf"}])
    cancelled = row(GEM, None, "gem_bids", status="cancelled")
    result = reconcile([sail, publication, cancelled], {}, NOW)
    assert result == [publication] and publication["status"] == "cancelled"
    assert publication["buyer_source"] == "sail_tenders" and "SAIL-100" in publication["aliases"]
    assert {d["title"] for d in publication["documents"]} == {"BOQ.xls", "NIT.pdf"}
    assert set(publication["previous_ids"]) == {cancelled["id"], sail["id"]}


def test_epublishing_consolidation_requires_a_proven_listing_id_and_unique_lot():
    from scrapers.core.models import canonical_id_for, gepnic_provisional_id

    key = canonical_id_for("cppp_epublish", gepnic_provisional_id("Lighting", "BRANCH/77"))
    tentative = row(None, "BRANCH/77", id=key)
    direct = row(CPPP, "BRANCH/77", value=1800)
    assert len(reconcile([direct, row(None, "BRANCH/77")], {}, NOW)) == 2
    assert len(reconcile([direct, tentative, row("2026_SECI_111111_2", "BRANCH/77")], {}, NOW)) == 3
    assert len(reconcile([direct, {**tentative, "value": 1200}], {}, NOW)) == 2
    assert reconcile([direct, tentative], {}, NOW) == [direct]
    assert direct["previous_ids"] == [key] and direct["value"] == 1800
