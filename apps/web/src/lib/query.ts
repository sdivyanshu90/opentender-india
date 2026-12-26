import type { Facets, Filters } from "./filters";
import { compileStructure, sortDocs, valueFilterActive, valueVerdict } from "./filters";
import { parseQuery, type ParsedQuery } from "./nlq";
import { basicHits, canRelax, searchHits, type SearchHit, type TenderIndex } from "./search";
import { effectiveStatus } from "./tenderDecision";
import type { TenderDoc } from "./types";

/** One pipeline for Discover, the command palette and saved searches. */
export interface QueryCtx {
  index: TenderIndex | null;
  byId: Map<string, TenderDoc>;
  /** Cap suggestions after ranking. Omit for full results and exports. */
  limit?: number;
  /** Count filter options in the same pass as the results. */
  facets?: boolean;
}

export interface QueryResult {
  docs: TenderDoc[];
  /** keyword AND was relaxed to OR (structured filters are never relaxed) */
  relaxed: boolean;
  /** rows excluded only because their value is not disclosed while a value filter is active */
  hiddenUnknownValue: number;
  /** false while the search index is still building */
  indexed: boolean;
  facets?: Facets;
}

// Keep ranked keyword hits for back navigation, saved searches and filter
// changes. Never cache time-sensitive filters, counts or final results.
const MAX_LOOKUPS = 12;
const MAX_HITS = 32_000;
interface LookupCache {
  byId: QueryCtx["byId"];
  hits: Map<string, SearchHit[]>;
  size: number;
}
const lookups = new WeakMap<TenderIndex | TenderDoc[], LookupCache>();

function lookup(ctx: QueryCtx, docs: TenderDoc[], keyword: string, mode: "AND" | "OR", field?: Filters["field"]): SearchHit[] {
  const { index, byId } = ctx;
  const dataset = index ?? docs;
  let cache = lookups.get(dataset);
  if (!cache || cache.byId !== byId) {
    cache = { byId, hits: new Map(), size: 0 };
    lookups.set(dataset, cache);
  }
  const key = JSON.stringify([keyword, mode, field]);
  const prior = cache.hits.get(key);
  if (prior) {
    cache.hits.delete(key);
    cache.hits.set(key, prior);
    return prior;
  }
  const result = index ? searchHits(index, byId, keyword, mode, field) : basicHits(docs, keyword, mode, field);
  if (result.length > MAX_HITS) return result;
  cache.hits.set(key, result);
  cache.size += result.length;
  for (const [name, hits] of cache.hits) {
    if (cache.hits.size <= MAX_LOOKUPS && cache.size <= MAX_HITS) break;
    cache.hits.delete(name);
    cache.size -= hits.length;
  }
  return result;
}

export function runQuery(docs: TenderDoc[], f: Filters, ctx: QueryCtx, now = new Date()): QueryResult {
  const kw = f.keywords.trim();
  const relevance = !f.sort || f.sort === "relevance";
  const limit = ctx.limit ?? Infinity;
  const indexed = ctx.index !== null;
  // The index can cover more than the caller's subset (e.g. revised tenders).
  const scope = kw && ctx.index && docs.length !== ctx.index.documentCount ? new Set(docs.map(d => d.id)) : null;

  const collect = (relax: boolean): QueryResult => {
    const facets: Facets | undefined = ctx.facets ? { states: new Map(), sources: new Map(), statuses: new Map() } : undefined;
    const passes = compileStructure(f, now, facets);
    const kept: TenderDoc[] = [];
    const inactive: TenderDoc[] = [];
    let hidden = 0;
    const accept = (d: TenderDoc) => {
      if (scope && !scope.has(d.id)) return;
      const v = valueVerdict(d, f);
      if (v === "fail" || !passes(d, v === "ok")) return;
      if (v === "unknown") hidden++;
      if (v !== "ok") return;
      // Without a keyword score, surface active opportunities first. Preserve
      // publication order within each group and never override explicit sorts.
      if (!kw && relevance && effectiveStatus(d, now.getTime()) !== "active") {
        if (inactive.length < limit) inactive.push(d);
      } else if (!relevance || kept.length < limit) kept.push(d);
    };

    const earlyExit = !facets && relevance && !valueFilterActive(f);
    if (kw) {
      const mode = relax ? "OR" : "AND";
      const hits = lookup(ctx, docs, kw, mode, f.field);
      for (const { doc } of hits) {
        accept(doc);
        if (earlyExit && kept.length >= limit) break;
      }
    } else {
      for (const d of docs) {
        accept(d);
        if (earlyExit && kept.length >= limit) break;
      }
      for (const d of inactive) {
        if (kept.length >= limit) break;
        kept.push(d);
      }
    }
    const sorted = sortDocs(kept, f.sort, now);
    return {
      docs: sorted.length > limit ? sorted.slice(0, limit) : sorted,
      relaxed: relax && kept.length > 0,
      hiddenUnknownValue: hidden,
      indexed,
      facets,
    };
  };

  const strict = collect(false);
  // If only undisclosed estimates hide the matches, offer to include those
  // before suggesting unrelated results.
  if (strict.docs.length || strict.hiddenUnknownValue || !canRelax(kw)) return strict;
  return collect(true);
}

