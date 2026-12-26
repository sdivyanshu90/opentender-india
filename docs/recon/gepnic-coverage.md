# GePNIC coverage check, 26 December 2026

The state feeds need a verified public listing for GePNIC 2X. The December release contains retained notices from November. An active label means the recorded deadline was still ahead when the index was built. Confirm amendments and current status on the official portal.

## What the public index contains

The index was generated at `2026-12-26T00:47:46.378905Z` and the health snapshot at `00:42:34Z`. The table counts individual source records. Two portals can carry the same procurement.

| Source group | Indexed | Marked active | Most recent successful fetch, UTC |
|---|---:|---:|---|
| 23 state and UT GePNIC deployments | 47,190 | 294 | 28 Nov, 03:03 |
| Central eProcure | 2,284 | 101 | 25 Nov, 03:51 |
| Central eTenders | 1,601 | 65 | 25 Nov, 03:50 |

The state group comprises the configured GePNIC sources with a state and the `/nicgep/app` path. Its health snapshot lists 15 degraded and eight CAPTCHA-limited sources. The two central rows use `gepnic_central_eprocure` and `gepnic_central_etenders`. They exclude the distinct CPPP ePublishing service. Central figures come from the release only.

To reproduce the counts with the same two public files, run

```sh
python scripts/audit-coverage.py --index search-docs.json.gz --health status-sources.json \
  --as-of 2026-12-26T00:47:46.378905Z > coverage.json
```

The index SHA-256 was `ca1c64d8fdc1b02d13b45fb1ddb515055b592668c671145436028fa51e862372`. Sum `rows` and `by_status.active.rows` for the relevant sources, counting missing strata as zero. These figures measure index composition. We obtained no independent official sample for a recall or agreement estimate.

## What changed on the portals

The public home pages below served a JavaScript application identifying itself as `GePNIC_2X_Home_UI`. Opening their old Tenders by Organisation pages returned a session-expiry message.

| Public home | Legacy listing |
|---|---|
| [Uttar Pradesh](https://etender.up.nic.in/) | [UP organisation page](https://etender.up.nic.in/nicgep/app?page=FrontEndTendersByOrganisation&service=page) |
| [Kerala](https://etenders.kerala.gov.in/) | [Kerala organisation page](https://etenders.kerala.gov.in/nicgep/app?page=FrontEndTendersByOrganisation&service=page) |
| [Tamil Nadu](https://tntenders.gov.in/) | [TN organisation page](https://tntenders.gov.in/nicgep/app?page=FrontEndTendersByOrganisation&service=page) |
| [Odisha](https://tendersodisha.gov.in/) | [Odisha organisation page](https://tendersodisha.gov.in/nicgep/app?page=FrontEndTendersByOrganisation&service=page) |

An earlier project-client capture also found a sign-in form at the [UP legacy application URL](https://etender.up.nic.in/nicgep/app). The [public UP application bundle](https://etender.up.nic.in/js/app.b08b4056.js) declares a separate department view named `FrontEndLatestActiveTendersOrgwise`. A [third-party report on the migration](https://github.com/abhasdudeja/tender-watcher#gepnic-portals-on-nics-new-front-end-type-gepnic2) describes public organisation pages. The bundle establishes the route name only. The response fields, permission to retrieve listings and completeness need verification for each deployment.

During the follow-up check the project client's TLS handshakes timed out before it could retrieve robots rules for those four states plus Delhi, Rajasthan, Himachal Pradesh, Uttarakhand, West Bengal, Chandigarh and Lakshadweep. No listing requests proceeded on those attempts. A timeout alone gives no information about the presence of a CAPTCHA, availability to other clients or the number of open tenders.

## Operational checks

- Keep the public home page available as the manual route. The adapter stops on a sign-in page, session failure, access denial, maintenance notice or 2X application shell. Its health check rejects those responses even with HTTP 200.
- A partial organisation walk retains rows collected before failure. A public Latest Tenders widget can supply a small fallback if the directory is absent. Widget-only coverage and an empty response for a buyer advertising notices both mark the walk degraded.
- Before enabling a 2X feed, verify the ordinary public department link on the official portal with the project's robots-aware HTTP client and configured delay. Stop on any challenge, denial or unavailable robots rules. Check one page and one notice against the visible ID, organisation, publication time, closing time and opening time. Keep date extensions distinct from bid opening times. Save a reduced fixture without session links or credentials.
- Use a dated CSV of independent checks with `--reference` for the release audit. Include the source, exact tender number, status and timezone-aware closing time. Record failures alongside successful matches.
