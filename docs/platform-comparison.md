# OpenTender India compared with eight tender platforms

**26 December 2026** · Six commercial services, two official portals and OpenTender India

> This comparison records the baseline. See [search improvements and validation](search-upgrade.md) for what changed and which cases still fail.

## 1. Where to invest first

**Give bidders confidence that they found the right opportunity, know what changed and can reach the official bid.** The reviewed OpenTender build handles exact identifiers well when the record exists. The largest losses occur before ranking, when a notice never reaches the index, when its requirements are missing, or when a later amendment fails to reach search and alerts.

| Test | Observed result | Decision |
|---|---|---|
| Find a known bid | All 21 CPPP IDs in one buyer list ranked first. All 21 closing times agreed. All 20 corresponding GeM references worked. | Preserve exact matching and expand buyer and portal aliases. |
| Discover GeM work | None of the first ten GeM `solar` bid IDs returned a hit. The entire index had zero records from the dedicated GeM feed. | Recover source coverage and display a warning in affected searches. |
| Filter on cost | Of 1,855 open rows, 32 had estimates and 13 had earnest money deposits (EMD). | Make missing evidence visible before applying a budget. |
| Verify changes | A real shipping deadline moved by two months. OpenTender stored the change and still excluded the bid from the changed filter. | Connect field changes, formal amendments, search and alerts. |
| Judge relevance | Four of eight open `solar` matches contained the term in the buyer name only, including desktops and AutoCAD. | Offer work-only search and explain which field matched. |

These are dated samples. They support specific improvements. They cannot establish national recall, commercial database completeness or the accuracy of a whole platform.

### Which product to study for each job

