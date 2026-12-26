# OpenTender India

Search Indian public tenders, compare deadlines and track a bid from the first
notice through the latest amendment. Search and bid planning work without an AI key.

[Open the live site](https://sdivyanshu90.github.io/opentender-india/) ·
[Search tips](#search-and-track-a-bid) ·
[Run locally](#quick-start)

## Find and track a solar tender in 59 seconds

[![Watch the OpenTender India walkthrough with AI narration and English captions](docs/media/opentender-india.png)][demo]

[Watch in your browser][demo] ·
[Download MP4 (9 MB)](docs/media/opentender-india.mp4?raw=true) ·
[Transcript and step-by-step guide](docs/walkthrough.md) ·
[English captions](docs/media/opentender-india.en.vtt)

Follow a 700 MW solar project from search to bid planning. Compare deadlines,
check an amendment and assign a review task. The video uses AI narration and
English captions. It shows the [26 December 2026 review build](docs/coverage-and-qa.md).
Live results can differ. The [tagged review build](https://github.com/sdivyanshu90/opentender-india/tree/review/pending-feeds-2026-12-26)
preserves the five experimental feeds, the SECI and IREL buyer lookups and
the MSTC awards prototype pending source review.

[demo]: https://cdn.jsdelivr.net/gh/sdivyanshu90/opentender-india@732dee7156336f8ff0a51f07261f6051eb21a126/docs/media/opentender-india.mp4

> OpenTender India is an independent open-source project and is not affiliated
> with the Government of India or any procurement authority.
> Always verify tender information on the linked official portal before making
> procurement decisions or submitting a bid.

[![ci](https://github.com/sdivyanshu90/opentender-india/actions/workflows/ci.yml/badge.svg)](https://github.com/sdivyanshu90/opentender-india/actions/workflows/ci.yml)
[License: AGPL-3.0](LICENSE) · Runs at **₹0/month** baseline infrastructure cost.

## Coverage

On 26 December 2026 the [published index](https://sdivyanshu90.github.io/opentender-india/data/index/manifest.json) contained 60,744 searchable records from 54 sources, with 1,859 marked active at generation. The [source report](https://sdivyanshu90.github.io/opentender-india/data/status-sources.json) showed 1,123 discoveries from CPPP ePublishing and zero from the dedicated GeM adapter. Some CPPP notices carry GeM references. Coverage and freshness vary by source.

The [national coverage review](docs/coverage-and-qa.md) measures five experimental feeds against that release. The [state and portal inventory](docs/nationwide-source-gaps.md) covers all 36 states and union territories, including those without a direct feed. In the updated app, open **Sources → States & union territories** to check local counts, import health and official links.

The [eight-platform comparison](docs/platform-comparison.md) checks search, deadlines, document access and pricing against TenderKart, Tender247, BidAssist, TenderTiger, TenderDetail, TendersOnTime, GeM and CPPP. The [implementation and validation report](docs/search-upgrade.md) describes the local changes, observed improvements and outstanding coverage gaps. The [earlier TenderKart review](docs/tenderkart-comparison.md#running-the-optional-services) includes setup instructions for the optional services.

---

## Search and track a bid

1. Paste a CPPP tender ID, GeM number, reference or supported buyer ID. For discovery, try `road construction Maharashtra above ₹1 crore` or `"solar power" -rental`.
2. Choose **Work title** to remove matches from buyer names. **Documents** and **BOQ** search indexed names and excerpts when available. Open **Filters** on mobile for state, status, exclusions and custom IST closing dates.
3. Select up to five tenders and choose **Compare**. Check online and hard-copy deadlines separately. Open a notice to review EMD terms, pre-bid meetings, documents, eligibility and amendments. Follow the source link to verify the current version and submission instructions.
4. Save the search or bookmark a notice. **Saved** shows changes since review, task owners, evidence, deadlines and follow-ups. Export a backup before moving browsers. These items live on the device.
5. Use **Sources** to check import age, active coverage and financial completeness. **Indian awards** separates observed prices, L1 information and confirmed recipients.

## What it does

- **One search across official portals** — a single query over CPPP
  ePublishing, NIC GePNIC state and PSU portals, and public notice pages. Each source reports its latest ingestion outcome.
- **Deterministic first, AI second** — dates, amounts (₹ lakh/crore), tender
  numbers, deduplication and change detection are parsed deterministically.
  AI is reserved for summarisation, eligibility extraction and risk analysis —
  always with citations into document evidence, `NOT_FOUND` when absent.
- **Corrigendum intelligence** — every tender behaves like a versioned record:
  field-level diffs, severity classification and change timelines.
- **Company matching on-device** — an optional local profile ranks "For You"
  opportunities with explainable scores. Nothing personal leaves your browser.
- **Works without AI** — search, filters, bookmarks, saved searches, calendar
  exports, CSV/JSON export and source-health transparency all function with AI
  disabled or unavailable.

## Architecture at a glance

```mermaid
flowchart LR
  subgraph Portals["Official portals"]
    GEM[GeM BidPlus]
    CPPP[CPPP ePublishing]
    ST[GePNIC states / PSUs]
  end
  subgraph Actions["GitHub Actions (daily + weekly)"]
    FETCH[opentender fetch] --> NORM[validate → dedupe → diff]
    NORM --> AI[budgeted OpenRouter enrichment]
    AI --> IDX[build-index + quality gate]
    CACHE[(Actions cache: tender store)] <--> FETCH
    IDX --> ART[site-data artifact]
  end
  subgraph Pages["GitHub Pages (static)"]
    ART --> DEPLOY[deploy.yml] --> WEB[React PWA · MiniSearch local search]
    WEB --> IDB[(IndexedDB: bookmarks · profile · notes)]
  end
  CPPP --> FETCH
  ST --> FETCH
  GEM -.runner-dependent.-> FETCH
  OR[OpenRouter] -.project key, budgeted.-> AI
  OR2[OpenRouter] -.user's own key (BYOK).-> WEB
```

Deep dive: [docs/architecture.md](docs/architecture.md) · decisions in
[docs/adr/](docs/adr/) · portal research in
[docs/source-research.md](docs/source-research.md).

## Repository layout

```text
apps/web            React + TS + Vite + Tailwind frontend (static)
packages/schema     Canonical tender JSON Schema (+ mirrors)
packages/ai         AI layer: provider router, budget, cache, queue, prompts
scrapers/core       Adapter framework, models, parsers, store, health
scrapers/adapters   GePNIC generic adapter, GeM adapter
scrapers/configs    Per-source YAML configuration
cli.py              `opentender` command-line interface
data/               Local tender store + generated indexes (git-ignored; see Storage model)
archive/            Immutable monthly partitions of long-closed tenders (committed)
status/             Source health, AI budget, feeds (committed)
docs/               Research reports, architecture, ADRs
tests/              Fixture-driven parser tests + AI-layer tests
.github/workflows   fetch / reconcile / source-health / archive / ci / deploy
```

## Quick start

### Frontend

```bash
cd apps/web
npm install
npm run seed     # labelled synthetic fixtures for local dev (never shipped as real data)
npm run dev      # http://localhost:5173
```

Without a generated dataset the app shows clearly-marked fixture data with a
banner. Production datasets come from the ingestion pipeline.

### Ingestion pipeline

```bash
pip install -e ".[dev]"
opentender sources          # list registered sources + statuses
opentender health           # smoke-test every portal
opentender fetch --all      # polite crawl of permitted sources
opentender india-awards     # World Bank contracts in India
opentender global-notices   # World Bank notices and awards
opentender collect-evidence --limit 10
opentender validate         # validate stored data against canonical schema
opentender dedupe           # cross-source possible-duplicate groups
opentender build-index      # generate frontend datasets + digest
opentender stats
python scripts/audit-coverage.py > data/public/coverage.json
```

`opentender fetch --all` walks GePNIC portals through their "Tenders by
Organisation" pages: largest organisations first, capped per portal by `max_orgs` (200 for CPPP ePublishing and 60 for many state portals). Set `OPEN_TENDER_MAX_ORGS` to override the cap, for example
`OPEN_TENDER_MAX_ORGS=100000` to walk every organisation (what the weekly
reconcile does). A single source: `opentender fetch gepnic_kerala`. Exit codes:
`0` ok, `2` no source given, `3` nothing was fetched from any source.

`opentender build-index` writes `data/indexes/search-docs.json.gz` and its
`.meta.json`. The browser reads `manifest.json` in the same directory, loads a
versioned active file first and fills in history in the background. The full
file supports older clients and recovery when the release changes mid-load.
Search-result exports wait for the full release. The changes feed is
`data/feeds/changes.xml` when a release has revisions or published amendments.

### Index options

| Option | Default | Effect |
|---|---|---|
| `--retention-days` | 30 | drop tenders that closed more than N days ago from the browser index (they stay in the store/archive) |
| `--max-drop` | 0.5 | quality gate: refuse to publish if the index shrinks by more than this fraction versus the previous build |
| `--force` | off | publish even if the gate fails |
| `--skip-store-shards` | off | skip the separate export of all stored notices, as the daily site build does |

The gate also refuses an empty index. On failure it exits with code `4` and
leaves the previously published index untouched.

Optional AI enrichment (uses your key; never required):

```bash
export OPENROUTER_API_KEY=sk-or-...
export MAX_AI_REQUESTS_PER_DAY=40
opentender ai queue --reason new --limit 30
opentender ai run
```

### Tests

```bash
pip install -e ".[dev,services]"
pytest tests/ -q
ruff check scrapers packages cli.py tests scripts
cd apps/web
npm test
npm run typecheck
npm run build
npm run e2e                      # requires Playwright Chromium
```

## Storage model

- **Not committed:** `data/hot/` (per-tender gzip JSON), `data/state.json`,
  `data/index/` and `data/indexes/` are git-ignored. Rewriting ~25k records
  daily would bloat history and bury real changes in noise commits
  ([ADR-005](docs/adr/ADR-005.md)).
- **Committed:** `status/` (source health, feeds) and `data/ai-queue.jsonl` and
  `archive/`, immutable `source_YYYY_MM.json.gz` partitions that
  `opentender archive` writes monthly for tenders closed more than 180 days.
- **Between runs:** the store lives in the GitHub Actions cache
  (`tender-store-*`). The separate `tender-evidence-*` cache holds
  extracted text, global notices and award snapshots. Cache loss
  can remove history and notices outside the next successful crawl.

## CI topology

| Workflow | Trigger | Role |
|---|---|---|
| `fetch-tenders` | daily 02:17 IST, manual | restore store from cache, `fetch --all`, validate, dedupe, AI (budgeted), `build-index`, tests; saves the store to the cache and uploads the `site-data` artifact; commits `status/` only |
| `weekly-reconcile` | Sundays | calls `fetch-tenders` via `workflow_call` with a full organisation walk |
| `deploy` | push to `main`, after `fetch-tenders`/`weekly-reconcile` succeed, manual | builds the frontend with `BASE_PATH=/opentender-india/`, downloads the latest `site-data` artifact, publishes to Pages (`404.html` is the SPA fallback for deep links) |
| `source-health` | every 6 h | portal smoke tests, writes `status/sources.json` |
| `archive` | monthly | compacts old closed tenders into `archive/` partitions |
| `ci` | push to `main`, PRs | pytest, lint, frontend tests, typecheck, build |
| `e2e` | manual, weekly (Fri) | Playwright journeys against fixture data |

`fetch-tenders`, `source-health` and `archive` share the `data-commit`
concurrency group so only one writes the store or pushes to `main` at a time.
`deploy` runs in its own `pages` group.

## Known limitations

- **GeM coverage depends on the runner.** A live one-page fetch on 1 December 2026 returned 10 bids. The hosted run that day returned zero. The configured run reads up to 50 pages of ongoing bids, three pages of cancellations and 20 targeted references when reachable. Set the Actions variable `OPENTENDER_INGEST_RUNNER` to an approved runner label if using a different network.
- **GePNIC listings behind CAPTCHA are skipped, never bypassed.** On 4 Oct 2026
  "Latest Active Tenders" and "Tenders by Closing Date" were CAPTCHA-gated on all
  seven configured portals, hence the organisation walk.
- **Not ingested:** IREPS (its search is disallowed by robots.txt) and
  MahaTenders (robots.txt disallows all crawling; `POLICY_RESTRICTED`, opt-in
  by environment variable only).
- Per-run detail-page hydration is capped (`max_detail_per_run`), so some
  records carry listing-level fields only.

## Scraping ethics

We access only public surfaces, politely:

- descriptive User-Agent; per-host delays (3–6 s); single concurrent request;
- robots.txt respected — sources that disallow crawling ship **disabled by
  default** (`POLICY_RESTRICTED`) with explicit operator opt-in;
- CAPTCHA/login walls are never bypassed, solved or proxied around;
- runtime guard halts any deployment that presents an unexpected challenge;
- zero-result anomaly detection publishes degradation instead of silently
  overwriting good data.

See [docs/source-research.md](docs/source-research.md) for per-portal detail.

## Security & privacy

- The project's `OPENROUTER_API_KEY` lives only in GitHub Actions secrets or
  server env — never in frontend code or bundles (CI enforces this).
- Live AI Q&A uses **your own** OpenRouter key, stored locally in your browser.
- Three privacy modes gate what may be sent to AI providers; private notes are
  never uploaded.
- Tender documents are treated as hostile input (magic-byte validation,
  size/archive-bomb limits, no macro/formula execution).

Report vulnerabilities privately via
[GitHub security advisories](../../security/advisories). See [SECURITY.md](SECURITY.md).

## Contributing

PRs welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). New data sources require
a verified reconnaissance report and ethics review first
([GOVERNANCE.md](GOVERNANCE.md)).

## License

[AGPL-3.0-or-later](LICENSE).
