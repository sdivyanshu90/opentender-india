"""Atomic notice snapshots and source-specific freshness for the Indian award history."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile


def write_snapshot(path: Path, snapshot: dict) -> int:
    if not snapshot["notices"]:
        raise ValueError("No usable procurement notices")
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, encoding="utf-8", mode="w", delete=False) as f:
        temporary = Path(f.name)
    try:
        temporary.write_text(json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)
    return len(snapshot["notices"])


def merge_awards(path: Path, source: str, updates: dict[str, dict], **metadata) -> int:
    """Preserve older contracts, independent sources' refresh dates and the World Bank cursor."""
    if not updates:
        raise ValueError(f"No usable awards from {source}")
    previous = json.loads(path.read_text("utf-8")) if path.exists() else {}
    dates = previous.get("refreshed_at", {})
    if not dates and previous.get("generated_at"):
        # Before the MSTC import this snapshot only contained World Bank records.
        dates["world_bank"] = previous["generated_at"]
    dates[source] = datetime.now(timezone.utc).isoformat()
    notices = dict(updates)
    for row in previous.get("notices", []):
        notices.setdefault(row["id"], row)
    write_snapshot(path, {
        **previous, **metadata, "generated_at": dates[source], "refreshed_at": dates,
        "notices": list(notices.values()),
    })
    return sum(n.get("source", "world_bank") == source for n in notices.values())
