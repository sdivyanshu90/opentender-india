"""MSTC Limited's public register of concluded contracts, current default view."""

from __future__ import annotations

from datetime import datetime
from pathlib import Path

from bs4 import BeautifulSoup

from scrapers.core.award_store import merge_awards
from scrapers.core.http import HttpClient

REGISTER = "https://www.mstcindia.co.in/Contracts_Concluded/disContractCon.aspx"
L1 = "whether contract awarded to lowest tenderer/evaluated l1"
REQUIRED = {"contract no", "contract/order date", "name of contractor", "item/nature of work",
            "tender no", "value of contract"}


def parse_mstc_awards(html: str) -> dict[str, dict]:
    """Keep distinct contract numbers even when several share a GeM tender reference."""
    soup = BeautifulSoup(html, "lxml")
    notices: dict[str, dict] = {}
    for header in soup.select("tr:has(> th)"):
        labels = [" ".join(cell.stripped_strings).casefold() for cell in header.find_all("th", recursive=False)]
        if not REQUIRED.issubset(labels):
            continue
        table = header.find_parent("table")
        if table is None:
            continue
        for tr in table.find_all("tr"):
            cells = tr.find_all("td", recursive=False)
            if len(cells) != len(labels):
                continue
            row = {label: cell.get_text(" ", strip=True) for label, cell in zip(labels, cells, strict=True)}
            contract = row["contract no"]
            recipient = row["name of contractor"]
            if not contract.startswith("MSTC/") or recipient.casefold() in {"", "-", "na", "n/a", "nil"}:
                continue
            try:
                date = datetime.strptime(row["contract/order date"], "%d/%m/%Y").date().isoformat()
            except ValueError:
                date = None
            # Only unambiguous declarations count. This column also contains vendor names and free text.
            l1 = {"yes": True, "l1": True, "no": False}.get(row.get(L1, "").casefold())
            received = row.get("nos. of tenders recd.", "")
            notice = {
                "id": contract, "title": row["item/nature of work"] or contract,
                "reference": row["tender no"] or None, "country": "India", "buyer": "MSTC Limited",
                "type": "Contract Award", "source": "mstc", "url": REGISTER, "award_date": date,
                "awarded_to_l1": l1, "bids_received": int(received) if received.isdecimal() else None,
                # The register's value column has no currency label. Do not silently interpret it as INR.
                "contract_value": row["value of contract"] or None,
                "awards": [{"name": recipient, "signed_price": None}],
                "bidders": [{"name": recipient, "role": "Awarded"}],
            }
            if contract in notices and notices[contract] != notice:
                raise ValueError(f"Conflicting MSTC records for {contract}")
            notices[contract] = notice
    return notices


def refresh_mstc_awards(path: Path) -> int:
    """Update MSTC records without replacing World Bank notices or backfill progress."""
    client = HttpClient()
    try:
        response = client.get(REGISTER)
        if response.status_code != 200:
            raise ValueError(f"MSTC returned HTTP {response.status_code}")
        return merge_awards(path, "mstc", parse_mstc_awards(response.text))
    finally:
        client.close()
