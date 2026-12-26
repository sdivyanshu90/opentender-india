# MSTC Limited contract register

> **Review prototype.** The MSTC import and its tests are preserved in `review/pending-feeds-2026-12-26`. The `main` workflow excludes this register.

**Reviewed 26 December 2026.** The default public register is technically suitable for a limited award feed. **Hold source admission pending review.** The [source-inclusion policy](../../GOVERNANCE.md#source-inclusion-policy) requires a council member’s ethics review, technical review and council approval before merge. This report records observations and test results. No sign-offs are recorded here.

## Verified access

The local [`opentender domestic-awards`](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/cli.py#L595-L602) run used an isolated data directory and the [project HTTP client](../../scrapers/core/http.py). The client used its descriptive `OpenTenderIndiaBot/0.1` user agent, verified TLS and paced requests sequentially with a minimum three-second delay and jitter.

| GET on 26 December 2026 (UTC) | Response | Observation |
|---|---|---|
| [robots.txt](https://www.mstcindia.co.in/robots.txt) at 06:19:34 | HTTP 200 | The client parsed the rules and allowed this user agent to fetch the register path. The probe did not retain the rule text. |
| [Details of Contracts Concluded](https://www.mstcindia.co.in/Contracts_Concluded/disContractCon.aspx) at 06:19:37 | HTTP 200 | The HTML contained the award rows. The command imported 17 contracts. |

The default GET required no login, CAPTCHA, JavaScript execution or anti-bot challenge. No controls were bypassed. The robots decision covers the tested path and agent only. The client checks the rules on each new session. Access to other views and permission to redistribute the data require separate consideration.

## Coverage and evidence

The ASP.NET page returned a server-rendered table (`ContentPlaceHolder1_gv`) with 22 columns. Region and branch defaulted to all entries. The selected financial year was 2026–27. Filters and sorting use form controls or postbacks. The probe did not submit the form, walk earlier years or test other selections. The data rows contained no links to individual detail pages or documents. The evidence link for each award therefore opens the register, where readers can check the contract number. Only HTML was verified.

| Evidence in the default view | Import treatment |
|---|---|
| 17 unique contract numbers and 16 distinct tender references | Use the contract number as the record ID. Two contracts shared `GEM/2025/B/7040886`. |
| 12 `GEM/` references, four `GEMC-` references and one MSTC reference | Preserve the tender reference. These are MSTC disclosures, with no independent check against GeM. |
| Contract dates from 27 January to 21 November 2026 | Read day/month/year. The January entry predates the selected financial year. The sample cannot establish complete annual coverage. |
| A contractor and numeric value on every row | Retain the published contractor as the recipient. The value column does not state a currency. Preserve the raw value and exclude it from signed-price statistics. |
| 12 explicit affirmative L1 entries and five unclear or blank entries | Store an explicit yes, L1 or no as reported. Leave other entries unknown. The register does not support independent price ranking. |
| 16 disclosed bid counts | Leave the remaining count unknown. Technical evaluation cells mix counts, names and free text. The adapter does not infer participant lists or rejection histories from them. |

## Technical checks and open reviews

The [adapter](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/scrapers/adapters/mstc_awards.py) maps column headings and requires a contract number beginning with `MSTC/` and a named contractor. It skips malformed rows. An empty import, conflicting rows for one contract number or an unsuccessful HTTP request fails the refresh. A partially readable table can still yield a smaller successful import.

The [snapshot writer](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/scrapers/core/award_store.py) atomically merges awards into `data/public/india-awards.json`, preserving earlier entries, World Bank backfill progress and separate source refresh times. A missing row does not establish withdrawal. [Offline fixtures](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/tests/test_mstc_awards.py) cover shared references, conflicting records, unclear L1 entries, missing fields, independent refreshes and preservation of the last usable snapshot.

- **Ethics review pending.** Check public reuse terms, request frequency and treatment of contractor names, which may identify individuals. The import collects no additional personal details.
- **Technical review pending.** The [review workflow](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/.github/workflows/fetch-tenders.yml) warns on failure and the awards page shows the source refresh date. Integration with the source-health dashboard and detection of partial table loss remain open.
- **Council decision pending.** Limit the proposed scope to the verified default register. Historical coverage, document retrieval and other endpoints remain unverified.

OpenTender India is an independent open-source project and is not affiliated with the Government of India or any procurement authority.

Always verify tender information on the linked official portal before making procurement decisions or submitting a bid.
