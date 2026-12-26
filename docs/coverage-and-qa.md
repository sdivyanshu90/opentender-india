# National coverage and regression review

**26 December 2026, 12:27 IST.** At the same instant, the [published release](https://sdivyanshu90.github.io/opentender-india/data/index/manifest.json) had 1,853 active notices. The local replay had **2,141**, a net gain of **288 (+15.5%)**. A posting counted as active only while its recorded status and deadline allowed it. Some sources have been stale for weeks. Bidders still need to verify amendments and eligibility.

The earlier [market comparison](platform-comparison.md) and [first search replay](search-upgrade.md) use earlier cutoffs. The counts below supersede the first replay for the review build. The local checks did not change the hosted release.

> **Review build.** The demo, counts and test totals below come from the [review snapshot](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/docs/coverage-and-qa.md) preserved under `review/pending-feeds-2026-12-26`. Its [ingestion workflow](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/.github/workflows/fetch-tenders.yml) included five candidate feeds, the SECI and IREL buyer checks and the MSTC contract register. These sources await review and are excluded from `main`.

## Where the change came from

| Source | Sampled notices retained | Additional active IDs | Other outcomes |
|---|---:|---:|---|
| [Surat Municipal Corporation](recon/surat-recon.md) | 176 | 147 | 29 start on 28 December. One detail page verified. |
| [SAIL](recon/sail-recon.md) | 97 | 97 | Includes 48 distinct GeM references found through SAIL. Two public searches, first page only. |
| [ISRO](recon/isro-recon.md) | 82 | 53 | 29 matched CPPP. Five matches had later submission deadlines and returned to active. |
| [SCCL civil works](recon/sccl-recon.md) | 27 | 27 | All day-only. Closing-day status is uncertain and no midnight reminder is generated. |
| [World Bank project opportunities in India](recon/world-bank-india-recon.md) | 19 | 19 | 18 invitations and one expression of interest. |
| **Five experimental sources** | **401** | **343** | **29 matched, 29 future starts** |

The earlier [SECI buyer refresh](recon/seci-recon.md) added four more active IDs, including a replacement. One original became inactive. Sixty-three previously active duplicates were consolidated. This gives **1,853 + 343 + 4 + 5 − 1 − 63 = 2,141**. With the same cleanup and buyer evidence on both sides, the five feeds alone move active coverage from 1,793 to 2,141.

Across all statuses, 60,744 records became 60,641. The replay consolidated 227 provisional GePNIC entries, 52 provisional Union Bank ePublishing entries, 168 repeated defence notices and 33 CPPP state mirrors. Every one of those 480 IDs is still resolvable. Another 29 links point from ISRO records to the corresponding CPPP notice. No previously active ID was lost without a corresponding row.

The Union Bank pairs share buyer, title, reference, publication, deadline and status. One member has the exact generated listing key and the other has a public ID. Conflicting populated financial or location fields prevent consolidation. Two other active pairs have matching descriptive fields but distinct public numbers. They stay separate. Cross-posts under different descriptions or identifiers remain possible.

## What the review build showed

- **Sources → States & union territories** lists every region, indexed and active totals, direct state imports, inferred locations and official links. A municipal or central listing never counts as a successful statewide import. Regional search and filters survive back navigation.
- **32 of 36 regions** had an active listing. Of the 2,141 active records, 1,423 carried a state including 955 inferred from text or buyer information. The other 718 remained unassigned. No state feed met the 48-hour freshness check. Only 53 active listings had a recorded estimate and 28 had an EMD amount. A missing amount gives no evidence of an exemption.
- Twelve regions lacked a dedicated statewide feed. See the [complete inventory and priority order](nationwide-source-gaps.md). The immediate priorities are accessible GeM and GePNIC imports, Telangana, Haryana and West Bengal's second portal. Seek approved data exchange for blocked sources. Distinguish an official link from a working feed.
- The [GeM checks](recon/gem-coverage.md) found zero direct rows. The new schedule uses 40 latest-start and 10 nearest-deadline pages within the existing 50-page budget. Prioritizing upcoming known references moved future deadlines among the first 20 checks from zero to 20 in a replay. The live connection failed. None of the ten sampled direct solar GeM references were recovered.
- The [GePNIC checks](recon/gepnic-coverage.md) found expired sessions, application shells and TLS timeouts. The importer flags incomplete responses. The ePublishing walk now allows 200 organisations, covering the 148 observed in the public directory if available. The higher limit contributes no assumed extra rows to the replay.
- The health tracker flags a nonzero import below one tenth of the previous median when there are at least three successful observations and a median of at least 100. This detects a portal unexpectedly falling back to a small homepage list. It retains partial rows, preserves the last healthy baseline and allows recovery. Limited test imports do not reset source health.

## Regressions verified

| Workflow | Failure reproduced | Verification after the change |
|---|---|---|
| Search intent | “Active solar tenders” included 425 inactive results in the earlier replay. “Closing tomorrow” discarded the constraint. | The final replay returned 12 active solar results, no inactive results and zero solar notices closing tomorrow. Tests cover IST rollovers and shared filters. |
| Reference search | An address, status word or exclusion inside a pasted reference could hide its own notice. A replacement could outrank the original number. | All 59,016 distinct formal numbers returned the intended number first. All 59,034 numbered rows and 85 alias entries were found. All 509 previous IDs resolved first. |
| Tender review | An old ID could duplicate a comparison. Links, calendar events and exported fields could disagree with the current record. | Tests verify canonical IDs, restored documents, expired sessions, separate online and offline actions, missing fees and civil-day deadlines. |
| Saved work | Spaces and commas disappeared from profile keywords. Invalid budgets persisted. A stale tab could restore a removed provider key. | Mobile and desktop checks cover free-text editing, deletion in another tab, range checks, backup counts and saved searches after restore. Workspaces stay browser-local. Simultaneous edits to one bookmark can still overwrite each other. |
| Source failures | Login pages and partial imports could appear successful. | Tests cover blocked listings, empty responses, partial results, rollback of bad releases and recovery after a failed import. |

The full runs passed 440 Python tests and 153 web unit tests. Desktop and mobile Chromium passed 143 browser checks. Three tests skipped the inapplicable viewport. TypeScript, the production build, Ruff and mypy passed. Python reported a Starlette test-client deprecation warning. The browser checks used emulated mobile viewports. A separate smoke test opened a real tender detail from each of the five sources in the saved preview. Copilot tests used a mock provider. No external messages were sent.

A local Chromium replay with 4 Mbit/s download, 1 Mbit/s upload, 80 ms simulated latency and no CPU throttling showed its first solar result in 1.37 seconds. Loading and indexing history took 24.70 seconds from navigation. The 30 warm searches had a median of 41 ms and p95 of 91 ms. The active download was 282,414 bytes and history was 8,812,736 bytes. Archived searches remain sensitive to bandwidth. The public index, eight available detail shards, buyer samples and five local captures were used. This does not reproduce the entire historical store or production network.

## Reproduce the checks

The [offline coverage audit](../scripts/audit-coverage.py) compares both releases at one instant and accounts for redirects. It checks each previous ID against the new index, reports additions, consolidations and status changes, and rejects ambiguous mappings. Use full JSON or gzip indexes from the matching releases. The optional official sample has columns `source,tender_number,status,closing_at` with offset-aware closing times.

```bash
python scripts/audit-coverage.py --index "$NEW" --previous-index "$OLD" \
  --health "$HEALTH" --as-of 2026-12-26T12:27:04.728101+05:30
cd apps/web
node_modules/.bin/vite-node scripts/audit-discovery.mjs "$NEW" \
  2026-12-26T12:27:04.728101+05:30 --exhaustive
```

Use absolute paths for these environment variables. The scheduled build also writes per-source and regional measurements to `data/public/coverage.json`. The [source admission process](../GOVERNANCE.md#source-inclusion-policy) still requires technical and ethics review and council approval before merging the candidate adapters. A successful local read cannot guarantee hosted availability.

OpenTender India is an independent open-source project and is not affiliated with the Government of India or any procurement authority.

Always verify tender information on the linked official portal before making procurement decisions or submitting a bid.
