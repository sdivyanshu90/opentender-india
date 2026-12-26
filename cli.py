"""`opentender` CLI (spec #84).

Commands
  sources        list configured sources + statuses
  health         run portal healthchecks
  fetch          discover/crawl sources (--all | source id)
  validate       validate stored dataset against canonical schema
  dedupe         run Level-3 similarity pass over stored data
  ai queue|run|status   manage budgeted AI enrichment
  build-index    generate frontend datasets + evidence chunks
  digest         deterministic daily briefing (markdown)
  stats          dataset statistics
"""

from __future__ import annotations

import gzip
import hashlib
import json
import logging
import os
import re
from datetime import datetime, timedelta
from pathlib import Path

import typer

logging.basicConfig(
    level=os.environ.get("OPEN_TENDER_LOG", "INFO"),
    format="%(asctime)s %(name)s %(levelname)s %(message)s",
)

ROOT = Path(os.environ.get("OPEN_TENDER_ROOT", Path(__file__).resolve().parent))
DATA_DIR = ROOT / "data"
STATUS_DIR = ROOT / "status"

app = typer.Typer(help="OpenTender India - open tender intelligence pipeline", no_args_is_help=True)
ai_app = typer.Typer(help="AI enrichment commands")
app.add_typer(ai_app, name="ai")


def _store():
    from scrapers.core.store import TenderStore

    return TenderStore(DATA_DIR)


def _health_tracker():
    from scrapers.core.health import SourceHealthTracker
    from scrapers.core.registry import load_configs

    # status/sources.json is committed (only rewritten on real changes); the public copy
    # for the site is always fresh and travels via the site-data artifact.
    return SourceHealthTracker(STATUS_DIR / "sources.json", public_file=DATA_DIR / "public" / "status-sources.json",
                               configs=load_configs())


# --------------------------------------------------------------------------- sources


@app.command()
def sources() -> None:
    """List every configured source and its declared status."""
    from scrapers.core.registry import load_configs

    cfgs = load_configs()
    if not cfgs:
        typer.echo("No sources configured.")
        raise typer.Exit(1)
    widths = (26, 10, 12, 46)
    typer.echo(f"{'SOURCE':<{widths[0]}} {'FAMILY':<{widths[1]}} {'STATUS':<{widths[2]}} NAME")
    for c in cfgs:
        enabled = "" if c.enabled else " [disabled]"
        typer.echo(
            f"{c.id:<{widths[0]}} {c.family:<{widths[1]}} {c.declared_status:<{widths[2]}} "
            f"{c.name}{enabled}"
        )


@app.command()
def health(source: str | None = typer.Argument(None)) -> None:
    """Run portal healthchecks (smoke tests)."""
    from scrapers.core.registry import build_adapter, load_configs

    tracker = _health_tracker()
    failures = attempted = 0
    for cfg in load_configs():
        if source and cfg.id != source:
            continue
        adapter = build_adapter(cfg)
        if adapter is None:
            typer.secho(f"{cfg.id}: skipped ({cfg.declared_status if cfg.enabled else 'DISABLED'})", fg=typer.colors.YELLOW)
            continue
        attempted += 1
        try:
            result = adapter.healthcheck()
        except Exception as exc:
            result = {"ok": False, "error": f"{type(exc).__name__}: {exc}", "latency_ms": None,
                      "checked_at": datetime.now().astimezone().isoformat()}
        finally:
            adapter.close()
        color = typer.colors.GREEN if result["ok"] else typer.colors.RED
        if not result["ok"]:
            failures += 1
        rec = tracker._data.setdefault(cfg.id, {"history": [], "discovered_baseline": [], "status": cfg.declared_status})
        rec["last_healthcheck"] = result
        typer.secho(
            f"{cfg.id}: {'OK' if result['ok'] else 'FAIL'} ({result['latency_ms']}ms)"
            + (f" - {result['error']}" if result.get("error") else ""),
            fg=color,
        )
    if not attempted:
        typer.echo("No enabled source matched the request.")
        raise typer.Exit(2)
    tracker.write()
    raise typer.Exit(1 if failures else 0)


# --------------------------------------------------------------------------- fetch


def _fetch_group(group, results) -> None:
    """Worker thread: fetch one host's sources strictly one after another (politeness).

    Only network/parsing happens here; every store/tracker/console side effect is done by
    the main thread. Never raises - failures are handed back as the result.
    """
    for cfg, adapter in group:
        started = datetime.now()
        outcome = error = None
        try:
            outcome = adapter.fetch_outcome()
        except Exception as exc:  # noqa: BLE001 - failure isolation per source
            error = exc
        finally:
            try:
                adapter.close()
            except Exception:  # noqa: BLE001
                logging.getLogger("opentender.fetch").exception("closing adapter %s", cfg.id)
        results.put((cfg, adapter, outcome, error, int((datetime.now() - started).total_seconds() * 1000)))


