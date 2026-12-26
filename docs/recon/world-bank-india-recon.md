# World Bank project opportunities in India

> **Review prototype.** The [local replay](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/docs/coverage-and-qa.md) used the candidate feed preserved in `review/pending-feeds-2026-12-26`. The `main` workflow excludes this feed. The separate World Bank notices and awards imports continue on `main`.
>
> [Configuration](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/scrapers/configs/world-bank.yaml) · [Tests](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/tests/parsers/test_world_bank_india.py)

**26 December 2026 · Experimental candidate.** The Indian search adapter reuses the public procurement notices API already used for international notices and award history. It restricts domestic discovery to two kinds of current opportunities. The [World Bank opportunities directory](https://projects.worldbank.org/en/projects-operations/opportunities) describes local submission dates and lists the Bankura works in the sample.

## Observed access

The [project HTTP client](../../scrapers/core/http.py) checked [robots.txt](https://search.worldbank.org/robots.txt) with its descriptive user agent. The host returned HTTP 404. The client permitted the API path. That observation supplies no assurance of reuse rights or availability on another network. Keep TLS verification, robots enforcement and four seconds of minimum delay plus jitter.

The [procurement notices API](https://search.worldbank.org/api/v2/procnotices?format=json&rows=50&project_ctry_name=India&notice_type=Invitation%20for%20Bids) returned JSON over public GET without an account, CAPTCHA, credentials or form. The production-style check used the fields and ordering in [the adapter](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/scrapers/adapters/world_bank.py). It made four 50-row requests for invitations for bids and two for requests for expressions of interest. The client validates country and notice type on each returned record. A failed query leaves valid results from the other query available and marks the run incomplete.

## Data quality

- The six pages yielded 300 unique notice IDs. At collection, 18 invitations and one expression of interest had future deadlines. The local index contained all 19. A broad country query had also returned 83 contract awards among 148 distinct records. Exclude awards and general procurement plans from active bids.
- Use the Bank's OP number as the notice ID. Keep the buyer reference searchable and link to the original project notice. No public notice HTML, contact data, award details, attachments or bank credentials are required by the domestic importer. Attachments were not retrieved.
- Interpret a published deadline with its supplied local hour and minute in India. Reject missing times and impossible dates. One record explicitly supplied 00:00. Confirm that deadline in the actual notice. Publication dates have day precision and are excluded from exact discovery-lag measurements.
- The six-page window can miss older opportunities with long submission periods. A newer buyer amendment may supersede these dates. No exact title or reference establishes that all differently worded state cross-posts have been found.

Recommend the bounded public search for source review. Technical review, ethics review and council approval are pending under the [source inclusion policy](../../GOVERNANCE.md#source-inclusion-policy). This check involved no deployment.

OpenTender India is an independent open-source project and is not affiliated with the Government of India or any procurement authority.

Always verify tender information on the linked official portal before making procurement decisions or submitting a bid.
