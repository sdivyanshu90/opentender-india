# ISRO e-procurement public tenders

> **Review prototype.** The [local replay](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/docs/coverage-and-qa.md) used the candidate feed preserved in `review/pending-feeds-2026-12-26`. The `main` workflow excludes this feed.
>
> [Adapter](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/scrapers/adapters/isro.py) · [Configuration](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/scrapers/configs/isro.yaml) · [Tests](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/tests/parsers/test_isro.py)

Verified on 26 December 2026 using the project HTTP client and its descriptive
`OpenTenderIndiaBot/0.1` user agent. The recommendation is **EXPERIMENTAL** for
the public register only. Maintainer ethics review, technical review and council
approval remain outstanding.

## Access and boundaries

| Public URL checked | Result |
|---|---|
| [robots.txt](https://eproc.isro.gov.in/robots.txt) | HTTP 302 to the home page, then HTTP 200 HTML. No robots directives or crawl delay were present. The project robots check allowed these paths. |
| [Public Tenders](https://eproc.isro.gov.in/home.html) | HTTP 200. One server-rendered table contained 82 unique tender numbers across ten centre labels. |
| [URSC tender details](https://eproc.isro.gov.in/homeTenderView?tenderId=IS202600118901) | HTTP 200 HTML. The full buyer reference ends in the table's tender number. The page also shows the classification and line items. |
| [URSC tender document](https://eproc.isro.gov.in/viewDocumentPT?tenderId=IS202600118901) | HTTP 200, 176,931 bytes, application/pdf with a PDF 1.4 signature. |
| [ISTRAC corrigenda](https://eproc.isro.gov.in/viewCorrigendum?tenderId=TR202600031201) | HTTP 200 HTML list with an update timestamp and a linked PDF. |

The register is visible on the initial unauthenticated GET. A separate vendor
login form on the same page includes a CAPTCHA. No form, CAPTCHA resource,
registration, private workflow or bid action is needed to read the public
table. No other access challenge was observed on the sampled links. The
redirect from robots.txt supplies no explicit grant of access. Keep robots
checks enabled and stop if a restriction or access challenge appears.

The adapter needs just one public listing request per run in addition to
robots checking, with a five-second minimum delay, jitter and no concurrency.
It should never request individual details or documents while harvesting.
Do not retain login markup, session identifiers or contact details in fixtures.

## Evidence and limits

The six columns of `table#tenderListTable` give the tender number, centre,
description, closing time, opening time and links. Both timestamps use IST and
spell out the month. At 12:15 IST all 82 closing times were still ahead, from
28 December 2026 to 31 January 2027. All rows had a detail action in
`data-url` and a tender document in `href`. Eleven had a corrigendum action
in `data-url`. Each such link opens a list whose entry count is unknown from
the register. The sample above establishes the formats of the linked pages
only for those tenders.

Use the complete tender number, including its centre prefix and suffix, as the
stable key. Keep centre labels as displayed. The table gives no publication
date, place of performance, value, fees, EMD or individual amendment details.
Leave those fields empty. The register does not establish historical coverage.

Against the 60,744-row production search snapshot of 26 December 2026
(`ca1c64d8fdc1b02d13b45fb1ddb515055b592668c671145436028fa51e862372`,
SHA-256 of the compressed file), 24 numbers occurred in normalized buyer
references. Two more SAC references omitted the final `01` and matched on
title. Three SDSC SHAR references omitted both the `SH` prefix and final
`01` and matched on centre and closing time. These 29 candidate overlaps
were all in CPPP ePublishing. Of these, 24 had the same deadline and five
had closed in the snapshot with a later deadline now on ISRO. This leaves
**53 unmatched listings** by those checks. Other aliases or reissues may
remain. Comparing the numeric part alone would conflate distinct centres.

## Location evidence

The search index uses the [ISRO centre directory](https://www.isro.gov.in/isro_centre.html) for a limited set of buyer locations. These are marked inferred. A stated work location takes priority. LPSC has [two campuses](https://www.isro.gov.in/LPSC.html) and ISTRAC has a distributed network. Their acronyms alone do not assign a state. The original source record keeps an empty work location.

## Verification plan

Keep two trimmed public rows with and without the corrigendum action. Check
strict IST parsing, chronology, same-tender link validation, deduplication
and handling of inconsistent rows. The health probe should exercise the
same single-page parser as ingestion. Surface a missing table, changed
headers, a challenge, malformed rows or transport errors as source failures.
Preserve independently valid rows when only part of the register is damaged.

OpenTender India is an independent open-source project and is not affiliated with the Government of India or any procurement authority.

Always verify tender information on the linked official portal before making procurement decisions or submitting a bid.
