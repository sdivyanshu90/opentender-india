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


def dispatch(data: Path, config: Path, *, send: bool = False, delivery=smtp_delivery, now=None) -> tuple[int, int]:
    subscriptions = [Subscription.model_validate(row) for row in json.loads(config.read_text("utf-8"))]
    catalog = Catalog(data)
    now = now or datetime.now(timezone.utc)
    count = messages = 0
    # Keep local recipient addresses out of the public index and out of the delivery ledger.
    with closing(sqlite3.connect(data / "alert-delivery.sqlite3", timeout=60)) as db:
        db.execute("CREATE TABLE IF NOT EXISTS delivered (subscription TEXT, tender_id TEXT, PRIMARY KEY(subscription, tender_id))")
        for sub in subscriptions:
            key = hashlib.sha256(json.dumps([sub.name, sub.recipient], ensure_ascii=False).encode()).hexdigest()
            with db:
                db.execute("BEGIN IMMEDIATE")
                seen = {row[0] for row in db.execute("SELECT tender_id FROM delivered WHERE subscription=?", (key,))}
                matches = []
                for row in catalog.matching(sub.query, sub.state, sub.source):
                    if row["id"] in seen or row.get("status") != "active":
                        continue
                    first_seen = parse_datetime(row.get("first_seen_at"))
                    deadline = parse_datetime(row.get("closing_at"))
                    if first_seen is None or first_seen < now - timedelta(days=7):
                        continue
                    if deadline is not None and deadline <= now:
                        continue
                    if any(term.strip().casefold() in catalog.search_text(row) for term in sub.exclude if term.strip()):
                        continue
                    matches.append(row)
                if not matches:
                    continue
                messages += 1
                count += len(matches)
                if send:
                    message = EmailMessage()
                    message["To"] = sub.recipient
                    message["Subject"] = f"OpenTender · {sub.name} · {len(matches)} new matches"
                    message.set_content("\n\n".join(f"{row['title']}\n{row.get('closing_at') or 'Deadline undisclosed'}\n{row.get('url') or ''}" for row in matches))
                    delivery(message)
                    db.executemany("INSERT INTO delivered VALUES (?,?)", ((key, row["id"]) for row in matches))
    return messages, count
