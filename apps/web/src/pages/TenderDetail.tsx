import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useData } from "../App";
import { isBookmarked, toggleBookmark, useWorkspace } from "../lib/store";
import { formatAuthority, formatINR, formatINRCompact, istDateKey, relativeDeadline } from "../lib/format";
import { useTenderDetails, type DetailsState } from "../lib/details";
import { buildCsv, buildIcs, downloadBlob } from "../lib/export";
import { DeadlineBadge, SourceBadge, StatusBadge, EmptyState } from "../components/Badges";
import { MAX_COMPARE } from "../lib/compare";
import { Icon } from "../components/Icon";
import type { TenderDoc } from "../lib/types";
import {
  bidActions, bidDateLabel, calendarEvents, changeEvents, dateLabel, effectiveStatus, emdLabel,
  feeLabel, gemNumber, isFixed, relatedTenderUrl, safeHref, submissionUrl,
} from "../lib/tenderDecision";
import { AiAnalysis, Documents, EvidenceList } from "../components/TenderEvidence";
import { ChangeLog, Timeline } from "../components/TenderHistory";
import EligibilityChecklist from "../components/EligibilityChecklist";

const TABS = ["overview", "eligibility", "documents", "corrigenda", "timeline", "ai"] as const;
type Tab = (typeof TABS)[number];

function similarTenders(doc: TenderDoc, docs: TenderDoc[]) {
  const words = (title: string | null) => new Set(title?.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu));
  const titleWords = words(doc.title);
  const best: { doc: TenderDoc; score: number }[] = [];
  for (const candidate of docs) {
    if (candidate.id === doc.id || candidate.status !== "active" || candidate.replaced_by) continue;
    let score =
      (doc.state && candidate.state === doc.state ? 2 : 0) +
      (doc.category && candidate.category === doc.category ? 3 : 0) +
      (doc.authority && candidate.authority === doc.authority ? 2 : 0);
    // Skip title matching if even the full bonus cannot reach the top five.
    const minimum = best.length < 5 ? 4 : best[4].score + 1;
    if (score + 2 < minimum) continue;
    if (titleWords.size >= 3 && candidate.title) {
      let shared = 0;
      for (const word of words(candidate.title)) {
        if (titleWords.has(word) && ++shared === 3) {
          score += 2;
          break;
        }
      }
    }
    if (score < minimum) continue;
    best.push({ doc: candidate, score });
    best.sort((a, b) => b.score - a.score);
    if (best.length > 5) best.pop();
  }
  return best;
}

