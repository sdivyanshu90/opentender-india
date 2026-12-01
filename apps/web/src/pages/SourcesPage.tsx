import { useEffect, useState } from "react";
import { loadSourceStatus } from "../lib/data";
import { loadFeeds, type FeedLink } from "../lib/feeds";
import { FeedList } from "../components/FeedList";

import type { SourceHealth } from "../lib/types";

/** Public source-health dashboard (spec #48). Data: status/sources.json. */
export default function SourcesPage() {
  const [sources, setSources] = useState<Record<string, SourceHealth> | null>();
  const [generatedAt, setGeneratedAt] = useState<string | null>(null);
  const [feeds, setFeeds] = useState<FeedLink[] | null | undefined>(undefined);

  useEffect(() => {
    void loadFeeds().then(setFeeds);
  }, []);

  useEffect(() => {
    void loadSourceStatus().then((snapshot) => {
      setSources(snapshot?.sources ?? null);
      setGeneratedAt(snapshot?.generated_at ?? null);
    });
  }, []);

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <h1 className="text-lg font-bold text-ink-900">Sources &amp; system health</h1>
      <p className="mt-0.5 text-sm text-ink-500">
        Coverage is published honestly. If a portal is stale or degraded you will see it here first.
        {generatedAt && ` Status generated ${new Date(generatedAt).toLocaleString("en-IN")}.`}
      </p>

      {sources === undefined && <p role="status" className="mt-4 text-sm">Loading source coverage…</p>}
      {sources === null && <p role="status" className="mt-4 text-sm">The latest source report could not be loaded.</p>}
      <div className="card mt-4 overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-ink-200 bg-ink-100/60 text-left text-xs font-semibold uppercase tracking-wide text-ink-500">
              <th className="px-4 py-2.5">Source</th>
              <th className="px-3 py-2.5">Region</th>
              <th className="px-3 py-2.5">State</th>
              <th className="px-3 py-2.5">Last success</th>
              <th className="px-3 py-2.5 text-right">Discovered</th>
              <th className="px-3 py-2.5 hidden md:table-cell">Notes</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {Object.entries(sources ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([id, health]) => {
              const status = health.status;
              return (
                <tr key={id}>
                  <td className="px-4 py-2.5 font-medium text-ink-800">{health.name ?? id}</td>
                  <td className="px-3 py-2.5 text-ink-600">{health.region ?? "—"}</td>
                  <td className="px-3 py-2.5"><StatusChip status={status} /></td>
                  <td className="px-3 py-2.5 text-xs text-ink-500">
                    {health?.last_success ? new Date(health.last_success).toLocaleString("en-IN") : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-ink-700">{health?.discovered_last_run ?? "—"}</td>
                  <td className="hidden px-3 py-2.5 text-xs text-ink-400 md:table-cell">{health.last_issue ?? health.policy_notes ?? "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <section id="feeds" className="card mt-4 p-4">
        <h2 className="font-semibold text-ink-900">Subscribe (Atom feeds)</h2>
        <p className="mt-1 text-xs text-ink-500">Follow new tenders in any feed reader — no account needed.</p>
        <div className="mt-2">
          <FeedList feeds={feeds} />
        </div>
      </section>

      <p className="mt-4 rounded-lg border border-ink-200 bg-white p-3 text-xs leading-relaxed text-ink-500">
        OpenTender India crawls politely: descriptive User-Agent, conservative delays, no CAPTCHA bypass, no login
        automation. Sources marked POLICY_RESTRICTED stay disabled until operators explicitly opt in locally after
        reviewing each portal’s terms.
      </p>
    </div>
  );
}

function StatusChip({ status }: { status: string }) {
  const map: Record<string, string> = {
    ACTIVE: "border-emerald-200 bg-emerald-50 text-emerald-700",
    EXPERIMENTAL: "border-sky-200 bg-sky-50 text-sky-700",
    DEGRADED: "border-amber-200 bg-amber-50 text-amber-700",
    TEMPORARILY_BROKEN: "border-red-200 bg-red-50 text-red-700",
    POLICY_RESTRICTED: "border-violet-200 bg-violet-50 text-violet-700",
    PENDING: "border-ink-200 bg-ink-100 text-ink-400",
  };
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${map[status] ?? map.PENDING}`}>
      {status}
    </span>
  );
}
