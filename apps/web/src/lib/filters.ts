import { stateKey, type ParsedQuery } from "./nlq";
import { textFields, type SearchField } from "./search";
import { isRecentlyDiscovered, istDateKey, istDayEnd, istMonthEnd } from "./format";
import { effectiveStatus } from "./tenderDecision";
import type { TenderDoc } from "./types";

/**
 * URL-encoded filter state (spec #57). Every filter is a query param so
 * searches are shareable and back-button safe.
 */

export interface Filters extends ParsedQuery {
  buyer?: string;
  field?: SearchField;
  closingFrom?: string;
  closingTo?: string;
  scope?: "new" | "changed";
  source?: string;
  sort?: "relevance" | "closing" | "value" | "newest";
  /** include tenders whose value is not disclosed even when a value filter is active */
  includeUnknownValue?: boolean;
}

export function filtersFromSearchParams(sp: URLSearchParams): Filters {
  const f: Filters = { keywords: sp.get("q") ?? "" };
  const field = sp.get("field");
  if (field === "title" || field === "buyer" || field === "documents" || field === "boq") f.field = field;
  const from = sp.get("from"), to = sp.get("to");
  if (from && validDay(from)) f.closingFrom = from;
  if (to && validDay(to)) f.closingTo = to;
  if (sp.get("exclude")) f.exclude = sp.get("exclude")!;
  if (sp.get("buyer")) f.buyer = sp.get("buyer")!;
  if (sp.get("state")) f.state = sp.get("state")!;
  if (sp.get("category")) f.category = sp.get("category")!;
  const min = parseFloatSafe(sp.get("min"));
  if (min != null) f.minValue = min;
  const max = parseFloatSafe(sp.get("max"));
  if (max != null) f.maxValue = max;
  const days = parseFloatSafe(sp.get("within"));
  if (days != null && Number.isSafeInteger(days)) f.closingWithinDays = days;
  if (sp.get("month") === "1") f.closingThisMonth = true;
  if (sp.get("tomorrow") === "1") f.closingTomorrow = true;
  if (sp.get("source")) f.source = sp.get("source")!;
  if (sp.get("status")) f.status = sp.get("status")!;
  if (sp.get("unknown") === "1") f.includeUnknownValue = true;
  const sort = sp.get("sort");
  if (sort === "closing" || sort === "newest" || sort === "value" || sort === "relevance") f.sort = sort;
  const scope = sp.get("scope");
  if (scope === "new" || scope === "changed") f.scope = scope;
  return f;
}

export function filtersToSearchParams(f: Filters): URLSearchParams {
  const sp = new URLSearchParams();
  if (f.keywords) sp.set("q", f.keywords);
  if (f.field) sp.set("field", f.field);
  if (f.closingFrom) sp.set("from", f.closingFrom);
  if (f.closingTo) sp.set("to", f.closingTo);
  if (f.exclude) sp.set("exclude", f.exclude);
  if (f.buyer) sp.set("buyer", f.buyer);
  if (f.state) sp.set("state", f.state);
  if (f.category) sp.set("category", f.category);
  if (f.minValue != null) sp.set("min", String(Math.round(f.minValue)));
  if (f.maxValue != null) sp.set("max", String(Math.round(f.maxValue)));
  if (f.closingWithinDays != null) sp.set("within", String(f.closingWithinDays));
  if (f.closingThisMonth) sp.set("month", "1");
  if (f.closingTomorrow) sp.set("tomorrow", "1");
  if (f.source) sp.set("source", f.source);
  if (f.status) sp.set("status", f.status);
  if (f.scope) sp.set("scope", f.scope);
  if (f.includeUnknownValue && valueFilterActive(f)) sp.set("unknown", "1");
  if (f.sort) sp.set("sort", f.sort);
  return sp;
}

// ---- deterministic filtering + ranking --------------------------------------

const dayStart = (day: string) => Date.parse(day + "T00:00:00+05:30");
const validDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && istDateKey(dayStart(day)) === day;

export function isChanged(d: TenderDoc): boolean {
  return d.corrigenda_count > 0 || (d.change_count ?? d.changes?.length ?? 0) > 0;
}

const gemReference = /\bGEM[\s/_-]+\d{4}[\s/_-]+(?:B|R|RA)[\s/_-]+\d+\b/i;
export function isGem(d: TenderDoc): boolean {
  return d.source === "gem_bids" || d.buyer_source === "gem_bids" || d.mirror_source === "gem_bids"
    || gemReference.test(d.tender_number ?? "") || gemReference.test(d.ref ?? "")
    || !!d.aliases?.some(alias => gemReference.test(alias)) || gemReference.test(d.title ?? "");
}

export interface Facets {
  states: Map<string, number>;
  statuses: Map<string, number>;
  sources: Map<string, number>;
}

function increment(counts: Map<string, number>, key: string) {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

const words = (s: string) => s.replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

function excludedFields(raw?: string) {
  const terms = raw?.toLowerCase().match(/"[^"]+"|[^,"]+/g)?.map(words).filter(Boolean);
  if (!terms?.length) return;
  const firstWords = terms.map(term => term.split(" ", 1)[0]);
  const phrases = terms.map(term => " " + term + " ");
  const matches = (line: string) => {
    const normalized = " " + words(line) + " ";
    return phrases.some(phrase => normalized.includes(phrase));
  };
  return (value: string) => {
    const text = value.toLowerCase();
    // Avoid tokenizing every field in the index for a rare exclusion.
    if (!firstWords.some(word => text.includes(word))) return false;
    return text.includes("\n") ? text.split("\n").some(matches) : matches(text);
  };
}