export default function TenderDetail({
  copilotOpen,
  setCopilotOpen,
  compareIds,
  toggleCompare,
}: {
  copilotOpen: boolean;
  setCopilotOpen: (v: boolean) => void;
  compareIds: string[];
  toggleCompare: (id: string) => void;
}) {
  const { id = "" } = useParams();
  const { byId, docs, loading, partial, error } = useData();
  const ws = useWorkspace();
  const navigate = useNavigate();
  const location = useLocation();
  const record = byId.get(id);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  const {
    docs: [doc],
    state: detailState,
    retry,
  } = useTenderDetails([record]);

  // The detail shard is merged into a fresh object on each render. All matching
  // fields are already present on the stable search record.
  const similar = useMemo(() => record ? similarTenders(record, docs) : [], [docs, record]);
  const back = (
    <div className="mb-3 flex items-center gap-1.5 text-sm font-medium text-accent-600">
      <Icon name="arrowRight" className="h-4 w-4 rotate-180" />
      {location.state?.fromResults ? (
        <button onClick={() => navigate(-1)} className="hover:underline">Back to results</button>
      ) : (
        <Link to="/discover" className="hover:underline">Search tenders</Link>
      )}
    </div>
  );

  if (!doc) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-4">
        {back}
        {loading || (partial && !error) ? (
          <p role="status" className="card p-5 text-sm text-ink-600">Loading tender…</p>
        ) : error ? (
          <EmptyState title="Tender data unavailable" hint="Reload the page to try again." />
        ) : (
          <EmptyState title="Tender not found" hint="It may have been archived. Try searching for its title or tender number." />
        )}
      </div>
    );
  }

  const status = effectiveStatus(doc, now);
  const buyerTitle = doc.buyer_title?.trim();
  const active = status === "active";
  const submit = submissionUrl(doc, now);
  const officialUrl = submit ?? safeHref(doc.buyer_url) ?? safeHref(doc.url);
  const gemPortal = submit?.startsWith("https://bidplus.gem.gov.in/");
  const actionLabel = submit
    ? (gemPortal ? "Open GeM portal" : "Open submission portal")
    : safeHref(doc.buyer_url) ? "View buyer notice" : isSessionBound(doc) ? "Open official portal" : "View official tender";
  const loadingDetails = detailState === "loading";
  const inCompare = compareIds.includes(doc.id);
  const bookmarked = isBookmarked(ws.bookmarks, doc);
  const bookmarkIcon = <Icon name="bookmark" className={`h-4 w-4 shrink-0 ${bookmarked ? "fill-current" : ""}`} />;
  const events = calendarEvents(doc, true, now);
  const changes = changeEvents(doc).length || doc.change_count || 0;
  const documents = doc.documents?.length || doc.document_count || 0;

  const addToCalendar = (remind = false) => {
    // Re-check the actual time in case this tab has been suspended across a deadline.
    const upcoming = calendarEvents(doc, remind);
    setNow(Date.now());
    if (!upcoming.length || (remind && !upcoming.some(event => event.remind))) return;
    downloadBlob(buildIcs(upcoming), `opentender-${doc.tender_number ?? doc.id.slice(0, 8)}.ics`);
  };

  const exportCsv = () => {
    const row = flattenForCsv(doc);
    const values = Object.entries(row).map(([field, value]) => ({ field, value }));
    downloadBlob(buildCsv(values, ["field", "value"]), `tender-${doc.tender_number ?? doc.id.slice(0, 8)}.csv`);
  };

  return (
    <div className="mx-auto max-w-5xl px-4 pb-16 pt-4 [overflow-wrap:anywhere] lg:pb-5">
      {back}
      {/* Hero */}
      <div className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <StatusBadge status={status} />
          <SourceBadge source={doc.source} />
          {doc._fixture && <span className="chip border-amber-300 bg-amber-50 text-amber-700">FIXTURE DATA</span>}
        </div>
        <h1 className="mt-2 text-lg font-bold leading-snug text-ink-900">{doc.title?.trim() || "Untitled tender"}</h1>
        {buyerTitle && buyerTitle !== doc.title?.trim() && (
          <p className="mt-1 text-sm text-ink-700"><span className="font-medium">Buyer’s title</span> · {buyerTitle}</p>
        )}
        {doc.authority && <p className="mt-1 text-sm text-ink-600">{formatAuthority(doc.authority)}</p>}
        <StatusNotice doc={doc} status={status} />
        <PortalIdentifiers key={doc.id} doc={doc} gem={gemPortal ? gemNumber(doc) : undefined} />
        <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-4 sm:gap-x-6">
          <Fact label="Value">
            {doc.value == null ? "Unknown" : formatINRCompact(doc.value)}
            {doc.value != null && doc.value >= 1e5 && <span className="block text-xs font-normal text-ink-500">{formatINR(doc.value)}</span>}
          </Fact>
          <Fact label="EMD">{emdLabel(doc)}</Fact>
          <Fact label="Tender fee">{doc.fee === undefined && loadingDetails ? "Loading…" : feeLabel(doc)}</Fact>
          <Fact label={active ? doc.offline_at ? "Online submission" : "Closing" : "Recorded closing"}>
            {active && doc.closing_at && <span className="block">{relativeDeadline(doc.closing_at, now)}</span>}
            <span className="text-xs font-medium text-ink-700">{bidDateLabel(doc.closing_at)}</span>
          </Fact>
          {doc.bid_start_at && <Fact label="Bid submission starts">{bidDateLabel(doc.bid_start_at)}</Fact>}
          {bidActions(doc).filter(action => action.key !== "closing").map(action => (
            <Fact key={action.key} label={action.label}>
              {bidDateLabel(action.at)}
              {(action.at.length === 10 ? action.at < istDateKey(now)! : action.start.getTime() <= now)
                && <span className="ml-1 text-xs font-normal text-ink-500">(past)</span>}
            </Fact>
          ))}
          {doc.quantity != null && <Fact label="Quantity">{doc.quantity.toLocaleString("en-IN")}</Fact>}
          {doc.performance_security_pct != null && <Fact label="Performance security">{doc.performance_security_pct}%</Fact>}
        </dl>
        {(doc.emd_status === "conditional" || doc.fee_status === "conditional") && (
          <p className="mt-3 text-sm text-amber-800">Check the calculation and any conditions in the buyer’s documents before budgeting.</p>
        )}
        <div className="mt-4 grid grid-cols-2 gap-2 border-t border-ink-100 pt-4 sm:flex sm:flex-wrap">
          <button onClick={() => toggleBookmark(doc)} aria-pressed={bookmarked} className={`btn max-sm:px-1 max-sm:text-xs ${bookmarked ? "!border-accent-200 !bg-accent-50 !text-accent-700" : ""}`}>
            {bookmarkIcon}
            {bookmarked ? "Bookmarked" : "Bookmark"}
          </button>
          <button onClick={() => toggleCompare(doc.id)} aria-pressed={inCompare} disabled={!inCompare && compareIds.length >= MAX_COMPARE} className="btn">
            {inCompare ? "✓ In compare list" : "Compare"}
          </button>
          {events.length > 0 && (
            <>
              <button onClick={() => addToCalendar()} disabled={loadingDetails} className="btn" aria-describedby="calendar-help">Add to calendar</button>
              <button className="btn" disabled={loadingDetails || !events.some(event => event.remind)} aria-describedby="calendar-help"
                onClick={() => addToCalendar(true)}>1-day reminder</button>
            </>
          )}
          <button onClick={exportCsv} disabled={loadingDetails} className="btn">Export CSV</button>
          <button onClick={() => setCopilotOpen(!copilotOpen)} aria-label="Ask AI about this tender" className="btn">Ask AI</button>
          {officialUrl && (
            <a href={officialUrl} target="_blank" rel="noopener noreferrer nofollow" className="btn btn-primary col-span-2 sm:ml-auto">
              {actionLabel} ↗
            </a>
          )}
        </div>
        {events.length > 0 && (
          <p id="calendar-help" className="mt-2 text-xs leading-relaxed text-ink-600">
            Import the .ics file into your calendar. The reminder option adds an alert for each date over 24 hours away.
            Imported events won’t update automatically.
          </p>
        )}
        {bookmarked && <p className="mt-2 text-xs text-ink-600">Review updates on this device in <Link to="/saved" className="font-medium text-accent-600 underline">Saved</Link>.</p>}
      </div>
      {detailState === "unavailable" && (
        <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900" role="status">
          Some details could not be loaded. Exports include only the available fields. Check all dates on the official portal.
          <button type="button" className="ml-2 font-semibold underline" onClick={retry}>Retry details</button>
        </p>
      )}
      <DataQuality doc={doc} detail={detailState} />

      <TenderSections key={doc.id} doc={doc} detailState={detailState} changes={changes} documents={documents} />

      {similar.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-ink-500">Similar opportunities</h2>
          <ul className="card divide-y divide-ink-100">
            {similar.map(({ doc: s }) => (
              <li key={s.id}>
                <Link to={`/tender/${s.id}`} className="flex items-center justify-between px-4 py-2.5 hover:bg-accent-50/40">
                  <span className="truncate text-sm font-medium text-ink-700">{s.title ?? s.id}</span>
                  <span className="shrink-0 pl-3 text-xs tabular-nums text-ink-500">{formatINRCompact(s.value)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {compareIds.length === 0 && (
        <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 border-t border-ink-200 bg-white/95 backdrop-blur lg:hidden">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 py-2">
            {active && doc.closing_at ? <DeadlineBadge closingAt={doc.closing_at} /> : <StatusBadge status={status} />}
            <div className="flex shrink-0 gap-1.5">
              <button onClick={() => toggleBookmark(doc)} className="btn !px-2" aria-label={bookmarked ? "Remove bookmark" : "Bookmark"} aria-pressed={bookmarked}>
                {bookmarkIcon}
              </button>
              <button onClick={() => setCopilotOpen(true)} className="btn !px-2">Ask AI</button>
              {officialUrl && (
                <a href={officialUrl} target="_blank" rel="noopener noreferrer nofollow" className="btn btn-primary !px-2">{submit ? "Bid portal" : "Official"} ↗</a>
              )}
            </div>
          </div>
        </div>
      )}

      <p className="mt-10 text-xs leading-relaxed text-ink-500">
        OpenTender India is an independent
        open-source project and is not affiliated with the Government of India or any procurement authority. Always
        verify on the official portal before bidding.{" "}
        <button className="text-accent-600 hover:underline" onClick={() => navigate("/")}>Back to briefing</button>
      </p>
    </div>
  );
}

function StatusNotice({ doc, status }: { doc: TenderDoc; status: string }) {
  const { docs } = useData();
  const number = doc.replaced_by ?? doc.replaces;
  const target = useMemo(() => number ? relatedTenderUrl(number, docs, doc.id) : null, [number, docs, doc.id]);
  const retired = ["cancelled", "retendered", "replaced"].includes(status);
  const observed = doc.changes?.find(change => change.field === "status" && change.new === status)?.detected_at;
  if (!retired && !number) return null;
  return (
    <div className={`mt-3 rounded-lg border p-3 text-sm ${retired ? "border-red-200 bg-red-50 text-red-900" : "border-accent-200 bg-accent-50 text-ink-800"}`}>
      {retired && (
        <p>
          <strong>{status === "cancelled" ? "This tender was cancelled." : "This notice was superseded."}</strong>{" "}
          {observed && `OpenTender observed this status on ${dateLabel(observed)}. `}
          Disregard its deadlines and remove any reminders you imported.
        </p>
      )}
      {number && target && (
        <Link className="inline-block font-semibold text-accent-700 hover:underline" to={target}>
          {doc.replaced_by ? "View replacement" : "Replaces"} {number} →
        </Link>
      )}
    </div>
  );
}

function TenderSections({ doc, detailState, changes, documents }: {
  doc: TenderDoc; detailState: DetailsState; changes: number; documents: number;
}) {
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const tab = TABS.find(t => t === params.get("tab")) ?? "overview";
  const container = useRef<HTMLDivElement>(null);
  const selectTab = (next: Tab) => {
    const query = new URLSearchParams(params);
    query.set("tab", next);
    setParams(query, { replace: true, state: location.state });
  };

  useEffect(() => {
    if (!params.has("tab")) return;
    container.current?.scrollIntoView({ block: "start" });
    const selected = container.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    selected?.focus({ preventScroll: true });
    selected?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [params]);

  const counts = [
    doc.corrigenda_count && `${doc.corrigenda_count} published`,
    changes && `${changes} observed`,
  ].filter(Boolean).join(", ");
  return (
    <div ref={container} className="mt-4">
      <div className="sticky top-14 z-10 -mx-4 bg-ink-50/95 px-4 py-2 backdrop-blur">
        <div role="tablist" aria-label="Tender sections" className="flex gap-1 overflow-x-auto p-0.5">
          {TABS.map((t, i) => (
            <button
              key={t} role="tab" id={`tab-${t}`} aria-controls="tender-panel" aria-selected={tab === t}
              aria-label={t === "corrigenda" && counts ? `Corrigenda (${counts})` : undefined}
              tabIndex={t === tab ? 0 : -1}
              onClick={() => selectTab(t)}
              onKeyDown={event => {
                const keys: Record<string, number> = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 };
                if (!(event.key in keys)) return;
                event.preventDefault();
                selectTab(TABS[(keys[event.key] + TABS.length) % TABS.length]);
              }}
              className={`shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium capitalize ${
                tab === t ? "bg-white text-ink-900 shadow-sm ring-1 ring-ink-200" : "text-ink-500 hover:text-ink-800"
              }`}
            >
              {t === "ai" ? "AI Analysis" : t}
              {t === "documents" && documents > 0 && <span className="ml-1 text-xs">{documents}</span>}
              {t === "corrigenda" && counts && <span className="ml-1 rounded-full bg-amber-100 px-1.5 text-xs normal-case text-amber-800">{counts}</span>}
            </button>
          ))}
        </div>
      </div>
      <div role="tabpanel" id="tender-panel" aria-labelledby={`tab-${tab}`} tabIndex={0} className="mt-3 min-h-64">
        {tab === "overview" && <Overview doc={doc} detail={detailState} />}
        {tab === "eligibility" && <EligibilityChecklist doc={doc} detail={detailState} />}
        {tab === "documents" && <Documents doc={doc} detail={detailState} />}
        {tab === "corrigenda" && <ChangeLog doc={doc} detail={detailState} />}
        {tab === "timeline" && <Timeline doc={doc} detail={detailState} />}
        {tab === "ai" && <AiAnalysis doc={doc} detail={detailState} />}
      </div>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">{label}</dt>
      <dd className="mt-0.5 text-sm font-semibold text-ink-800">{children}</dd>
    </div>
  );
}

function Overview({ doc, detail }: { doc: TenderDoc; detail: DetailsState }) {
  const unknown = detail === "loading" ? "Loading…" : detail === "unavailable" ? "Unavailable" : "Unknown";
  const location = [...new Set([doc.city, doc.district, doc.state].filter(Boolean))].join(", ");
  const authority = formatAuthority(doc.authority);
  const award = doc.award;
  const awardUrl = safeHref(award?.source_url);
  const rows: [string, React.ReactNode][] = [
    ["Authority", authority && <Link className="text-accent-600 hover:underline" to={`/buyers?q=${encodeURIComponent(authority)}`}>{authority}</Link>],
    ["Category", doc.category],
    ["Type", doc.type],
    ["Location", location && `${location}${doc.state_inferred ? " (state inferred)" : ""}`],
    ["Published on portal", dateLabel(doc.published_at)],
    ...(doc.buyer_published_at ? [["Published by buyer", dateLabel(doc.buyer_published_at)] as [string, string]] : []),
    ["First observed", dateLabel(doc.first_seen_at)],
    ["Scheduled opening", doc.opening_at ? dateLabel(doc.opening_at) : unknown],
    ["Estimated value", doc.value != null && formatINR(doc.value)],
    ["Earnest money deposit", isFixed(doc.emd, doc.emd_status) ? formatINR(doc.emd) : emdLabel(doc)],
    ["Tender fee", isFixed(doc.fee, doc.fee_status) ? formatINR(doc.fee) : feeLabel(doc)],
    ["Performance security", doc.performance_security_pct != null && `${doc.performance_security_pct}%`],
    ["Prequalification", doc.prequalification_text],
    ["Turnover", doc.turnover_requirement],
    ["Experience", doc.experience_requirement],
    ["Award", award?.winning_bidder ? (
      <Link to={`/awards?supplier=${encodeURIComponent(award.winning_bidder)}`} className="text-accent-600 hover:underline">{award.winning_bidder}</Link>
    ) : detail === "ready" ? "No winner recorded" : unknown],
  ];
  if (award?.award_value != null) rows.push(["Award value", formatINR(award.award_value)]);
  if (award?.awarded_at) rows.push(["Award date", dateLabel(award.awarded_at)]);
  if (awardUrl) rows.push(["Award source", <a href={awardUrl} target="_blank" rel="noopener noreferrer nofollow" className="text-accent-600 hover:underline">View award notice ↗</a>]);
  return (
    <div className="space-y-4">
      <EvidenceList evidence={doc.evidence} />
      <dl className="card divide-y divide-ink-100">
        {rows.map(([label, value]) => (
          <div key={label} className="grid gap-0.5 px-4 py-2.5 text-sm sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-3">
            <dt className="font-medium text-ink-500">{label}</dt>
            <dd className="min-w-0 text-ink-800">{value || <span className="italic text-ink-500">{unknown}</span>}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const isSessionBound = (doc: TenderDoc) => doc.source.startsWith("gepnic");

function PortalIdentifiers({ doc, gem }: { doc: TenderDoc; gem?: string | null }) {
  const number = doc.tender_number?.trim();
  const reference = doc.ref?.trim();
  const sessionBound = isSessionBound(doc);
  const aliases = [...new Set(doc.aliases?.map(alias => alias.trim()))].filter(alias => alias && alias !== number && alias !== reference);
  if (!number && !reference && !aliases.length && !sessionBound) return null;
  return (
    <div className="mt-3">
      <dl className="flex flex-wrap gap-x-6 gap-y-2">
        {number && <Identifier label="tender ID" value={number} />}
        {reference && reference !== number && <Identifier label="reference" value={reference} />}
        {aliases.map(alias => (
          <Identifier key={alias} label={/^SECI\d+$/i.test(alias) ? "buyer ID" : alias === gem ? "GeM bid" : "other ID"} value={alias} />
        ))}
      </dl>
      {gem && (
        <p className="mt-1.5 text-xs text-ink-600">Search GeM for <strong>{gem}</strong> to check the bid and submission instructions.</p>
      )}
      {sessionBound && (
        <p className="mt-1.5 text-xs text-ink-600">
          If the portal asks you to start a new session, search for the {number ? "tender ID" : reference ? "reference" : "tender title"}.
        </p>
      )}
    </div>
  );
}

function Identifier({ label, value }: { label: string; value: string }) {
  const [feedback, setFeedback] = useState<"copied" | "blocked" | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback("copied");
      setTimeout(() => setFeedback(null), 1500);
    } catch {
      setFeedback("blocked");
    }
  };
  return (
    <div className="min-w-0 max-w-full">
      <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">{label}</dt>
      <dd className="flex items-center gap-2">
        <code className="min-w-0 select-all text-sm text-ink-800">{value}</code>
        <button onClick={copy} className="btn shrink-0 !px-2 !py-1 !text-xs" aria-label={label === "other ID" ? `Copy ${value}` : `Copy ${label}`}>
          <span aria-live="polite">{feedback === "copied" ? "Copied" : "Copy"}</span>
        </button>
      </dd>
      {feedback === "blocked" && <dd role="status" className="text-xs text-ink-600">Select the ID above to copy it manually.</dd>}
    </div>
  );
}

const ISSUE_URL = "https://github.com/sdivyanshu90/opentender-india/issues/new";

/** "Last checked" + a prefilled GitHub issue for wrong or stale data (spec #28). */
function DataQuality({ doc, detail }: { doc: TenderDoc; detail: DetailsState }) {
  const portal = safeHref(doc.url);
  const buyer = safeHref(doc.buyer_url);
  const checked = doc.last_seen_at ? dateLabel(doc.last_seen_at) : detail === "loading" ? "Loading…" : "Unknown";
  const body = [
    "**What looks wrong?**",
    "",
    "",
    "---",
    `Tender id: ${doc.id}`,
    `Tender number: ${doc.tender_number ?? "n/a"}`,
    `Source: ${doc.source}`,
    `Official URL: ${doc.url}`,
    `Page URL: ${window.location.href}`,
  ].join("\n");
  const href = `${ISSUE_URL}?${new URLSearchParams({
    title: `Data issue: ${doc.tender_number ?? doc.id}`,
    body,
  }).toString()}`;
  return (
    <div className="card mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 text-sm">
      <p className="text-ink-600">
        <span className="text-xs font-semibold uppercase tracking-wider text-ink-500">Last checked</span>{" "}
        {checked}
        {!doc.last_seen_at && detail !== "loading" && <span className="ml-1 text-xs">· First seen {dateLabel(doc.first_seen_at)}</span>}
      </p>
      {portal && <a className="text-xs font-medium text-accent-600 hover:underline" href={portal} target="_blank" rel="noopener noreferrer nofollow">Source · {new URL(portal).hostname} ↗</a>}
      {buyer && buyer !== portal && <a className="text-xs font-medium text-accent-600 hover:underline" href={buyer} target="_blank" rel="noopener noreferrer nofollow">Buyer notice ↗{doc.buyer_observed_at && ` · checked ${dateLabel(doc.buyer_observed_at)}`}</a>}
      <a href={href} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-accent-600 hover:underline">
        Report data issue ↗
      </a>
    </div>
  );
}

function flattenForCsv(d: TenderDoc): Record<string, string> {
  return {
    id: d.id,
    title: d.title ?? "",
    buyer_title: d.buyer_title ?? "",
    buyer_source: d.buyer_source ?? "",
    mirror_source: d.mirror_source ?? "",
    authority: d.authority ?? "",
    state: d.state ?? "",
    city: d.city ?? "",
    category: d.category ?? "",
    reference: d.ref ?? "",
    tender_number: d.tender_number ?? "",
    aliases: d.aliases?.join(" | ") ?? "",
    replaces: d.replaces ?? "",
    replaced_by: d.replaced_by ?? "",
    value_inr: d.value != null ? String(Math.round(d.value)) : "",
    emd_status: d.emd_status ?? (d.emd == null ? "unknown" : "fixed"),
    emd_inr: isFixed(d.emd, d.emd_status) ? String(d.emd) : "",
    fee_status: d.fee_status ?? (d.fee == null ? "unknown" : "fixed"),
    fee_inr: isFixed(d.fee, d.fee_status) ? String(d.fee) : "",
    quantity: d.quantity != null ? String(d.quantity) : "",
    performance_security_pct: d.performance_security_pct != null ? String(d.performance_security_pct) : "",
    turnover_requirement: d.turnover_requirement ?? "",
    experience_requirement: d.experience_requirement ?? "",
    published_at: d.published_at ?? "",
    buyer_published_at: d.buyer_published_at ?? "",
    buyer_observed_at: d.buyer_observed_at ?? "",
    bid_start_at: d.bid_start_at ?? "",
    closing_at: d.closing_at ?? "",
    offline_at: d.offline_at ?? "",
    opening_at: d.opening_at ?? "",
    pre_bid_meeting_at: d.pre_bid_meeting_at ?? "",
    clarification_end: d.clarification_end ?? "",
    first_seen_at: d.first_seen_at,
    last_seen_at: d.last_seen_at ?? "",
    status: effectiveStatus(d),
    observed_changes: String(changeEvents(d).length || d.change_count || (d.changes ? 0 : "")),
    published_corrigenda: String(d.corrigenda_count),
    buyer_url: safeHref(d.buyer_url) ?? "",
    submission_url: submissionUrl(d) ?? "",
    source_portal: d.portal ?? d.source,
    official_url: safeHref(d.url) ?? "",
  };
}
