import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useData } from "../App";
import { filtersFromSearchParams } from "../lib/filters";
import { formatDateTime } from "../lib/format";
import { parseQuery } from "../lib/nlq";
import { useResults } from "../lib/useResults";
import { mergeParsed } from "../lib/query";
import { copyText, discoverUrl } from "../lib/share";
import { updateWorkspace, type SavedSearch } from "../lib/store";
import { searchBaseline, searchUpdates } from "../lib/watch";

export default function SavedSearches({ searches }: { searches: SavedSearch[] }) {
  const { requestIndex } = useData();
  const [expanded, setExpanded] = useState(false);
  const [copy, setCopy] = useState<{ id: string; ok: boolean } | null>(null);
  // An import or another tab can add a keyword search while this panel is open.
  useEffect(() => {
    if (expanded && searches.some(s => new URLSearchParams(s.query).has("q"))) requestIndex();
  }, [expanded, searches, requestIndex]);
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-ink-900">Saved searches</h2>
        <button className="btn text-xs" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Hide updates" : "Check new matches and changes"}
        </button>
      </div>
      <ul className="card divide-y divide-ink-100">
        {searches.map(s => (
          <li key={s.id} className="p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Link to={`/discover?${s.query}`} className="min-w-0 truncate font-medium text-accent-700 hover:underline" title={s.name}>
                {s.name}
              </Link>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <Link to={`/discover?${s.query}`} className="btn text-xs" aria-label={`Run saved search ${s.name}`}>Run</Link>
                <button className="py-2 text-ink-600 hover:text-accent-700" aria-label={`Copy share link for ${s.name}`}
                  onClick={async () => {
                    setCopy({ id: s.id, ok: await copyText(discoverUrl(s.query)) });
                    setTimeout(() => setCopy(prev => prev?.id === s.id ? null : prev), 2000);
                  }}>
                  {copy?.id === s.id ? (copy.ok ? "Copied" : "Copy failed") : "Copy share link"}
                </button>
                <button className="py-2 text-red-700 hover:underline" aria-label={`Delete saved search ${s.name}`}
                  onClick={() => updateWorkspace(cur => ({ ...cur, savedSearches: cur.savedSearches.filter(x => x.id !== s.id) }))}>
                  Delete
                </button>
              </div>
            </div>
            <p className="mt-1 text-xs text-ink-500">
              {s.reviewedAt ? "Last reviewed" : "Saved"} {formatDateTime(new Date(s.reviewedAt ?? s.createdAt).toUTCString())} IST
            </p>
            {expanded && <SearchUpdates search={s} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

function SearchUpdates({ search }: { search: SavedSearch }) {
  const { docs, index, byId, loading, error, partial, indexFailed, worker } = useData();
  const [limit, setLimit] = useState(10);
  const filters = useMemo(() => {
    const raw = filtersFromSearchParams(new URLSearchParams(search.query));
    return mergeParsed(raw, parseQuery(raw.keywords));
  }, [search.query]);
  const ready = !loading && !error && !partial && (!filters.keywords || !!index || !!worker || indexFailed);
  const query = useResults(filters, ready);
  const result = useMemo(() => query && ({
    matches: query.docs, relaxed: query.relaxed, updates: searchUpdates(search, query.docs, byId),
  }), [query, byId, search]);

  if (error || (!loading && !docs.length)) {
    return <p className="mt-2 text-xs text-amber-800">No data available to check this search.</p>;
  }
  if (!result) return <p role="status" className="mt-2 text-xs text-ink-600">Preparing saved searches…</p>;

  const { matches, updates, relaxed } = result;
  const fresh = updates.filter(item => item.kind === "new").length;
  const review = () => {
    const reviewedAt = Date.now();
    const baseline = searchBaseline(matches, reviewedAt);
    updateWorkspace(cur => ({
      ...cur,
      savedSearches: cur.savedSearches.map(s => s.id === search.id ? { ...s, reviewedAt, baseline, partial: false } : s),
    }));
    setLimit(10);
  };
  return (
    <div className="mt-3 space-y-2 border-t border-ink-100 pt-3">
      <p className="text-sm font-medium">
        {fresh} new {fresh === 1 ? "match" : "matches"} · {updates.length - fresh} updated
        {relaxed && <span className="text-xs text-amber-800"> · Closest keyword matches</span>}
      </p>
      {(!search.baseline || search.partial) && (
        <p className="text-xs text-ink-600">
          Previous matches are incomplete. Mark reviewed to track changes even when a notice leaves these results.
        </p>
      )}
      {updates.slice(0, limit).map(({ doc, kind, details }) => (
        <div key={doc.id} className="rounded-lg bg-ink-50 p-2 text-xs [overflow-wrap:anywhere]">
          <span className="mr-2 font-semibold capitalize text-ink-600">{kind}</span>
          <Link className="text-sm font-medium text-accent-700 hover:underline" to={`/tender/${encodeURIComponent(doc.id)}`}>
            {doc.title || doc.tender_number || doc.id}
          </Link>
          {details.map(detail => <p className="mt-1 text-ink-700" key={detail}>{detail}</p>)}
          {doc.replaced_by && <Link className="text-accent-700 underline" to={`/discover?q=${encodeURIComponent(doc.replaced_by)}`}>
            Find replacement {doc.replaced_by}
          </Link>}
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        {updates.length > limit && <button className="btn text-xs" onClick={() => setLimit(n => n + 20)}>Show more updates</button>}
        {(updates.length > 0 || !search.baseline || search.partial) && (
          <button className="btn text-xs" onClick={review}>
            {updates.length > limit ? `Mark all ${updates.length} reviewed` : "Mark reviewed"}
          </button>
        )}
      </div>
    </div>
  );
}