@app.command()
def fetch(
    source: str | None = typer.Argument(None, help="source id, or omit with --all"),
    all_sources: bool = typer.Option(False, "--all"),
    limit: int | None = typer.Option(None, min=1, help="max tenders persisted per source (testing)"),
    workers: int = typer.Option(8, min=1, help="sources fetched concurrently (one host is never fetched concurrently)"),
) -> None:
    """Fetch new/updated tenders. Each source fails independently."""
    import queue
    from concurrent.futures import ThreadPoolExecutor
    from urllib.parse import urlparse

    from scrapers.core.registry import build_adapter, load_configs

    if not source and not all_sources:
        typer.echo("Pass a source id or --all")
        raise typer.Exit(2)
    store = _store()
    tracker = _health_tracker()
    totals = {"fetched": 0, "new": 0, "changed": 0}
    summary: dict[str, str] = {}
    order: list[str] = []
    groups: dict[str, list] = {}
    for cfg in load_configs():
        if source and cfg.id != source:
            continue
        adapter = build_adapter(cfg)
        if adapter is None:
            typer.secho(f"{cfg.id}: skipped ({cfg.declared_status if cfg.enabled else 'DISABLED'})", fg=typer.colors.YELLOW)
            continue
        if cfg.id == "gem_bids" and hasattr(adapter, "reconcile_refs"):
            from scrapers.core.reconcile import gem_recheck_numbers, read_buyers

            adapter.reconcile_refs = gem_recheck_numbers(store, read_buyers(DATA_DIR), datetime.now().astimezone())
        order.append(cfg.id)
        groups.setdefault(urlparse(cfg.base_url).hostname or cfg.id, []).append((cfg, adapter))
    if not order:
        typer.echo("No enabled source matched the request.")
        raise typer.Exit(2)
    results: queue.Queue = queue.Queue()
    pool = ThreadPoolExecutor(max_workers=max(1, min(workers, len(groups) or 1)), thread_name_prefix="fetch")
    for group in groups.values():
        pool.submit(_fetch_group, group, results)
    for _ in range(len(order)):
        cfg, adapter, outcome, error, latency_ms = results.get()
        typer.echo(f"[{cfg.id}] fetched")
        discovered = new = changed = 0
        ok = True
        issue = None
        captcha_hit = False
        try:
            if error is not None:
                raise error
            if limit:
                outcome.tenders = outcome.tenders[:limit]
            for tender in outcome.tenders:
                merged, changes, is_new = store.upsert(tender)
                discovered += 1
                if is_new:
                    new += 1
                elif changes:
                    changed += 1
            for err in outcome.errors:
                typer.secho(f"  error: {err}", fg=typer.colors.RED)
            ok = outcome.ok
            if not ok:
                issue = next(iter(outcome.errors or outcome.notes), "Source returned incomplete data")
            for note in outcome.notes:
                typer.echo(f"  note: {note}")
            captcha_hit = outcome.captcha_hit
            if outcome.captcha_hit:
                typer.secho("  CAPTCHA encountered - stopped politely", fg=typer.colors.YELLOW)
        except Exception as exc:  # noqa: BLE001 - failure isolation per source
            ok = False
            issue = f"{type(exc).__name__}: {exc}"
            typer.secho(f"  FATAL: {type(exc).__name__}: {exc}", fg=typer.colors.RED)
        network_failure = bool(re.search(r"\b(?:HTTP [45]\d\d|ConnectError|ConnectTimeout|ReadTimeout|NetworkError|RemoteProtocolError|certificate verify failed)\b", issue or "", re.I))
        # A deliberately truncated test run is never a full portal check.
        degraded = limit is None and tracker.record(
            cfg.id,
            ok=ok,
            issue=issue,
            discovered=discovered,
            new_tenders=new,
            changed_tenders=changed,
            http_errors=int(network_failure),
            parser_errors=int(not ok and not network_failure and not captcha_hit),
            captcha_hit=captcha_hit,
            latency_ms=latency_ms,
            parser_version=outcome.tenders[0].provenance.parser_version if outcome and outcome.tenders else None,
        )
        if degraded:
            typer.secho("  ⚠ anomaly detected → DEGRADED", fg=typer.colors.YELLOW)
        typer.echo(f"[{cfg.id}] discovered={discovered} new={new} changed={changed}")
        summary[cfg.id] = f"| {cfg.id} | {'✅' if ok and discovered and not degraded else '⚠️'} | {discovered} | {new} | {changed} |"
        totals["fetched"] += discovered
        totals["new"] += new
        totals["changed"] += changed
        store.commit_state()
    pool.shutdown(wait=True)
    tracker.write()
    typer.echo(f"TOTAL fetched={totals['fetched']} new={totals['new']} changed={totals['changed']}")
    _job_summary(
        ["## Ingestion", "", "| source | ok | discovered | new | changed |", "|---|---|---|---|---|",
         *(summary[c] for c in order),
         "", f"**Total:** {totals['fetched']} fetched, {totals['new']} new, {totals['changed']} changed"]
    )
    exit_code = 0
    if totals["fetched"] == 0:
        # every source failing at once is an outage or a parser break, never a quiet success
        typer.secho("no tenders fetched from any source", fg=typer.colors.RED)
        exit_code = 3
    raise typer.Exit(exit_code)


def _job_summary(lines: list[str]) -> None:
    """Append Markdown to the GitHub Actions job summary when running in CI."""
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a", encoding="utf-8") as fh:
            fh.write("\n".join(lines) + "\n")


# --------------------------------------------------------------------------- quality


@app.command()
def validate() -> None:
    """Validate every stored tender against the canonical JSON schema."""
    import jsonschema

    schema = json.loads((Path(__file__).resolve().parent / "packages/schema/canonical_tender.schema.json").read_text("utf-8"))
    # compile once: jsonschema.validate() re-checks the schema on every call,
    # which made this step take most of an hour at ~60k tenders
    validator_cls = jsonschema.validators.validator_for(schema)
    validator_cls.check_schema(schema)
    validator = validator_cls(schema, format_checker=validator_cls.FORMAT_CHECKER)
    store = _store()
    bad = total = 0
    for cid in list(store._state):
        path = store._tender_path(cid)
        total += 1
        try:
            record = json.loads(gzip.decompress(path.read_bytes()))
        except (OSError, EOFError, ValueError) as exc:
            bad += 1
            typer.secho(f"INVALID {cid}: {exc}", fg=typer.colors.RED)
            continue
        error = jsonschema.exceptions.best_match(validator.iter_errors(record))
        if error is not None:
            bad += 1
            typer.secho(f"INVALID {cid}: {error.message[:140]}", fg=typer.colors.RED)
    typer.echo(f"validated {total} tenders, {bad} invalid")
    raise typer.Exit(1 if bad else 0)


