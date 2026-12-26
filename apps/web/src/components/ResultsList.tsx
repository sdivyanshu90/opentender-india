import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { Icon } from "./Icon";
import TenderSearch from "./TenderSearch";
import { useData } from "../App";
import { filtersFromSearchParams, filtersToSearchParams, valueFilterActive, type Filters } from "../lib/filters";
import { stateKey } from "../lib/nlq";
import { useResults } from "../lib/useResults";
import { queryToParams } from "../lib/query";
import { isRecentlyDiscovered, istDateKey } from "../lib/format";
import { matchTender } from "../lib/match";
import { matchReason } from "../lib/search";
import CoverageNotice from "./CoverageNotice";
import FilterBar from "./FilterBar";
import { TenderCard, TenderRow } from "./TenderViews";
import { EmptyState, SkeletonRows } from "./Badges";
import { addSavedSearch, isBookmarked, toggleBookmark, updateWorkspace, useWorkspace } from "../lib/store";
import { buildTendersCsv, buildTendersJson, downloadBlob } from "../lib/export";
import { copyText, discoverUrl } from "../lib/share";
import type { TenderDoc } from "../lib/types";
import { toggleCompare, useCompareIds, MAX_COMPARE } from "../lib/compare";

const PAGE = 50;

function useSmallScreen() {
  const [media] = useState(() => window.matchMedia("(max-width: 1023px)"));
  const [small, setSmall] = useState(media.matches);
  useEffect(() => {
    const changed = () => setSmall(media.matches);
    media.addEventListener("change", changed);
    return () => media.removeEventListener("change", changed);
  }, [media]);
  return small;
}

// Restore the most recent result page when returning from a detail view.
// History keys keep the scroll position specific to that visit and query.
let previousPage: { key: string; limit: number; scroll: number } | undefined;

function useResultPage(key: string, ready: boolean) {
  const [page, setPage] = useState({ key, limit: previousPage?.key === key ? previousPage.limit : PAGE });
  const limit = page.key === key ? page.limit : PAGE;
  useLayoutEffect(() => {
    if (!ready) return;
    if (previousPage?.key === key) window.scrollTo(0, previousPage.scroll);
    return () => { previousPage = { key, limit, scroll: window.scrollY }; };
  }, [key, limit, ready]);
  return { limit, showMore: () => setPage({ key, limit: limit + PAGE }) };
}