export function valueFilterActive(f: Filters): boolean {
  return f.minValue != null || f.maxValue != null;
}

/**
 * Value filter verdict. A missing value is UNKNOWN, never zero (spec #31):
 * with an active value filter unknown rows are excluded unless the user opts
 * in, and callers surface how many were hidden.
 */
export function valueVerdict(d: TenderDoc, f: Filters): "ok" | "fail" | "unknown" {
  if (!valueFilterActive(f)) return "ok";
  if (d.value == null) return f.includeUnknownValue ? "ok" : "unknown";
  if (f.minValue != null && d.value < f.minValue) return "fail";
  if (f.maxValue != null && d.value > f.maxValue) return "fail";
  return "ok";
}

/** Compute query constants once, and only parse deadlines when needed. */
export function compileStructure(f: Filters, now = new Date(), facets?: Facets) {
  const state = stateKey(f.state);
  const fieldOnly = f.field && !f.keywords.trim() ? f.field : undefined;
  // The same few dozen state names recur across the entire index.
  const states = new Map<string | null, boolean>();
  const category = f.category?.trim().toLowerCase();
  const exclude = excludedFields(f.exclude);
  const time = now.getTime();
  const tomorrow = istDayEnd(now) + 1;
  const from = Math.max(f.closingFrom ? dayStart(f.closingFrom) : -Infinity, f.closingTomorrow ? tomorrow : -Infinity);
  const to = f.closingTo ? dayStart(f.closingTo) + 86_400_000 : Infinity;
  const days = f.closingWithinDays;
  // Zero denotes the remainder of today in IST. Positive windows are rolling.
  let end = days == null ? Infinity : days === 0 ? istDayEnd(now) : time + days * 86_400_000;
  if (f.closingThisMonth) end = Math.min(end, istMonthEnd(now));
  if (f.closingTomorrow) end = Math.min(end, tomorrow + 86_400_000 - 1);

  return (d: TenderDoc, count = true) => {
    if (fieldOnly && !textFields(d, false, fieldOnly)[0]) return false;
    if (f.buyer && d.authority !== f.buyer) return false;
    if (f.scope === "changed" && !isChanged(d)) return false;
    if (f.scope === "new" && !isRecentlyDiscovered(d.first_seen_at, time)) return false;
    if (state && !states.has(d.state)) states.set(d.state, stateKey(d.state) === state);
    const inState = !state || !!states.get(d.state);
    if (!facets && !inState) return false;
    const inSource = !f.source || f.source === d.source || f.source === d.buyer_source
      || f.source === d.mirror_source || (f.source === "gem_bids" && isGem(d));
    if (!inSource && (!facets || !inState)) return false;
    if (category && !d.category?.toLowerCase().includes(category)) return false;
    const status = effectiveStatus(d, time);
    if (end !== Infinity && status !== "active") return false;
    if (f.closingFrom || f.closingTo || end !== Infinity) {
      const deadline = d.closing_at ? Date.parse(d.closing_at) : NaN;
      if (!(deadline >= from && deadline < to)) return false;
      if (end !== Infinity && !(deadline > time && deadline <= end)) return false;
    }
    const inStatus = !f.status || f.status === status;
    if (!inStatus && (!facets || !inState || !inSource)) return false;
    if (exclude) {
      for (const value of textFields(d, true, f.field)) {
        if (value && exclude(value)) return false;
      }
    }
    // Each count answers "how many if I switch this one filter?".
    if (facets && count) {
      if (inSource && inStatus && d.state) increment(facets.states, d.state);
      if (inState && inSource) increment(facets.statuses, status);
      if (inState && inStatus) {
        increment(facets.sources, d.source);
        if (d.buyer_source && d.buyer_source !== d.source) increment(facets.sources, d.buyer_source);
        if (d.mirror_source && d.mirror_source !== d.source && d.mirror_source !== d.buyer_source)
          increment(facets.sources, d.mirror_source);
        if (d.source !== "gem_bids" && d.buyer_source !== "gem_bids" && d.mirror_source !== "gem_bids" && isGem(d))
          increment(facets.sources, "gem_bids");
      }
    }
    return inState && inStatus && inSource;
  };
}

export function passesStructure(d: TenderDoc, f: Filters, now = new Date()): boolean {
  return compileStructure(f, now)(d);
}

export function sortDocs(docs: TenderDoc[], sort: Filters["sort"], now = new Date()): TenderDoc[] {
  if (sort === "value") return [...docs].sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  if (sort !== "newest" && sort !== "closing") return docs;

  // Parsing timestamps inside the comparator is expensive on a full index.
  const time = now.getTime();
  const rows = docs.map((doc) => {
    if (sort === "newest") {
      const date = Date.parse(doc.published_at || doc.first_seen_at);
      return { doc, priority: 0, key: Number.isNaN(date) ? Infinity : -date };
    }
    const deadline = doc.closing_at ? Date.parse(doc.closing_at) : NaN;
    if (Number.isNaN(deadline)) return { doc, priority: 2, key: 0 };
    if (effectiveStatus(doc, time) === "active" && deadline > time) return { doc, priority: 0, key: deadline };
    return { doc, priority: 1, key: -deadline };
  });
  rows.sort((a, b) => a.priority - b.priority || a.key - b.key);
  return rows.map(row => row.doc);
}

function parseFloatSafe(s: string | null): number | undefined {
  if (!s?.trim()) return undefined;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}
