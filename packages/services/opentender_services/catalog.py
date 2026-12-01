"""Read the same released index and detail shards that power the web application."""

import gzip
import json
import re
import sqlite3
from pathlib import Path


class Catalog:
    def __init__(self, data: Path):
        self.data = data
        rows = json.loads(gzip.decompress((data / "indexes/search-docs.json.gz").read_bytes()))
        self.by_id = {row["id"]: row for row in rows}
        path = data / "public/india-awards.json"
        self.indian_awards = json.loads(path.read_text("utf-8"))["notices"] if path.exists() else None

    def index_evidence(self):
        evidence = sqlite3.connect(":memory:", check_same_thread=False)
        evidence.row_factory = sqlite3.Row
        evidence.execute("CREATE VIRTUAL TABLE excerpts USING fts5(tender_id UNINDEXED, document, page UNINDEXED, text)")
        for file in (self.data / "indexes/chunks").glob("*.json.gz"):
            tender_id = file.name.removesuffix(".json.gz")
            if tender_id not in self.by_id:
                continue
            chunks = json.loads(gzip.decompress(file.read_bytes()))
            evidence.executemany("INSERT INTO excerpts VALUES (?,?,?,?)",
                                 ((tender_id, c["doc"], c.get("page"), c["text"]) for c in chunks))
        evidence.commit()
        return evidence

    @staticmethod
    def search_evidence(index, query: str, limit: int = 25):
        terms = re.findall(r"\w+", query)[:20]
        if not terms:
            return []
        if not 1 <= limit <= 100:
            raise ValueError("limit must be between 1 and 100")
        match = " AND ".join(f'"{term}"' for term in terms)
        return [dict(row) for row in index.execute(
            "SELECT tender_id, document, page, snippet(excerpts, 3, '', '', '…', 32) AS excerpt "
            "FROM excerpts WHERE excerpts MATCH ? ORDER BY rank LIMIT ?", (match, limit))]

    @staticmethod
    def search_text(row: dict) -> str:
        fields = ("id", "title", "authority", "ref", "tender_number", "state", "district", "city", "category", "source")
        return " ".join(row.get(k) or "" for k in fields).casefold()

    def matching(self, query: str, state: str, source: str):
        terms = query.casefold().split()
        for row in self.by_id.values():
            if state and (row.get("state") or "").casefold() != state.casefold():
                continue
            if source and row.get("source") != source:
                continue
            if terms:
                text = self.search_text(row)
                if not all(term in text for term in terms):
                    continue
            yield row

    def search(self, query: str = "", state: str = "", source: str = "", offset: int = 0, limit: int = 25):
        if offset < 0 or not 1 <= limit <= 100:
            raise ValueError("offset must be nonnegative and limit must be between 1 and 100")
        total, items = 0, []
        for row in self.matching(query, state, source):
            if offset <= total < offset + limit:
                items.append(row)
            total += 1
        return {"total": total, "items": items, "offset": offset, "limit": limit}

    def awards(self, query: str = "", bidder: str = "", role: str = "", offset: int = 0, limit: int = 25):
        if offset < 0 or not 1 <= limit <= 100:
            raise ValueError("offset must be nonnegative and limit must be between 1 and 100")
        if self.indian_awards is None:
            raise FileNotFoundError("Indian award snapshot unavailable")
        total, items = 0, []
        terms = query.casefold().split()
        for row in self.indian_awards:
            participants = row.get("bidders") or []
            if (bidder or role) and not any(
                (not bidder or bidder.casefold() in b["name"].casefold())
                and (not role or b["role"].casefold() == role.casefold()) for b in participants
            ):
                continue
            text = " ".join(filter(None, [row.get("id"), row.get("title"), row.get("buyer"), row.get("reference"),
                                         row.get("project"), *(b["name"] for b in participants)])).casefold()
            if not all(term in text for term in terms):
                continue
            if offset <= total < offset + limit:
                items.append(row)
            total += 1
        return {"total": total, "items": items, "offset": offset, "limit": limit}

    def tender(self, tender_id: str):
        if tender_id not in self.by_id:
            return None
        shard = self.data / "details" / f"{tender_id[:2].lower()}.json.gz"
        details = json.loads(gzip.decompress(shard.read_bytes())).get(tender_id, {}) if shard.exists() else {}
        return {**details, **self.by_id[tender_id]}