export default function ResultsList({ filters, onChange }: { filters: Filters; onChange: (f: Filters) => void }) {
  const compareIds = useCompareIds();
  const { docs, byId, loading, partial, error, requestIndex, indexFailed } = useData();
  const ws = useWorkspace();
  const small = useSmallScreen();
  const view = small ? ws.prefs.mobileView ?? "cards" : ws.prefs.view;
  const location = useLocation();
  const params = filtersToSearchParams(filters);
  const hasKeywords = !!filters.keywords;
  useEffect(() => {
    if (hasKeywords) requestIndex();
  }, [hasKeywords, requestIndex]);

  const query = useResults(filters, true, true);
  const { limit, showMore } = useResultPage(location.key, !!query && !loading);
  const { docs: results, relaxed, hiddenUnknownValue, indexed, facets } = query ?? {
    docs: [], relaxed: false, hiddenUnknownValue: 0, indexed: false,
  };

  const profileMatches = useMemo(() => {
    if (!ws.profile) return new Map<string, ReturnType<typeof matchTender>>();
    return new Map(results.slice(0, limit).map((d) => [d.id, matchTender(d, ws.profile)]));
  }, [results, ws.profile, limit]);

  const visible = results.slice(0, limit);
  const state = filters.state;
  const stateKnown = useMemo(() => {
    if (!state || results.length) return true;
    const key = stateKey(state);
    return docs.some(doc => stateKey(doc.state) === key);
  }, [docs, state, results.length]);
  const setUnknown = (include: boolean) => onChange({ ...filters, includeUnknownValue: include });
  const toggleSaved = useMemo(() => (id: string) => {
    const doc = byId.get(id);
    if (doc) toggleBookmark(doc);
  }, [byId]);
  const propsFor = (doc: TenderDoc) => ({
    doc,
    isNew: isRecentlyDiscovered(doc.first_seen_at),
    bookmarked: isBookmarked(ws.bookmarks, doc),
    matchField: matchReason(doc, filters.keywords, filters.field),
    selected: compareIds.includes(doc.id),
    compareDisabled: compareIds.length >= MAX_COMPARE && !compareIds.includes(doc.id),
    match: profileMatches.get(doc.id),
    onToggleCompare: toggleCompare,
    onToggleBookmark: toggleSaved,
  });

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="card space-y-3 p-3 sm:p-4">
        <TenderSearch literal={!!filters.field} key={filters.keywords} value={filters.keywords}
          onSubmit={raw => onChange(filtersFromSearchParams(queryToParams(raw, params)))} />
        <FilterBar facets={facets} filters={filters} onChange={onChange} />
      </div>
      {!loading && query && <CoverageNotice filters={filters} results={results} />}
      {loading || !query ? <SkeletonRows /> : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
            <div className="mr-auto min-w-0 text-xs text-ink-600 sm:text-sm" role="status">
              <b className="text-base text-ink-900">{results.length.toLocaleString("en-IN")}</b>
              {results.length < docs.length && <> of {docs.length.toLocaleString("en-IN")}</>} tenders
              {!filters.status && !!facets?.statuses.get("active") && facets.statuses.get("active") !== results.length && (
                <button className="ml-2 font-semibold text-accent-700 hover:underline" onClick={() => onChange({ ...filters, status: "active" })}>
                  {facets.statuses.get("active")!.toLocaleString("en-IN")} active
                </button>
              )}
              {relaxed && <span className="block text-xs text-amber-800">Closest matches · No tender matched all words.</span>}
              {filters.keywords && !indexed && (
                <span className="block text-xs text-ink-500">{indexFailed ? "Basic search only. Index unavailable." : "Showing basic matches while indexing…"}</span>
              )}
            </div>
            <ResultsActions params={params.toString()} keywords={filters.keywords} results={results}
              pending={partial || (hasKeywords && !indexed && !indexFailed)} />
            <div className="flex items-center gap-2">
              <SortSelect value={filters.sort} onChange={sort => onChange({ ...filters, sort })} />
              <ViewToggle view={view} small={small} />
            </div>
          </div>

          {valueFilterActive(filters) && (hiddenUnknownValue > 0 || filters.includeUnknownValue) && (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800" data-testid="unknown-value-note">
              {filters.includeUnknownValue ? (
                <>
                  Including tenders with unavailable estimates.{" "}
                  <button className="font-medium underline" onClick={() => setUnknown(false)}>
                    Hide them
                  </button>
                </>
              ) : (
                <>
                  {hiddenUnknownValue} {hiddenUnknownValue === 1 ? "tender" : "tenders"} hidden because the estimate is unavailable.{" "}
                  <button className="font-medium underline" onClick={() => setUnknown(true)}>
                    Include them
                  </button>
                </>
              )}
            </p>
          )}

          {results.length === 0 && partial ? (
            <p className="text-sm text-ink-500">{error ? "Search is limited to the active release." : "Checking the remaining notices…"}</p>
          ) : results.length === 0 && hasKeywords && !indexed && !indexFailed && !error && docs.length > 0 ? (
            <p className="text-sm text-ink-500">Checking for spelling variations…</p>
          ) : results.length === 0 ? (
            <NoResults
              error={error}
              datasetEmpty={docs.length === 0}
              scope={filters.scope}
              state={filters.state}
              stateKnown={stateKnown}
              anyState={stateKnown || docs.some(d => !!d.state)}
            />
          ) : view === "cards" ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 [&>*]:min-w-0">
              {visible.map(doc => <TenderCard key={doc.id} {...propsFor(doc)} />)}
            </div>
          ) : (
            <div className="card overflow-x-auto">
              <table aria-label="Tender results" className="w-full min-w-[680px] table-fixed border-collapse">
                <thead>
                  <tr>
                    <th className="table-header w-11"><span className="sr-only">Compare</span></th>
                    <th className="table-header">Tender</th>
                    <th className="table-header hidden w-24 md:table-cell xl:w-32">Location</th>
                    <th className="table-header w-24 text-right xl:w-28">Value</th>
                    <th className="table-header w-32">Deadline</th>
                    <th className="table-header hidden w-24 md:table-cell xl:w-28">Status</th>
                    <th className="table-header w-11"><span className="sr-only">Bookmark</span></th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map(doc => <TenderRow key={doc.id} {...propsFor(doc)} />)}
                </tbody>
              </table>
            </div>
          )}
          {results.length > visible.length && (
            <div className="pt-2 text-center">
              <p className="text-xs text-ink-400">
                Showing {visible.length} of {results.length}. Refine filters to narrow down.
              </p>
              <button className="btn mt-2" onClick={showMore}>
                Show more
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Save search / share link / export of the CURRENT result set (spec #21, #23). */
function ResultsActions({ params, keywords, results, pending }: {
  params: string; keywords: string; results: TenderDoc[]; pending: boolean;
}) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const flash = (t: string) => {
    setNote(t);
    setTimeout(() => setNote(null), 2000);
  };
  const stamp = istDateKey(new Date()) ?? "export";
  const exportHint = pending ? "Exports are available once all results are ready." : undefined;

  const save = () => {
    addSavedSearch(name || keywords || "Untitled search", params, results, pending);
    setNaming(false);
    setName("");
    flash("Search saved");
  };

  return (
    <div className="order-last grid w-full grid-cols-4 items-center gap-1.5 text-xs sm:flex sm:flex-wrap xl:order-none xl:w-auto [&>form]:col-span-4 [&>button]:px-1 sm:[&>button]:px-2">
      {naming ? (
        <form
          className="flex w-full items-center gap-2 sm:w-auto"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <input
            autoFocus
            aria-label="Saved search name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={keywords || "Name this search"}
            maxLength={200}
            className="input min-w-0 flex-1 !py-1"
          />
          <button type="submit" className="btn btn-primary !py-1">
            Save
          </button>
          <button type="button" className="btn !py-1.5 text-xs" onClick={() => setNaming(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <button aria-label="Save this search" className="btn !py-1.5 text-xs" disabled={!params} onClick={() => setNaming(true)}>
          <Icon name="bookmark" className="h-4 w-4" /> <span>Save<span className="hidden sm:inline"> this search</span></span>
        </button>
      )}
      <button
        className="btn !py-1.5 text-xs"
        aria-label="Copy share link"
        onClick={async () => flash((await copyText(discoverUrl(params))) ? "Link copied" : "Copy failed — copy the address bar instead")}
      >
        <Icon name="link" className="h-4 w-4" /> <span className="hidden sm:inline">Copy share link</span><span className="sm:hidden">Share</span>
      </button>
      <button
        className="btn !py-1.5 text-xs"
        disabled={results.length === 0 || pending}
        title={exportHint}
        onClick={() => downloadBlob(buildTendersCsv(results), `opentender-results-${stamp}.csv`)}
      >
        <Icon name="download" className="h-4 w-4" /> <span><span className="sr-only sm:not-sr-only">Export </span>CSV</span>
      </button>
      <button
        className="btn !py-1.5 text-xs"
        disabled={results.length === 0 || pending}
        title={exportHint}
        onClick={() => downloadBlob(buildTendersJson(results), `opentender-results-${stamp}.json`)}
      >
        <Icon name="download" className="h-4 w-4" /> <span><span className="sr-only sm:not-sr-only">Export </span>JSON</span>
      </button>
      {note && (
        <span aria-live="polite" className="col-span-full text-emerald-700">
          {note}
        </span>
      )}
    </div>
  );
}

function NoResults({
  error,
  datasetEmpty,
  scope,
  state,
  stateKnown,
  anyState,
}: {
  error: string | null;
  datasetEmpty: boolean;
  scope: Filters["scope"];
  state?: string;
  stateKnown: boolean;
  anyState: boolean;
}) {
  if (error) return <EmptyState title="Tender data could not be loaded" hint={error} />;
  if (datasetEmpty) return <EmptyState title="No tender dataset published yet" hint="The daily ingestion has not produced data for this site yet." />;
  if (state && !stateKnown) {
    return (
      <EmptyState
        title={`No tenders from ${state} in this dataset`}
        hint={
          anyState
            ? `None of the tenders collected so far are tagged to ${state}. Coverage depends on which portals are connected — see Sources.`
            : `State information is not available in the current dataset, so state filters cannot match anything yet.`
        }
      />
    );
  }
  if (scope === "changed")
    return <EmptyState title="No matching changes or corrigenda" hint="Clear the filters to search all tenders." />;
  if (scope === "new")
    return <EmptyState title="No matching tenders in the last 48 hours" hint="Clear the filters to include older tenders." />;
  return (
    <EmptyState
      title="No tenders match your search"
      hint="Check the tender number, try fewer keywords or remove a filter."
    />
  );
}

function SortSelect({ value, onChange }: { value: Filters["sort"]; onChange: (v: Filters["sort"]) => void }) {
  return (
    <select aria-label="Sort" value={value ?? "relevance"} onChange={(e) => onChange(e.target.value as Filters["sort"])} className="input !py-2 text-xs max-sm:w-28 sm:text-sm">
      <option value="relevance">Relevance</option>
      <option value="closing">Closing soon</option>
      <option value="value">Highest value</option>
      <option value="newest">Newest</option>
    </select>
  );
}

function ViewToggle({ view, small }: { view: "table" | "cards"; small: boolean }) {
  return (
    <div className="flex overflow-hidden rounded-md border border-ink-200" role="group" aria-label="View mode">
      {(["table", "cards"] as const).map((v) => (
        <button
          key={v}
          onClick={() => updateWorkspace((cur) => ({ ...cur, prefs: { ...cur.prefs, [small ? "mobileView" : "view"]: v } }))}
          className={`px-2.5 py-2 ${view === v ? "bg-accent-600 text-white" : "bg-white text-ink-500 hover:bg-ink-50"}`}
          aria-pressed={view === v}
          aria-label={v === "table" ? "Table view" : "Card view"}
          title={v === "table" ? "Table view" : "Card view"}
        >
          <Icon name={v === "table" ? "table" : "grid"} />
        </button>
      ))}
    </div>
  );
}