@app.command()
def dedupe() -> None:
    """Level-3 cross-source duplicate grouping over stored data."""
    from scrapers.core.dedupe import deduplicate

    store = _store()
    tenders = []
    for cid in list(store._state):
        t = store.existing(cid)
        if t is not None:
            tenders.append(t)
    _, report = deduplicate(tenders)
    for t in tenders:
        if t.possible_duplicate_group:
            store.upsert(t)
    store.commit_state()
    typer.echo(json.dumps(report.as_dict(), indent=1))


@app.command()
def parse(file: Path = typer.Argument(..., exists=True), tender_id: str | None = None) -> None:  # noqa: B008
    """Parse a downloaded document (PDF/XLSX) to extracted text preview."""
    from scrapers.core.parsers.documents import extract_text, save_extracted_pages

    result = extract_text(file)
    if tender_id is not None:
        if not re.fullmatch("[a-f0-9]{24}", tender_id) or _store().existing(tender_id) is None:
            raise typer.BadParameter("Choose a canonical ID from the tender store")
        readable = [p for p in result.get("pages") or [] if p["text"].strip()]
        if not readable:
            raise typer.BadParameter("Choose a document with readable pages or worksheets")
        path = DATA_DIR / "extracted-text" / f"{tender_id}.json.gz"
        pages = json.loads(gzip.decompress(path.read_bytes())) if path.exists() else []
        retained = [p for p in pages if p.get("doc") != file.name]
        save_extracted_pages(DATA_DIR, tender_id, retained + [dict(p, doc=file.name) for p in readable])
    typer.echo(json.dumps(result, ensure_ascii=False, indent=1)[:4000])


@app.command()
def stats() -> None:
    """Dataset statistics."""
    store = _store()
    by_source: dict[str, int] = {}
    by_status: dict[str, int] = {}
    values = []
    closing_soon = 0
    now = datetime.now().astimezone()
    for cid in list(store._state):
        t = store.existing(cid)
        if t is None:
            continue
        by_source[t.identity.source] = by_source.get(t.identity.source, 0) + 1
        by_status[t.status] = by_status.get(t.status, 0) + 1
        if t.financial.estimated_value:
            values.append(t.financial.estimated_value)
        if (
            t.dates.bid_submission_end
            and t.status == "active"
            and 0 <= (t.dates.bid_submission_end - now).days <= 7
        ):
            closing_soon += 1
    payload = {
        "generated_at": now.isoformat(),
        "total": sum(by_source.values()) or 0,
        "by_source": by_source,
        "by_status": by_status,
        "closing_within_7_days": closing_soon,
        "value_known": len(values),
        "value_total_inr": sum(values) if values else 0,
    }
    typer.echo(json.dumps(payload, indent=1))


# --------------------------------------------------------------------------- AI


@ai_app.command("queue")
def ai_queue(
    reason: str = typer.Option("historical", help="new|changed|closing_soon|historical"),
    limit: int = typer.Option(50),
    task: str = typer.Option("tender_summary"),
) -> None:
    """Enqueue pending tenders for AI enrichment."""
    from opentender_ai.queue import AIQueue

    store = _store()
    queue = AIQueue(DATA_DIR / "ai-queue.jsonl")
    added = 0
    for cid in list(store._state):
        if added >= limit:
            break
        rec = store._state[cid]
        value = rec.get("value")
        is_recent = bool(rec.get("last_seen_at"))
        if reason == "closing_soon":
            closing = rec.get("closing_at")
            if not closing:
                continue
        if queue.enqueue(task, cid, reason=reason, payload_hash=rec.get("content_hash", ""), value=value):
            added += 1
        del is_recent
    queue.persist_pending()
    typer.echo(f"enqueued {added}; {json.dumps(queue.status())}")


@ai_app.command("run")
def ai_run(max_tasks: int = typer.Option(20), reserve_for_interactive: bool = typer.Option(True)) -> None:
    """Process the AI queue within today's request budget."""
    from opentender_ai.budget import AIBudgetManager
    from opentender_ai.cache import AICache
    from opentender_ai.provider import OpenRouterProvider, available
    from opentender_ai.queue import AIQueue
    from opentender_ai.tasks import AITaskRunner

    if not available():
        typer.secho("OPENROUTER_API_KEY not set - AI disabled; pipeline continues without it.", fg=typer.colors.YELLOW)
        raise typer.Exit(0)
    max_per_day = int(os.environ.get("MAX_AI_REQUESTS_PER_DAY", "40"))
    budget = AIBudgetManager(STATUS_DIR / "ai-budget.json", max_requests_per_day=max_per_day)
    cache = AICache(DATA_DIR / "ai-cache")
    provider = OpenRouterProvider()
    runner = AITaskRunner(provider=provider, cache=cache, budget=budget)
    queue = AIQueue(DATA_DIR / "ai-queue.jsonl")
    store = _store()
    done = failed = 0
    processed_ids: set[str] = set()
    while done + failed < max_tasks:
        item = queue.pop_next()
        if item is None:
            break
        tender = store.existing(item.canonical_id)
        if tender is None:
            queue.mark_done(item)
            continue
        meta = {
            "title": tender.procurement.title,
            "authority": tender.organization.authority,
            "state": tender.geography.state,
            "value_inr": tender.financial.estimated_value,
            "emd_inr": tender.financial.emd_amount,
            "tender_fee": tender.financial.tender_fee,
            "closing_at": str(tender.dates.bid_submission_end),
            "category": tender.procurement.category,
            "source": tender.identity.source,
            "official_url": tender.provenance.official_source_url,
        }
        chunks = _evidence_chunks(tender.canonical_id)
        result = runner.run_task(
            item.task,
            tender_meta=meta,
            chunks=chunks,
            payload_fingerprint=tender.provenance.content_hash,
            reserved=(item.priority_name == "user_requested"),
        )
        if result.ok:
            out_path = DATA_DIR / "hot" / ".ai" / f"{item.canonical_id}.{item.task}.json"
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_text(json.dumps(result.output, ensure_ascii=False), "utf-8")
            queue.mark_done(item)
            done += 1
            typer.echo(f"ok {item.task} {item.canonical_id} ({result.model}, cache={'hit' if result.from_cache else 'miss'})")
        else:
            failed += 1
            typer.secho(f"fail {item.task} {item.canonical_id}: {result.error}", fg=typer.colors.RED)
            if result.error and "budget" in result.error.lower():
                queue.push_back(item)
                break
            # malformed output twice: drop after recording
            queue.mark_done(item)
        processed_ids.add(item.canonical_id)
    queue.persist_pending()
    budget.persist()
    typer.echo(f"AI run complete: done={done} failed={failed}; budget={json.dumps(budget.snapshot())}")


