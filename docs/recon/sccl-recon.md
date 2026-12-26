# SCCL civil works register

> **Review prototype.** The [local replay](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/docs/coverage-and-qa.md) used the candidate feed preserved in `review/pending-feeds-2026-12-26`. The `main` workflow excludes this feed.
>
> [Configuration](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/scrapers/configs/sccl.yaml)

**26 December 2026 · Experimental candidate.** The [Singareni Collieries civil works register](https://scclmines.com/scclnew/tenders_civil_civil-tenders.asp) yielded **27 distinct single notices from seven areas** in two local observations. No scheduled ingestion or production publication is established here. Ethics review, technical review and council approval remain pending under the [source inclusion policy](../../GOVERNANCE.md#source-inclusion-policy).

## Public access

The [project HTTP client](../../scrapers/core/http.py) used its descriptive OpenTenderIndiaBot identity, verified TLS, robots checks, a minimum five-second delay per host and jitter. [Robots.txt](https://scclmines.com/robots.txt) returned HTTP 404 in each session. The client treats missing rules as permitting access. Reuse terms still need review.

- A public [thermal plant notice page](https://scclmines.com/scclnew/tenders_material-procurement_stpp.asp) returned HTTP 200 and linked the civil works register. This navigation page is outside the feed.
- At 12:22 IST the civil register returned HTTP 200 with 39,052 bytes of HTML declaring ISO-8859-1. The capture’s SHA-256 was `b5fa5f974fb8bbbba9d713b8f0a4495c0edf2355070251e8fa5c90ed3f283fc8`.
- At 12:26 IST the [registered adapter](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/scrapers/adapters/sccl.py) retrieved the public civil register again with HTTP 200. All 27 canonical IDs and content hashes agreed, and all records passed the canonical JSON schema. The two samples are minutes apart. Cross-day stability and hosted access are unverified.

Neither page required a login or presented a CAPTCHA. The adapter requests one HTML listing per run after checking robots rules, caps it at 1,000,000 bytes and refuses redirects. The adapter does not request documents, submit forms or access any account. A challenge, unexpected form, changed heading or unrecognized headers stop parsing. A transport failure produces an error.

## What one row means

A four-column table groups entries by operating area. Each row gives the tender notice, work title, enquiry day and closing day. The adapter records each visible notice URL without requesting it. The target must have the observed relative `aTen.asp?cvt=` form with a 12-digit PDF filename. Legacy URLs in HTML comments are ignored. The register supplies no verified document sizes, fees, deposits, bidding start times or opening times.

The public tender number is the visible notice text with a trailing dated suffix removed. When present, that original string remains as a reference. The source key normalizes whitespace and case and preserves all lot and call suffixes. Identical repetitions collapse. Conflicting rows for one key are withheld. Malformed rows yield a degraded result and valid independent records survive.

**Dates have day precision.** The notice date uses the enquiry column, which can differ from a date embedded in the notice number. It does not establish a publication minute. The canonical datetime fields use midnight IST as an internal representation. The search export restores the calendar dates. Future closing days count as active from the enquiry day, closing day itself is unknown, and earlier closing days are closed. For example, the [Manuguru notice](https://scclmines.com/Scclnew/aTen.asp?cvt=132412202601.PDF#page=1) for `MNG CVL TN 21 SC-81 2026 27` has 24 December and 11 January in the register. A separate public document check shows a 16:00 bid cutoff on 11 January 2027, one minute before opening. The listing cannot establish either time.

## Sample and limitations

Of 30 rows, one combined two notices, one was a standalone corrigendum and one an automatic extension. Those three need a reliable connection to each underlying work before ingestion. The parser also excludes explicit GeM references to avoid creating buyer copies of direct bids. It does not determine amendments or cancellations from disappearance. Verify current terms and restrictions in the source document.

The 27 candidates had closing days from 28 December 2026 to 11 January 2027. None of their notice numbers occurred in the [60,744-row public snapshot](../nationwide-source-gaps.md#how-to-repeat-the-comparison) after uppercasing and stripping characters outside A–Z and 0–9. No complete work title matched a similarly normalized title. Different numbering or wording could conceal overlap, particularly for Telangana state listings. The regional label refers to this register. Individual locations remain subject to the project’s usual geographic evidence checks.

The [offline tests](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/tests/parsers/test_sccl.py) cover shortened examples, day boundaries in IST, invalid dates and areas, ambiguous notices, changes, hostile document links, access barriers and request limits. From the review tag, run them together with the [date export test](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/tests/test_cli_build.py).

```sh
python -m pytest tests/parsers/test_sccl.py tests/test_cli_build.py::test_date_only_register_keeps_civil_day_through_digest
```

OpenTender India is an independent open-source project and is not affiliated with the Government of India or any procurement authority.

Always verify tender information on the linked official portal before making procurement decisions or submitting a bid.
