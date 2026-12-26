# Solar Energy Corporation of India Limited (SECI) source review

> **Review prototype.** The buyer lookup and its tests are preserved in `review/pending-feeds-2026-12-26`. The `main` workflow excludes this lookup. Notices from the same buyer may still appear through CPPP.

**26 December 2026 · Recommendation to maintainers**

The public tender pages support a bounded buyer lookup. **Hold source admission pending ethics review, technical review and council approval** under the [source-inclusion policy](../../GOVERNANCE.md#source-inclusion-policy). This report documents an existing local prototype and its live checks. No prior approval was recorded.

## What the public site exposed

The [SECI tender list](https://www.seci.co.in/tenders) returned HTTP 200 and linked to 16 distinct detail pages. The [adapter](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/scrapers/adapters/seci.py) followed all 16 links in the sample. It produced nine records keyed by Central Public Procurement Portal (CPPP) tender ID. Eight pages supplied that ID directly. One matched a CPPP record through the additional checks below. Seven pages yielded no usable match and were left out.

The nine observations were recorded between 11:44 and 11:45 IST. They included all five SECI records in the [OpenTender search index](https://sdivyanshu90.github.io/opentender-india/data/index/search-docs.json.gz) checked that day, four active and one closed. The other four IDs came directly from SECI. This sample covers a single listing, including some closed notices. It cannot establish historical coverage or update frequency.

## Access controls and request policy

The [project HTTP client](../../scrapers/core/http.py) checked [robots.txt](https://www.seci.co.in/robots.txt) with its descriptive `OpenTenderIndiaBot/0.1` identity. Its default rules permitted the listing, detail and sampled PDF requests. The check did not retain the robots response body or HTTP status. The exact directives, any published crawl delay and the policy for other paths remain unverified. A reviewer should record those details before admission.

Requests ran sequentially over HTTPS with certificate checks enabled, a minimum three-second interval per host and up to 1.5 seconds of jitter. No login, CAPTCHA or anti-bot challenge appeared on the sampled routes. The checks used no credentials and performed no bid submissions. The adapter limits links to SECI's HTTPS host. It rejects a changed final page URL, known CAPTCHA markers and non-200 pages. PDF downloads reject redirects.

The adapter records procurement fields, public attachment links and short excerpts. It does not collect contact directories, meeting credentials or full PDF text for publication. The linked originals may contain contact or meeting information. The scope of reuse and any additional redaction requirements still need ethics review.

## How to read and match a notice

The listing contains HTML rows with the buyer ID, the electronic tendering system (ETS) code when present, reference, title, dates and a relative detail link. Follow that link directly. The detail page uses nested tables with paired labels and values. The documents table gives filenames and upload times. A separate announcements table adds a title.

1. Prefer the full CPPP ID, including the final lot suffix. Discard conflicting claims on the same ID. Preserve the SECI ID, reference and available ETS code as aliases.
2. When the CPPP field is blank, require a unique SECI mirror with the same buyer, structured reference, title and either submission deadline to the minute in IST. The parser accepts `C&P` and `CNP` in the reference and an omitted final parenthetical acronym in the title. A malformed supplied ID or ambiguous match stops the join.
3. Keep publication, meeting, online submission, offline delivery and opening times separate. Ignore epoch placeholders. When both submission times on a GeM notice are identical, retain both source observations and schedule one reminder.

## Verified examples

| Buyer record | Evidence observed on 26 December 2026 |
|---|---|
| [SECI000302](https://www.seci.co.in/tender-details/Y2J1) · `2026_SECI_858898_1` | The mirror referenced `GEM/2026/B/8401826`. SECI and the [current GeM document, p. 1](https://www.seci.co.in/uploads/tenders/GeM-Bidding-10355881.pdf#page=1) gave `GEM/2026/B/8438534`, five licences and a 4 January 2027 close at 15:00 IST. Only the submission portal can confirm cancellation of the earlier bid. |
| [SECI000303](https://www.seci.co.in/tender-details/Y2J0) · `2026_SECI_858848_1` | The [desktop bid, pp. 1–3](https://www.seci.co.in/uploads/tenders/GeM-Bidding-10275164.pdf#page=1) covered 55 units, required three years of experience and a 3% performance guarantee, and explicitly required no earnest money deposit (EMD). Purchase preference and experience relaxation were separate fields. The [18 December corrigendum](https://www.seci.co.in/uploads/tenders/GeM-Bidding-Corr-10275164-1.pdf#page=1) confirmed a 22 December meeting at noon. Closing remained 7 January 2027 at 18:00 IST. |
| [SECI000304](https://www.seci.co.in/tender-details/Y2Jz) · matched to `2026_SECI_859570_1` | SECI left the CPPP field blank. The reference `SECI/C&P/IPP/15/0016/26-27`, title, buyer and offline deadline matched one mirror. Online submission was due 15 January 2027 and offline delivery on 19 January. The [selection document, pp. 3–4](https://www.seci.co.in/uploads/tenders/RfS_1500_MW-12000_MWh_PSP-II.pdf#page=3) gave ₹11,40,000 per MW for EMD and ₹20,000 per MW plus GST for processing, capped at ₹20 lakh plus GST. The document cost is separate. The bidding portal governs the schedule. |
| [SECI000300](https://www.seci.co.in/tender-details/Y2J3) · `2026_SECI_858841_1` | SECI listed ₹38 lakh EMD and ₹29,500 processing fee. Its 10% performance guarantee conflicts with the [GeM bid, p. 2](https://www.seci.co.in/uploads/tenders/GeM-Bidding-10265507.pdf#page=2), which shows 5%. The adapter preserves both citations and leaves the combined percentage unset. |

## Documents, failure handling and review gaps

The nine records linked to 62 distinct files by extension, comprising 50 PDFs, 11 XLSX workbooks and one ZIP archive. Titles and filenames identified nine amendments and eight announcements. An announcement in a `corrigendums` directory alone does not establish a formal amendment.

The adapter examines at most one matching main PDF and the highest-numbered matching GeM amendment per record. Each download is limited to 5 MiB. It checks the file signature, reads up to five pages and verifies the bid reference before extracting terms. Recognized terms carry page links. Later clauses, scans without text, spreadsheets, archives and unrecognized templates can leave fields unknown. A missing fee or EMD field supplies no evidence of an exemption.

The [`opentender refresh-buyers` command](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/cli.py#L563-L592) defaults to 20 detail pages per buyer and reports each buyer separately to the health tracker. A failed page is skipped. An unreadable PDF can leave a newly observed record with HTML evidence only. A partial scan can therefore report success. The [snapshot merge](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/scrapers/core/reconcile.py) retains unseen IDs and rejects an empty refresh. Disappearance from the listing never establishes cancellation.

The [17 offline parser tests](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/tests/parsers/test_seci.py) passed, along with [five reconciliation tests](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/tests/test_reconcile_release.py). Replaying saved responses reproduced the five records from the initial seven-page check apart from observation times. The tests use reduced HTML and PDF text samples. Full source fixtures, ongoing source-health reporting in production, a separate source registry entry and the independent reviews described in [Contributing](../../CONTRIBUTING.md#adding-a-new-source-adapter) remain outstanding.

OpenTender India is an independent open-source project and is not affiliated with the Government of India or any procurement authority.

Always verify tender information on the linked official portal before making procurement decisions or submitting a bid.
