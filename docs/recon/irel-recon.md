# IREL (India) Limited tender reconnaissance

> **Review prototype.** The buyer lookup and its tests are preserved in `review/pending-feeds-2026-12-26`. The `main` workflow excludes this lookup. Notices from the same buyer may still appear through CPPP.

**26 December 2026 · Recommendation pending review.** The public HTML supports a bounded check of existing CPPP records against IREL notices with the same GeM bid number. I recommend this limited use once the [source-inclusion reviews](../../GOVERNANCE.md#source-inclusion-policy) are complete. Council approval, a council member’s ethics review and technical review remain unconfirmed.

## What we verified

Between 11:47 and 11:49 IST the [project HTTP client](../../scrapers/core/http.py) retrieved the [IREL tender listing](https://www.irel.co.in/tender-information) and 20 linked detail pages. All 21 returned HTTP 200 at the requested URLs. The listing exposed 200 rows with eight cells each. The second cell held the tender reference and the last contained the detail link. We found 164 distinct GeM references. Two occurred on multiple rows, so we excluded ambiguous links.

The local copy of the published Indian search index held 60,744 records. We selected 20 active CPPP records with unique matching GeM references and confirmed each number again on the corresponding detail page. The sample covers one listing page and a single observation window. It cannot establish complete IREL or GeM coverage.

| Fetched buyer page | CPPP identifier | GeM reference | Publication date | Estimate | EMD |
|---|---|---|---|---:|---:|
| [IREL 1105838](https://www.irel.co.in/tender-view?Id=1105838) | `2026_IRELD_860099_1` | `GEM/2026/B/8425608` | 22 Dec 2026 | ₹10,46,070 | ₹20,000 |
| [IREL 1101569](https://www.irel.co.in/tender-view?Id=1101569) | `2026_IRELD_858584_1` | `GEM/2026/B/8328687` | 14 Dec 2026 | ₹2,53,52,211 | ₹4,29,699 |

All 20 CPPP rows lacked estimates. IREL supplied 20 estimates, 13 fixed earnest money deposits (EMDs) and seven EMDs labelled nil or zero. The tables linked 21 files with PDF filenames, including an addendum on IREL 1101569. We recorded only the links. File availability, MIME types, contents and access controls remain unverified.

## Access and ethics

- The client checked [robots.txt](https://www.irel.co.in/robots.txt) for its descriptive `OpenTenderIndiaBot/0.1` identity. Its URL checks allowed both the listing and the sampled detail paths. We did not retain the raw rules or response status, so the exact directives and any crawl delay still need independent confirmation. The result says nothing about permission to retrieve attachments.
- The client used its default per-host spacing of three seconds plus up to 1.5 seconds of jitter. The sampled public pages required no login. We saw no CAPTCHA, challenge page or rate-limit response. We did not test higher rates, authenticated pages or access from a hosted runner.
- The detail tables also display personal contact information. The adapter omits those fields. The reduced test fixtures contain no contact details.

## Parsing and operational limits

The [adapter](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/scrapers/adapters/irel.py) reads one listing and up to 20 matching detail pages by default. It requires a unique CPPP ID and GeM reference pair, a unique IREL detail URL for that bid and a matching detail reference. It skips unrelated buyers, conflicting references and ambiguous lots. It does not search by approximate title or create notices for unmatched IREL entries.

The detail table pairs labels and values, with estimated cost and EMD on the same row. The parser retains field text and the buyer URL as evidence. It takes attachment links only from designated tender and corrigendum rows on the IREL host. It preserves publication dates as calendar dates. In 11 of the 20 matches the buyer date differed from the CPPP publication day. Both are retained separately. The date-only expiry field cannot supply a submission time. Reconciliation preserved all 20 original IDs and closing timestamps.

The [offline tests](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/tests/parsers/test_irel.py) use reduced HTML and negative cases for off-host links, conflicting fields, malformed dates, unmatched bids, CAPTCHA responses and request limits. From the review tag, run `.venv/bin/python -m pytest -q tests/parsers/test_irel.py tests/test_reconcile_release.py` without network access.

The [`opentender refresh-buyers` command](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/cli.py#L563-L592) records IREL health separately and retains earlier evidence when no fresh matches are available. A failed detail request stops the scan. Earlier successful matches can still be saved, so a positive count can represent a partial scan. An empty overlap can also produce a failed refresh. Reviewers should check both cases in the health report before approving scheduled use.

OpenTender India is an independent open-source project and is not affiliated with the Government of India or any procurement authority.

Always verify tender information on the linked official portal before making procurement decisions or submitting a bid.