@ai_app.command("status")
def ai_status() -> None:
    from opentender_ai.queue import AIQueue

    queue = AIQueue(DATA_DIR / "ai-queue.jsonl")
    budget_file = STATUS_DIR / "ai-budget.json"
    budget = json.loads(budget_file.read_text("utf-8")) if budget_file.exists() else {}
    typer.echo(json.dumps({"queue": queue.status(), "budget": budget}, indent=1))


def _evidence_chunks(canonical_id: str):
    from opentender_ai.tasks import EvidenceChunk

    chunks_file = DATA_DIR / "indexes" / "chunks" / f"{canonical_id}.json.gz"
    out = []
    if chunks_file.exists():
        raw = json.loads(gzip.decompress(chunks_file.read_bytes()))
        for ch in raw[:12]:
            out.append(EvidenceChunk(document_title=ch["doc"], page=ch.get("page"), text=ch["text"]))
    return out


# --------------------------------------------------------------------------- index & feeds


@app.command("collect-evidence")
def collect_documents(limit: int = typer.Option(10, min=1)) -> None:
    """Collect linked public GeM PDFs and prepare page-cited evidence."""
    from scrapers.core.evidence import collect_evidence

    store = _store()
    attempted, collected = collect_evidence(store, limit)
    chunks = _build_chunk_indexes(store)
    typer.echo(f"Collected {collected}/{attempted} documents, indexed {chunks} chunks")


@app.command("email-alerts")
def email_alerts(subscriptions: Path = typer.Argument(..., exists=True), send: bool = False) -> None:  # noqa: B008
    """Preview opted-in email digests, or deliver with --send and operator-configured SMTP."""
    from opentender_services.alerts import dispatch

    messages, count = dispatch(DATA_DIR, subscriptions, send=send)
    typer.echo(f"{'Delivered' if send else 'Preview'}: {messages} digests, {count} matches")


@app.command("serve-api")
def serve_api(host: str = "127.0.0.1", port: int = 8000) -> None:
    """Serve the client API, private-sector notices and API documentation (services extra)."""
    import uvicorn
    from opentender_services.api import application

    uvicorn.run(application(DATA_DIR), host=host, port=port)


@app.command("publisher-key")
def publisher_key(name: str = typer.Argument(...)) -> None:
    """Issue a private-sector publisher a bearer key for its organisation (services extra)."""
    from opentender_services.api import issue_key

    if not name.strip():
        raise typer.BadParameter("Provide an organisation name")
    typer.echo(issue_key(DATA_DIR, name.strip()))


@app.command("revoke-publisher-keys")
def revoke_publisher_keys(name: str = typer.Argument(...)) -> None:
    """Revoke every publishing key previously issued for this organisation."""
    from opentender_services.api import revoke_keys

    typer.echo(f"Revoked {revoke_keys(DATA_DIR, name.strip())} keys")


@app.command("serve-mcp")
def serve_mcp() -> None:
    """Start a read-only MCP server on stdio for this local index (services extra)."""
    from opentender_services.mcp_server import serve

    serve(DATA_DIR)


@app.command("india-awards")
def india_awards(pages: int = typer.Option(3, min=1, max=20)) -> None:
    """Refresh and backfill World Bank-financed contracts awarded in India."""
    from scrapers.adapters.world_bank import write_indian_awards

    count = write_indian_awards(DATA_DIR / "public" / "india-awards.json", pages=pages)
    typer.echo(f"Indexed {count} World Bank contract awards in India")


@app.command("refresh-buyers")
def refresh_buyers(limit: int = typer.Option(20, min=1, max=100)) -> None:
    """Refresh supported official buyers independently. Limit applies to each buyer."""
    from scrapers.adapters import irel, seci
    from scrapers.core.reconcile import read_buyers, recent_mirrors, update_buyers

    candidates = recent_mirrors(_store())
    successes = 0
    tracker = _health_tracker()
    for name, collect, portal in (("SECI", seci.fetch_seci, seci.LISTING), ("IREL", irel.fetch_irel, irel.LISTING)):
        source = name.lower()
        previous = read_buyers(DATA_DIR)
        try:
            fresh = collect(candidates, limit=limit)
            for item in fresh.values():
                item["source"] = source
            count = update_buyers(DATA_DIR, fresh)
            changed = sum(previous[key].get("modified_at") != fresh[key]["modified_at"]
                          for key in previous.keys() & fresh.keys())
            tracker.record(source, ok=True, discovered=count, new_tenders=len(fresh.keys() - previous.keys()),
                           changed_tenders=changed, name=name, portal_url=portal)
            typer.echo(f"Updated {count} {name} notices")
            successes += 1
        except Exception as exc:  # an outage at one buyer should not remove evidence from another
            tracker.record(source, ok=False, discovered=0, new_tenders=0, changed_tenders=0, issue=str(exc)[:240],
                           name=name, portal_url=portal)
            typer.echo(f"{name} refresh failed, keeping previous evidence. {exc}", err=True)
    tracker.write()
    if not successes:
        raise typer.Exit(3)


