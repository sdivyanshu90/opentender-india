import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useData } from "../App";
import { portals } from "../components/CoverageNotice";
import { FeedList } from "../components/FeedList";
import { Icon } from "../components/Icon";
import { loadSourceStatus, type SourceStatusFile } from "../lib/data";
import { loadFeeds, type FeedLink } from "../lib/feeds";
import { isGem } from "../lib/filters";
import { NEW_WINDOW_MS, parseISO } from "../lib/format";
import { stateKey } from "../lib/nlq";
import { hasRecentImport, regionCoverage } from "../lib/regions";
import { dateLabel, effectiveStatus, isFixed, safeHref } from "../lib/tenderDecision";
import type { SourceHealth, TenderDoc } from "../lib/types";

const formatCount = new Intl.NumberFormat("en-IN").format;
const groups = {
  all: "All sources",
  recent: "Recent success",
  stale: "Stale",
  attention: "Needs attention",
  restricted: "Restricted",
  other: "Other",
  missing: "No report",
};
type Group = keyof typeof groups;
const tones = {
  recent: "bg-emerald-50 text-emerald-800",
  stale: "bg-amber-50 text-amber-900",
  attention: "bg-red-50 text-red-800",
  restricted: "bg-violet-50 text-violet-800",
  other: "bg-sky-50 text-sky-800",
  missing: "bg-ink-100 text-ink-600",
};

function healthState(health: SourceHealth | undefined, now: number): { group: Exclude<Group, "all">; label: string } {
  const status = health?.status;
  if (!status) return { group: "missing", label: "No report" };
  if (status === "ACTIVE") {
    const success = parseISO(health.last_success);
    if (health.discovered_last_run === 0) return { group: "attention", label: "Active · empty check" };
    if (!success) return { group: "other", label: "Active · no success recorded" };
    if (now - success.getTime() > NEW_WINDOW_MS) return { group: "stale", label: "Active · stale" };
    return { group: "recent", label: "Active" };
  }
  const label = status.replace(/_/g, " ").toLowerCase().replace(/^./, c => c.toUpperCase()).replace("Captcha", "CAPTCHA");
  if (["DEGRADED", "TEMPORARILY_BROKEN", "RUNNER_BLOCKED"].includes(status)) return { group: "attention", label };
  if (["POLICY_RESTRICTED", "CAPTCHA_LIMITED", "LOGIN_REQUIRED", "DISABLED", "DEPRECATED"].includes(status)) {
    return { group: "restricted", label };
  }
  return { group: "other", label };
}

interface Counts { total: number; active: number; estimates: number; emd: number }
interface Coverage extends Counts { latest?: string; portal?: string; latestTime: number }

function publicPortal(doc: TenderDoc) {
  if (doc._fixture) return;
  const href = safeHref(doc.portal) ?? safeHref(doc.url) ?? safeHref(doc.buyer_url);
  if (!href) return;
  const url = new URL(href);
  // A tender-specific file, login token or query is not a portal entry point.
  if (url.hostname === "cdn.s3waas.gov.in" || url.hostname.endsWith(".example.gov.in")) return;
  return url.origin + (/^\/(nicgep|eprocure|epublish)\/app\/?$/.test(url.pathname) ? url.pathname : "/");
}

/** Scan the loaded release once, independently of the health report and text filters. */
function indexCoverage(docs: TenderDoc[]) {
  const bySource = new Map<string, Coverage>();
  const totals: Counts = { total: docs.length, active: 0, estimates: 0, emd: 0 };
  const now = Date.now();
  const mirrors = new Map<string, number>();
  for (const doc of docs) {
    let source = bySource.get(doc.source);
    if (!source) {
      source = { total: 0, active: 0, estimates: 0, emd: 0, latestTime: -Infinity };
      bySource.set(doc.source, source);
    }
    source.total++;
    if (effectiveStatus(doc, now) === "active") source.active++;
    if (Number.isFinite(doc.value)) source.estimates++;
    if (isFixed(doc.emd, doc.emd_status)) source.emd++;
    // Scoped searches include buyer and GeM notices filed on other portals.
    // Keep these out of the direct import counts, even when both rules match.
    const buyer = doc.buyer_source;
    if (buyer && buyer !== doc.source) mirrors.set(buyer, (mirrors.get(buyer) ?? 0) + 1);
    const mirror = doc.mirror_source;
    if (mirror && mirror !== doc.source && mirror !== buyer) mirrors.set(mirror, (mirrors.get(mirror) ?? 0) + 1);
    if (doc.source !== "gem_bids" && buyer !== "gem_bids" && isGem(doc)) {
      mirrors.set("gem_bids", (mirrors.get("gem_bids") ?? 0) + 1);
    }
    source.portal ??= publicPortal(doc);
    if (!doc.published_at) continue;
    const time = Date.parse(doc.published_at);
    if (time > source.latestTime) {
      source.latestTime = time;
      source.latest = doc.published_at;
    }
  }
  for (const row of bySource.values()) {
    totals.active += row.active;
    totals.estimates += row.estimates;
    totals.emd += row.emd;
  }
  return { bySource, totals, mirrors };
}