| Bidder’s task | Reference | What OpenTender should adopt |
|---|---|---|
| Decide whether to open a result | [TenderKart GeM cards](https://tenderkart.in/portal/gem/active), [BidAssist results](https://bidassist.com/all-tenders/active) | Eligibility, deposit, pre-bid obligations and due time on the first screen, each with a source. |
| Narrow a broad search | [TenderDetail](https://www.tenderdetail.com/Indian-tender/solar-tenders), [TendersOnTime](https://www.tendersontime.com/advance-search/) | Counts per filter, explicit scope, exact phrases, exclusions and date ranges. |
| Price items and study previous bids | [TenderKart award](https://tenderkart.in/tender/d00d6233-cb95-4b98-b396-bf16ecb43f81), [TenderTiger modules](https://www.tendertiger.com/Home/KeyModuls) | Separate bill of quantities (BOQ), bidder quotes, financial rank and signed award. |
| Coordinate a bid | [Tender247](https://www.tender247.com/), [TenderTiger](https://www.tendertiger.com/) | Turn a shortlist into assigned checks, evidence, due dates and approvals. |
| Confirm and submit | [GeM BidPlus](https://bidplus.gem.gov.in/all-bids), [CPPP](https://eprocure.gov.in/eprocure/app) | Distinguish the publishing portal, original notice and submission destination. |

**Scope.** I tested the local working tree based on `06b58c1` against the checksum-verified [hosted search snapshot](https://sdivyanshu90.github.io/opentender-india/data/index/manifest.json). The [public site](https://sdivyanshu90.github.io/opentender-india/) still served the earlier interface. The recommendations below describe future work. See [method and rerun instructions](#9-method-and-rerun-instructions) for access limits.

## 2. What bidders can actually search

The [release manifest](https://sdivyanshu90.github.io/opentender-india/data/index/manifest.json) at 00:47 UTC reported **388,759 stored records** and **60,744 searchable records** from 54 sources. The [index builder](../cli.py) ordinarily removes records closed more than 30 days ago from the browser file. At generation, 58,653 were closed, 232 had unknown status and 1,859 were active. Four more expired by the comparison clock, 11:10 IST.

| Field in the [published index](https://sdivyanshu90.github.io/opentender-india/data/index/search-docs.json.gz) | All 60,744 | Open 1,855 | Consequence |
|---|---:|---:|---|
| Official tender number | 59,030 | 1,615 | A reference or alternate ID still matters for 240 open rows. |
| Reference | 60,447 | 1,828 | Useful for matching across systems. Buyers may reuse one across lots. |
| State | 55,463 | 1,162 | 841 open state labels were inferred. A buyer’s office can differ from the work site. |
| District / city | 757 / 0 | 76 / 0 | A city selector would exclude nearly everything. |
| Category | 3,424 | 169 | A works-only or goods-only view currently loses many candidates. |
| Estimate | 40 | 32 (1.73%) | Every open estimate came from CPPP ePublishing. |
| EMD amount | 13 | 13 (0.70%) | A blank field may mean missing evidence, an exemption or a conditional amount. |

### A recent release can contain stale sources

The [source report](https://sdivyanshu90.github.io/opentender-india/data/status-sources.json) at 00:42 UTC tracked 69 adapters. It classified 22 active, 27 degraded, 16 CAPTCHA-limited, two temporarily broken, one disabled and one policy-restricted. The last runs reported 1,337 discoveries, of which 1,123 came from CPPP ePublishing. Discoveries include previously seen items.

- CPPP ePublishing supplied 1,286 of the 1,855 open rows. All 119 open references containing `GEM/` came through it. Direct GeM reported a connection timeout. An exact GeM ID can work while a filter restricted to the GeM adapter returns nothing.
- The newest publication dates present for Uttar Pradesh, Kerala, central eProcure and Defence were 27, 25, 25 and 24 November respectively. CPPP ePublishing reached 25 December. These measure the records in the file. Check the source report separately for the latest fetch attempt.
- The [1 December review](tenderkart-comparison.md) counted 183,762 searchable rows, 30,314 active and zero estimates. The current searchable count is 67% lower. Rolling expiry and uneven replenishment both matter. The two snapshots cannot establish how much of the decline came from each cause or whether any stored records were lost.

**UI implication.** Put the last successful check and latest publication for the selected source next to results. Show a link to official search when coverage is limited. Rename missing financial fields to “Amount unavailable” unless the source explicitly confirms that the buyer withheld it.

## 3. Search tests using real tenders

I passed the public [search file](https://sdivyanshu90.github.io/opentender-india/data/index/search-docs.json.gz) through the local [query parser](../apps/web/src/lib/nlq.ts), [ranking](../apps/web/src/lib/search.ts) and [filter pipeline](../apps/web/src/lib/query.ts). Counts use the fully built index. The default search includes closed and unknown rows. None of these queries triggered fallback from matching all terms to matching any term.

| Search as typed | Total | Open | Interpretation |
|---|---:|---:|---|
| `solar` | 427 | 8 | The first four open hits matched titles. Four more matched the buyer name only. |
| `solar panels` | 20 | 1 | A plural keyword narrows the list sharply. |
| `solar pv` | 36 | 2 | A useful example for testing synonyms against verified relevant results. |
| `solar plant Maharashtra` | 13 | 0 | The Panvel notice in section 4 was absent. |
| `solar power Rajasthan` | 2 | 0 | Correct state extraction, only historical matches. |
| `road construction in Maharashtra` | 23 | 5 | State became a structured filter. |
| `road construction in Maharashtra above ₹1 crore closing this month` | 0 | 0 | The parser applied a ₹1,00,00,000 minimum. Three otherwise matching bids closing by month-end had unknown estimates. |
| `maintenance Kerala under 50 lakh` | 0 | 0 | 1,343 matches lacked estimates across all statuses. |
| `road repair Kerala under 50 lakh` | 0 | 0 | Five otherwise matching rows lacked estimates. |
| `laptop` / `GeM laptop` | 35 / 0 | 1 / 0 | The latter selects the dedicated source. It does not include notices mirrored by CPPP. |

### Two controlled checks against official listings

**CPPP.** I took all 21 tender IDs displayed for [Indian Rare Earths Limited](https://eprocure.gov.in/epublish/app?component=%24DirectLink&page=FrontEndTendersByOrganisation&service=direct&sp=Sgu0eIReUr3gUABkvkJ6pgNS0Fec7wUuNy1YFXyqSerE%3D). Each ranked first and matched its closing minute. All 20 GeM numbers on that list retrieved the same CPPP records. This is one buyer on a functioning source.

**GeM.** I searched [BidPlus](https://bidplus.gem.gov.in/all-bids) for `solar` using Contains and ascending end date. The page showed 400 results. The first ten started between 1 and 16 December and closed between noon and 14:00 IST on 26 December. All predated the snapshot and were open at the comparison clock. None of their bid numbers, even the seven-digit portions, appeared in the file. The sample is biased toward imminent deadlines. The [audit script](../apps/web/scripts/audit-discovery.mjs) records both cohorts.

**Why totals alone mislead.** [TenderDetail](https://www.tenderdetail.com/Indian-tender/solar-tenders) displayed 3,347 live results for the same word. GeM, TenderDetail and OpenTender have different field scopes, sources, time windows, duplicate policies and status definitions. A ratio of their totals would have no reliable meaning.

**Search design.** Default to a clearly labelled open count with a one-click archive view. Keep exact archived IDs reachable. Offer “Work title”, “Buyer” and, when indexed, “BOQ items”. Show why a row matched. Retain explicit filter chips, the missing-value switch and calendar month boundaries in IST. A useful zero state here would say “3 matching bids lack an estimate” and offer to include them.

## 4. Where commercial listings reveal gaps

### TenderKart and OpenTender on the same road contract

The Bhalki road improvement tender `2026_MoRTH_935393_1` is the clearest direct comparison. The [TenderKart notice](https://tenderkart.in/tender/c3c3e726-d474-454a-8e83-f7660574b764) was available through an indexed first-party copy. Financial figures below are the listing’s figures and require official verification before use.

| Bidder question | TenderKart listing | OpenTender snapshot |
|---|---|---|
| Can I identify it? | Tender ID, reference, buyer hierarchy and location | The official ID returns one record. `Joldapka` and the reference each return two. |
| Where is the work? | Bhalki, Bidar, Karnataka | Bhalki appears in the title. State inferred as Karnataka. |
| Can we finance it? | Estimate ₹5.71 crore, EMD ₹8.58 lakh | Both fields missing. A budget filter hides it. |
| When must we act? | Pre-bid 22 Dec, close 28 Dec at 11:00, opening 29 Dec | Same close and opening day. Pre-bid field empty. |
| What can we price? | Line descriptions and required document types visible | [Numbered record](https://sdivyanshu90.github.io/opentender-india/data/details/ee.json.gz) lists one unextracted notice PDF and one counted corrigendum. [Second record](https://sdivyanshu90.github.io/opentender-india/data/details/bc.json.gz) lacks the number, document and corrigendum. |

The two records share source, authority, title, reference, publication and closing timestamps. Across open records, **65 groups** repeated the same nonempty source, authority, title, reference and closing time. Treat these as review candidates. Preserve distinct official lot numbers, retain each source history and redirect a provisional record only after confirming identity.

### Other commercial cross-checks

| Case | Evidence and consequence |
|---|---|
| Panvel post office, 40 kWp rooftop system | [TenderKart](https://tenderkart.in/authority/department-of-posts/active) and [Tender247](https://www.tender247.com/state/maharashtra-tenders/solar-plant-tenders) listed ₹21.71 lakh and 2 January 2027. Tender247 supplied `2026_DOP_939563_1`. Neither the numeric core nor “Panvel HO” appeared in OpenTender. |
| Powai maintenance, `2026_MES_799229_1` | [OpenTender detail](https://sdivyanshu90.github.io/opentender-india/data/details/41.json.gz) was last seen on 24 November. The index showed closed on 16 December. [Tender247](https://www.tender247.com/state/maharashtra-tenders/fire-fighting-system-tenders) and [TendersOnTime](https://www.tendersontime.com/india/details/corrigendum-prev-maint-repairs-ht-instllns-vcbrmu-ctrl-ht-cables-incl-ht-distr-nw-fire-fightin-930bc88/) indicated 11 January 2027. The official extension remains unconfirmed. Recheck recently closed records. |
| Talandge solar system | [TenderDetail](https://www.tenderdetail.com/Indian-Tenders/TenderNotice/59112513/e26f40e2e071f58a96229687065e2fde) presented a revised 28 December deadline. TendersOnTime separated the [24 December original](https://www.tendersontime.com/india/details/solar-pv-system-anganwadi-no-83-grampanchayat-talandge-93111b0/) and [correction](https://www.tendersontime.com/india/details/corrigendum-solar-pv-system-anganwadi-no-83-grampanchayat-talandge-9359a07/). Neither the village nor `GP/05/2627` occurred in the index. That reference also appears on [unrelated drainage works](https://www.tendersontime.com/india/details/constrcution-underground-gutter-harijan-vasahat-malbhag-at-talandge-93111a2/). Reference alone is unsafe for merging. |
| Ghaziabad substation | [TenderDetail](https://www.tenderdetail.com/Indian-Tenders/TenderNotice/59280812/205fc4d029deb2c114415891bd1803bd) and [TendersOnTime](https://www.tendersontime.com/india/details/construction-3311-kv-sub-station-sector-5-siddhartha-vihar-yojna-ghaziabad-9355cd8/) agreed on the closing day, EMD and fee but differed on submission mode. OpenTender lacked `2026_UPHDB_1228835_1`. Show a source conflict and direct users to the buyer. |

## 5. Official checks that change a bid decision

### A cancelled bid can look open

For `2026_SECI_858898_1`, [CPPP ePublishing](https://eprocure.gov.in/epublish/app?component=%24DirectLink&page=FrontEndTendersByOrganisation&service=direct&sp=SZz9jMLs23OncwUnACYeX9Khl77dSWMTKfeJVodpjiuY%3D) and OpenTender displayed [GEM/2026/B/8401826](https://bidplus.gem.gov.in/showbidDocument/10313568), due 28 December. OpenTender’s [detail record](https://sdivyanshu90.github.io/opentender-india/data/details/e1.json.gz) was last observed on 23 December.

At 11:23 IST on 26 December, the [GeM listing](https://bidplus.gem.gov.in/all-bids) returned that number under **Cancelled Bids/RA**. Under **Ongoing Bids/RA** it returned [GEM/2026/B/8438534](https://bidplus.gem.gov.in/showbidDocument/10355881), five design software licences closing 4 January 2027 at 15:00. [SECI’s page](https://www.seci.co.in/tender-details/Y2J1) associated this new number with the same CPPP ID. OpenTender returned one active row for the cancelled number and zero for the new number.

**Required behavior.** Keep both records. Mark the original cancelled, link to the buyer-confirmed current notice, suppress stale reminders and send one change alert to followers. Record when each status was observed. The exact cancellation time was unavailable.

### Distinct milestones and source evidence

| Case | Cross-check | Required behavior |
|---|---|---|
| SECI pumped storage, `2026_SECI_859570_1` | OpenTender matched CPPP’s 19 January 2027. [SECI](https://www.seci.co.in/tender-details/Y2Jz) listed **15 January online** and 19 January offline. The [request document, p. 4](https://www.seci.co.in/uploads/tenders/RfS_1500_MW-12000_MWh_PSP-II.pdf#page=4) refers bidders to the bidding platform. | Show both dates and send a reminder before the earlier required action. Identify the portal to check. |
| SJVN rooftop, `2026_SJVNL_859194_1` | OpenTender’s top `solar` hit matched the [original schedule, p. 6](https://www.sjvn.nic.in/sites/default/files/2026-12/RfS%20Bid%20Document.pdf#page=6) at **13:00 on 7 January**. [TenderDetail](https://www.tenderdetail.com/Indian-Tenders/TenderNotice/59110967/c9af7f4d3bdb823485d251d04c05f77a) showed 17:00. The document also lists hard copy delivery by 17 January. | Keep the verified time and label the milestone. The displayed ₹1 lakh EMD on TenderDetail is a per-state minimum under [clause 3.10.1, p. 20](https://www.sjvn.nic.in/sites/default/files/2026-12/RfS%20Bid%20Document.pdf#page=20). Capacity and state type affect the amount. Show the formula. |
| Shipping Corporation, `2026_SCIL_855406_1` | [Issuer](https://www.shipindia.com/frontcontroller/tender_view/3540) confirms 27 January at 17:00. [OpenTender history](https://sdivyanshu90.github.io/opentender-india/data/details/6a.json.gz) detected closing and opening moving from 26–27 November to 27–28 January. The search row still has zero counted corrigenda. | [Changed](../apps/web/src/lib/filters.ts) currently tests only the count. [Detail](../apps/web/src/pages/TenderDetail.tsx) can claim no change alongside a timeline with two changes. Give observed changes and published amendments separate labels. |
| IREL gases, `GEM/2026/B/8425608` | [IREL](https://www.irel.co.in/tender-view?Id=1105838) shows ₹10,46,070 and ₹20,000 EMD, published 22 December. CPPP and OpenTender show 24 December and the correct close. OpenTender lacks both amounts. | Preserve buyer publication date, mirror date and first observation separately. |

### An eligibility test with three IDs

The [SECI desktop purchase](https://www.seci.co.in/tender-details/Y2J0) has three identifiers. `2026_SECI_858848_1` and `GEM/2026/B/8368500` opened the same OpenTender record. `SECI000303` returned nothing. The [GeM document, pp. 1–3](https://www.seci.co.in/uploads/tenders/GeM-Bidding-10275164.pdf#page=1) confirms 55 desktops, the 7 January 18:00 deadline, no EMD requirement and a 3% performance guarantee. Purchase preference and experience exemptions are separate conditions. The [18 December amendment](https://www.seci.co.in/uploads/tenders/GeM-Bidding-Corr-10275164-1.pdf) set a pre-bid meeting without moving the close.

The [OpenTender record](https://sdivyanshu90.github.io/opentender-india/data/details/38.json.gz) lacked documents, changes and meeting data. It led to the CPPP home page, while the [notice, p. 6](https://www.seci.co.in/uploads/tenders/Tender16.pdf#page=6) directs bidders to GeM. Another [SECI contract](https://www.seci.co.in/tender-details/Y2J3), `GEM/2026/B/8360108`, requires ₹38 lakh EMD and a ₹29,500 fee. These were also blank in [OpenTender](https://sdivyanshu90.github.io/opentender-india/data/details/df.json.gz). The same blank display hid two very different deposit requirements.

An additional [Tata Memorial Centre notice](https://mpmmcc.tmc.gov.in/tender/gettenderattachmentbyid?docType=0&tenderid1=58%2FaZTaoXMM%3D#page=1), `2026_TMC_937232_1`, was absent by ID. It illustrates why an explicit “Check the official portal” action is valuable on empty searches.

## 6. The six commercial products

The comparisons below distinguish what appeared on public pages from what a provider advertises. A visible button proves the feature is offered. Evaluating the output would require access and a separate benchmark.

### TenderKart — decide quickly and examine the result

[Advanced filters](https://tenderkart.in/tenders/filters) distinguish keyword and BOQ searches, publication and closing dates, portal, location, procurement type, buyer, category, value and fees. [GeM cards](https://tenderkart.in/portal/gem/active) expose quantity, experience, turnover, relaxation and guarantee terms. Save, reject and share support rapid review. OpenTender already supports save, compare and share. It lacks consistent requirements on the underlying records.

The [NPCIL award for 2024_NPCIL_210428_1](https://tenderkart.in/tender/d00d6233-cb95-4b98-b396-bf16ecb43f81) brings together 14 amendments, cover requirements, three ranked bidders and line-by-line prices. The page reports an estimate of ₹1,897.46 crore and Tata Projects accepted at ₹1,765.28 crore on 3 April 2026. The [L&T profile methodology](https://tenderkart.in/companies/d18c335e-d7f1-4450-83ad-0324ba9bebe9) counts both confirmed awards and provisional lowest bids as wins. OpenTender should publish the two counts separately and show how many tenders have known outcomes.

### Tender247 — coordinate a team bid

The [Maharashtra solar list](https://www.tender247.com/state/maharashtra-tenders/solar-plant-tenders) displays original IDs, value, EMD, location and controls for summaries, go/no-go review, annexures and drafting. A [MEDA result](https://www.tender247.com/tender-results/organization/maharashtra-energy-development-agency) links procurement stages to the award and bidder list. [Tender247](https://www.tender247.com/) advertises eligibility checks, owners, escalations, approvals, previous BOQs and supplier leads. The next useful step for OpenTender is an exportable checklist with a responsible person, evidence, due time and review state. Shared permissions and audit history would be prerequisites for team approvals.

### BidAssist — show the decision and the next action

The [active list](https://bidassist.com/all-tenders/active) displays amount, EMD, exemptions, meeting obligations, follow, download and summary controls. [Filtered results](https://bidassist.com/maharashtra-tenders/active) expose applied filters and a save action. Its [demo](https://bidassist.com/) shows plain language turning into filters, including a calendar-month request rendered as a rolling 30 days. That is a demo observation. OpenTender’s explicit month-end interpretation is worth keeping.

BidAssist advertises change digests with prior and current terms. The [mobile listing](https://play.google.com/store/apps/details?id=com.ofbusiness.cipher) describes reminders, sharing and exports. OpenTender should highlight a mandatory meeting ahead of the final deadline and let users follow a single tender’s amendments separately from a saved query.

### TenderTiger — separate tenders, results and BOQs

[TenderTiger Neo](https://www.tendertiger.com/) leads with an AI assistant while offering distinct search modes, recent searches, examples and advanced controls. An [indexed listing](https://www.tendertiger.com/authority/agency-for-sustainable-energy-development-tenders) exposed qualification, BOQ, corrigendum, annexure and bidder actions. [Competitor tracking](https://www.tendertiger.com/Home/TrackCompetitors) advertises participation and outcomes by buyer, time, region and value. Its [module guide](https://www.tendertiger.com/Home/KeyModuls) describes limited access for some predictions. The [tutorial](https://www.tendertiger.com/TenderAI/promptTutorial) also labels varying levels of readiness. Give ordinary search a persistent, direct route and make predictions distinguishable from observed results.

### TenderDetail — filter broad lists and inspect one procurement

[Advanced search](https://www.tenderdetail.com/Tender/AdvancedSearch) covers include/exclude terms, product, authority, sector, location, value and dates. The [solar page](https://www.tenderdetail.com/Indian-tender/solar-tenders) gives counts for ownership, geography, budget and closing windows. I also saw duplicate labels such as Kerala and KERALA. Normalize geography before counting facets.

The [Ghaziabad notice](https://www.tenderdetail.com/Indian-Tenders/TenderNotice/59280812/205fc4d029deb2c114415891bd1803bd) exposed BOQ lines, a timeline, named files and alert actions. Some identifiers required reveal actions and document access prompted for contact details and an OTP. The [results list](https://www.tenderdetail.com/Tender-Results) displayed zero bidders on one award whose [detail](https://www.tenderdetail.com/Bid-Results/TenderNotice/12642205/339ea041-5218-459b-bc5d-835851129ffd) showed four rows with repeated names. Preserve unmasked official IDs in OpenTender. Mark missing bidder counts unknown.

### TendersOnTime — scope and export

[Advanced search](https://www.tendersontime.com/advance-search/) includes exact and negative terms, buyer, notice identifier, geography exclusions, financier, competition and distinct posting and due dates. [Award filters](https://www.tendersontime.com/contract-awards/) expose supplier and buyer geography, an amount range and an option for missing amounts behind login. An [indexed solar notice](https://www.tendersontime.com/india/details/grid-connected-rooftop-solar-power-system-qty-76-9313e0e/) showed quantities and units with sign-in required for PDF/CSV. The [service guide](https://www.tendersontime.com/how-it-works/) advertises profiles, email, data feeds and local assistance. OpenTender can apply its existing unknown-value option across exports and expand geography after measuring actual field coverage.

## 7. Access, delivery and interface trade-offs

### Published offers seen during the review

Prices are in Indian rupees. Periods, coverage and allowances differ. No checkout was performed. Registration, a visible action and a paid entitlement are separate observations.

| Service | Public offer | What needs verification |
|---|---|---|
| [TenderKart](https://tenderkart.in/pricing) | ₹5,000 / ₹15,000 / ₹30,000 per year plus 18% GST. Monthly file limits 100 / 500 / 2,000. AI filing and competitor lookups each 5 / 25 / 100. MCP add-on ₹10,000 per year. | [Daily Excel email](https://tenderkart.in/alerts) advertised free. [API](https://tenderkart.in/api-docs) documents incremental saved-filter sync and request limits. Delivery and API access untested. |
| [Tender247](https://www.tender247.com/registration/thankyou) | Category and geography packages, with separate custom team workflow pricing. | Confirm scope, seats and [email/WhatsApp](https://www.tender247.com/blog/best-tender-portal-india) entitlements. |
| [BidAssist](https://bidassist.com/pricing/2?referer=home) | Two-year offers ₹5,000 Basic for one state and ₹14,000 Standard for all states. Professional by quote. Three-day trial and ₹299 per-tender option. | Archive depth, results, exact terms, BOQ search and exclusions vary by plan or add-on. |
| [TenderTiger](https://www.tendertiger.com/) | Registration and credit prompts. No comparable public annual price verified. | Obtain the cost per action and beta eligibility. [Android listing](https://play.google.com/store/apps/details?id=com.TenderTiger.TenderTiger) advertises offline saves and alerts. |
| [TenderDetail](https://www.tenderdetail.com/Subscriptions-Benefits) | Standard includes email, calendar and basic results. Premium adds summaries and bidder comparisons. Enterprise advertises predictions. | Confirm quoted price, seats, exports and [mobile access](https://apps.apple.com/in/app/tender-detail/id6504749744). |
| [TendersOnTime](https://www.tendersontime.com/india/) | 12 months plus GST, ₹2,500 one state, ₹5,000 five states or ₹9,000 India. | Confirm awards and alert options. [Global plans](https://www.tendersontime.com/subscribe/) have different coverage and API terms. |

### What OpenTender offers today

- **Discovery and workspace.** The [local results view](../apps/web/src/components/ResultsList.tsx) includes shareable filters, table and card views, CSV/JSON, comparison and saved searches. [Saved](../apps/web/src/pages/Saved.tsx) stores notes, status and queries in the browser. Users can check for new matches and export data. Calendar downloads and Atom feeds are available. Self-service hosted notifications and multi-user synchronization remain gaps.
- **Documents and AI.** [Detail](../apps/web/src/pages/TenderDetail.tsx) supports a review checklist, evidence and timelines where available. [PDF tools](../apps/web/src/pages/DocumentTools.tsx) and a [KML/KMZ viewer](../apps/web/src/pages/MapViewer.tsx) run locally. AI can use precomputed artifacts or a user-supplied key. [Optional services](tenderkart-comparison.md#running-the-optional-services) include extracted document search, REST, local MCP, private publishing and operator-configured SMTP. Availability depends on deployment.
- **Award intelligence.** The [India file](https://sdivyanshu90.github.io/opentender-india/data/india-awards.json) contained 2,824 World Bank contract award notices. 2,630 had at least one award entry, 2,617 at least one signed price and zero a populated buyer field. The [global file](https://sdivyanshu90.github.io/opentender-india/data/world-bank.json) covered 250 notices in 66 countries, also World Bank. [Market](../apps/web/src/pages/Market.tsx) can expose disclosed bidder roles and prices. These files cannot establish a company’s Indian government market share.

### Official portals define the transaction

[GeM advanced search](https://bidplus.gem.gov.in/advance-search) offers ongoing Bid/RA number, category, end dates, organisation, consignee location and BOQ title. [BidPlus](https://bidplus.gem.gov.in/all-bids) separates cancelled and ongoing bids, evaluation stages and auction types, and warns of a possible 15-minute update delay. [Contract search](https://gem.gov.in/view_contracts) has separate filters and a CAPTCHA for number lookup.

[CPPP ePublishing](https://eprocure.gov.in/epublish/app) publishes notices, corrections, cancellations and awards. [CPPP eProcure](https://eprocure.gov.in/eprocure/app) supports online submission and evaluation, as described in [NIC’s comparison, p. 2](https://eprocure.gov.in/cppp/sites/default/files/guidelines/cppp_guidelines.pdf#page=2). [ePublishing advanced search](https://eprocure.gov.in/epublish/app?page=FrontEndAdvancedSearch&service=page) and [eProcure search](https://eprocure.gov.in/nggepnic/#/TenderSearch) exposed CAPTCHA fields. Keep official numbers copyable when a link is session-bound. A link to the publishing site alone may leave bidders at the wrong destination.

## 8. UX, performance and implementation priorities

### What the browser showed

I checked signed-out pages at 1366 × 768 and resized the same browser to 390 × 844. This measures layout, with no device or network emulation.

| Page | What a bidder encounters | Design implication |
|---|---|---|
| [OpenTender hosted](https://sdivyanshu90.github.io/opentender-india/) and local build | The hosted mobile homepage exposed search about 149 px from the top. The local build’s mobile `road` results placed a complete card, save and compare above the bottom navigation. Search, filters, sorting and four export/workspace actions occupied roughly half the screen. | Keep search, status, deadline and save immediately accessible. Test moving export formats under one action to expose more results. |
| [TenderDetail](https://www.tenderdetail.com/) | Mobile keyword box around 321 px, followed by demo, expert and trial prompts. Enter on desktop went to a filterable results page. | Minimize interruptions before the user sees matches. Show facet counts without a second form. |
| [TenderTiger](https://www.tendertiger.com/) | AI chat was prominent. The separate manual search input began around 1,136 px on desktop and 1,550 px after resizing. A stable post-submit results page could not be verified. | Keep the normal search box in the first viewport. Make AI optional and retain a visible query. |
| [GeM](https://bidplus.gem.gov.in/all-bids) and [CPPP eProcure](https://eprocure.gov.in/eprocure/app) | GeM’s bid keyword field began around 203 px at both widths. The eProcure landing page extended 81 px past the narrow viewport, with search in Quick Access. | Keep ID, copy, deadline and destination usable at small widths and keyboard accessible. |

### Optimize the wait a bidder actually experiences

The [search file](https://sdivyanshu90.github.io/opentender-india/data/index/search-docs.json.gz) was 8.75 MB compressed and 40.26 MB decoded, before the in-memory index. At a hypothetical sustained 4 Mbit/s the transfer alone takes about 17.5 seconds. The [loader](../apps/web/src/lib/data.ts) retrieves the full list. Detail records already load separately.

With the file served locally to Chromium, the `road` test displayed initial matches in roughly 0.67 seconds after submission. Full fuzzy indexing was ready at about 8.5 seconds. A previous five-query local Node comparison on this file put median exact-ID lookup at about 0.25 ms after indexing, down from 669 ms on the baseline. Browser interaction, transfer, parsing and rendering are additional costs. These are engineering observations on one machine. No cross-site speed ranking was attempted.

**Next experiment.** Ship an active-record file and a compact exact-ID directory first. Load history on demand or in the background. Keep full-keyword indexing off the UI thread. Verify that a closed ID still resolves directly, saved searches and exports clearly describe their scope, and partial results never masquerade as a complete zero. Measure cold and warm p50/p95 over a fixed device and network profile.

### Recommended delivery order

| Priority | Work | Proposed release check |
|---|---|---|
| P0 · Status and deadlines | Recheck active and recently closed notices against permitted official updates. Store cancellations, replacement links, typed dates and observation times. | The cancelled SECI number leaves active results. The new one resolves. The pumped-storage case shows both dates. Shipping changes appear once per event. |
| P0 · Coverage | Recover direct GeM and stale GePNIC sources through permitted feeds or portal access. Show per-source health, data age and official fallback on results. | Daily stratified sample by portal, state and closing window. Publish IDs found / checked, status agreement, deadline agreement and lag for each source. A failed check stays visible. |
| P1 · Requirements and evidence | Attach buyer documents, BOQ lines and amendments. Distinguish absent, exempt, fixed and formula-based amounts. | Verify the two SECI EMD cases, SJVN formula and the desktop meeting change with cited pages. Track open-field completeness by source. |
| P1 · Identity and search | Link provisional duplicates, buyer aliases and mirrors, retain lot boundaries, add field selection and counted filters. | All 21 IREL numbers and 20 aliases still rank first on the fixed sample. Desktop resolves under all three IDs. One Bhalki result, separate Talandge projects, four open title matches for `solar`. |
| P1 · Speed and mobile | Prioritize open results and IDs, reduce blocking work, simplify the mobile toolbar. | Suggested targets on a documented mid-range device at 4 Mbit/s are first useful matches within 3 seconds and warm p95 interactions within 200 ms. Verify 320 px width, focus order, direct links and export completeness. |
| P2 · Alerts and teamwork | Add opt-in change delivery, a private watchlist, task owners, evidence and due dates. | Replaying a change generates one notification. A cancellation retires its old reminder. Users can unsubscribe and export their work. |
| P2 · Award history | Add official domestic award sources and link bids, bidder roles, prices and lots. | Distinguish evaluated, provisional L1, rejected and awarded. Show the data source, sample size, missing outcomes and currency beside each metric. |

**Product recommendation.** Keep public search, official identifiers, verification links and exports available without registration. Prioritize trusted updates and evidence-backed eligibility. Test whether bidders will pay for reliable delivery, multi-user review and broader verified award history after those foundations are measurable.

## 9. Method and rerun instructions

- **Observed in a browser.** OpenTender, TenderDetail, TenderTiger, GeM BidPlus and CPPP. I completed the public `solar` search on GeM and TenderDetail. The commercial homepages of TenderKart, Tender247, BidAssist and TendersOnTime returned HTTP 403 or a verification challenge in the browser session. Their findings draw on public first-party page captures, documentation and indexed material. Some pages may reflect an earlier crawl.
- **Limits.** No challenge bypass, paid account, bid submission, purchase, installed mobile app, delivery test, private API call or accuracy test of commercial AI. Vendor statements describe offered functions. A missing ID establishes a gap in this snapshot. A rival’s listing alone cannot resolve a discrepancy. Check the current official portal before acting.
- **Clock.** Published file generated 26 December 2026 at 00:47:46 UTC. Search replay at 05:40 UTC (11:10 IST). Later live portal checks are explicitly described. Tender dates denote local IST and upcoming January dates mean 2027. The static file and live portals can change independently.
- **Replay.** The [audit](../apps/web/scripts/audit-discovery.mjs) invokes the local TypeScript modules through the web workspace’s installed Vite tooling. It reports the digest, missing fields, possible overlap, parsed URLs, result counts, unknown-value exclusions, first results, and per-ID outcomes. The fixed cohorts are specific to this snapshot. Refresh them before drawing conclusions about current coverage.

```bash
cd apps/web
curl -fL https://sdivyanshu90.github.io/opentender-india/data/index/search-docs.json.gz -o /tmp/opentender-search.json.gz
node_modules/.bin/vite-node scripts/audit-discovery.mjs /tmp/opentender-search.json.gz 2026-12-26T05:40:00Z
```

Reviewed gzip SHA-256

```text
ca1c64d8fdc1b02d13b45fb1ddb515055b592668c671145436028fa51e862372
```

The URL serves the latest file. An exact replay requires matching bytes and the reviewed local search implementation. For a retained snapshot, substitute its file path for the downloaded gzip file and keep the comparison clock fixed. Later releases will age these bids out of the browser index. For detail checks, use the record’s first two ID characters to select the corresponding [detail shard](../cli.py) and look up the full record ID. The counts above refer to the search file unless individual detail records are cited.
