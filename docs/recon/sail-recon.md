# Steel Authority of India Limited public tender search

> **Review prototype.** The [local replay](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/docs/coverage-and-qa.md) used the candidate feed preserved in `review/pending-feeds-2026-12-26`. The `main` workflow excludes this feed.
>
> [Adapter](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/scrapers/adapters/sail.py) · [Configuration](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/scrapers/configs/sail.yaml) · [Tests](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/tests/parsers/test_sail.py)

Verified on 26 December 2026. **EXPERIMENTAL** is recommended for the public
search on SAIL Tenders. Maintainer ethics review, technical review and council
approval remain outstanding.

## Public access

- [robots.txt](https://sailtenders.co.in/robots.txt) returned HTTP 404. The
  project HTTP client permitted the searches below. Keep robots checks enabled.
- The [home page](https://sailtenders.co.in/) and
  [Search Tender](https://sailtenders.co.in/Home/AdvancedSearch) returned
  HTTP 200. No login, CAPTCHA, API key or token was required for the public
  search. Separate login forms have CAPTCHAs. Those forms, authentication
  controls and bid submission are outside scope.
- The public OTE on SAIL Tenders tab posts JSON to
  [GetTendDet](https://sailtenders.co.in/Home/GetTendDet). Two ordinary searches
  for the Tender document type returned HTTP 200 JSON. Each used a tender
  type shown on the page, the default first range of 1 through 151, and
  otherwise unchanged search fields. These read-only requests used
  `OpenTenderIndiaBot/0.1`, anonymous sessions and six-second minimum pacing.
- The [Barsua Iron Mines detail](https://sailtenders.co.in/Home/TendDetails?hTend=107274)
  returned public HTML and confirmed the title, issue time and deadline.
  No attachments or individual corrigenda were downloaded. Their formats and
  access requirements remain unverified. Only the public detail URL is retained.

## Field interpretation and scope

The public table reads `NameOfProject`, `TenderNo`, `Circle_Division`,
`TenderOpeningDate` and `BidSubmissionClosingDate` from the first result's
`Data` array. The search page labels `TenderOpeningDate` as the **issue**
timestamp. On procurement ID 107274 it corresponds to 26 December at
11:30, while the actual bid opening is 15 January at 15:30. The closing
time is 15 January at 15:00. Leave bid opening unknown. Times have no zone
label on these two surfaces. Apply the project's IST convention for Indian
portals. Keep the SAIL issue date on mirrored bids as a SAIL timestamp.

Use the public action's lowercase `procurementId` for identity and the
displayed tender number and date as the reference. If an explicit, unique
GeM bid number is given, preserve that number for cross-source matching.
Do not ingest unrendered metadata, account fields or contact data. The
search gives no verified financial or amendment details.

| Tender type | Reported hits | First page checked | Open at 12:25 IST | With GeM number |
|---|---:|---:|---:|---:|
| Open - Indigenous | 415 | 151 | 94 | 47 |
| Open - Global | 10 | 10 | 4 | 1 |

Both pages were ordered by descending deadline. The domestic sample reached
12 December. Remaining domestic pages were not requested. This is a bounded
first-page feed. Ordering and historical completeness are not guaranteed.
The separate SAIL eProc Systems tab, archives and auctions are outside scope.

One pair had the same unit, tender number, title and deadline with different
issue times. Keeping the later issue leaves **97 candidates**, including
48 distinct GeM references. No candidate matched a normalized title or a
normalized reference in the title, reference, number or URL of the
60,744-row production search snapshot on 26 December 2026 (compressed SHA-256
`ca1c64d8fdc1b02d13b45fb1ddb515055b592668c671145436028fa51e862372`).
The snapshot had no direct GeM feed. Additional release inputs can reduce
this count. Differences in wording or numbering can hide other overlaps.

## Verification plan

Use trimmed public rows and search controls as offline fixtures. Exercise
the public form check, issue versus opening time, AM/PM parsing, GeM
references, ambiguous or repeated records, response limits, challenges and
partial coverage. Use one search-page GET followed by at most two read-only
form posts per run. Use the same path for health, stop on a challenge or
failed request, and flag malformed or incomplete results without discarding
independently verified rows.

OpenTender India is an independent open-source project and is not affiliated with the Government of India or any procurement authority.

Always verify tender information on the linked official portal before making procurement decisions or submitting a bid.
