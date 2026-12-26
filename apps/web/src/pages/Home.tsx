import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useData } from "../App";
import { updateWorkspace, useWorkspace } from "../lib/store";
import { matchTender } from "../lib/match";
import { formatAuthority, formatDate, formatINRCompact, isRecentlyDiscovered, istDayEnd, relativeDeadline } from "../lib/format";
import { loadSourceStatus, type SourceStatusFile } from "../lib/data";
import { loadFeeds, type FeedLink } from "../lib/feeds";
import { isChanged, sortDocs } from "../lib/filters";
import { queryToParams } from "../lib/query";
import { hasRecentImport } from "../lib/regions";
import { effectiveStatus } from "../lib/tenderDecision";
import type { TenderDoc } from "../lib/types";
import { Icon, type IconName } from "../components/Icon";
import TenderSearch from "../components/TenderSearch";
import Skyline from "../components/Skyline";
import { SkeletonRows } from "../components/Badges";

export default function Home() {
  const { docs, loading, error } = useData();
  const ws = useWorkspace();
  const navigate = useNavigate();
  const [status, setStatus] = useState<SourceStatusFile | null>(null);
  const [feeds, setFeeds] = useState<FeedLink[] | null>(null);

  useEffect(() => {
    void loadSourceStatus().then(setStatus);
    void loadFeeds().then(setFeeds);
  }, []);

  const sections = useMemo(() => {
    const now = Date.now();
    const todayEnd = istDayEnd(new Date(now));
    const weekEnd = now + 7 * 86_400_000;
    const closingSoon: TenderDoc[] = [];
    const highValue: TenderDoc[] = [];
    const changed: TenderDoc[] = [];
    const matches: { doc: TenderDoc; score: number }[] = [];
    let active = 0, added = 0, closingToday = 0, disclosed = 0;
    for (const d of docs) {
      if (isRecentlyDiscovered(d.first_seen_at, now)) added++;
      if (isChanged(d)) changed.push(d);
      if (effectiveStatus(d, now) !== "active") continue;
      active++;
      const end = d.closing_at ? Date.parse(d.closing_at) : NaN;
      if (end > now && end <= weekEnd) closingSoon.push(d);
      if (end > now && end <= todayEnd) closingToday++;
      if (d.value != null) {
        disclosed++;
        if (d.value >= 1e8) highValue.push(d);
      }
      if (ws.profile) {
        const { score } = matchTender(d, ws.profile);
        if (score >= 40) matches.push({ doc: d, score });
      }
    }
    highValue.sort((a, b) => b.value! - a.value!);
    matches.sort((a, b) => b.score - a.score);
    changed.sort((a, b) => Date.parse(b.latest_change_at ?? b.first_seen_at) - Date.parse(a.latest_change_at ?? a.first_seen_at));
    return { active, added, closingToday, disclosed, closingSoon: sortDocs(closingSoon, "closing", new Date(now)), highValue, matches, changed };
  }, [docs, ws.profile]);

  const tracked = docs.length.toLocaleString("en-IN");
  const sources = Object.values(status?.sources ?? {});
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-4 sm:px-6 sm:py-6 lg:px-8">
      <section className="search-banner relative isolate overflow-hidden rounded-2xl px-4 py-5 text-white sm:px-8 sm:py-7">
        <Skyline />
        <div className="relative z-10 sm:w-[68%]">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Find public tenders</h1>
          <p className="mb-4 mt-1.5 text-sm text-blue-100">
            {docs.length ? `Search ${tracked} tenders across Indian procurement portals.` : "Search across Indian public procurement portals."}
          </p>
          <TenderSearch home value="" onSubmit={raw => navigate(`/discover?${queryToParams(raw)}`)} />
          <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs sm:gap-2">
            <span className="mr-1 text-blue-100 max-[354px]:hidden">Try</span>
            {["Solar", "Construction", "Supply"].map(term =>
              <Link key={term} className="rounded-full border border-blue-200/30 bg-white/10 px-1.5 py-1.5 hover:bg-white/20 sm:px-3" to={`/discover?q=${term.toLowerCase()}`}>{term}</Link>
            )}
          </div>
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-lg font-bold tracking-tight text-ink-900">Today’s briefing</h2>
          <span className="text-xs text-ink-500">{formatDate(new Date().toISOString())} · IST</span>
        </div>
        {loading ? <SkeletonRows rows={2} /> : !docs.length ? (
          <p className="text-sm text-ink-500">{error ? "Briefing unavailable." : "No tender dataset published yet."}</p>
        ) : (
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-4" data-testid="home-stats">
            <Stat label="Active tenders" value={sections.active} icon="file" tone="bg-accent-50 text-accent-600" to="/discover?status=active" />
            <Stat label="New in 48 hours" value={sections.added} icon="calendar" tone="bg-emerald-50 text-emerald-700" to="/new" />
            <Stat label="Closing today" value={sections.closingToday} icon="clock" tone="bg-orange-50 text-orange-700" to="/discover?within=0&sort=closing" />
            <Stat label="Changes & corrigenda" value={sections.changed.length} icon="refresh" tone="bg-violet-50 text-violet-700" to="/changed" />
          </dl>
        )}
      </section>

      <Link to="/sources?view=states" className="inline-flex items-center gap-1.5 py-1 text-sm font-medium text-accent-700 hover:underline">
        Browse tenders by state or union territory <Icon name="arrowRight" className="h-4 w-4" />
      </Link>
      {sections.matches.length > 0 && (
        <Section title="Best matches for you" href="/for-you">
          {sections.matches.slice(0, 4).map(({ doc, score }) => <Item key={doc.id} doc={doc} detail={`${score}% match`} />)}
        </Section>
      )}
      {docs.length > 0 && (
        <div className="grid items-start gap-4 md:grid-cols-2">
          <div className="contents min-w-0 gap-4 md:grid">
            <Section title="Closing soon" count={sections.closingSoon.length} href="/closing-soon">
              {sections.closingSoon.length ? sections.closingSoon.slice(0, 5).map(d =>
                <Item key={d.id} doc={d} detail={relativeDeadline(d.closing_at)} urgent />
              ) : <p className="p-4 text-sm text-ink-500">No active bids close in the next seven days.</p>}
            </Section>
            {!ws.profile && !ws.prefs.onboarded && (
              <section className="card order-last p-5">
                <h2 className="font-semibold text-ink-900">Get personalised matches</h2>
                <p className="mt-1 text-sm text-ink-600">Choose your industries and preferred states. Your profile stays in this browser.</p>
                <div className="mt-4 flex gap-2">
                  <Link to="/for-you" className="btn btn-primary">Set up profile</Link>
                  <button className="btn" onClick={() => updateWorkspace(cur => ({ ...cur, prefs: { ...cur.prefs, onboarded: true } }))}>Skip setup</button>
                </div>
              </section>
            )}
          </div>
          <div className="contents min-w-0 gap-4 md:grid">
            <Section title="High-value opportunities" href="/discover?status=active&sort=value&min=100000000">
              {sections.highValue.length ? sections.highValue.slice(0, 5).map(d =>
                <Item key={d.id} doc={d} detail={formatINRCompact(d.value)} />
              ) : (
                <p className="p-4 text-sm text-ink-500" data-testid="values-note">
                  No active tender has a disclosed estimate of ₹10 Cr or more. {sections.disclosed} of {sections.active} active tenders have an estimate.
                </p>
              )}
            </Section>
            {sections.changed.length > 0 && (
              <Section title="Changes & corrigenda" href="/changed">
                {sections.changed.slice(0, 5).map(d =>
                  <Item key={d.id} doc={d} detail={d.latest_change_at ? `Updated ${formatDate(d.latest_change_at)}` : `${d.corrigenda_count} amendments`} />
                )}
              </Section>
            )}
          </div>
        </div>
      )}
      <footer className="space-y-2 border-t border-ink-200 pt-4 text-xs leading-relaxed text-ink-500">
        <div className="flex flex-wrap gap-x-5 gap-y-2 font-medium text-accent-700">
          <Link to="/sources">{sources.length ? `${sources.filter(s => hasRecentImport(s)).length} of ${sources.length} sources updated successfully in 48 hours` : "Source status"}</Link>
          <Link to="/sources#feeds">{feeds?.length ? `Subscribe to Atom feeds (${feeds.length})` : "Atom feeds"}</Link>
        </div>
        <p>OpenTender India is independent and has no government affiliation. Verify all details on the official portal before bidding.</p>
      </footer>
    </div>
  );
}

