"""Read the same released index and detail shards that power the web application."""

import gzip
import json
import re
import sqlite3
from pathlib import Path

GEM_REFERENCE = re.compile(r"\bGEM[\s/_-]+(\d{4})[\s/_-]+(RA|B|R)[\s/_-]+(\d+)\b", re.I)


def _gem_references(row: dict) -> set[str]:
    fields = [row.get("tender_number"), row.get("ref"), row.get("title"), *row.get("aliases", [])]
    return {f"gem/{year}/{kind.lower()}/{number}" for text in fields if text
            for year, kind, number in GEM_REFERENCE.findall(text)}


class Catalog:
    def __init__(self, data: Path):
        self.data = data
        rows = json.loads(gzip.decompress((data / "indexes/search-docs.json.gz").read_bytes()))
        self.by_id = {row["id"]: row for row in rows}
        # Public references can be shared by multiple lots. Only explicit internal IDs resolve old links.
        self.previous_ids = {old: row["id"] for row in rows for old in row.get("previous_ids", []) if old not in self.by_id}
        path = data / "public/india-awards.json"
        self.indian_awards = json.loads(path.read_text("utf-8"))["notices"] if path.exists() else None

    def index_evidence(self):
        evidence = sqlite3.connect(":memory:", check_same_thread=False)
        evidence.row_factory = sqlite3.Row
        evidence.execute("CREATE VIRTUAL TABLE excerpts USING fts5(tender_id UNINDEXED, document, page UNINDEXED, text)")
        for file in (self.data / "indexes/chunks").glob("*.json.gz"):
            original = file.name.removesuffix(".json.gz")
            tender_id = self.previous_ids.get(original, original)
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
        fields = ("id", "title", "authority", "ref", "tender_number", "state", "district", "city", "category",
                  "source", "mirror_source", "buyer_source", "buyer_title", "document_text", "boq_text", "replaces", "replaced_by")
        values = [row.get(k) or "" for k in fields]
        return " ".join([*values, *row.get("aliases", []), *row.get("previous_ids", [])]).casefold()

    def matching(self, query: str, state: str, source: str):
        gem_ids = _gem_references({"title": query})
        terms = GEM_REFERENCE.sub(" ", query).casefold().split()
        for row in self.by_id.values():
            if state and (row.get("state") or "").casefold() != state.casefold():
                continue
            mirror_check = source == "gem_bids" and row.get("source") != source
            if source and source not in (row.get("source"), row.get("buyer_source"), row.get("mirror_source")) and not mirror_check:
                continue
            if mirror_check or gem_ids:
                refs = _gem_references(row)
                if not refs or not gem_ids.issubset(refs):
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
        tender_id = self.previous_ids.get(tender_id, tender_id)
        if tender_id not in self.by_id:
            return None
        shard = self.data / "details" / f"{tender_id[:2].lower()}.json.gz"
        details = json.loads(gzip.decompress(shard.read_bytes())).get(tender_id, {}) if shard.exists() else {}
        return {**details, **self.by_id[tender_id]}