@app.command("domestic-awards")
def domestic_awards() -> None:
    """Merge the public MSTC concluded-contract register with the Indian award index."""
    from scrapers.adapters.mstc_awards import refresh_mstc_awards

    count = refresh_mstc_awards(DATA_DIR / "public" / "india-awards.json")
    typer.echo(f"Imported {count} MSTC contracts")


@app.command("global-notices")
def global_notices(pages: int = typer.Option(5, min=1, max=20)) -> None:
    """Refresh the separate World Bank notices and awards dataset."""
    from scrapers.adapters.world_bank import write_notices

    count = write_notices(DATA_DIR / "public" / "world-bank.json", pages=pages)
    typer.echo(f"Published {count} World Bank notices")


@app.command("build-index")
def build_index(
    retention_days: int = typer.Option(30, help="Drop tenders that closed more than N days ago from the frontend index."),
    max_drop: float = typer.Option(0.5, help="Refuse to publish if the index shrinks by more than this fraction."),
    force: bool = typer.Option(False, help="Publish even when the quality gate fails."),
    skip_store_shards: bool = typer.Option(False, "--skip-store-shards", help="Skip the separate full-store export."),
) -> None:
    """Generate frontend datasets + evidence chunk indexes + feeds."""
    store = _store()
    count, previous = _write_search_docs(store, retention_days=retention_days, max_drop=max_drop, force=force)
    if not skip_store_shards:
        store.export_hot_shards(DATA_DIR / "index")
    _job_summary(["## Index", "", f"{count} tenders published (previous: {previous if previous is not None else 'n/a'})"])
    n_chunks = _build_chunk_indexes(store)
    typer.echo(f"index built: {count} searchable tenders, {len(store._state)} in store, {n_chunks} evidence chunks")


def _portal_timestamp(value: datetime | None) -> str | None:
    if value is None:
        return None
    return value.isoformat(timespec="auto" if value.second or value.microsecond else "minutes")