function Stat({ label, value, icon, tone, to }: { label: string; value: number; icon: IconName; tone: string; to: string }) {
  return (
    <Link to={to} className="card group relative flex flex-col-reverse gap-1 p-3 transition-colors hover:border-accent-400 sm:p-4">
      <dt className="text-xs font-medium text-ink-600 sm:text-sm">{label}</dt>
      <dd className="flex items-center justify-between gap-1 text-xl font-bold tracking-tight text-ink-900 sm:text-2xl">
        {value.toLocaleString("en-IN")}
        <span className={`rounded-lg p-1.5 sm:p-2 ${tone}`}><Icon name={icon} className="h-4 w-4 sm:h-5 sm:w-5" /></span>
      </dd>
    </Link>
  );
}

function Section({ title, count, href, children }: { title: string; count?: number; href: string; children: React.ReactNode }) {
  return (
    <section className="card min-w-0 overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-ink-100 px-4 py-3.5">
        <h2 className="font-semibold tracking-tight text-ink-900">
          {title}
          {count != null && <span className="ml-2 rounded-md bg-ink-100 px-2 py-0.5 text-xs text-ink-600">{count.toLocaleString("en-IN")}</span>}
        </h2>
        <Link to={href} className="flex shrink-0 items-center gap-1 text-xs font-semibold text-accent-600 hover:underline">
          View all <Icon name="arrowRight" className="h-4 w-4" />
        </Link>
      </div>
      <div className="divide-y divide-ink-100">{children}</div>
    </section>
  );
}

function Item({ doc, detail, urgent }: { doc: TenderDoc; detail: string; urgent?: boolean }) {
  return (
    <Link to={`/tender/${encodeURIComponent(doc.id)}`} className="group block min-w-0 px-4 py-3 hover:bg-ink-50">
      <span className="line-clamp-2 text-sm font-medium text-ink-900 group-hover:text-accent-700">{doc.title ?? doc.tender_number ?? doc.id}</span>
      <span className="mt-1.5 flex items-center justify-between gap-2 text-xs">
        <span className="truncate text-ink-500">{[doc.state, formatAuthority(doc.authority)].filter(Boolean).join(" · ")}</span>
        <span className={`shrink-0 font-semibold ${urgent ? "text-orange-700" : "text-ink-700"}`}>{detail}</span>
      </span>
    </Link>
  );
}
