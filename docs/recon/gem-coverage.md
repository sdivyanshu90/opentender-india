# GeM BidPlus coverage

**26 December 2026. Direct collection remains degraded.** The public listing worked in a browser. Both bounded adapter checks failed to connect. The changes improve the choice of pages and references when a connection succeeds. They do not establish that the scheduled runner can reach GeM.

## What we measured

The [published search index](https://sdivyanshu90.github.io/opentender-india/data/index/search-docs.json.gz) generated at 00:47 UTC contained 60,744 records and **zero direct GeM records**. The [source status](https://sdivyanshu90.github.io/opentender-india/data/status-sources.json) reported a connection timeout for `gem_bids`. The downloaded index matched the [manifest](https://sdivyanshu90.github.io/opentender-india/data/index/manifest.json) with SHA-256 `ca1c64d8fdc1b02d13b45fb1ddb515055b592668c671145436028fa51e862372`. These URLs change with each release.

At 11:16 IST we opened **Bids → List of Bids** on [GeM](https://gem.gov.in/). The ongoing list counted 46,755 records. Its ten earliest deadlines ranged from 11:19 to 11:25 IST. All ten were reverse auctions, each with a separate parent bid. A subsequent search for `solar` counted 400 results. None of the first ten auction IDs or the first ten solar bid IDs matched a unique GeM reference in the published index. These are small, deadline-ordered samples. They cannot estimate the portal-wide recall rate.

At 11:23 IST, searching for `GEM/2026/B/8401826` in the cancelled tab returned one explicit cancellation. Its original start was 16 December, so a walk ordered by newest starts could miss it. The ongoing tab showed `GEM/2026/B/8438534` closing on 4 January 2027 at 15:00 IST. [SECI’s buyer notice](https://www.seci.co.in/tender-details/Y2J1) tied the replacement to `2026_SECI_858898_1`. Two other full references, `GEM/2026/B/8368500` and `GEM/2026/B/8360108`, each returned one ongoing bid.

| Check | Before | After |
|---|---:|---:|
| Live adapter records from two ongoing pages, one cancelled page and one reference at most | 0 at 06:45 UTC | 0 at 06:49 UTC |
| Future deadlines among the first 20 selected lookups, replaying the published index | 0 | 20 |
| Distinct references selected across seven dates with the queue held fixed | 20 | 80 |
| Distinct references selected across sixteen dates with the queue held fixed | 20 | 165 |

Both live attempts ended in `ConnectError` before the listing returned. Earlier checks of the same host sometimes reached the session page, followed by a disconnected listing request. The cause remains unverified. A failed request supplies no evidence that the source has no open tenders.

The replay counted **planned lookups**. Freeze the index at 05:32 UTC on 26 December and extract unambiguous `GEM/YYYY/B/…` and `GEM/YYYY/R/…` references from CPPP ePublishing notices with a deadline in the last seven days or later. This gave 165 distinct IDs, 118 with future deadlines. The previous selector took the first 20 by ascending deadline. Compare with [the new queue](../../scrapers/core/reconcile.py) and [the daily selection](../../scrapers/adapters/gem.py) at a budget of 20, advancing just the IST date. In a separate replay, supplying SECI’s verified replacement put the previous and current numbers first. A changing queue or failed requests can extend the time to check a number.

## How the sample works

The [configuration](../../scrapers/configs/sources.yaml) divides 50 ongoing pages between 40 ordered by latest start and 10 ordered by earliest close. This preserves a maximum of 500 ongoing rows at ten per page, about 1.07% of the observed total before overlaps. Covering that snapshot once would require 4,676 pages if the result set stayed fixed. We did not attempt that walk. The portal’s own maximum accessible page remains unknown.

* The scheduled run starts at 02:17 IST. GeM warns of up to 15 minutes of publication or edit delay. Bids starting between walks can still fall outside the newest 400. Some earliest deadlines may pass before a release reaches readers.
* Three more pages examine recent starts on the cancelled tab. The portal orders these by original start, which can differ substantially from cancellation time. The adapter therefore resamples on every run, including records older than a supplied start-date cutoff.
* The CLI queues known reissues, upcoming references and then recently elapsed deadlines. With more than 20 candidates, ten places preserve that priority and ten rotate each IST day. Already confirmed cancellations free up slots. Each selected reference gets a cancellation search before any fallback ongoing lookup. The default ceiling is 93 listing requests before any transport retries.
* A contains search may return a parent, a longer ID or multiple lots. Accept only the exact full bid or auction number. An empty result, disappearance or a parent match never cancels a record. The adapter requires an explicit cancellation code and preserves that status against overlapping ongoing pages. A reissue gets its own ID.
* Each sort order tracks its own IDs, reported total, duplicate or unusable rows and page cap. Notes include the oldest observed start and flag a capped sample ending inside the past 24 hours. An unexpectedly short or repeated page stops that walk and degrades the run. A wrong offset also degrades the run. Successfully parsed records remain available.

## Access and verification

The [HTTP client](../../scrapers/core/http.py) checks robots rules under its descriptive crawler identity and spaces requests by at least 3.5 seconds plus jitter. An earlier check permitted the public session and listing routes. A later robots check reset the connection, so there is no fresh confirmation of those rules. The client stops on that failure.

BidPlus serves a session page at `/all-bids` on `bidplus.gem.gov.in`. Its public form uses the same session and anti-forgery token to send a read-only request to `/all-bids-data`. The parser consumes the reported count, offset and rows under `response.response`. The tests cover the existing [listing fixtures](../../tests/fixtures/gem/) and simulated failures. The new two-order walk still needs a successful live run. No proxy, login, CAPTCHA handling service or protected contract lookup was used. This adapter does not track the full evaluation history, award decisions or amendments.

Review **Website Policies → Copyright Policy** and the external hyperlink provisions on [GeM](https://gem.gov.in/) before publishing content or document links. The policy asks for prior written permission to reproduce site material and specifies homepage links for the main site. This review records factual observations without redistributing the captured pages or bid documents.

Run the [offline tests](../../tests/parsers/test_gem.py) with `python -m pytest tests/parsers/test_gem.py tests/parsers/test_adapters.py::TestGemAdapter tests/test_reconcile_release.py`. For a small scheduled-runner check, set `OPENTENDER_GEM_MAX_PAGES=2`, `OPENTENDER_GEM_CLOSING_PAGES=1`, `OPENTENDER_GEM_CANCELLED_PAGES=1` and `OPENTENDER_GEM_MAX_RECONCILE_REFS=1`. Stop on access restrictions. Compare the logged order, IDs, count and earliest start with the public listing before treating the feed as healthy.

OpenTender India is an independent open-source project and is not affiliated with the Government of India or any procurement authority.

Always verify tender information on the linked official portal before making procurement decisions or submitting a bid.
