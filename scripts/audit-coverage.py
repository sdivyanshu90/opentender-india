"""Audit a public release offline. Write a deterministic JSON report to stdout.

Each stratum's row count is the denominator for field completeness. Lag measures
publication to first discovery. The optional CSV must contain one official record
per source and tender number, with a timezone-aware ISO 8601 closing_at.
"""

import argparse
import csv
import gzip
import hashlib
import io
import json
import math
import os
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from statistics import median

ROOT = Path(os.environ.get("OPEN_TENDER_ROOT", Path(__file__).resolve().parents[1]))
FIELDS = (
    "tender_number",
    "authority",
    "state",
    "category",
    "value",
    "emd",
    "fee",
    "published_at",
    "first_seen_at",
    "last_seen_at",
    "closing_at",
    "opening_at",
    "pre_bid_meeting_at",
    "url",
)
REFERENCE_FIELDS = ("source", "tender_number", "status", "closing_at")
ReferenceSample = dict[str, tuple[str, datetime]]


def instant(value: str) -> datetime:
    if not isinstance(value, str):
        raise ValueError(f"expected an ISO 8601 timestamp, got {value!r}")
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        raise ValueError(f"timestamp needs an explicit UTC offset: {value!r}")
    return dt.astimezone(timezone.utc)


def hours(end: datetime, start: datetime) -> float:
    return (end - start).total_seconds() / 3600


def summarize(rows: list[dict], cutoff: datetime) -> dict:
    lags = []
    negative = elapsed = 0
    for row in rows:
        if row.get("closing_at") and row["closing_at"] <= cutoff:
            elapsed += 1
        if row.get("first_seen_at") and row.get("published_at") and not row.get("publication_day_only"):
            lag = hours(row["first_seen_at"], row["published_at"])
            if lag < 0:
                negative += 1
            else:
                lags.append(lag)
    lags.sort()
    return {
        "rows": len(rows),
        "deadline_elapsed": elapsed,
        "fields_present": {field: sum(row.get(field) not in (None, "") for row in rows) for field in FIELDS},
        "discovery_lag_hours": {
            "measured": len(lags),
            "excluded_negative": negative,
            "median": round(median(lags), 3) if lags else None,
            "p95": round(lags[math.ceil(0.95 * len(lags)) - 1], 3) if lags else None,
        },
    }


def stratify(rows: list[dict], cutoff: datetime) -> dict:
    groups = defaultdict(list)
    for row in rows:
        groups[row.get("status") or "unknown"].append(row)
    return {
        **summarize(rows, cutoff),
        "by_status": {status: summarize(group, cutoff) for status, group in groups.items()},
    }


def read_reference(raw: bytes) -> dict[str, ReferenceSample]:
    reader = csv.DictReader(io.StringIO(raw.decode("utf-8-sig"), newline=""))
    if any((reader.fieldnames or []).count(key) != 1 for key in REFERENCE_FIELDS):
        raise ValueError("CSV requires " + ",".join(REFERENCE_FIELDS))
    samples: defaultdict[str, ReferenceSample] = defaultdict(dict)
    for row in reader:
        source, number, status, closing = ((row[key] or "").strip() for key in REFERENCE_FIELDS)
        if None in row or not all((source, number, status, closing)):
            raise ValueError(f"invalid or incomplete CSV row {reader.line_num}")
        if number in samples[source]:
            raise ValueError(f"duplicate CSV entry for {source} {number}")
        samples[source][number] = (status.lower(), instant(closing))
    if not samples:
        raise ValueError("empty reference CSV")
    return samples


def compare(rows: list[dict], sample: ReferenceSample) -> dict:
    # Never substitute a potentially reused buyer reference or pick one of several matches.
    matches = defaultdict(list)
    for row in rows:
        number = (row.get("tender_number") or "").strip()
        if number in sample:
            matches[number].append(row)
    counts = dict(checked=len(sample), found=0, missing=0, ambiguous=0, status_agree=0, closing_at_agree=0)
    failures = {}
    for number, (status, closing) in sample.items():
        candidates = matches[number]
        if len(candidates) != 1:
            issue = "ambiguous" if candidates else "missing"
            counts[issue] += 1
            failures[number] = [issue]
            continue
        counts["found"] += 1
        row = candidates[0]
        for field, expected in (("status", status), ("closing_at", closing)):
            if row.get(field) == expected and not (field == "closing_at" and row.get("closing_day_only")):
                counts[f"{field}_agree"] += 1
            else:
                failures.setdefault(number, []).append(field)
    return {**counts, "failures": failures}


def _active_at(row: dict, cutoff: datetime) -> bool:
    end = row.get("closing_at") or row.get("offline_at")
    return row.get("status") == "active" and not row.get("replaced_by") and (not end or end > cutoff)


def _records(index: bytes) -> list[dict]:
    rows = json.loads(gzip.decompress(index) if index.startswith(b"\x1f\x8b") else index)
    if not isinstance(rows, list):
        raise ValueError("expected an index array")
    for row in rows:
        if not isinstance(row, dict) or not row.get("source"):
            raise ValueError("each indexed notice must have a source")
        for key in ("first_seen_at", "published_at", "closing_at", "offline_at"):
            if not row.get(key):
                continue
            if key in ("published_at", "closing_at") and isinstance(row[key], str) and len(row[key]) == 10:
                row["publication_day_only" if key == "published_at" else "closing_day_only"] = True
                row[key] = instant(row[key] + "T00:00:00+05:30")
            else:
                row[key] = instant(row[key])
    return rows


