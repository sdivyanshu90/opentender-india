"""Optional self-hosted client API and private-sector publishing service."""

import hashlib
import os
import secrets
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from fastapi import FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import AwareDatetime, BaseModel, Field, HttpUrl

from .catalog import Catalog


def _db(data: Path):
    data.mkdir(exist_ok=True, parents=True)
    db = sqlite3.connect(data / "publishers.sqlite3")
    db.row_factory = sqlite3.Row
    db.execute("CREATE TABLE IF NOT EXISTS publishers (digest TEXT PRIMARY KEY, name TEXT NOT NULL)")
    db.execute("""CREATE TABLE IF NOT EXISTS notices (
        id INTEGER PRIMARY KEY, publisher TEXT NOT NULL, reference TEXT NOT NULL,
        title TEXT NOT NULL, url TEXT NOT NULL, deadline TEXT NOT NULL,
        UNIQUE(publisher, reference))""")
    return db


def issue_key(data: Path, publisher: str) -> str:
    token = secrets.token_urlsafe(32)
    with closing(_db(data)) as db, db:
        db.execute("INSERT INTO publishers VALUES (?, ?)", (hashlib.sha256(token.encode()).hexdigest(), publisher))
    return token


def revoke_keys(data: Path, publisher: str) -> int:
    with closing(_db(data)) as db, db:
        return db.execute("DELETE FROM publishers WHERE name = ?", (publisher,)).rowcount


class PrivateNotice(BaseModel):
    reference: str = Field(min_length=1, max_length=120, pattern=r"\S")
    title: str = Field(min_length=1, max_length=500, pattern=r"\S")
    url: HttpUrl
    deadline: AwareDatetime


def application(data: Path) -> FastAPI:
    app = FastAPI(title="OpenTender procurement API")
    catalog = Catalog(data)
    evidence = catalog.index_evidence()
    origins = [s.strip() for s in os.getenv("OPENTENDER_WEB_ORIGINS", "").split(",") if s.strip()]
    if origins:
        app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["GET", "PUT", "DELETE"],
                           allow_headers=["Authorization", "Content-Type"])

    @app.get("/tenders")
    def search(q: str = "", state: str = "", source: str = "", offset: int = Query(0, ge=0),
               limit: int = Query(25, ge=1, le=100)):
        return catalog.search(q, state, source, offset, limit)

    @app.get("/tenders/{tender_id}")
    def detail(tender_id: str):
        doc = catalog.tender(tender_id)
        if doc is None:
            raise HTTPException(404, "Tender not in this index")
        return doc

    @app.get("/awards")
    def awards(q: str = "", bidder: str = "", role: str = "", offset: int = Query(0, ge=0),
               limit: int = Query(25, ge=1, le=100)):
        try:
            return catalog.awards(q, bidder, role, offset, limit)
        except FileNotFoundError as exc:
            raise HTTPException(503, str(exc)) from exc

    @app.get("/evidence")
    def search_documents(q: str = Query(min_length=1, max_length=500), limit: int = Query(25, ge=1, le=100)):
        return catalog.search_evidence(evidence, q, limit)

    @app.get("/private-notices")
    def notices(q: str = "", offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=100)):
        with closing(_db(data)) as db:
            return [dict(row) for row in db.execute("""
                SELECT * FROM notices WHERE deadline > ? AND
                instr(lower(title || ' ' || publisher || ' ' || reference), lower(?)) > 0
                ORDER BY deadline, id LIMIT ? OFFSET ?
            """, (datetime.now(timezone.utc).isoformat(), q, limit, offset))]

    def publisher(db, authorization: str | None):
        scheme, _, token = (authorization or "").partition(" ")
        digest = hashlib.sha256(token.encode()).hexdigest()
        owner = db.execute("SELECT name FROM publishers WHERE digest = ?", (digest,)).fetchone()
        if scheme.lower() != "bearer" or not owner:
            raise HTTPException(401, "A publisher key is required")
        return owner["name"]

    @app.put("/private-notices")
    def publish(notice: PrivateNotice, authorization: str | None = Header(None)):
        with closing(_db(data)) as db, db:
            name = publisher(db, authorization)
            if notice.deadline <= datetime.now(timezone.utc):
                raise HTTPException(422, "The submission deadline must be in the future")
            db.execute("""INSERT INTO notices(publisher, reference, title, url, deadline) VALUES (?,?,?,?,?)
                ON CONFLICT(publisher, reference) DO UPDATE SET title=excluded.title,
                url=excluded.url, deadline=excluded.deadline""",
                       (name, notice.reference.strip(), notice.title.strip(), str(notice.url),
                        notice.deadline.astimezone(timezone.utc).isoformat()))
        return {"published": True}

    @app.delete("/private-notices/{notice_id}", status_code=204)
    def withdraw(notice_id: int, authorization: str | None = Header(None)):
        with closing(_db(data)) as db, db:
            name = publisher(db, authorization)
            if not db.execute("DELETE FROM notices WHERE id = ? AND publisher = ?", (notice_id, name)).rowcount:
                raise HTTPException(404, "Notice not found for this publisher")

    return app