/** Layer NLQ-parsed hints under explicit URL filters (explicit always wins). */
export function mergeParsed(f: Filters, parsed: ParsedQuery): Filters {
  if (f.field) parsed = parseQuery(f.keywords, true);
  const explicitDate = f.closingFrom || f.closingTo || f.closingThisMonth || f.closingTomorrow || f.closingWithinDays != null;
  return {
    ...f,
    keywords: parsed.keywords,
    exclude: f.exclude ?? parsed.exclude,
    state: f.state ?? parsed.state,
    category: f.category ?? parsed.category,
    minValue: f.minValue ?? parsed.minValue,
    maxValue: f.maxValue ?? parsed.maxValue,
    closingWithinDays: explicitDate ? f.closingWithinDays : parsed.closingWithinDays,
    closingThisMonth: explicitDate ? f.closingThisMonth : parsed.closingThisMonth,
    closingTomorrow: explicitDate ? f.closingTomorrow : parsed.closingTomorrow,
    source: f.source ?? parsed.sourceHint,
    status: f.status ?? parsed.status,
  };
}

// Office references can include an address outside the work state, or an
// archived "Open Tender" label. Check only a complete reference that would
// otherwise exclude its own notice. Build once per immutable release, on demand.
const references = new WeakMap<TenderDoc[], Map<string, TenderDoc[]>>();

export function preserveReference(raw: string, docs: TenderDoc[]): string {
  const text = raw.trim();
  if (!docs.length || text.includes('"') || !/\s/.test(text)) return raw;
  const parsed = parseQuery(text);
  if (!parsed.keywords || !(parsed.state || parsed.status || parsed.sourceHint || parsed.exclude)) return raw;
  // Keep short natural-language searches and explicit value/date constraints
  // intact, even if a portal happens to use that text as its reference.
  if ((!/[\d/.]/.test(text) && text.split(/\s+/).length < 8) || parsed.minValue != null || parsed.maxValue != null
      || parsed.closingWithinDays != null || parsed.closingThisMonth || parsed.closingTomorrow) return raw;
  let refs = references.get(docs);
  if (!refs) {
    refs = new Map();
    for (const doc of docs) {
      if (!doc.ref || !/\s/.test(doc.ref)) continue;
      const key = doc.ref.trim().toLowerCase();
      const prior = refs.get(key);
      if (prior) prior.push(doc);
      else refs.set(key, [doc]);
    }
    references.set(docs, refs);
  }
  const matches = refs.get(text.toLowerCase());
  if (!matches) return raw;
  const accepts = compileStructure({ ...parsed, source: parsed.sourceHint });
  return matches.some(d => !accepts(d)) ? '"' + text + '"' : raw;
}

/** Raw search text -> URL params (structured hints become real, visible filters). */
export function queryToParams(raw: string, base?: URLSearchParams, docs?: TenderDoc[]): URLSearchParams {
  const literal = !!base?.get("field");
  const parsed = parseQuery(docs && !literal ? preserveReference(raw, docs) : raw, literal);
  const sp = new URLSearchParams(base);
  sp.delete("q");
  if (parsed.keywords) sp.set("q", parsed.keywords);
  if (parsed.exclude) sp.set("exclude", parsed.exclude);
  if (parsed.state) sp.set("state", parsed.state);
  if (parsed.category) sp.set("category", parsed.category);
  if (parsed.minValue != null) sp.set("min", String(Math.round(parsed.minValue)));
  if (parsed.maxValue != null) sp.set("max", String(Math.round(parsed.maxValue)));
  if (parsed.closingWithinDays != null || parsed.closingThisMonth || parsed.closingTomorrow) {
    sp.delete("from");
    sp.delete("to");
    sp.delete("month");
    sp.delete("tomorrow");
    sp.delete("within");
    if (parsed.closingWithinDays != null) sp.set("within", String(parsed.closingWithinDays));
    if (parsed.closingThisMonth) sp.set("month", "1");
    if (parsed.closingTomorrow) sp.set("tomorrow", "1");
  }
  if (parsed.sourceHint) sp.set("source", parsed.sourceHint);
  if (parsed.status) sp.set("status", parsed.status);
  return sp;
}