def _write_search_docs(store, *, retention_days: int, max_drop: float, force: bool) -> tuple[int, int | None]:
    from scrapers.core.dates import IST
    from scrapers.core.geo import infer_geography
    from scrapers.core.reconcile import read_buyers, reconcile, searchable_evidence

    out_dir = DATA_DIR / "indexes"
    out_dir.mkdir(parents=True, exist_ok=True)
    meta_path = out_dir / "search-docs.meta.json"
    previous = None
    if meta_path.exists():
        try:
            previous = int(json.loads(meta_path.read_text("utf-8"))["count"])
        except (ValueError, KeyError, TypeError):
            previous = None
    now = datetime.now().astimezone()
    horizon = now.timestamp() - retention_days * 86400
    docs = []
    for cid in sorted(store._state):
        state = store._state[cid]
        if state.get("source") != "cppp_epublish" and state.get("closing_at") and (
            datetime.fromisoformat(state["closing_at"]).timestamp() < horizon
        ):
            continue
        rec = store.existing(cid)
        if rec is None:
            continue
        closing = rec.dates.bid_submission_end
        # Apply the final retention and status checks after checking buyer extensions.
        if closing is not None and closing.timestamp() < horizon and rec.identity.source != "cppp_epublish":
            continue
        status = rec.status
        ai_summary = _load_ai_artifact(cid, "tender_summary")
        eligibility = _load_ai_artifact(cid, "eligibility_extraction") or _load_ai_artifact(cid, "summary")
        risk = _load_ai_artifact(cid, "risk_analysis")
        doc = {
            "id": cid,
            "title": rec.procurement.title,
            "authority": rec.organization.authority,
            "state": rec.geography.state,
            "city": rec.geography.city,
            "category": rec.procurement.category,
            "type": rec.procurement.procurement_type,
            "value": rec.financial.estimated_value,
            "emd": rec.financial.emd_amount,
            "fee": rec.financial.tender_fee,
            "published_at": _portal_timestamp(rec.dates.published_at),
            "closing_at": _portal_timestamp(closing),
            "pre_bid_meeting_at": _portal_timestamp(rec.dates.pre_bid_meeting_at),
            "bid_start_at": _portal_timestamp(rec.dates.bid_submission_start),
            "opening_at": _portal_timestamp(rec.dates.bid_opening_at),
            "status": status,
            "source": rec.identity.source,
            "portal": rec.identity.source_portal,
            "ref": rec.identity.reference_number,
            # GePNIC keys records by their public Tender ID (e.g. 2026_LSGD_875715_6); expose it so
            # users can search for it. Provisional keys ("hash:", "bid:") are internal only.
            "tender_number": rec.identity.tender_number
            or (None if rec.identity.source_tender_id.startswith(("hash:", "bid:")) else rec.identity.source_tender_id),
            "url": rec.provenance.official_source_url,
            "first_seen_at": rec.provenance.first_seen_at.isoformat(),
            "last_seen_at": store.last_seen_at(cid) or rec.provenance.last_seen_at.isoformat(),
            "documents": [d.model_dump(mode="json") for d in rec.documents],
            "corrigenda": [c.model_dump(mode="json") for c in rec.corrigenda
                            if "frontendlatestactivecorrigendums" not in (c.source_url or "").lower()],
            "prequalification_text": rec.eligibility.prequalification_text,
            "turnover_requirement": rec.eligibility.turnover_requirement_text,
            "experience_requirement": rec.eligibility.experience_requirement_text,
            "performance_security_pct": rec.financial.performance_security_pct,
            "clarification_end": _portal_timestamp(rec.dates.clarification_end),
            "changes": store._state[cid].get("changes", []),
            "award": rec.award.model_dump(mode="json") if rec.award else None,
            "ai": {
                "summary": ai_summary,
                "eligibility": eligibility,
                "risk": risk,
            },
        }
        if rec.geography.district:
            doc["district"] = rec.geography.district
        if not rec.geography.state:
            # central/PSU/GeM sources carry no state: infer it deterministically (never overrides an adapter)
            tag = infer_geography(rec)
            if tag is not None:
                doc["state"] = tag.state
                doc["state_inferred"] = True
                if tag.district and not rec.geography.district:
                    doc["district"] = tag.district
        docs.append(doc)
    docs = reconcile(docs, read_buyers(DATA_DIR), now)
    docs = [d for d in docs if not d.get("closing_at") or datetime.fromisoformat(d["closing_at"]).timestamp() >= horizon]
    text_dir = DATA_DIR / "extracted-text"
    available = {f.name.removesuffix(".json.gz") for f in text_dir.glob("*.json.gz")}
    for d in docs:
        # The canonical store uses datetimes. Restore the original precision in
        # every public artifact, so a calendar date never becomes a bid time.
        if d["source"] in ("world_bank_india", "surat_municipal", "sccl_civil") and d.get("published_at"):
            d["published_at"] = d["published_at"][:10]
        if d["source"] == "sccl_civil" and d.get("closing_at"):
            d["closing_at"] = d["closing_at"][:10]
            today = now.astimezone(IST).date().isoformat()
            if d["status"] in ("active", "unknown", "closed") and d["closing_at"] <= today:
                d["status"] = "unknown" if d["closing_at"] == today else "closed"
        searchable_evidence(d, text_dir, available)
    # quality gate (spec 8/46): never overwrite a good dataset with an empty or collapsed one
    collapsed = previous is not None and previous > 0 and len(docs) < previous * (1 - max_drop)
    if not force and (not docs or collapsed):
        typer.secho(
            f"quality gate failed: {len(docs)} tenders (previous {previous}); keeping the published index",
            fg=typer.colors.RED,
        )
        raise typer.Exit(4)
    _write_detail_shards(docs, DATA_DIR / "details")
    slim = []
    for d in docs:
        item = {k: v for k, v in d.items() if k not in DETAIL_FIELDS}
        # The list displays discovery times to the minute. Atom uses the full instant.
        for name in ("city", "turnover_requirement", "experience_requirement"):
            if not item.get(name):
                item.pop(name, None)
        for name in ("pre_bid_meeting_at", "last_seen_at", "fee", "clarification_end"):
            if d.get(name) is not None:
                item[name] = d[name]
        item["first_seen_at"] = datetime.fromisoformat(d["first_seen_at"]).isoformat(timespec="minutes")
        slim.append(item)
    blob = gzip.compress(json.dumps(slim, ensure_ascii=False).encode("utf-8"), mtime=0)
    (out_dir / "search-docs.json.gz").write_bytes(blob)
    metadata = {"count": len(docs), "sha256": hashlib.sha256(blob).hexdigest()}
    (out_dir / "search-docs.meta.json").write_text(json.dumps(metadata, indent=1), "utf-8")
    # Keep the original file for clients and services. The browser only needs the
    # smaller active part before displaying useful results on a slow connection.
    parts = write_search_parts(out_dir, slim)
    manifest = {
        "parts": parts,
        "generated_at": now.isoformat(), "total_tenders": len(docs), "stored_tenders": len(store._state),
        "sources_in_index": len({row["source"] for row in docs}),
        "tenders_with_estimates": sum(row["value"] is not None for row in docs),
        "file": "search-docs.json.gz", "sha256": metadata["sha256"],
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=1), "utf-8")
    _write_feeds(docs, DATA_DIR / "feeds")
    _write_digest(docs, now)
    return len(docs), previous


def write_search_parts(out_dir: Path, rows: list[dict]) -> dict:
    parts = {}
    for key in ("active", "history"):
        items = [row for row in rows if (row["status"] == "active") == (key == "active")]
        raw = json.dumps(items, ensure_ascii=False, separators=(",", ":")).encode()
        digest = hashlib.sha256(raw).hexdigest()
        file = f"{key}-{digest[:16]}.json.gz"
        (out_dir / file).write_bytes(gzip.compress(raw, compresslevel=5, mtime=0))
        parts[key] = {"file": file, "count": len(items)}
    return parts


# Fields only the tender page needs. They ship in 256 small shards keyed by the
# first two hex chars of the id, so the list every visitor downloads stays slim
# at ~60k tenders (spec 37: no gigantic homepage dataset).
DETAIL_FIELDS = ("changes", "documents", "ai", "award", "portal", "fee", "pre_bid_meeting_at", "opening_at",
                 "bid_start_at", "last_seen_at", "evidence", "corrigenda", "clarification_end", "performance_security_pct",
                 "prequalification_text")


