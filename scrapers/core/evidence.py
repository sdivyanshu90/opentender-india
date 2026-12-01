"""Collect page-cited text from public GeM bid PDFs linked by the adapter."""

from __future__ import annotations

import gzip
import json
import logging
import re
from pathlib import Path
from tempfile import TemporaryDirectory

from scrapers.core.http import HttpClient
from scrapers.core.parsers.documents import MAX_DOCUMENT_BYTES, extract_text, save_extracted_pages
from scrapers.core.store import TenderStore

_BID_PDF = re.compile(r"https://bidplus\.gem\.gov\.in/(?:showbidDocument|showradocumentPdf|showdirectradocumentPdf)/\d+")
log = logging.getLogger("opentender.evidence")


def collect_evidence(store: TenderStore, limit: int) -> tuple[int, int]:
    eligible = [(cid, state) for cid, state in store._state.items()
                if state.get("source") == "gem_bids" and state.get("status") == "active"]
    eligible.sort(key=lambda item: item[1].get("last_seen_at") or "", reverse=True)
    client = HttpClient(min_delay=4)
    attempted = collected = 0
    try:
        for cid, state in eligible:
            if attempted >= limit:
                break
            pages_file = store.root / "extracted-text" / f"{cid}.json.gz"
            pages = json.loads(gzip.decompress(pages_file.read_bytes())) if pages_file.exists() else []
            revision = state.get("revision", 0)
            if any(p.get("gem_revision") == revision for p in pages):
                continue
            tender = store.existing(cid)
            doc = next((d for d in tender.documents if _BID_PDF.fullmatch(d.source_url)), None) if tender else None
            if not doc:
                continue
            attempted += 1
            try:
                data = client.download(doc.source_url, max_bytes=MAX_DOCUMENT_BYTES)
                with TemporaryDirectory() as directory:
                    pdf = Path(directory) / "document.pdf"
                    pdf.write_bytes(data)
                    parsed = extract_text(pdf)
                extracted = [dict(p, doc=doc.title, gem_revision=revision)
                             for p in parsed.get("pages") or [] if p["text"].strip()]
                if extracted:
                    retained = [p for p in pages if "gem_revision" not in p]
                    save_extracted_pages(store.root, cid, retained + extracted)
                    collected += 1
            except Exception as exc:  # isolate one unavailable or unsupported document
                log.warning("Document %s: %s", cid, exc)
    finally:
        client.close()
    return attempted, collected