def compare_releases(previous: bytes, rows: list[dict], cutoff: datetime) -> dict:
    """Compare active records at one instant and account for consolidated identifiers."""
    def keyed(records: list[dict]) -> dict[str, dict]:
        result: dict[str, dict] = {}
        for record in records:
            name = record.get("id")
            if not isinstance(name, str) or not name or name in result:
                raise ValueError("release comparison requires unique, nonempty ids")
            result[name] = record
        return result

    before = keyed(_records(previous))
    after = keyed(rows)
    previous_active = {key for key, row in before.items() if _active_at(row, cutoff)}
    current_active = {key for key, row in after.items() if _active_at(row, cutoff)}
    additions: dict[str, int] = defaultdict(int)
    resolved: set[str] = set()
    merged = reopened = deactivated = 0
    for key, row in after.items():
        old = {cid for cid in (key, *row.get("previous_ids", [])) if cid in before}
        if not old:
            if key in current_active:
                additions[row["source"]] += 1
            continue
        if not old.isdisjoint(resolved):
            raise ValueError("an old identifier maps to more than one current tender")
        resolved.update(old)
        active = len(old.intersection(previous_active))
        merged += max(0, active - 1)
        if key in current_active:
            reopened += int(active == 0)
        else:
            deactivated += int(active > 0)
    return {
        "previous_sha256": hashlib.sha256(previous).hexdigest(),
        "previous_active": len(previous_active),
        "current_active": len(current_active),
        "net_active": len(current_active) - len(previous_active),
        "new_active_by_source": dict(additions),
        "previously_inactive": reopened,
        "no_longer_active": deactivated,
        "active_duplicates_merged": merged,
        "previous_active_missing": len(previous_active - resolved),
    }


def national_coverage(rows: list[dict], snapshot: dict, cutoff: datetime) -> dict:
    """Compare official state feed health separately from cross-listed and inferred locations."""
    path = Path(__file__).resolve().parents[1] / "apps/web/src/lib/india.json"
    regions = {}
    for name, config in json.loads(path.read_text("utf-8")).items():
        source = config["source"]
        health = snapshot["sources"].get(source, {})
        success = health.get("last_success")
        recent = bool(success and 0 <= hours(cutoff, instant(success)) <= 48
                      and health.get("status") == "ACTIVE" and health.get("discovered_last_run") != 0)
        regions[name] = {"source": source, "recent_success": recent, "active": 0, "direct": 0, "inferred": 0}
    active = unassigned = 0
    for row in rows:
        if not _active_at(row, cutoff):
            continue
        active += 1
        region = regions.get(row.get("state"))
        if region is None:
            unassigned += 1
            continue
        region["active"] += 1
        region["direct"] += int(region["source"] == row["source"])
        region["inferred"] += int(bool(row.get("state_inferred")))
    return {
        "active": active,
        "active_unassigned": unassigned,
        "regions_with_active": sum(row["active"] > 0 for row in regions.values()),
        "regions_with_recent_state_import": sum(row["recent_success"] for row in regions.values()),
        "regions_without_state_feed": [name for name, row in regions.items() if not row["source"]],
        "regions": regions,
    }


def audit(index: bytes, health: bytes, reference: bytes | None, as_of: str | None, previous: bytes | None = None) -> dict:
    snapshot = json.loads(health)
    rows = _records(index)
    if not isinstance(snapshot, dict) or not isinstance(snapshot.get("sources"), dict):
        raise ValueError("expected a health snapshot with a sources object")
    cutoff = instant(as_of or snapshot["generated_at"])
    groups = defaultdict(list)
    for row in rows:
        groups[row["source"]].append(row)
    samples = read_reference(reference) if reference is not None else {}
    sources = {}
    for source in sorted(groups.keys() | snapshot["sources"].keys() | samples.keys()):
        info = snapshot["sources"].get(source, {})
        success = info.get("last_success")
        sources[source] = {
            "health": info.get("status"),
            "last_success": success,
            "last_success_age_hours": round(hours(cutoff, instant(success)), 3) if success else None,
            **stratify(groups[source], cutoff),
        }
        if source in samples:
            sources[source]["reference"] = compare(groups[source], samples[source])
    return {
        "as_of": cutoff.isoformat(),
        "health_generated_at": snapshot.get("generated_at"),
        "index_sha256": hashlib.sha256(index).hexdigest(),
        "health_sha256": hashlib.sha256(health).hexdigest(),
        "reference_sha256": hashlib.sha256(reference).hexdigest() if reference is not None else None,
        "totals": stratify(rows, cutoff),
        "national": national_coverage(rows, snapshot, cutoff),
        **({"comparison": compare_releases(previous, rows, cutoff)} if previous is not None else {}),
        "sources": sources,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--index", type=Path, default=ROOT / "data/indexes/search-docs.json.gz", help="full JSON or gzip index"
    )
    parser.add_argument(
        "--health", type=Path, default=ROOT / "data/public/status-sources.json", help="public health JSON"
    )
    parser.add_argument("--reference", type=Path, help="official CSV with source,tender_number,status,closing_at")
    parser.add_argument("--previous-index", type=Path, help="earlier release for a common-cutoff comparison")
    parser.add_argument("--as-of", help="ISO 8601 cutoff with offset (default: health generated_at)")
    args = parser.parse_args()
    try:
        report = audit(
            args.index.read_bytes(),
            args.health.read_bytes(),
            args.reference.read_bytes() if args.reference else None,
            args.as_of,
            args.previous_index.read_bytes() if args.previous_index else None,
        )
    except (OSError, EOFError, ValueError, KeyError, TypeError, csv.Error) as exc:
        parser.error(str(exc))
    print(json.dumps(report, indent=2, sort_keys=True, ensure_ascii=False))


if __name__ == "__main__":
    main()