def _write_detail_shards(docs: list[dict], out_dir: Path) -> None:
    import shutil

    shutil.rmtree(out_dir, ignore_errors=True)  # ids that left the index must not linger
    out_dir.mkdir(parents=True, exist_ok=True)
    shards: dict[str, dict[str, dict]] = {}
    for d in docs:
        shards.setdefault(d["id"][:2].lower(), {})[d["id"]] = {k: d[k] for k in DETAIL_FIELDS if k in d}
    for key, payload in shards.items():
        blob = gzip.compress(json.dumps(payload, ensure_ascii=False).encode("utf-8"), mtime=0)
        (out_dir / f"{key}.json.gz").write_bytes(blob)


# --------------------------------------------------------------------------- atom feeds (spec #22)

FEED_LIMIT = 200
_ATOM_NS = "http://www.w3.org/2005/Atom"
_XML_BAD = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]")


def _slug(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")


def _xml_text(value) -> str:
    """Strip characters XML 1.0 cannot carry; escaping itself is done by ElementTree."""
    return _XML_BAD.sub("", str(value))


def _feed_updated(doc: dict) -> str:
    """Keep the original publication stable across routine rechecks of the same notice."""
    dates = [doc["first_seen_at"]]
    if doc.get("latest_change_at"):
        dates.append(doc["latest_change_at"])
    dates.extend(c["published_at"] for c in doc.get("corrigenda", []) if c.get("published_at"))
    return max(dates, key=lambda stamp: datetime.fromisoformat(stamp).timestamp())


def _atom_feed(title: str, feed_id: str, docs: list[dict]) -> bytes:
    import xml.etree.ElementTree as ET

    ET.register_namespace("", _ATOM_NS)
    feed = ET.Element(f"{{{_ATOM_NS}}}feed")

    def add(parent, tag, text=None, **attrs):
        el = ET.SubElement(parent, f"{{{_ATOM_NS}}}{tag}", {k: _xml_text(v) for k, v in attrs.items()})
        if text is not None:
            el.text = _xml_text(text)
        return el

    add(feed, "title", title)
    add(feed, "id", f"urn:opentender-india:feed:{feed_id}")
    add(feed, "updated", max(map(_feed_updated, docs), key=lambda stamp: datetime.fromisoformat(stamp).timestamp(),
                             default="1970-01-01T00:00:00+00:00"))
    for d in docs:
        entry = add(feed, "entry")
        add(entry, "title", d.get("title") or "Untitled tender")
        add(entry, "id", f"urn:opentender-india:tender:{d['id']}")
        add(entry, "updated", _feed_updated(d))
        add(entry, "published", d["first_seen_at"])
        url = d.get("url") or ""
        if url.startswith(("http://", "https://")):  # never emit javascript:/data: links from scraped text
            add(entry, "link", rel="alternate", href=url)
        if d.get("replaced_by") and (d.get("buyer_url") or "").startswith(("http://", "https://")):
            add(entry, "link", rel="related", href=d["buyer_url"])
        add(entry, "author").append(_name_el(d.get("authority") or d.get("portal") or "Unknown authority"))
        parts = [
            f"Authority: {d.get('authority') or 'n/a'}",
            f"Status: {d.get('status') or 'unknown'}",
            *([f"Replacement: {d['replaced_by']}"] if d.get("replaced_by") else []),
            f"Closing: {d.get('closing_at') or 'n/a'}",
            f"Tender number: {d.get('tender_number') or 'n/a'}",
            f"Official link: {url or 'n/a'}",
        ]
        add(entry, "summary", "\n".join(parts), type="text")
    ET.indent(feed)
    return ET.tostring(feed, encoding="utf-8", xml_declaration=True)


def _name_el(text: str):
    import xml.etree.ElementTree as ET

    el = ET.Element(f"{{{_ATOM_NS}}}name")
    el.text = _xml_text(text)
    return el


def _write_feeds(docs: list[dict], out_dir: Path) -> None:
    """data/feeds/all.xml, source-<id>.xml, state-<slug>.xml and index.json (newest first)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    for old in list(out_dir.glob("*.xml")) + list(out_dir.glob("index.json")):
        old.unlink()  # feeds for sources/states that vanished must not linger
    newest = sorted(docs, key=lambda d: (d["first_seen_at"], d["id"]), reverse=True)
    groups: list[tuple[str, str, list[dict]]] = [("OpenTender India - all tenders", "all", newest)]
    changed = [d for d in newest if d.get("change_count") or d.get("corrigenda_count")]
    if changed:
        changed.sort(key=lambda d: datetime.fromisoformat(_feed_updated(d)).timestamp(), reverse=True)
        groups.append(("OpenTender India - changes and amendments", "changes", changed))
    by_source: dict[str, list[dict]] = {}
    by_state: dict[str, list[dict]] = {}
    for d in newest:
        if d.get("source"):
            by_source.setdefault(d["source"], []).append(d)
        if d.get("state"):
            by_state.setdefault(d["state"], []).append(d)
    for src in sorted(by_source):
        groups.append((f"OpenTender India - source {src}", f"source-{_slug(src)}", by_source[src]))
    seen: set[str] = set()
    for state in sorted(by_state):
        slug = _slug(state)
        if not slug or slug in seen:
            continue
        seen.add(slug)
        groups.append((f"OpenTender India - {state}", f"state-{slug}", by_state[state]))
    index = []
    for title, name, items in groups:
        (out_dir / f"{name}.xml").write_bytes(_atom_feed(title, name, items[:FEED_LIMIT]))
        index.append({"title": title, "path": f"feeds/{name}.xml"})
    (out_dir / "index.json").write_text(json.dumps(index, indent=1, ensure_ascii=False), "utf-8")


def _load_ai_artifact(cid: str, task: str):
    p = DATA_DIR / "hot" / ".ai" / f"{cid}.{task}.json"
    if p.exists():
        try:
            return json.loads(p.read_text("utf-8"))
        except Exception:  # noqa: BLE001
            return None
    return None


def _build_chunk_indexes(store) -> int:
    """Deterministic page-preserving chunks of extracted document text (spec #25)."""
    from scrapers.core.parsers.documents import chunk_extracted_text

    out_dir = DATA_DIR / "indexes" / "chunks"
    out_dir.mkdir(parents=True, exist_ok=True)
    count = 0
    text_dir = DATA_DIR / "extracted-text"
    if not text_dir.exists():
        return 0
    for tfile in sorted(text_dir.glob("*.json.gz")):
        cid = tfile.name.removesuffix(".json.gz")
        if cid not in store._state:
            continue
        try:
            pages = json.loads(gzip.decompress(tfile.read_bytes()))
        except Exception:  # noqa: BLE001, S112
            continue
        chunks = chunk_extracted_text(pages)
        if chunks:
            blob = gzip.compress(json.dumps(chunks, ensure_ascii=False).encode("utf-8"), mtime=0)
            (out_dir / f"{cid}.json.gz").write_bytes(blob)
            count += len(chunks)
    return count


def _write_digest(docs: list[dict], generated_at: datetime) -> None:
    """Use the same reconciled status, amounts and deadlines bidders see in search."""
    from scrapers.core.dates import IST, parse_datetime

    now = generated_at.astimezone(IST)
    lines = [
        "# OpenTender India — Daily Digest",
        "",
        f"_Generated {now.strftime('%d %b %Y %H:%M IST')} from public portal data._",
        "",
    ]
    new, closing = [], []
    for doc in docs:
        if doc["status"] != "active":
            continue
        if datetime.fromisoformat(doc["first_seen_at"]).astimezone(IST).date() == now.date():
            new.append(doc)
        deadline = parse_datetime(doc.get("closing_at"))
        if deadline and now < deadline <= now + timedelta(days=7):
            closing.append(doc)
    for title, items in (("New Today", new), ("Closing Soon (7 days)", closing)):
        lines.append(f"## {title} ({len(items)})")
        lines.append("")
        for item in sorted(items, key=lambda x: x.get("value") or 0, reverse=True)[:15]:
            value = f"₹{item['value'] / 1e7:.2f} Cr" if item.get("value") is not None else "value not disclosed"
            deadline = parse_datetime(item.get("closing_at"))
            pattern = "%d %b (verify time)" if len(item.get("closing_at") or "") == 10 else "%d %b %H:%M IST"
            close = deadline.strftime(pattern) if deadline else "—"
            title_text = _xml_text(item.get("title") or "Untitled").replace("[", "（").replace("]", "）")
            url = item.get("url") or ""
            link = f"[{title_text}]({url})" if url.startswith(("http://", "https://")) else title_text
            lines.append(f"- {link} — {item.get('authority') or ''} — {value} — closes {close}")
        if not items:
            lines.append("- none")
        lines.append("")
    feeds_dir = STATUS_DIR / "feeds"
    feeds_dir.mkdir(parents=True, exist_ok=True)
    target = feeds_dir / "daily-digest.md"
    text = "\n".join(lines)
    if target.exists():
        # the "_Generated ..._" stamp alone must not turn a no-op run into a commit
        strip = lambda t: "\n".join(x for x in t.splitlines() if not x.startswith("_Generated "))  # noqa: E731
        if strip(target.read_text("utf-8")) == strip(text):
            return
    target.write_text(text, "utf-8")


@app.command()
def version() -> None:
    from scrapers import __version__

    typer.echo(f"opentender-india {__version__}")


@app.command()
def archive(
    older_than_days: int = typer.Option(180, help="Archive closed tenders not seen in N days."),
    compact: bool = typer.Option(True, help="Write gzip partitions by source/year/month."),
) -> None:
    """Move stale closed tenders from hot storage into compressed archives."""
    import gzip as _gzip
    from collections import defaultdict

    store = _store()
    now = datetime.now().astimezone()
    cutoff = now.timestamp() - older_than_days * 86400
    archived: dict[str, list[dict]] = defaultdict(list)
    removed = 0
    for cid in list(store._state):
        rec = store._state[cid]
        last_seen = rec.get("closing_at") or ""
        try:
            ts = datetime.fromisoformat(last_seen).timestamp() if last_seen else 0
        except ValueError:
            continue
        # stored status can stay "active" after a tender leaves the listings, so go by the deadline
        if not ts or ts > cutoff:
            continue
        tender = store.existing(cid)
        if tender is None:
            continue
        key = f"{tender.identity.source}/{ts and datetime.fromtimestamp(ts, tz=now.tzinfo).strftime('%Y/%m')}"
        archived[key].append(json.loads(tender.model_dump_json()))
        path = store._tender_path(cid)
        if path.exists():
            path.unlink()
        del store._state[cid]
        removed += 1
    if compact and archived:
        for key, records in sorted(archived.items()):
            out = ROOT / "archive" / f"{key.replace('/', '_')}.json.gz"
            out.parent.mkdir(parents=True, exist_ok=True)
            if out.exists():  # partitions accumulate across runs; never overwrite earlier records
                merged = {r["canonical_id"]: r for r in json.loads(_gzip.decompress(out.read_bytes()))}
                merged.update({r["canonical_id"]: r for r in records})
                records = list(merged.values())
            blob = _gzip.compress(json.dumps(records, ensure_ascii=False).encode(), mtime=0)
            out.write_bytes(blob)
    store.commit_state()
    typer.echo(f"archived {removed} tenders into {len(archived)} partition(s)")


def app_main() -> None:
    app()


if __name__ == "__main__":
    app_main()
