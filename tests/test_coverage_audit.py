import gzip
import json
import runpy
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/audit-coverage.py"


@pytest.fixture
def release(tmp_path, monkeypatch):
    row = {
        "source": "a",
        "tender_number": "A/01",
        "status": "active",
        "emd": 0,
        "published_at": "2026-01-01T10:00+05:30",
        "first_seen_at": "2026-01-01T06:30Z",
        "closing_at": "2026-01-02T10:00+05:30",
    }
    rows = [
        row,
        {**row, "tender_number": "dup", "first_seen_at": "2026-01-01T04:00Z"},
        {"source": "a", "tender_number": "dup", "status": "closed"},
        {**row, "source": "b", "status": "closed"},
    ]
    health = {
        "generated_at": "2026-01-02T04:30Z",
        "sources": {"a": {"status": "ACTIVE", "last_success": "2026-01-02T03:30Z"}, "c": {"status": "DEGRADED"}},
    }
    index = tmp_path / "search-docs.json.gz"
    index.write_bytes(gzip.compress(json.dumps(rows).encode()))
    snapshot = tmp_path / "status-sources.json"
    snapshot.write_text(json.dumps(health))
    monkeypatch.setattr(sys, "argv", [str(SCRIPT), "--index", str(index), "--health", str(snapshot)])
    return tmp_path / "official.csv"


def test_offline_snapshot_is_repeatable_and_keeps_empty_sources(release, capsys):
    runpy.run_path(str(SCRIPT), run_name="__main__")
    output = capsys.readouterr().out
    runpy.run_path(str(SCRIPT), run_name="__main__")
    assert capsys.readouterr().out == output
    report = json.loads(output)
    assert report["reference_sha256"] is None
    assert report["totals"]["rows"] == 4
    sources = report["sources"]
    assert "reference" not in sources["a"]
    assert sources["a"]["last_success_age_hours"] == 1
    assert sources["b"]["health"] is None
    assert sources["c"]["rows"] == 0 and sources["c"]["last_success_age_hours"] is None
    active = sources["a"]["by_status"]["active"]
    assert active["rows"] == active["deadline_elapsed"] == active["fields_present"]["emd"] == 2
    assert active["fields_present"]["value"] == 0
    assert active["discovery_lag_hours"] == {"median": 2, "p95": 2, "measured": 1, "excluded_negative": 1}


def test_reference_compares_unique_source_ids_and_exact_instants(release, capsys):
    release.write_text(
        "source,tender_number,status,closing_at\n"
        "a,A/01,active,2026-01-02T04:30Z\n"
        "a,dup,active,2026-01-02T04:30Z\n"
        "b,A/01,active,2026-01-02T04:30:01Z\n"
        "d,A/01,active,2026-01-02T04:30Z\n"
    )
    sys.argv.extend(["--reference", str(release), "--as-of", "2026-01-02T04:00Z"])
    runpy.run_path(str(SCRIPT), run_name="__main__")
    sources = json.loads(capsys.readouterr().out)["sources"]
    assert sources["a"]["deadline_elapsed"] == 0
    assert sources["a"]["reference"] == {
        "checked": 2,
        "found": 1,
        "missing": 0,
        "ambiguous": 1,
        "status_agree": 1,
        "closing_at_agree": 1,
        "failures": {"dup": ["ambiguous"]},
    }
    assert sources["b"]["reference"]["failures"] == {"A/01": ["status", "closing_at"]}
    assert sources["d"]["reference"]["missing"] == 1


@pytest.mark.parametrize("timestamps", [["2026-01-01T00:00"], ["2026-01-01T00:00Z"] * 2])
def test_reference_rejects_naive_timestamps_and_duplicate_ids(release, timestamps):
    release.write_text("source,tender_number,status,closing_at\n" + "".join(f"a,A/01,active,{t}\n" for t in timestamps))
    sys.argv.extend(["--reference", str(release)])
    with pytest.raises(SystemExit) as error:
        runpy.run_path(str(SCRIPT), run_name="__main__")
    assert error.value.code == 2


def test_region_report_splits_inferred_and_direct_and_excludes_elapsed():
    api = runpy.run_path(str(SCRIPT))
    health = {"generated_at": "2026-01-03T10:00Z", "sources": {
        "gepnic_kerala": {"status": "ACTIVE", "last_success": "2026-01-03T09:00Z", "discovered_last_run": 3},
        "gepnic_up": {"status": "ACTIVE", "last_success": "2026-01-01T09:00Z"},
    }}
    one = {"state": "Kerala", "source": "gepnic_kerala", "status": "active"}
    rows = [one, {**one, "state_inferred": True, "source": "cppp_epublish"},
            {**one, "closing_at": "2026-01-03T15:30+05:30"}, {**one, "status": "cancelled"},
            {**one, "state": None}, {**one, "offline_at": "2025-12-01T00:00Z"}]
    report = api["audit"](json.dumps(rows).encode(), json.dumps(health).encode(), None, None)["national"]
    assert len(report["regions"]) == 36 and report["regions_with_recent_state_import"] == 1
    assert report["active"] == 3 and report["active_unassigned"] == 1
    assert report["regions_with_active"] == 1 and "Gujarat" in report["regions_without_state_feed"]
    assert report["regions"]["Kerala"] == {
        "active": 2, "direct": 1, "inferred": 1, "recent_success": True, "source": "gepnic_kerala",
    }


def test_day_precision_excluded_from_exact_lag_and_active_on_closing_day():
    api = runpy.run_path(str(SCRIPT))
    health = {"generated_at": "2026-01-03T00:00+05:30", "sources": {}}
    rows = [{"source": "sample_civil", "status": "active", "closing_at": "2026-01-03",
             "published_at": "2026-01-01", "first_seen_at": "2026-01-01T22:30Z"}]
    report = api["audit"](json.dumps(rows).encode(), json.dumps(health).encode(), None, None)
    assert report["national"]["active"] == 0
    assert report["totals"]["discovery_lag_hours"]["measured"] == 0


def test_common_cutoff_accounts_for_merged_ids_and_expiry():
    api = runpy.run_path(str(SCRIPT))
    def row(key, **extra):
        return {"source": "official", "id": key, "status": "active", **extra}

    before = [row("a"), row("alias"), row("closed", status="closed"), row("withdrawn"),
              row("missing"), row("expired", closing_at="2026-01-01T04:30Z")]
    after = [row("a", previous_ids=["alias"]), row("closed"), row("withdrawn", status="cancelled"), row("new")]
    cutoff = api["instant"]("2026-01-01T10:00+05:30")
    delta = api["compare_releases"](json.dumps(before).encode(), after, cutoff)
    assert delta["net_active"] == -1 and delta["previous_active"] == 4 and delta["current_active"] == 3
    assert delta["new_active_by_source"] == {"official": 1}
    assert delta["previously_inactive"] == delta["no_longer_active"] == 1
    assert delta["active_duplicates_merged"] == delta["previous_active_missing"] == 1
    with pytest.raises(ValueError, match="maps to more"):
        api["compare_releases"](json.dumps(before).encode(), [*after, row("alias")], cutoff)
