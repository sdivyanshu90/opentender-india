# TenderKart comparison and scraper verification

For the 26 December 2026 follow-up, see the [eight-platform comparison and reproducible search audit](platform-comparison.md).

Reviewed 1 December 2026 against TenderKart’s public product and plan descriptions. Subscription-only screens, competitor data quality and delivery performance were outside the observable comparison. [TenderKart product](https://tenderkart.in/) · [Plans and features](https://tenderkart.in/pricing).

## What the production scraper delivered

| December 1 measurement | Result |
|---|---|
| Unique records in the published Indian search file | 183,762 from 55 sources |
| Status at index generation | 30,314 active, 153,256 closed, 192 unknown |
| Published estimates | 0 of 183,762 records had a populated estimate |
| Source report generated at 09:47 UTC | 19 active, 47 degraded, 2 temporarily broken |
| Last ingestion reported by those sources | 217 discoveries across 22 sources. All 22 contributors were Maharashtra utility or district sources. GeM and CPPP ePublishing returned zero. |

The search file includes previously collected tenders. A successful workflow means that some sources returned records and the release passed its checks. These totals alone cannot establish completeness for any individual portal. The new release manifest distinguishes stored records from searchable records and reports the number with estimates. [Hosted search file](https://sdivyanshu90.github.io/opentender-india/data/index/search-docs.json.gz) · [Source status](https://sdivyanshu90.github.io/opentender-india/data/status-sources.json) · [Daily run](https://github.com/sdivyanshu90/opentender-india/actions/runs/46617901901).

## Live verification of the local implementation

| Source | Direct observation |
|---|---|
| GeM BidPlus | Two successful one-page fetches returned 10 bids each, with 15 unique IDs across them. All 15 passed schema validation. Two linked auction PDFs yielded five citable excerpts. An intervening request disconnected before the listing loaded. The hosted report still showed no successful GeM run. [Official listing](https://bidplus.gem.gov.in/all-bids) |
| MSEDCL | The scraper persisted three notices, validated them and produced a searchable index. Repeating the crawl produced zero duplicates or changes. [Official tender notices](https://www.mahadiscom.in/en/supplier/tenders/) |
| Kerala GePNIC | The portal returned HTTP 200 with a maintenance announcement. The adapter now reports maintenance and keeps existing records. [Portal announcement](https://etenders.kerala.gov.in/Announcement.html) |
| World Bank | Five pages returned 250 distinct notices covering 58 countries. Of 178 award notices, 145 named a winner in the supported layout and 135 included a signed price. Each price retains its source currency. [Procurement notices](https://projects.worldbank.org/en/projects-operations/procurement) · [Example award](https://projects.worldbank.org/en/projects-operations/procurement-detail/OP00484442) |
| Indian World Bank awards | A separate five-page import yielded 250 Indian award notices. 207 contained named bidders. The source reported 213 awarded, 258 evaluated and 130 rejected bidder entries. Users can search the imported history by bidder and see opening, evaluated and signed prices where published. [Example Indian award](https://projects.worldbank.org/en/projects-operations/procurement-detail/OP00484378) |
| BHEL contract results | The official site publishes contract registers. Direct requests from this environment encountered an expired TLS certificate. An automated BHEL award feed remains outstanding. [Official register](https://tenders.bhel.com/contracts-concluded) |

The weekly reconcile previously failed in its test step. Its full-walk setting leaked into the test of the daily organisation cap. The fix confines that setting to the ingestion step and isolates the cap test. GePNIC now follows detail links while their organisation listing is current and reads multiple label/value pairs per row. These changes have fixture coverage. Restoring production estimates still needs a successful post-deployment portal run. [Weekly run](https://github.com/sdivyanshu90/opentender-india/actions/runs/46343670295).

## Product coverage

| Capability | Available in this implementation | Remaining gap |
|---|---|---|
| Indian tender discovery | Multi-portal index, source health, keyword and exclusion filters, exact buyer, portal and location filters, deadlines, source links and exports | Coverage of additional portals, recovery of degraded feeds, documented field completeness and continuous GeM ingestion |
| Buyers and competitors | Counts of Indian tenders by buyer, disclosed estimates, Indian World Bank award history with named participants, bidder roles and disclosed prices | Coverage of Indian contracts beyond the World Bank source, item-level L1 prices and cross-portal supplier identity |
| Global tenders | Search recent World Bank notices and awarded suppliers by country and follow the underlying notice | Additional multilateral and country feeds, historical backfill |
| Documents and filing | Official document links, bounded GeM PDF collection, page-cited PDF and worksheet text, full-text excerpt search, eligibility checklist, export and optional evidence-based AI | Scanned-document OCR, comprehensive BOQ downloads, item normalization, filing forms for each portal and managed filing assistance |
| Alerts and mobile | Saved-search matches in the browser, Atom feeds, calendar reminders, mobile web interface, operator-configured SMTP digests | Hosted self-service email subscriptions, push, WhatsApp and native mobile apps |
| Private tender publishing | Organisation-scoped keys, publish/update/withdraw, deadline validation, open-notice search, key revocation | Hosted accounts, organisation verification, moderation and subscriber onboarding |
| Tools and integrations | Browser-local PDF merge, extract, reorder, visual stamp and signature image, KML/KMZ coordinate viewer, self-hosted REST and stdio MCP | General PDF content editing and compression, geospatial basemap, managed remote API/MCP access and client credentials |
| Commercial services | Local workspaces and self-hosted services | GST, OEM/manufacturer and contact directories, account billing, plan entitlements, underwriting and dedicated support |

## Running the optional services

From a repository checkout with Python 3.10 or later, install the service dependencies, build an Indian search index and run the server. For an existing store, omit the fetch. The API reads a snapshot at startup. Restart it after publishing a new index. `OPEN_TENDER_ROOT` selects the directory containing `data/` and `status/`.

```sh
pip install -e '.[services]'
opentender fetch msedcl_tenders --limit 3
opentender validate
opentender build-index
opentender serve-api
```

The local API documentation is at `http://127.0.0.1:8000/docs`. Search Indian tenders with `GET /tenders`, read one with `GET /tenders/{id}`, search extracted text with `GET /evidence?q=cable`, search Indian awards with `GET /awards?bidder=NAME&role=Awarded`, and list open private tenders with `GET /private-notices`. For a local MCP client, set the command to the installed `opentender` executable with argument `serve-mcp` and the same data root.

- **Documents and global data.** Use `opentender collect-evidence --limit 10` to collect linked public GeM PDFs. Use `opentender parse FILE --tender-id ID` for a local document. Run `opentender build-index` after importing documents. `opentender global-notices --pages 5` writes the separate World Bank snapshot to `data/public/world-bank.json`. `opentender india-awards` refreshes recent Indian award notices and advances a backfill cursor across runs. Its cached snapshot retains older records by official notice ID.
- **Publishing.** `opentender publisher-key "Organisation name"` issues a bearer credential. Use it in the private tender form or with `PUT /private-notices`. Reusing a reference updates that organisation’s notice. Its publisher can withdraw a notice with `DELETE /private-notices/{id}`. `opentender revoke-publisher-keys "Organisation name"` revokes that organisation’s keys. Keep the service database on a persistent volume.
- **Connecting the web app.** Set `VITE_OPENTENDER_API_URL` at frontend build time and `OPENTENDER_WEB_ORIGINS` to the comma-separated web origins at API startup. The Pages workflow reads the repository variable `OPENTENDER_API_URL`. A public deployment requires a reachable HTTPS API and persistent storage. The static site runs independently.
- **Email.** Place opted-in subscriptions in a private JSON array, for example `[{"name":"Kerala cables","recipient":"subscriber@example.org","query":"cable","state":"Kerala","exclude":["scrap"]}]`. Run `opentender email-alerts subscriptions.json` to preview counts. A scheduler can run the same command with `--send` after index refresh when SMTP is configured. Use `OPENTENDER_SMTP_HOST`, `OPENTENDER_SMTP_FROM`, optional `OPENTENDER_SMTP_PORT` (default 587) and optional `OPENTENDER_SMTP_USER` and `OPENTENDER_SMTP_PASSWORD`. Delivery uses STARTTLS. The dispatcher considers active tenders first seen within seven days and records accepted deliveries per subscription and tender. SMTP acceptance followed by a process crash before local commit can cause a repeat. Add `"changes": true` to an opted-in subscription to include updates to previously delivered bids, including cancellations, replacements, revised amounts and dates. Removing the subscription stops future messages.

## Verification

The Python suite passed 259 tests. All 19 frontend unit tests passed. The production browser build passed 86 Playwright tests across desktop and mobile, with two viewport-specific skips. A browser connected to the local API published and withdrew a private notice and searched real GeM evidence and Indian awards. A separate stdio MCP client exercised tender lookup, document search and award search. Email retry and duplicate suppression used a test delivery function. Production deployment and live SMTP or paid AI calls were outside this verification.
