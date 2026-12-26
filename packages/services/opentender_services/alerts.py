"""Daily email digests for operator-managed, opted-in search subscriptions."""

from __future__ import annotations

import hashlib
import json
import os
import smtplib
import sqlite3
import ssl
from contextlib import closing
from datetime import datetime, timedelta, timezone
from email.headerregistry import Address
from email.message import EmailMessage
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, field_validator

from scrapers.core.dates import parse_datetime

from .catalog import Catalog


class Subscription(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=100)
    recipient: str
    query: str = ""
    source: str = ""
    state: str = ""
    exclude: list[str] = Field(default_factory=list)
    changes: bool = False

    @field_validator("name", "recipient")
    @classmethod
    def single_line(cls, value):
        if "\r" in value or "\n" in value:
            raise ValueError("Expected a single line")
        return value

    @field_validator("recipient")
    @classmethod
    def mailbox(cls, value):
        if not Address(addr_spec=value).domain:
            raise ValueError("Expected an email address with a domain")
        return value


def smtp_delivery(message: EmailMessage) -> None:
    message["From"] = os.environ["OPENTENDER_SMTP_FROM"]
    with smtplib.SMTP(os.environ["OPENTENDER_SMTP_HOST"], int(os.getenv("OPENTENDER_SMTP_PORT", "587")), timeout=30) as smtp:
        smtp.starttls(context=ssl.create_default_context())
        if user := os.getenv("OPENTENDER_SMTP_USER"):
            smtp.login(user, os.environ["OPENTENDER_SMTP_PASSWORD"])
        smtp.send_message(message)


_TRACKED = {
    "status": "Status", "replaced_by": "Replacement", "closing_at": "Deadline",
    "offline_at": "Offline deadline", "pre_bid_meeting_at": "Pre-bid meeting",
    "clarification_end": "Clarifications close", "value": "Estimate (INR)", "emd": "EMD (INR)",
    "emd_status": "EMD terms", "fee": "Fee (INR)", "fee_status": "Fee terms",
    "corrigenda_count": "Corrigenda", "change_count": "Recorded updates", "latest_change_at": "Latest change",
}


def _snapshot(row: dict) -> dict:
    return {key: row.get(key, 0 if key.endswith("_count") else None) for key in _TRACKED}


def _diff(previous: dict, current: dict) -> list[str]:
    def display(value):
        return "Undisclosed" if value is None else str(value)

    return [f"{_TRACKED[k]} · {display(old)} → {display(current[k])}"
            for k, old in previous.items() if k in _TRACKED and old != current[k]]


def _entry(row: dict, changes: list[str] | None = None) -> str:
    label = "Updated" if changes else "New"
    ref = row.get("tender_number") or row.get("ref") or row["id"]
    details = changes or [row.get("closing_at") or "Deadline undisclosed"]
    return "\n".join(filter(None, [f"{label} · {ref}", row.get("title"), *details, row.get("url")]))


def _digest(catalog: Catalog, sub: Subscription, seen: dict[str, str | None], now: datetime):
    entries: list[str] = []
    pending = {}
    if sub.changes:
        # A cancellation may no longer contain the search terms or qualify as a new match.
        for tid, stored in seen.items():
            row = catalog.by_id.get(tid)
            if row is None:
                continue  # Absence from a release alone never establishes cancellation.
            # The original delivery ledger only recorded active tenders, without prior values.
            previous = json.loads(stored) if stored else {"status": "active", "replaced_by": None}
            current = _snapshot(row)
            changes = _diff(previous, current)
            if changes:
                entries.append(_entry(row, changes))
            if changes or not stored:
                pending[tid] = current
    updates = len(entries)
    exclude = [t.strip().casefold() for t in sub.exclude if t.strip()]
    for row in catalog.matching(sub.query, sub.state, sub.source):
        if row["id"] in seen or row.get("status") != "active" or row.get("replaced_by"):
            continue
        first_seen = parse_datetime(row.get("first_seen_at"))
        if first_seen is None or not now - timedelta(days=7) <= first_seen <= now:
            continue
        deadline = parse_datetime(row.get("closing_at"))
        if deadline is not None and deadline <= now:
            continue
        if exclude:
            text = catalog.search_text(row)
            if any(term in text for term in exclude):
                continue
        entries.append(_entry(row))
        pending[row["id"]] = _snapshot(row)
    return entries, updates, pending


def dispatch(data: Path, config: Path, *, send: bool = False, delivery=smtp_delivery, now=None) -> tuple[int, int]:
    subscriptions = [Subscription.model_validate(row) for row in json.loads(config.read_text("utf-8"))]
    catalog = Catalog(data)
    now = now or datetime.now(timezone.utc)
    count = messages = 0
    # Keep local recipient addresses out of the public index and out of the delivery ledger.
    with closing(sqlite3.connect(data / "alert-delivery.sqlite3", timeout=60)) as db:
        with db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("CREATE TABLE IF NOT EXISTS delivered (subscription TEXT, tender_id TEXT, snapshot TEXT, "
                       "PRIMARY KEY(subscription, tender_id))")
            if "snapshot" not in {row[1] for row in db.execute("PRAGMA table_info(delivered)")}:
                db.execute("ALTER TABLE delivered ADD COLUMN snapshot TEXT")
        for sub in subscriptions:
            key = hashlib.sha256(json.dumps([sub.name, sub.recipient], ensure_ascii=False).encode()).hexdigest()
            with db:
                db.execute("BEGIN IMMEDIATE")
                seen = dict(db.execute("SELECT tender_id, snapshot FROM delivered WHERE subscription=?", (key,)))
                for tid in list(seen):
                    if tid in catalog.previous_ids:
                        canonical = catalog.previous_ids[tid]
                        seen.setdefault(canonical, seen.pop(tid))
                        if send:
                            db.execute("INSERT OR IGNORE INTO delivered(subscription, tender_id, snapshot) VALUES (?,?,?)",
                                       (key, canonical, seen[canonical]))
                            db.execute("DELETE FROM delivered WHERE subscription=? AND tender_id=?", (key, tid))
                entries, updates, pending = _digest(catalog, sub, seen, now)
                if entries:
                    messages += 1
                    count += len(entries)
                if not send:
                    continue
                if entries:
                    message = EmailMessage()
                    message["To"] = sub.recipient
                    totals = [f"{updates} update" + ("s" if updates != 1 else "")] if updates else []
                    if len(entries) > updates:
                        fresh = len(entries) - updates
                        totals.append(f"{fresh} new match" + ("es" if fresh != 1 else ""))
                    message["Subject"] = f"OpenTender · {sub.name} · " + " · ".join(totals)
                    message.set_content("\n\n".join(entries))
                    delivery(message)
                # The same transaction records the accepted values or the initial legacy baseline.
                db.executemany("INSERT INTO delivered(subscription, tender_id, snapshot) VALUES (?,?,?) "
                               "ON CONFLICT(subscription, tender_id) DO UPDATE SET snapshot=excluded.snapshot",
                               ((key, tid, json.dumps(snapshot)) for tid, snapshot in pending.items()))
    return messages, count
