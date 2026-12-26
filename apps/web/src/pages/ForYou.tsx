import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ProfileFields } from "./Settings";
import { useData } from "../App";
import { useWorkspace, useWorkspaceStorageError } from "../lib/store";
import { matchTender, type MatchResult } from "../lib/match";
import type { TenderDoc } from "../lib/types";
import { formatAuthority, formatINRCompact, relativeDeadline } from "../lib/format";
import { SkeletonRows } from "../components/Badges";

type RankedTender = { doc: TenderDoc; match: MatchResult };

export default function ForYou() {
  const { docs, loading, error, partial } = useData();
  const { profile } = useWorkspace();
  const storageError = useWorkspaceStorageError();
  const [editing, setEditing] = useState(false);

  const ranked = useMemo(() => {
    const hits: RankedTender[] = [];
    if (!profile || editing) return hits;
    const now = Date.now();
    for (const doc of docs) {
      const match = matchTender(doc, profile, now);
      if (match.score > 0) hits.push({ doc, match });
    }
    return hits.sort((a, b) => b.match.score - a.match.score);
  }, [docs, profile, editing]);

  if (!profile || editing) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-6">
        <h1 className="text-xl font-bold text-ink-900">Opportunities for you</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-600">
          Enter your interests, preferred states or contract range. Matching runs in this browser.
        </p>
        <div className="card mt-4 p-4">
          <ProfileFields onSaved={() => setEditing(false)} onCancel={profile ? () => setEditing(false) : undefined} />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-xl font-bold text-ink-900">Opportunities for you</h1>
        <button onClick={() => setEditing(true)} className="btn">Edit profile</button>
      </div>
      <p className="mt-1 text-sm text-ink-600">Active tenders ranked in this browser using your saved preferences.</p>
      {storageError && <p role="alert" className="mt-2 text-sm text-amber-900">Storage unavailable. Download a backup from Saved before leaving.</p>}
      <details className="mt-3 text-sm text-ink-600">
        <summary className="cursor-pointer font-medium text-accent-700">How matches are ranked</summary>
        <p className="mt-2 leading-relaxed">
          If you list interests, at least one must appear in the title or category. The score uses only the criteria you set.
          Interests carry 60 points, state 25 and contract size 15. Missing data earns no points.
          Check eligibility and exemptions on the official notice.
        </p>
      </details>
      {loading ? <SkeletonRows rows={4} /> : error && !partial ? (
        <p className="card mt-4 p-4 text-sm">Tender data is unavailable. Your profile is still accessible.</p>
      ) : ranked.length ? (
        <>
          <MatchGroup title="Strong matches" items={ranked.filter(item => item.match.score >= 70)} />
          <MatchGroup title="Worth a look" items={ranked.filter(item => item.match.score < 70)} />
        </>
      ) : (
        <p className="card mt-4 p-4 text-sm text-ink-600">
          No active tenders match your preferences. Try a broader industry or{" "}
          <Link className="text-accent-700 underline" to="/discover">search all tenders</Link>.
        </p>
      )}
    </div>
  );
}

function MatchGroup({ title, items }: { title: string; items: RankedTender[] }) {
  const [limit, setLimit] = useState(12);
  if (!items.length) return null;
  return (
    <section className="mt-5">
      <h2 className="mb-2 text-sm font-semibold text-ink-700">{title} · {items.length.toLocaleString("en-IN")}</h2>
      <ul className="card divide-y divide-ink-100">
        {items.slice(0, limit).map(({ doc, match }) => (
          <li key={doc.id}>
            <Link to={`/tender/${encodeURIComponent(doc.id)}`} className="block rounded-lg px-4 py-3 hover:bg-accent-50/40">
              <div className="flex items-start justify-between gap-3">
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="line-clamp-2 font-medium text-ink-800">{doc.title || doc.tender_number || doc.id}</span>
                  <span className="text-xs text-ink-500">{[formatAuthority(doc.authority),
                    doc.value == null ? "Amount unavailable" : formatINRCompact(doc.value),
                    relativeDeadline(doc.closing_at ?? doc.offline_at)].filter(Boolean).join(" · ")}</span>
                  <span className="mt-1 block text-xs text-ink-600">{match.reasons.join(" · ")}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className={`text-sm font-bold ${match.score >= 70 ? "text-emerald-700" : "text-amber-800"}`}>{match.score}%</span>
                  <span className="block text-xs text-ink-500">match</span>
                </span>
              </div>
            </Link>
          </li>
        ))}
      </ul>
      {items.length > limit && <button className="btn mt-3" onClick={() => setLimit(n => n + 24)}>Show more {title.toLowerCase()}</button>}
    </section>
  );
}
