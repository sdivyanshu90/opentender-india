# Surat Municipal Corporation tender register

> **Review prototype.** The [local replay](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/docs/coverage-and-qa.md) used the candidate feed preserved in `review/pending-feeds-2026-12-26`. The `main` workflow excludes this feed.

**Reviewed 26 December 2026.** Recommend **EXPERIMENTAL** coverage of the official municipal register and a small sample of its public details. Hold admission until the [source-inclusion reviews](../../GOVERNANCE.md#source-inclusion-policy) are complete. This source covers one municipal buyer in Gujarat.

## Verified access

The [project HTTP client](../../scrapers/core/http.py) used verified TLS, the descriptive `OpenTenderIndiaBot/0.1` user agent and sequential requests with a minimum four-second delay plus jitter.

| Request on 26 December 2026, UTC | Outcome |
|---|---|
| GET [robots.txt](https://www.suratmunicipal.gov.in/robots.txt) in two sessions starting at 06:44:06 and 06:44:45 | HTTP 404. The client treats missing rules as permitting access and checks again on each new session. This says nothing about permission to redistribute the data. |
| GET [Active Tenders](https://www.suratmunicipal.gov.in/Information/Tender/Tenders) at 06:44:13 | HTTP 200, 489,296 bytes of HTML. The response contained 176 unique work IDs with start and end times. The browser searches and paginates these rows locally in groups of 25. |
| POST `https://www.suratmunicipal.gov.in/Information/Tender/TenderInformation` at 06:44:50 | HTTP 200, 80,004 bytes of HTML. The only parameter was `hdnCustomerId=47966`, the value published by the register's **View Tender Details** form for the Bhestan electric bus depot. |

Neither view required authentication, CAPTCHA, JavaScript execution or a challenge response. No access control was bypassed. The adapter sends only numeric IDs from the current register to the observed read-only form action. It ignores unrelated forms. No bid, login, quotation, archive or external nProcure page was requested.

## Coverage and verification

At 12:14 IST the register held **147 open works** and **29 upcoming works**. All 29 upcoming windows start on 28 December 2026. Deadlines run from 28 December 2026 at 18:00 through 18 January 2027 at 18:00. Times are interpreted in Asia/Kolkata. The adapter uses `unknown` before the listed start, `active` during the window and `closed` from the exact deadline. Publication dates remain empty unless the notice states a date. Midnight in the sampled notice date represents day precision. The portal gave no publication time.

All **176 works were unmatched** in the [published search index](https://sdivyanshu90.github.io/opentender-india/data/index/search-docs.json.gz) recorded on 26 December 2026. The compressed file contained 60,744 records and had SHA-256 `ca1c64d8fdc1b02d13b45fb1ddb515055b592668c671145436028fa51e862372`.

- No record used the municipal hostname, a buyer containing both “Surat” and “municipal”, or the standalone buyer abbreviation “SMC”. The single notice reference checked below was absent.
- The 176 canonical IDs and work titles were distinct. No title matched after removing routine submission directions from the register, case-folding and collapsing punctuation and whitespace. The highest Jaccard similarity between sets of title words was 0.364, for Jaipur lighting and Surat grounds work.
- These checks cover one searchable snapshot. Different descriptions, aliases, previous releases or notices outside the index could hide cross-posts.

## What bidders can verify

The server renders works as list items under `#activetenders ol.list`. The [adapter](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/scrapers/adapters/surat.py) keeps work numbers and the original description. It uses the form key internally and does not present it as a tender number. The evidence URL opens the register. Search for the work title, then choose **View Tender Details**. The detail action takes a POST and provides no verified permanent link.

The sampled Bhestan work, number 2 under `DMC/Traffic-BRTS Project Cell/13/2026-27`, showed a 22 December 2026 notice date, a pre-bid meeting on 2 January 2027 at 11:00 and a deadline of 13 January 2027 at 18:00 IST. It listed an estimate of ₹12,54,77,133.87, earnest money of ₹12,55,000 and a fee of ₹21,240. The detail view also listed an agency class and required documents as text. The probable opening date is tentative and omitted. No tender attachment was verified. Tender documents, formal amendments, results and submission actions remain outside this feed.

## Reliability and pending reviews

The [configuration](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/scrapers/configs/surat.yaml) allows one register read and at most five detail reads per run, in addition to the robots check. The sample rotates by IST day across active work IDs. A work may close before it is sampled. Only one detail was checked live. Missing fees, deposits and estimates stay unknown.

The health probe parses the register only. Empty or malformed listings and conflicting work IDs report degraded status and prevent detail reads. A transport error, challenge, unexpected redirect, login form or mismatched title ends detail collection while retaining valid listings. The [offline tests](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/tests/parsers/test_surat.py) cover those conditions, daily selection, boundary times and retention of detail fields across refreshes. All 176 captured records passed canonical schema validation.

A local index rebuild retained all 176 submission starts in the detail files and kept the 29 upcoming works out of the active file. A [browser test](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/apps/web/e2e/submission-start.spec.ts) checks that the detail page distinguishes submission start, closing and bid opening and exports the recorded start in CSV.

- **Ethics review pending.** A council member should check reuse terms and the request budget. The adapter excludes contact and submission addresses from detail fields.
- **Technical review pending.** Verify form-key stability across days, partial register loss and the distinction between notice dates and submission windows.
- **Council approval pending.** No approval or deployment is recorded by this report.

OpenTender India is an independent open-source project and is not affiliated with the Government of India or any procurement authority.

Always verify tender information on the linked official portal before making procurement decisions or submitting a bid.
