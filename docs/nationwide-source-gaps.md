# Nationwide tender coverage gaps

**26 December 2026 · India · 28 states and 8 union territories**

Prioritize **GeM BidPlus** and recovery of public listings for **existing GePNIC portals**. The next candidates are the second West Bengal host, Haryana, Telangana and specific public buyer registers. Missing identifiers and stale records support these priorities. The number of additional distinct bids remains uncertain.

## What reached search

The [published manifest](https://sdivyanshu90.github.io/opentender-india/data/index/manifest.json) generated at 00:47 UTC showed 388,759 stored records and **60,744 searchable rows from 54 sources**. The [health report](https://sdivyanshu90.github.io/opentender-india/data/status-sources.json) at 00:42 UTC tracked **69 sources**. Of these, 22 were active, 27 degraded, 16 CAPTCHA-limited, two temporarily broken, one disabled and one policy-restricted. These URLs change with each release. The [dated comparison](platform-comparison.md#2-what-bidders-can-actually-search) records the snapshot.

The search file had 1,859 rows marked active at generation. At **11:10 IST** four had reached their deadlines, leaving **1,855**. The tables count direct rows by source ID and use that later cutoff. “Open” means marked active with no elapsed recorded deadline. Cancellations, amendments and missing deadlines may change the result. The place of work and the portal that advertises a tender are different fields.

| Where the records came from | Indexed | Open | What the latest checks showed |
|---|---:|---:|---|
| CPPP ePublishing | 2,772 | 1,286 | 1,123 discoveries in its last run. All 119 open rows containing a GeM reference came through this feed. |
| 23 state and UT sources with IDs beginning `gepnic_` | 47,190 | 294 | 15 degraded, eight CAPTCHA-limited. No successful check after 28 November. |
| 11 other `gepnic_` sources, including two central procurement portals | 10,442 | 248 | Three degraded and eight CAPTCHA-limited. |
| Maharashtra utilities and district registers | 292 | 27 | 21 active, seven degraded, two temporarily broken. All 27 open rows came from districts. |
| CPPP combined state listing | 48 | 0 | Its old route returned HTTP 404. |
| GeM direct, IREPS Works and MahaTenders combined | 0 | 0 | Timeout, disabled and restricted respectively. |
| **Total** | **60,744** | **1,855** | **30 source IDs contributed open rows.** |

The 69 entries correspond to the [main file](../scrapers/configs/sources.yaml), [GePNIC expansion](../scrapers/configs/gepnic-expansion.yaml), [state aggregator](../scrapers/configs/cppp-state.yaml) and [Maharashtra supplements](../scrapers/configs/maharashtra.yaml) in the baseline. Configuration indicates intent. A successful scheduled import, an indexed row, a recent publication and a verified open bid each measure a different stage. A local candidate or a link in the website cannot establish hosted coverage.

## Priorities for additional notices

1. **GeM recovery.** The [official BidPlus list](https://bidplus.gem.gov.in/all-bids) yielded ten imminent solar bids in the [earlier controlled check](platform-comparison.md#two-controlled-checks-against-official-listings). All ten IDs were absent from the published release. Restore permitted access from the scheduled environment or obtain an approved feed. Check recent starts, near deadlines and cancellations separately. A page cap and repeated IDs across sorts limit distinct coverage.
2. **Restore the shared GePNIC listing path.** All 34 `gepnic_` entries returned zero last-run discoveries. The [December checks](recon/gepnic-coverage.md) saw a new JavaScript application and expired legacy organisation pages in UP, Kerala, Tamil Nadu and Odisha. Start with those states, both central submission portals, Defence, MP and Rajasthan. Verify access and records independently for each host. Do not equate every shell, TLS failure or timeout with a CAPTCHA.
3. **Add overlooked official portals.** The [CPPP directory](https://eprocure.gov.in/epublish/app?page=FrontEndParticipatingSites&service=page) corrects four earlier failed addresses. Start with Haryana, then Goa, Sikkim and the Andamans. Also check West Bengal’s split publication, Chhattisgarh’s GePNIC service and the five distinct non-GePNIC state platforms below. When a full register is unavailable, obtain a public export or test buyer notices with explicit IDs and dates.
4. **Use focused buyer registers where evidence is strongest.** Prioritize candidates that yield distinct notices, trustworthy closing times or authoritative amendments. Track enrichment of an existing bid separately. Include the same ID in search, detail, change detection and source coverage before crediting delivery.

## States and union territories

The [official related sites list](https://eprocure.gov.in/epublish/app?page=FrontEndParticipatingSites&service=page), [NIC platform overview](https://www.gepnic.gov.in/) and [October observations](recon/gepnic-expansion-2026-10.md) establish provenance. Follow the portal’s public home navigation if an older link opens a sign-in screen. Some official pages were visible only in search captures or through buyer documents. The links identify the issuing platforms. Availability, permission for automated retrieval and complete results require separate checks.

**Baseline** abbreviates the source ID by omitting `gepnic_` except for `mahatenders`. **Limited** means the health report classified it as CAPTCHA-limited, **degraded** indicates a failed or incomplete import, and **absent** means no dedicated statewide or territory-wide entry among the 69. A dash indicates no direct feed to measure. **Latest** is the newest valid publication day in the search file, in IST, in 2026. Totals exclude other portals advertising work in the same jurisdiction.

### States

Of the 36 jurisdictions, **12 lacked a dedicated statewide or territory-wide feed** in the baseline. The 23 configured GePNIC state and UT imports were all impaired, and Maharashtra’s statewide route was restricted. A buyer or district notice can still appear in search through another source.

| State and official route | Baseline | Open / indexed | Latest | What to check next |
|---|---|---:|---|---|
| [Andhra Pradesh](https://tender.apeprocurement.gov.in/) | Absent | — | — | [APSRTC tender instructions](https://www.apsrtc.ap.gov.in/Tenders/NIT%20NO%2027.pdf#page=6) confirm the route. Sample APGENCO notices below. |
| [Arunachal Pradesh](https://arunachaltenders.gov.in/nicgep/app) | `arunachal` degraded | 0 / 2 | 13 Nov | Verify small buyer lists even if the latest widget is empty. |
| [Assam](https://assamtenders.gov.in/nicgep/app) | `assam` degraded | 1 / 405 | 24 Nov | Recheck transport and compare a public organisation list with the release. |
| [Bihar](https://eproc2.bihar.gov.in/EPSV2Web/) | Absent | — | — | Use production eProc 2.0. Earlier TLS verification failed. [BSBCCL](https://bsbccl.bihar.gov.in/new_v/NewTenderDetails.aspx?TenderD=NewTenderDetails.aspx) has a public tender table. |
| [Chhattisgarh](https://cgeproc.cgstate.gov.in/nicgep/app) | Absent | — | — | The [GePNIC listing](https://www.cgeproc.cgstate.gov.in/nicgep/app) showed PWD references in November. The prior 404 was at a different host, `eproc.cgstate.gov.in`. Recheck current public availability. |
| [Goa](https://eprocure.goa.gov.in/nicgep/app) | Absent | — | — | Replace the earlier `goaeprocure` guess. A [historical organisation page](https://eprocure.goa.gov.in/nicgep/app?page=FrontEndTendersByOrganisation&service=page) lists departments. The current landing page alone gave no inventory. |
| [Gujarat](https://tender.nprocure.com/) | Absent | — | — | [Gujarat Informatics](https://gil.gujarat.gov.in/PageDetails.aspx?menu=17) describes nProcure. Check [buyer tender IDs and revisions](https://gil.gujarat.gov.in/TenderDetails.aspx?TenID=22805) and Surat separately. |
| [Haryana](https://etenders.hry.nic.in/) | Absent | — | — | The [24 November listing](https://etenders.hry.nic.in/nicgep/app?page=FrontEndTendersByOrganisation&service=page) showed 652 board and 1,415 government notices. The home page now requires JavaScript. Recheck the public list and counts. |
| [Himachal Pradesh](https://hptenders.gov.in/nicgep/app) | `himachal` degraded | 0 / 1,015 | 25 Nov | Check robots and TLS availability before testing the public route. |
| [Jharkhand](https://jharkhandtenders.gov.in/nicgep/app) | `jharkhand` degraded | 3 / 396 | 25 Nov | Check state departments against separate Coal India notices. |
| [Karnataka](https://kppp.karnataka.gov.in/) | Absent | — | — | Validate a public KPPP tender list or seek an export. [Buyer instructions](https://cdnbbsr.s3waas.gov.in/s3ec0103bfc1d4783966c69cc6aef8247e/uploads/2026/01/2026011474.pdf#page=7) place bidding behind registration. |
| [Kerala](https://etenders.kerala.gov.in/) | `kerala` limited | 3 / 6,173 | 25 Nov | Review the new public application and sample local government buyers. |
| [Madhya Pradesh](https://mptenders.gov.in/nicgep/app) | `madhya_pradesh` degraded | 192 / 5,234 | 26 Nov | Recheck these retained open rows for revisions as well as missing new bids. |
| [Maharashtra](https://mahatenders.gov.in/nicgep/app) | `mahatenders` restricted | 0 / 0 | — | Respect the [existing restriction](source-research.md#source-matrix). Three utility and 27 district feeds are partial alternatives. |
| [Manipur](https://manipurtenders.gov.in/nicgep/app) | `manipur` degraded | 0 / 0 | — | The last successful import was 5 November. Reconcile against current buyer notices. |
| [Meghalaya](https://meghalayatenders.gov.in/nicgep/app) | `meghalaya` degraded | 0 / 11 | 20 Nov | Confirm an empty result with a dated reference list. |
| [Mizoram](https://mizoramtenders.gov.in/nicgep/app) | Absent | — | — | The October organisation page was challenged. Use buyer publications or a sanctioned feed. |
| [Nagaland](https://nagalandtenders.gov.in/nicgep/app) | `nagaland` degraded | 0 / 6 | 18 Nov | Validate small departments and public notices separately. |
| [Odisha](https://tendersodisha.gov.in/) | `odisha` limited | 4 / 2,688 | 25 Nov | Verify the new public listing and cancellation path. |
| [Punjab](https://eproc.punjab.gov.in/nicgep/app) | `punjab` degraded | 34 / 1,833 | 25 Nov | Retain this directory-confirmed host and check for extensions. |
| [Rajasthan](https://eproc.rajasthan.gov.in/nicgep/app) | `rajasthan` limited | 16 / 1,405 | 25 Nov | Compare [SPPP](https://sppp.rajasthan.gov.in/) buyer codes with GeM and state IDs. The [election department](https://election.rajasthan.gov.in/Tenders.aspx) publishes both types. |
| [Sikkim](https://sikkimtender.gov.in/nicgep/app) | Absent | — | — | Singular `sikkimtender` is confirmed by [state RFP instructions](https://www.sikkim.gov.in/uploads/tenders/Sovenir_and_handicraft_Sikkim_INSPIRES_-_SBD_Consulting_Services_%281%29_%281%29_66_20261105.pdf#page=24). |
| [Tamil Nadu](https://tntenders.gov.in/) | `tamil_nadu` limited | 12 / 6,907 | 25 Nov | Check the new public application with both recent and imminent notices. |
| [Telangana](https://tender.telangana.gov.in/login.html) | Absent | — | — | The public page advertised 2,140 live tenders. Five IDs were visible without login. Check [SCCL civil works](https://scclmines.com/scclnew/tenders_civil_civil-tenders.asp) separately. |
| [Tripura](https://tripuratenders.gov.in/nicgep/app) | `tripura` degraded | 0 / 159 | 25 Nov | Compare state and rural roads lists for overlap. |
| [Uttar Pradesh](https://etender.up.nic.in/) | `up` limited | 13 / 14,680 | 27 Nov | Largest retained state list. Check housing board and local notices against the new public application. |
| [Uttarakhand](https://uktenders.gov.in/nicgep/app) | `uttarakhand` limited | 5 / 787 | 24 Nov | Check the current organisation route and public detail access independently. |
| [West Bengal](https://wbtenders.gov.in/nicgep/app) | `west_bengal` degraded | 7 / 2,483 | 27 Nov | Add the [state data centre portal](https://tenders.wb.gov.in/nicgep/app) for affected buyers. Compare exact IDs on both hosts. |

### Union territories

| Territory and official route | Baseline | Open / indexed | Latest | What to check next |
|---|---|---:|---|---|
| [Andaman and Nicobar Islands](https://eprocure.andamannicobar.gov.in/nicgep/app) | Absent | — | — | [UT tender notices](https://dt.andamannicobar.gov.in/epaper/05122026130856641.pdf#page=3) confirm `andamannicobar.gov.in`. The earlier probe omitted “nicobar”. |
| [Chandigarh](https://etenders.chd.nic.in/nicgep/app) | `chandigarh` degraded | 0 / 183 | 20 Nov | Verify access before measuring housing and civic notices. |
| [Dadra and Nagar Haveli and Daman and Diu](https://ddtenders.gov.in/nicgep/app) | `dnhdd` degraded | 0 / 20 | 24 Nov | A [UT health notice](https://cdnbbsr.s3waas.gov.in/s371e09b16e21f7b6919bbfc43f6a5b2f0/uploads/2026/01/20260111124097768.pdf#page=2) also names [dnhtenders](https://dnhtenders.gov.in/nicgep/app). Test for identical IDs before adding a second importer. |
| [Delhi](https://govtprocurement.delhi.gov.in/nicgep/app) | `delhi` limited | 3 / 443 | 24 Nov | Check NCT separately from municipal notices on central eTenders. |
| [Jammu and Kashmir](https://jktenders.gov.in/nicgep/app) | `jammu_kashmir` degraded | 1 / 2,278 | 25 Nov | Sample district and public works notices. |
| [Ladakh](https://tenders.ladakh.gov.in/nicgep/app) | Absent | — | — | The October check stopped on a certificate error. Require successful TLS validation. |
| [Lakshadweep](https://tendersutl.gov.in/nicgep/app) | `lakshadweep` limited | 0 / 18 | 24 Nov | Confirm current access and compare with UT notices. |
| [Puducherry](https://pudutenders.gov.in/nicgep/app) | `puducherry` degraded | 0 / 64 | 24 Nov | Check region and department names before inferring geography. |

## Central platforms and national buyers

A central portal can be a notice board, a submission system, a buyer site or an aggregator. Record publication, submission and amendment URLs separately. The [CPPP directory](https://eprocure.gov.in/epublish/app?page=FrontEndParticipatingSites&service=page) calls the two central submission hosts Portal 1 and Portal 2. They have distinct buyer populations.

| Official platform | Baseline open / indexed | Evidence and priority |
|---|---:|---|
| [GeM](https://gem.gov.in/) BidPlus, `gem_bids` | 0 / 0 | Declared active, reported degraded. The [December browser check](recon/gem-coverage.md) saw 46,755 ongoing bids and reverse auctions at 11:16 IST. The local 50-page budget can read at most 500 ongoing rows at ten per page, before overlap. Two bounded connection checks failed. Seek authorized access and test cancellations and parent auctions separately. |
| [CPPP ePublishing](https://www.eprocure.gov.in/epublish/app), `cppp_epublish` | 1,286 / 2,772 | Recent success. The newest publication was 25 December. Check small buyers, reread amended notices and resolve the actual submission destination. |
| [CPPP eProcure](https://eprocure.gov.in/eprocure/app), `gepnic_central_eprocure` | 101 / 2,284 | Limited. The newest publication was 25 November. Validate the public organisation route. [Advanced search](https://www.eprocure.gov.in/eprocure/app?page=FrontEndAdvancedSearch&service=page) shows a CAPTCHA. |
| [Central eTenders](https://etenders.gov.in/eprocure/app), `gepnic_central_etenders` | 64 / 1,601 | Limited. The newest publication was 25 November. Includes NHAI, Delhi municipal and ONGC records. Keep separate from eProcure. |
| [GeM-CPPP](https://eprocure.gov.in/cppp/), `cppp_state` | 0 / 48 | The legacy closing-by-day route failed. The new landing page requires JavaScript. Verify a supported public list or export and match each official ID to its owning state. |
| [IREPS](https://www.ireps.gov.in/), `ireps_works` | 0 / 0 | Configured but disabled. [Prior checks](source-research.md#source-matrix) found the works search disallowed by robots and goods access subject to OTP. [Central Railway](https://cr.indianrailways.gov.in/ministry/our-division/preview/623) names IREPS and GeM. Seek an approved feed and keep vendor actions, auction sales and purchase orders separate. |
| [Defence](https://defproc.gov.in/nicgep/app) and [PMGSY](https://pmgsytenders.gov.in/nicgep/app) | 68 / 4,024 and 0 / 278 | Both limited. Validate rural roads packages against state procurement IDs. Keep Defence separate from the shared defence enterprise sites. |
| [Coal India](https://coalindiatenders.nic.in/nicgep/app), [IndianOil](https://iocletenders.nic.in/nicgep/app), [NTPC](https://eprocurentpc.nic.in/nicgep/app) | 4 / 974, 8 / 176, 1 / 343 | Coal India was degraded. IndianOil and NTPC were limited. Verify one recent notice per subsidiary or buyer before scaling. |
| [BHEL](https://eprocurebhel.co.in/nicgep/app) and [CPCL](https://cpcletenders.nic.in/nicgep/app) | 2 / 413 and 0 / 13 | Both limited. [BHEL buyer material](https://tenders.bhel.com/sites/default/files/TenderTerms-2026-11-16-10%3A05%3A19.pdf#page=2) routes bids back to the e-procurement site. Link matching documents to the existing bid. |
| [BEL](https://eprocurebel.co.in/nicgep/app) and [Goa Shipyard](https://eprocuregsl.nic.in/nicgep/app) | Each 0 / 168 | Both degraded. **All 168 IDs overlap** in this release. Group by full tender ID on verified shared instances. BEML notices are already present here. |
| [CPWD](https://etender.cpwd.gov.in/) | No dedicated entry | The [works manual](https://www.cpwd.gov.in/Publication/CPWD_Works_Manual_2022_13122022.pdf#page=50) describes a CPPP link. Sample both listings and measure missing works and amendment differences before adding an importer. |
| [ONGC](https://tenders.ongc.co.in/web/tendersweb) | No dedicated entry | The homepage lists notices with ONGC and GeM references. [ONGC’s migration notice](https://tenders.ongc.co.in/o/tender/dowlnload/ShowNewsTickerPdf?newsID=188#page=1) points to central eTenders. Two project-client checks timed out at the robots TLS handshake. Neither proceeded to a listing request. |

### Opportunities observed outside the baseline

We compared independent official notices and buyer tables with the same published search file. Some examples below use only the buyer's reference or a displayed day. A missing literal identifier can still have a differently labelled mirror. The small samples establish gaps in what can be found by reference and do not estimate statewide recall.

| Public evidence | What could be found in the release | What it could add |
|---|---|---|
| [West Bengal order 2961-FY](https://tenders.wb.gov.in/nicgep/app?page=FrontEndAdvancedSearch&service=page) and [North Bengal roads notice, pp. 2–3](https://cdn.s3waas.gov.in/s3fbd7939d674997cdb4692d34de8633c4/uploads/2026/12/17975882394389.pdf#page=2) | The memo `3455/SE(NBC)/26-27` and the four landmarks Bhareya Bus Stop, Kaljani Market, Sakarthat Bazar and Muchiar Dara were absent. | The order directed specified departments and districts to the second portal from 17 August. This 17 December notice lists four works and a submission end of 8 January 2027 at 10:00. Match the four works separately. |
| [Telangana public widget](https://tender.telangana.gov.in/login.html) | None of `756511`, `757048`, `756415`, `756559`, `756538` appeared. | A short public list supplies confirmed IDs and references. Yearless January closing labels need full dates from details or the buyer. |
| [APGENCO public table](https://apgenco.gov.in/Main/page/3/2) | No hit for `1006192`, `1010877`, `996986`, `1006075`, `1014810`, `1016951` or `1016854`. | The project client read eight rows with seven explicit AP portal IDs and four amendment links. Robots returned 404 and the HTML returned 200 without a challenge. The [Srisailam specification, pp. 4–5](https://apgenco.gov.in/asset/docs/file1/fileupload_261222_c3f4db3a634aa769c0f1161219272d03.pdf#page=4) distinguishes the 30 December meeting from the 20 January 2027 submission time of 15:00. Check amendments before relying on original documents. |
| [Bihar State Building Construction Corporation RFP](https://bsbccl.bihar.gov.in/New_V/UploadedImage/PDF/09122026154359.pdf#page=1) | No match for `18(CONS)/2026&27` or the full buyer name. | The 2 December reissue distinguishes download ending 26 December, bid upload ending 28 December at 15:00 and opening on 29 December. |
| [ONGC homepage](https://tenders.ongc.co.in/web/tendersweb) | No hit for the first three notices dated 24 December, `GEM/2026/B/8437508`, `ZV8VC26006`, `GEM/2026/B/8431894`. | The notices are candidates for improved GeM and ONGC discovery. Their display dates alone cannot establish open status. |

### Local candidates versus published coverage

The [combined replay](coverage-and-qa.md) accounts for overlaps and changed deadlines at one cutoff. These checks use the same release as a baseline. The candidate imports below are preserved in the [review workflow](https://github.com/sdivyanshu90/opentender-india/blob/76cd6c1140d765cad203745485d352809ac74dde/.github/workflows/fetch-tenders.yml) under `review/pending-feeds-2026-12-26` and excluded from `main`. Each pilot covers a different scope. Adding these numbers would mix open works, future work, corrected deadlines, aliases and supplemental evidence.

| Candidate and verification | Interpretation |
|---|---|
| [Surat Municipal Corporation](recon/surat-recon.md) | 176 works, 147 open and 29 upcoming in the local check. No exact title match. This covers one municipality in Gujarat. |
| [ISRO](recon/isro-recon.md) | 82 official numbers. The review found 29 possible matches to CPPP including five with later deadlines on ISRO, leaving 53 candidates. |
| [SAIL](recon/sail-recon.md) | 97 open candidates after one repeat in the sampled pages. Reconcile 48 GeM references as direct coverage recovers. |
| [SCCL civil works](recon/sccl-recon.md) | Two local checks yielded the same 27 single notices across seven areas. Notice numbers and normalized titles were absent. The register supplies closing days only. |
| [SECI](recon/seci-recon.md) and [IREL](recon/irel-recon.md) | SECI supplied four previously absent IDs in its nine-record sample. All 20 matched IREL records already existed and gained financial evidence. |
| [World Bank project opportunities in India](recon/world-bank-india-recon.md) | The six-page sample returned 18 active invitations and one active expression of interest. [World Bank awards](https://projects.worldbank.org/en/projects-operations/procurement) and [MSTC contracts](recon/mstc-recon.md) belong in outcome analysis. |

## Counting distinct tenders

- In the published snapshot, the BEL and Goa Shipyard sets contained identical nonempty tender numbers and identical sets of 168 authority, title, reference and closing-time combinations. The [earlier portal comparison](recon/gepnic-expansion-2026-10.md) also found shared lists across Goa Shipyard, GRSE, HSL, MDL and MIDHANI. Treat [BEML](https://eprocurebeml.nic.in/) as a possible additional view of these records until its IDs show otherwise. Retain all original URLs.
- The two central submission portals had **zero shared tender numbers** among 1,854 and 1,599 distinct populated IDs respectively. Keep both. There were 17 matching title, reference and closing-time combinations between ePublishing and central eTenders. These warrant review because authority text differed.
- Require strong corroboration for cross-platform joins. Prefer the owning portal and complete ID including lot suffix. Distinguish an original bid from its auction, reissue and amendments. Keep unresolved collisions visible to reviewers. Count an ID once for totals and expose additional buyer or portal matches separately.
- A zero discovery run does not prove a withdrawal. Preserve the last successful observation, display the failed attempt and allow the bidder to check the original source.

## How to repeat the comparison

Use the full archived [search file](https://sdivyanshu90.github.io/opentender-india/data/index/search-docs.json.gz) and its matching source report. The SHA-256 values for this review were `ca1c64d8fdc1b02d13b45fb1ddb515055b592668c671145436028fa51e862372` and `8ccf4086ee97f00e4d427a35d47375ea1f19538a4a3d0a12366b6817fac17f26`, respectively. Newer releases need a new comparison clock.

```sh
python scripts/audit-coverage.py --index search-docs.json.gz --health status-sources.json \
  --as-of 2026-12-26T05:40:00Z > coverage.json
```

For each source use `rows` for the indexed count. Subtract `by_status.active.deadline_elapsed` from `by_status.active.rows` for open rows at the cutoff. Missing groups count as zero. For latest publication, take the maximum valid `published_at` and convert it to IST. For the new identifier checks, uppercase references and remove characters outside A–Z and 0–9 before searching each serialized record. The two ONGC GeM checks also used the last seven digits alone. Never merge tenders on numeric fragments or normalized titles alone.

For each proposed feed, retain a dated sample of near-deadline, recently published and amended records from different buyers. Record the expected source, full number, status and closing timestamp with offset. The [audit utility](../scripts/audit-coverage.py) accepts these as `--reference` CSV. Check uncertain and date-only records separately. Publish failures as well as successful checks. Compare raw rows, unique official IDs, new open IDs after reconciliation, revised existing IDs, elapsed deadlines and records missing required details. Verify that the released browser search, detail, export and update feed deliver the same identifiers and dates.

Follow the [source inclusion policy](../GOVERNANCE.md#source-inclusion-policy). Search captures, directory entries and public tender notices alone do not authorize a crawler. Respect robots directives, source terms, TLS checks and access controls. Keep the official route visible where a supported feed is unavailable. This review did not deploy or publish any data.

OpenTender India is an independent open-source project and is not affiliated with the Government of India or any procurement authority.

Always verify tender information on the linked official portal before making procurement decisions or submitting a bid.
