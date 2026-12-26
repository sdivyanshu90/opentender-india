# OpenTender India search improvements

**26 December 2026 · Local implementation and validation**

The [eight-platform comparison](platform-comparison.md) identified three problems that could change a bid decision. A superseded bid could appear open, an offline delivery date could hide an earlier online deadline, and a known change could be missing from the changes list. The local build addresses all three in the reviewed cases. **Direct GeM coverage remains the largest measured gap.** The replay did not update the hosted site.

> **Review results.** The buyer-specific examples and award counts use the prototypes preserved in `review/pending-feeds-2026-12-26`. The [review commands](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/cli.py#L563-L602) for SECI, IREL and MSTC are excluded from `main`. See the [combined review](coverage-and-qa.md) for the later demo dataset.

## Results on the reviewed release

The starting point was the [published search file](https://sdivyanshu90.github.io/opentender-india/data/index/search-docs.json.gz) recorded in the comparison. The local replay used that list, the eight retained detail shards, and fresh public observations of nine SECI notices and twenty IREL matches. Both columns use 26 December 2026 at 06:28:40 UTC. This replay exercises the reconciliation and search code. A full rebuild from the 388,759-record store could yield different counts.

| Measure | Published snapshot | Local replay |
|---|---:|---:|
| Searchable notices | 60,744 | 60,522 |
| Open at the comparison time | 1,855 | 1,847 |
| Open with an estimate | 32 | 52 |
| Open with a numeric EMD | 13 | 27 |
| Open with explicit EMD exemption recorded | 0 | 9 |
| IREL sample, correct first result by CPPP ID | 21/21 | 21/21 |
| IREL sample, correct first result by GeM reference | 20/20 | 20/20 |
| IREL sample, exact closing time | 21/21 | 21/21 |
| GeM BidPlus solar sample, IDs found | 0/10 | 0/10 |
| Open titles containing solar | 4 | 6 |
| Initial compressed tender data | 8,753,541 bytes | 243,158 bytes |

The replay consolidated 227 provisional entries, added four buyer notices absent from the mirror and added one replacement. Previous internal IDs still resolve. Distinct numbered lots stay separate. The smaller first download contains active notices only. The history file adds 8,831,545 bytes in the background. Search-result exports wait for all records. If both history and the single-file fallback fail, the application keeps the active preview with a warning.

### Decisions checked against specific notices

| Lookup | What the local build does |
|---|---|
| `GEM/2026/B/8401826` | Returns the old record outside active results and links to `GEM/2026/B/8438534`. The [buyer evidence](recon/seci-recon.md) establishes the reissue. The replay labels it retendered. The adapter requires direct cancellation evidence to label it cancelled. |
| `2026_SECI_859570_1` | Shows the 15 January 2027 online cutoff and 19 January hard-copy milestone separately. The deposit depends on capacity. |
| `SECI000303` | Resolves to the same desktop procurement as `2026_SECI_858848_1` and `GEM/2026/B/8368500`. The record includes 55 units, three years of experience, an exempt deposit, 3% performance security and evidence for the revised meeting. |
| `2026_SECI_858841_1` | Shows the ₹38 lakh EMD. The two sources disagree on the guarantee percentage, so both citations remain available and no single percentage is asserted. |
| `2026_IRELD_860099_1` | Shows ₹10,46,070 estimated value, ₹20,000 EMD and separate [buyer](recon/irel-recon.md) and mirror publication dates. The buyer gives a day only. |
| `2026_SCIL_855406_1` | Includes the shipping tender under changes. Two fields observed together form one event, separate from the count of formal amendments. |
| `Joldapka` | Shows one result for the Bhalki road project and preserves the older link. |
| `solar` | Returns 11 open matches across fields. **Work title** narrows this to six and removes the buyer-only desktop match. |

## How to use the changes

- **Discover.** Search by tender number, reference, buyer alias, quoted phrase or ordinary words. Try `"solar power" -rental`. Work title, buyer, document and bill of quantities (BOQ) scopes explain where a match came from. State, status and source counts reflect other filters. A value range shows how many estimates are undisclosed. Share links carry the selected filters.
- **Check the bid.** The detail page separates submission, pre-bid, clarification, hard-copy and opening dates. Review linked source evidence, recorded revisions and published corrigenda. Export the eligibility checklist or future bidder actions. Calendar exports are static files. An imported event requires a new export after a change.
- **Track work.** Save a search, then choose **Check new matches and changes** in Saved. A cancellation can still surface after the tender stops matching an active-only filter. Assign owners, record evidence, set follow-ups, mark work reviewed and export tasks. Data stays in that browser. Large backups can omit per-match history while preserving filters and review dates.
- **Follow updates.** The changes Atom feed includes observed edits and published amendments. The [optional email service](tenderkart-comparison.md#running-the-optional-services) accepts `"changes": true` for updates to previously delivered bids. A dry run and a failed send leave delivery pending. Tests used local delivery functions.
- **Check market data.** The awards sample contained 2,824 World Bank records and 17 [MSTC contracts](recon/mstc-recon.md). Supplier and buyer comparisons distinguish evaluated prices, observed lowest bids, explicit L1 statements and awards. Unspecified currencies stay outside currency totals.
- **Inspect coverage.** Sources separates direct imports from notices available through another portal. It reports freshness, unavailable sources, active volumes and disclosed amounts. A recent successful import can cover only part of a portal.

## Performance and verification

Desktop Chromium served the production build and replay over loopback with 4 Mbit/s download, 1 Mbit/s upload, 80 ms simulated latency and no CPU throttling. The final run showed a solar result at **1.39 seconds** and the complete searchable history at **24.40 seconds**.

| Local run | First result | Full index | Median warm query | Warm p95 |
|---|---:|---:|---:|---:|
| Initial split release | 1.45 s | 25.55 s | 68 ms | 163 ms |
| Mobile and export changes | 1.32 s | 23.18 s | 43 ms | 100 ms |
| Index handoff guard | 1.32 s | 25.16 s | 85 ms | 507 ms |
| Final bounded ranking cache | 1.39 s | 24.40 s | 50 ms | 82 ms |

Each run used three passes of ten queries after indexing. The sample covered SECI, the old and new GeM references, IREL, Joldapka, the shipping ID, solar, road, laptop and maintenance. Times run from Enter to visible results, including automation and rendering. The slowest observed interaction was 660 ms for `road`, which returned 15,590 matches. In the final run that query took 122, 81 and 82 ms. The cache keeps up to 12 keyword rankings and 32,000 hits per index. Dates, filters and facet counts are recalculated. The variation between runs means a sub-200 ms p95 on other hardware is unproven. No physical mid-range phone or competing service was timed.

The test run passed **337 Python tests, 118 web unit tests and 115 browser tests**. Three viewport-specific cases were skipped. TypeScript, the production build, Ruff, mypy and whitespace checks passed. The Python service tests emitted a Starlette test-client deprecation warning. The browser suite uses fixtures, including forced partial releases, a 10,003-row worker test, a 10,101-row release handoff and a 320 px layout check. The real-data replay was a separate run. A local GitHub Pages subpath check also exercised the search worker, navigation into a buyer record, evidence and CSV download.

### Repeat the checks

With a generated release, run these from the repository root. Replace the time with the generation timestamp in the release manifest. The historical IDs in the discovery script age out of the default 30-day history.

```bash
python scripts/audit-coverage.py --as-of 2026-12-26T06:28:40Z > coverage.json
cd apps/web
node_modules/.bin/vite-node scripts/audit-discovery.mjs ../../data/indexes/search-docs.json.gz 2026-12-26T06:28:40Z
```

The [coverage audit](../scripts/audit-coverage.py) reports completeness, deadline expiry, import age and publication-to-discovery lag by source and status. Supply `--reference official.csv` with columns `source,tender_number,status,closing_at` and ISO times with offsets to check official samples. The 21-row IREL reference matched 21 unique IDs, 21 statuses and 21 closing times in the replay. Without a reference file, the scheduled report measures the dataset itself. The workflow publishes it as `data/coverage.json`. The original published release had a median discovery lag of 17.72 hours and p95 of 60.92 hours on 60,691 measurable records, excluding 53 negative intervals.

## Remaining limits

- The GeM ingestion client timed out on this network. Cancellation parsing, targeted lookups and protection against stale reactivation passed offline tests. A successful scheduled run on a permitted network and a new independent sample are still needed to establish direct coverage.
- Some GePNIC portals served JavaScript shells or failed during TLS negotiation. Missing notices include the Talandge and Ghaziabad examples in the comparison. The SJVN formula and hard-copy date remain a manual verification case. No blocked access was bypassed.
- Only 52 of 1,847 open notices in this replay disclose an estimate. Buyer refreshes and document extraction are bounded. Document and BOQ search uses indexed names and excerpts. It can miss scans, later pages and files that could not be collected.
- Workspace assignments remain local. Hosted team synchronization, self-service messaging, push notifications and nationwide award coverage are outside this build. The samples cannot establish a market ranking.
- The [source admission process](../GOVERNANCE.md#source-inclusion-policy) calls for independent review before merging new sources. The SECI, IREL and MSTC reports document evidence and outstanding reviews. No deployment, external messages or bid submissions were made.