function sourceRows(index: ReturnType<typeof indexCoverage>, report?: SourceStatusFile | null) {
  const sources = new Map(Object.entries(report?.sources ?? {}));
  const ids = new Set([...index.bySource.keys(), ...sources.keys()]);
  const now = Date.now();
  return Array.from(ids, id => {
    const health = sources.get(id);
    const coverage = index.bySource.get(id);
    const portal = portals.get(id);
    const source = id.replace(/_/g, " ");
    const name = health?.name || portal?.[0] || source.toUpperCase();
    const url = portal?.[1] ?? safeHref(health?.portal_url) ?? coverage?.portal;
    const state = healthState(health, now);
    const keywords = [name, id, source, health?.region, url, state.label].join(" ").toLowerCase();
    return { id, name, url, health, coverage, state, keywords };
  }).sort((a, b) => (b.coverage?.active ?? 0) - (a.coverage?.active ?? 0)
    || (b.coverage?.total ?? 0) - (a.coverage?.total ?? 0) || a.name.localeCompare(b.name));
}

export default function SourcesPage() {
  const { docs, loading, partial, error } = useData();
  const [report, setReport] = useState<SourceStatusFile | null>();
  const [feeds, setFeeds] = useState<FeedLink[] | null>();
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<Group>("all");
  const [filter, setFilter] = useState("");
  const { hash, key, search } = useLocation();
  const showRegions = new URLSearchParams(search).get("view") === "states";
  const feedAnchor = useRef<HTMLElement>(null);

  useEffect(() => {
    void loadFeeds().then(setFeeds);
    void loadSourceStatus().then(setReport);
  }, []);

  useEffect(() => {
    if (hash === "#feeds") feedAnchor.current?.scrollIntoView();
  }, [hash, key, feeds, report, loading, partial]);

  const index = useMemo(() => indexCoverage(docs), [docs]);
  const rows = useMemo(() => sourceRows(index, report), [index, report]);
  const available = !loading && (!error || partial);
  const words = query.toLowerCase().trim().split(/\s+/);
  const filtered = rows.filter(row => {
    if (group !== "all" && group !== row.state.group) return false;
    if (filter === "active" && !row.coverage?.active) return false;
    if (filter === "estimates" && !row.coverage?.estimates) return false;
    if (filter === "emd" && !row.coverage?.emd) return false;
    if (filter === "indexed" && !row.coverage) return false;
    if (filter === "empty" && row.coverage) return false;
    return words.every(word => row.keywords.includes(word));
  });

  return (
    <div className="mx-auto max-w-6xl space-y-3 px-4 py-4 [overflow-wrap:anywhere] sm:space-y-4 sm:px-6 sm:py-5 lg:px-8">
      <header>
        <h1 className="text-xl font-bold tracking-tight text-ink-900">Sources &amp; system health</h1>
        <div className="mt-1 flex items-center justify-between gap-2 text-xs text-ink-600">
          {report?.generated_at && <span>Health report <time dateTime={report.generated_at}>{dateLabel(report.generated_at)}</time></span>}
          <Link className="inline-flex shrink-0 items-center gap-1 py-1 font-medium text-accent-700 hover:underline" to={{ search, hash: "#feeds" }}>
            Atom feeds <Icon name="arrowRight" className="h-4 w-4 rotate-90" />
          </Link>
        </div>
      </header>

      {available ? (
        <section aria-label="Index coverage" className="card p-3 sm:p-4">
          {partial && (
            <p className="mb-3 text-xs font-medium text-amber-800" role="status">
              Partial coverage · Counts and dates reflect the loaded release only. {error ? "History is unavailable." : "History is loading."}
            </p>
          )}
          <Metrics counts={index.totals} partial={partial} />
          <details className="mt-2 text-xs leading-5 text-ink-600">
            <summary className="cursor-pointer font-medium text-accent-700 hover:underline">How to read coverage</summary>
            <p>Each tender counts once under its source. Estimates and fixed earnest money deposits (EMD) count published amounts, excluding conditional or exempt deposits.</p>
            <p>Latest publication uses buyer dates. Last attempt and last success refer to imports. An active source is stale after 48 hours without a successful import. Empty checks and failed imports need attention.</p>
          </details>
        </section>
      ) : <p role="status" className="text-sm text-ink-600">{loading ? "Loading source coverage…" : "Tender counts are unavailable."}</p>}

      <nav aria-label="Coverage views" className="flex items-center gap-1 border-b border-ink-200 text-sm font-medium">
        {([["Sources", "/sources", !showRegions], ["States & union territories", "/sources?view=states", showRegions]] as const).map(([title, link, selected]) =>
          <Link key={link} to={link} aria-current={selected ? "page" : undefined}
            className={`border-b-2 px-2 py-2.5 sm:px-4 ${selected ? "border-accent-600 text-accent-700" : "border-transparent text-ink-600 hover:text-ink-900"}`}>
            {title}
          </Link>)}
      </nav>
      {showRegions ? <RegionalDirectory docs={docs} report={report} available={available} /> :
      <section aria-label="Source directory" className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <label className="relative min-w-0">
            <Icon name="search" className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-ink-500" />
            <input type="search" aria-label="Search sources" placeholder="Search sources or regions" className="input w-full pl-9"
              value={query} onChange={event => setQuery(event.target.value)} />
          </label>
          <select aria-label="Filter by tender coverage" disabled={!available} className="input" value={filter} onChange={event => setFilter(event.target.value)}>
            <option value="">All coverage</option>
            <option value="active">Has active tenders</option>
            <option value="estimates">Has estimates</option>
            <option value="emd">Has fixed EMD</option>
            <option value="indexed">Has indexed tenders</option>
            <option value="empty">{partial ? "No tenders loaded" : "No indexed tenders"}</option>
          </select>
        </div>
        {report ? (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by source health">
            {(Object.keys(groups) as Group[]).map(key => {
              const count = key === "all" ? rows.length : rows.filter(row => row.state.group === key).length;
              if (!count && group !== key) return null;
              return (
                <button type="button" key={key} aria-pressed={group === key} onClick={() => setGroup(key)}
                  className={`rounded-lg border px-2.5 py-2 text-xs font-medium ${group === key ? "border-accent-600 bg-accent-600 text-white" : "border-ink-200 bg-white text-ink-700 hover:bg-ink-100"}`}>
                  {groups[key]} <b className="ml-1 tabular-nums">{count}</b>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-xs text-ink-600">{report === undefined ? "Loading source health…" : "The latest source report could not be loaded."}</p>
        )}
        <div className="flex items-center justify-between gap-2 text-sm text-ink-600">
          <p role="status">Showing {filtered.length} of {rows.length} sources</p>
          {(query || filter || group !== "all") && (
            <button type="button" className="text-xs font-medium text-accent-700 hover:underline"
              onClick={() => { setGroup("all"); setFilter(""); setQuery(""); }}>Clear filters</button>
          )}
        </div>
        <div className="card divide-y divide-ink-100">
          {filtered.map(row => (
            <SourceRow key={row.id} row={row} partial={partial} available={available}
              pending={report === undefined} mirrors={index.mirrors.get(row.id) ?? 0} />
          ))}
          {!filtered.length && !loading && report !== undefined && (
            <p className="p-6 text-center text-sm text-ink-600">{rows.length ? "No sources match these filters." : "No sources are available."}</p>
          )}
        </div>
      </section>}

      <section ref={feedAnchor} id="feeds" className="card p-4">
        <h2 className="font-semibold text-ink-900">Subscribe (Atom feeds)</h2>
        <p className="mt-1 text-xs text-ink-600">Follow new tenders in any feed reader. No account needed.</p>
        <div className="mt-2"><FeedList feeds={feeds} /></div>
      </section>
      <p className="text-xs leading-5 text-ink-500">
        OpenTender India uses a descriptive user agent and conservative request delays. It does not automate login or bypass CAPTCHAs.
        Policy-restricted sources stay disabled by default.
      </p>
    </div>
  );
}

function Metrics({ counts, partial, compact }: { counts?: Counts; partial: boolean; compact?: boolean }) {
  const fields = [
    [partial ? "Loaded" : "Indexed", counts?.total],
    ["Active", counts?.active],
    ["Estimates", counts?.estimates],
    ["Fixed EMD", counts?.emd],
  ] as const;
  return (
    <dl className={compact
      ? "grid grid-cols-4 gap-0.5 rounded-lg bg-ink-50 py-2 text-center md:grid-cols-2 md:gap-2 md:bg-transparent md:px-2"
      : "grid grid-cols-4 gap-1 sm:gap-3"}>
      {fields.map(([label, count]) => (
        <div key={label}>
          <dt className={compact ? "text-[11px] leading-4 text-ink-500" : "text-[11px] font-medium leading-4 text-ink-600 sm:text-xs"}>{label}</dt>
          <dd className={`font-semibold tabular-nums text-ink-900 ${compact ? "text-sm" : "text-sm min-[360px]:text-base sm:text-xl"}`}>{formatCount(count ?? 0)}</dd>
        </div>
      ))}
    </dl>
  );
}

const SourceRow = memo(function SourceRow({ row, partial, available, pending, mirrors }: {
  row: ReturnType<typeof sourceRows>[number]; partial: boolean; available: boolean; pending: boolean; mirrors: number;
}) {
  const { name, health, coverage, state, url, id } = row;
  const search = `/discover?source=${encodeURIComponent(id)}`;
  return (
    <article aria-label={name} className="grid items-center gap-3 p-4 md:grid-cols-[1fr_0.75fr_1.2fr]">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-ink-900">{name}</h2>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-600">
          {!pending && <span className={`rounded-md px-2 py-1 font-medium ${tones[state.group]}`}>{state.label}</span>}
          {health?.region}
        </div>
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs font-medium text-accent-700">
          <Link className="hover:underline" to={search}>View tenders<span className="sr-only"> from {name}</span></Link>
          {url && <a className="inline-flex items-center gap-1 hover:underline" href={url} target="_blank" rel="noopener noreferrer">
            Official portal<span className="sr-only"> for {name}</span> <Icon name="arrowRight" className="h-3.5 w-3.5 -rotate-45" />
          </a>}
        </div>
        {mirrors > 0 && <p className="mt-1 text-xs text-ink-600">Search also includes {formatCount(mirrors)} {mirrors === 1 ? "match" : "matches"} from other portals.</p>}
        {(health?.last_issue || health?.policy_notes) && (
          <details className="mt-2 text-xs leading-5 text-ink-600">
            <summary className="cursor-pointer font-medium">{health.last_issue ? "Last issue" : "Source policy"}</summary>
            {health.last_issue && <p>{health.last_issue}</p>}
            {health.policy_notes && <p>{health.policy_notes}</p>}
          </details>
        )}
      </div>
      {available ? <Metrics compact counts={coverage} partial={partial} /> : <p className="text-xs text-ink-500">Counts unavailable</p>}
      <dl className="space-y-1 text-xs leading-5 text-ink-700">
        {available && <Stamp label="Latest publication" value={coverage?.latest} />}
        {health && <>
          <Stamp label="Last attempt" value={health.last_attempt} />
          <Stamp label="Last success" value={health.last_success} />
          {health.discovered_last_run != null && <div className="flex justify-between gap-2">
            <dt className="text-ink-500">Found last run</dt>
            <dd className="tabular-nums">{formatCount(health.discovered_last_run)}</dd>
          </div>}
        </>}
      </dl>
    </article>
  );
});

function Stamp({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="shrink-0 text-ink-500">{label}</dt>
      <dd className="text-balance text-right tabular-nums">{value && parseISO(value)
        ? <time dateTime={value}>{dateLabel(value)}</time> : "Not recorded"}</dd>
    </div>
  );
}

function RegionalDirectory({ docs, report, available }: {
  docs: TenderDoc[]; report?: SourceStatusFile | null; available: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const query = params.get("region") ?? "";
  const filter = params.get("coverage") ?? "";
  function update(region: string, coverage: string) {
    setParams({ view: "states", ...(region && { region }), ...(coverage && { coverage }) }, { replace: true });
  }
  const needle = stateKey(query).replace(/\s+/g, "");
  const { rows, unassigned, represented } = useMemo(() => regionCoverage(docs), [docs]);
  const now = Date.now();
  const fresh = rows.filter(row => row.source && hasRecentImport(report?.sources[row.source], now)).length;
  const shown = rows.filter(row => {
    if (filter === "missing" && row.source) return false;
    if (filter === "stale" && (!row.source || hasRecentImport(report?.sources[row.source], now))) return false;
    if (filter === "empty" && row.active) return false;
    if (filter === "active" && !row.active) return false;
    return stateKey(row.name).replace(/\s+/g, "").includes(needle);
  });
  return (
    <section aria-label="State coverage" className="space-y-3">
      <div className="text-sm leading-6 text-ink-700">
        {available && <p><strong>{represented} of {rows.length} regions</strong> have active tenders. {formatCount(unassigned)} active tenders have no identified state.</p>}
        {report && <p className={fresh < rows.length ? "text-amber-900" : "text-emerald-800"}>
          {fresh ? `${fresh} of ${rows.length} regions have a recent state portal import.` : "No state portal has a confirmed successful import in the last 48 hours."}
        </p>}
        <p className="text-xs leading-5 text-ink-600">Active counts include central and local notices. Inferred locations use tender text or buyer information. Check the official site for gaps.</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <input type="search" className="input min-w-0" aria-label="Find a state or union territory" placeholder="Find a state or union territory"
          value={query} onChange={event => update(event.target.value, filter)} />
        <select className="input min-w-0" aria-label="Filter states" value={filter} onChange={event => update(query, event.target.value)}>
          <option value="">All states and UTs</option>
          <option value="active" disabled={!available}>Has active tenders</option>
          <option value="empty" disabled={!available}>No active tenders loaded</option>
          <option value="missing">No state portal feed</option>
          <option value="stale" disabled={!report}>Feed without recent success</option>
        </select>
      </div>
      <p role="status" className="text-xs text-ink-600">Showing {shown.length} of {rows.length} regions</p>
      <div className="card divide-y divide-ink-100">
        {shown.map(row => {
          const health = row.source ? report?.sources[row.source] : undefined;
          const state = healthState(health, now);
          const base = "/discover?state=" + encodeURIComponent(row.name);
          return (
            <article key={row.name} aria-label={row.name} className="grid items-center gap-2 p-3 text-xs sm:grid-cols-[1.2fr_1fr_1fr] sm:gap-4 sm:p-4">
              <div>
                <h2 className="text-sm font-semibold text-ink-900">{row.name}</h2>
                <div className="mt-1 flex flex-wrap gap-x-3 font-medium text-accent-700">
                  <Link className="py-1 hover:underline" to={base + "&status=active"}>{available ? formatCount(row.active) + " active" : "Active tenders"}</Link>
                  <Link className="py-1 hover:underline" to={base}>All tenders{available && " (" + formatCount(row.total) + ")"}</Link>
                </div>
              </div>
              <div className="text-ink-600">
                <span className={`inline-block rounded-md px-2 py-1 font-medium ${tones[row.source ? state.group : "missing"]}`}>
                  {row.source ? report === undefined ? "Checking imports…" : state.label : "No state portal feed"}
                </span>
                {available && <p className="mt-1 leading-5">{formatCount(row.direct)} active from state portal · {formatCount(row.inferred)} inferred</p>}
              </div>
              <div className="leading-5 text-ink-600">
                {health?.last_success && <p>Last import <time dateTime={health.last_success}>{dateLabel(health.last_success)}</time></p>}
                {[row.url, row.alternate].map((href, i) => href &&
                  <a key={href} href={href} target="_blank" rel="noopener noreferrer" className="mr-3 inline-flex items-center gap-1 py-1 font-medium text-accent-700 hover:underline">
                    {i ? "Additional portal" : "Official portal"}<span className="sr-only"> for {row.name}</span>
                    <Icon name="arrowRight" className="h-3.5 w-3.5 -rotate-45" />
                  </a>)}
              </div>
            </article>
          );
        })}
        {!shown.length && <button className="w-full p-5 text-sm font-medium text-accent-700" onClick={() => update("", "")}>No regions match. Clear filters</button>}
      </div>
    </section>
  );
}
