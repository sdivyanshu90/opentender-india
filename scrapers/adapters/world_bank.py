"""Recent World Bank procurement notices and explicitly named award recipients."""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import urlencode

from bs4 import BeautifulSoup

from scrapers.core.http import HttpClient

ENDPOINT = "https://search.worldbank.org/api/v2/procnotices"
FIELDS = (
    "id,bid_description,bid_reference_no,project_ctry_name,project_name,contact_organization,"
    "notice_type,noticedate,submission_deadline_date,submission_deadline_time,notice_text"
)


def _bidders(html: str) -> list[dict]:
    labels = {"awarded bidder(s)": "Awarded", "evaluated bidder(s)": "Evaluated", "rejected bidder(s)": "Rejected",
              "unsuccessful bidders": "Unsuccessful"}
    prices = {"signed contract price": "signed_price", "bid price at opening": "opening_price",
              "evaluated bid price": "evaluated_price"}
    soup = BeautifulSoup(html, "lxml")
    bidders = []
    for label in soup.find_all("u"):
        role = labels.get(label.get_text(" ", strip=True).casefold().rstrip(":"))
        if not role:
            continue
        for element in label.find_all_next(["u", "h4", "b"]):
            if element.name in ("u", "h4"):
                break
            cell = element.find_parent("div", class_="col-sm-5")
            if not cell or not (name := element.get_text(" ", strip=True)):
                continue
            bidder = {"name": name, "role": role}
            row = cell.parent
            if len(row.select("div.col-sm-5 b")) == 1:
                parts = list(row.stripped_strings)
                for heading, value in zip(parts, parts[1:], strict=False):
                    field = prices.get(heading.casefold().rstrip(":"))
                    if field and re.search(r"\d", value):
                        bidder[field] = value
            bidders.append(bidder)
    return bidders


def normalize_notice(raw: dict) -> dict | None:
    notice_id = raw.get("id", "")
    if not re.fullmatch(r"OP\d+", notice_id) or not raw.get("bid_description"):
        return None
    kind = raw.get("notice_type")
    bidders = _bidders(raw.get("notice_text") or "") if kind == "Contract Award" else []
    awards = [{"name": b["name"], "signed_price": b.get("signed_price")} for b in bidders if b["role"] == "Awarded"]
    return {
        "id": notice_id, "title": raw["bid_description"], "reference": raw.get("bid_reference_no"),
        "country": raw.get("project_ctry_name"), "buyer": raw.get("contact_organization"),
        "project": raw.get("project_name"), "type": kind, "published": raw.get("noticedate"),
        # The API publishes the calendar date and local time separately.
        "deadline": (raw.get("submission_deadline_date") or "")[:10] or None,
        "time": raw.get("submission_deadline_time"),
        "awards": awards, "bidders": bidders,
        "url": f"https://projects.worldbank.org/en/projects-operations/procurement-detail/{notice_id}",
    }


def _fetch_pages(client: HttpClient, pages: int, start: int = 0, **filters) -> tuple[dict, int]:
    notices = {}
    next_page = start
    for page in range(start, start + pages):
        params = urlencode({"format": "json", "rows": 50, "os": page * 50, "fl": FIELDS,
                            "srt": "submission_date", "order": "desc", **filters})
        response = client.get(f"{ENDPOINT}?{params}")
        if response.status_code != 200:
            raise ValueError(f"World Bank returned HTTP {response.status_code}")
        payload = json.loads(response.text)
        rows = payload["procnotices"]
        if not isinstance(rows, list):
            raise ValueError("Expected a list of World Bank notices")
        for raw in rows:
            if any(raw.get(key) != value for key, value in filters.items()):
                raise ValueError("World Bank returned records outside the requested filters")
            notice = normalize_notice(raw)
            if notice:
                notices[notice["id"]] = notice
        next_page = page + 1
        if len(rows) < 50:
            next_page = 0
            break
    return notices, next_page


def _write_snapshot(path: Path, snapshot: dict) -> int:
    if not snapshot["notices"]:
        raise ValueError("World Bank returned no usable notices")
    snapshot["generated_at"] = datetime.now(timezone.utc).isoformat()
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, encoding="utf-8", mode="w", delete=False) as f:
        temporary = Path(f.name)
    try:
        temporary.write_text(json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)
    return len(snapshot["notices"])


def write_notices(path: Path, *, pages: int = 5) -> int:
    client = HttpClient()
    try:
        notices, _ = _fetch_pages(client, pages)
    finally:
        client.close()
    return _write_snapshot(path, {"notices": list(notices.values())})


def write_indian_awards(path: Path, *, pages: int = 3) -> int:
    """Refresh recent results and progressively backfill older World Bank awards in India."""
    previous = json.loads(path.read_text("utf-8")) if path.exists() else {}
    cursor = previous.get("next_page", 0)
    client = HttpClient()
    filters = {"notice_type": "Contract Award", "project_ctry_name": "India"}
    try:
        latest, next_page = _fetch_pages(client, pages, **filters)
        if not latest:
            raise ValueError("World Bank returned no usable Indian awards")
        if cursor > 0 and next_page:
            older, next_page = _fetch_pages(client, pages, max(pages, cursor - (1 if pages > 1 else 0)), **filters)
            latest.update({key: value for key, value in older.items() if key not in latest})
    finally:
        client.close()
    for row in previous.get("notices", []):
        latest.setdefault(row["id"], row)
    return _write_snapshot(path, {"notices": list(latest.values()), "next_page": next_page})
