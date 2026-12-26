import MiniSearch from "minisearch";
import type { TenderDoc } from "./types";

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
// Keep Indic vowel signs and other combining marks attached to their words.
// Treat official separators (/, _, -, ||, ›, etc.) the same in documents and queries.
const tokenize = (s: string) => s.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
const numeric = /\p{N}/u;
const prefix = (term: string) => term.length >= 3 && !numeric.test(term);
const queryTerms = (query: string) => [...new Set(tokenize(norm(query)))];

export type SearchField = "title" | "buyer" | "documents" | "boq";

const fieldNames = {
  title: "title", buyer: "authority", documents: "document_text", boq: "boq_text",
} as const;

function sourceText(doc: TenderDoc) {
  if (!doc.mirror_source && !doc.buyer_source) return doc.source;
  return [doc.source, doc.mirror_source, doc.buyer_source].filter(Boolean).join("\n");
}

// Keep official titles on distinct lines so a quoted phrase cannot span
// the end of one portal's title and the beginning of another.
function titleText(doc: TenderDoc) {
  if (!doc.buyer_title || doc.buyer_title === doc.title) return doc.title;
  return doc.title ? doc.title + "\n" + doc.buyer_title : doc.buyer_title;
}

export function textFields(d: TenderDoc, includeId: boolean, field?: SearchField) {
  if (field === "title") return [titleText(d)];
  if (field) return [d[fieldNames[field]]];
  return [titleText(d), d.authority, d.category, d.ref, d.tender_number, includeId ? d.id : null, d.state, d.city, d.district,
    sourceText(d)?.replace(/_/g, " "), d.document_text, d.boq_text, ...(d.aliases ?? [])];
}

export function canRelax(query: string): boolean {
  // An unmatched bid number must never turn into a search for its year or portal.
  return !query.includes('"') && !numeric.test(query) && queryTerms(query).length > 1;
}

/** Weighted fields: tender number / reference > title > category > authority > location. */
function createIndex(): MiniSearch<TenderDoc> {
  return new MiniSearch<TenderDoc>({
    fields: ["tender_number", "ref", "title", "category", "authority", "state", "city", "district", "source", "legacyId", "aliases", "document_text", "boq_text"],
    // Canonical IDs are lowercase and already available via byId. Only index
    // mixed-case legacy IDs. MiniSearch supplies the ID on every hit itself.
    extractField: (doc, field) => {
      if (field === "aliases") return doc.aliases?.join(" ");
      if (field === "source") return sourceText(doc);
      if (field === "title") return titleText(doc);
      if (field === "legacyId") return doc.id === doc.id.toLowerCase() ? null : doc.id;
      return doc[field as keyof TenderDoc];
    },
    tokenize,
    searchOptions: {
      tokenize: queryTerms,
      boost: { tender_number: 8, ref: 6, title: 3.5, category: 2, authority: 1.5 },
      prefix,
      // Two edits turn "drinking water" into "drilling water". Keep typo
      // tolerance to a single edit and never change a digit in a reference.
      fuzzy: (term) => term.length > 3 && !numeric.test(term) ? 1 : false,
      combineWith: "AND",
    },
  });
}

export type TenderIndex = MiniSearch<TenderDoc>;

export function buildIndex(docs: TenderDoc[]): TenderIndex {
  const index = createIndex();
  index.addAll(docs);
  return index;
}

/** Yield between small batches so indexing does not monopolize the UI thread. */
export async function buildIndexAsync(
  docs: TenderDoc[],
  cancelled: () => boolean = () => false,
  chunkSize = 200,
): Promise<TenderIndex | null> {
  const index = createIndex();
  for (let i = 0; i < docs.length; i += chunkSize) {
    if (cancelled()) return null;
    index.addAll(docs.slice(i, i + chunkSize));
    if (i + chunkSize < docs.length) {
      // Timer tasks leave room for submissions and other normal-priority work.
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
  }
  return cancelled() ? null : index;
}

export interface SearchHit {
  doc: TenderDoc;
  score: number;
}

function exactIdentifier(d: TenderDoc, q: string): boolean {
  return norm(d.tender_number) === q || norm(d.ref) === q || norm(d.id) === q ||
    !!d.aliases?.some(a => norm(a) === q) || !!d.previous_ids?.some(a => norm(a) === q);
}

// Buyer codes such as SECI000303 are also entered as "SECI 000303".
// Only expand the complete code, never a partial serial number.
const compactCode = (q: string) => /^[a-z]{2,12}[\s_-]+\d{5,}$/.test(q) ? q.replace(/[\s_-]/g, "") : undefined;
const identifier = (q: string) => q.replace(/^"([^"]+)"$/, "$1");

/** Docs whose id / reference / tender number equals the whole query (case-insensitive). */
export function exactMatches(docs: Iterable<TenderDoc>, query: string): TenderDoc[] {
  const q = norm(query);
  if (!q) return [];
  const out: TenderDoc[] = [];
  for (const d of docs) if (exactIdentifier(d, q)) out.push(d);
  return out;
}

export function termCount(query: string): number {
  return queryTerms(query).length;
}

// A structured ID must match in order within one field. An unrelated year
// or lot number elsewhere in the same notice cannot complete a near miss.
function requirementMatcher(q: string, field?: SearchField) {
  const phrases = Array.from(q.matchAll(/"([^"]+)"/g), m => tokenize(m[1]));
  const ids = q.split(/\s+/).filter(t => numeric.test(t) && /[/_-]/.test(t)).map(tokenize).filter(parts => parts.length > 1);
  // Pasting from a PDF can turn official separators into spaces. A CPPP
  // lot number or GeM year must still belong to the same reference.
  if (/^(?:\d{4}\s+[a-z0-9]+\s+\d{5,}\s+\d+|gem\s+\d{4}\s+(?:b|ra?)\s+\d+)$/.test(q)) ids.push(tokenize(q));
  const required = [...phrases, ...ids].filter(parts => parts.length).map(parts => " " + parts.join(" ") + " ");
  if (!required.length) return null;
  return (d: TenderDoc) => {
    const fields = textFields(d, true, field).flatMap(s => s ? s.split("\n") : [])
      .map(s => " " + tokenize(norm(s)).join(" ") + " ");
    return required.every(phrase => fields.some(value => value.includes(phrase)));
  };
}

export function matchReason(d: TenderDoc, query: string, field?: SearchField): string | undefined {
  if (!query || (field === "title" && !d.buyer_title)) return;
  const q = norm(query);
  if (field === "buyer") return "buyer";
  if (field === "boq") return "BOQ";
  if (field === "documents") return "document";
  const compact = compactCode(q);
  if (!field && (exactIdentifier(d, identifier(q)) || (compact && exactIdentifier(d, compact)))) return "identifier";
  const terms = queryTerms(q);
  const matches = (value?: string | null) => {
    const words = tokenize(norm(value));
    return terms.every(t => words.some(w => prefix(t) ? w.startsWith(t) : w === t));
  };
  if (!terms.length || matches(d.title)) return;
  if (matches(d.buyer_title)) return "buyer title";
  if (field === "title") return;
  if (matches(d.authority)) return "buyer";
  if (matches(d.boq_text)) return "BOQ";
  if (matches(d.document_text)) return "document";
  if (matches(d.ref) || matches(d.tender_number)) return "reference";
  if (matches(d.category)) return "category";
  if (matches(d.district) || matches(d.city) || matches(d.state)) return "location";
  return;
}

function compareHits(a: SearchHit, b: SearchHit): number {
  return b.score - a.score || Number(b.doc.status === "active") - Number(a.doc.status === "active");
}

/** Ranked hits. Promote identifiers among the candidates instead of scanning the dataset. */
export function searchHits(
  index: TenderIndex,
  docsById: Map<string, TenderDoc>,
  query: string,
  combineWith: "AND" | "OR" = "AND",
  field?: SearchField,
): SearchHit[] {
  const q = norm(query);
  if (!q) return [];
  const id = identifier(q);
  const direct = field ? undefined : docsById.get(id);
  const terms = queryTerms(q);
  const numbered = numeric.test(q);
  // For long portal IDs, use the selective bid number to find candidates first.
  // Otherwise a common year like 2026 allocates a score object for most records.
  const bid = terms.length > 1 && (terms.find(t => /\d{5}/.test(t)) ??
    terms.find(t => /[a-z]\d{2,}/.test(t)));
  if (bid) {
    const compact = !field && compactCode(q);
    const matches = compact ? index.search(bid + " " + compact, { combineWith: "OR" }) : index.search(bid);
    const candidates = matches.map((hit) => docsById.get(hit.id)).filter((d): d is TenderDoc => !!d);
    if (direct && !candidates.includes(direct)) candidates.push(direct);
    return basicHits(candidates, q, "AND", field);
  }
  // Portal references often contain office addresses. For general keywords
  // favour the work described in the title over incidental address matches.
  const results = index.search(q, {
    ...(field ? { fields: [fieldNames[field]] } : {}),
    ...(numbered
      ? { combineWith: "AND", prefix: false, fuzzy: false }
      : { combineWith, boost: { title: 5, category: 2, authority: 1.5, ref: 0.5, tender_number: 0.5,
          aliases: 0.5, document_text: 0.35, boq_text: 0.5 } }),
  });
  const reference = requirementMatcher(q, field);
  const top = Math.max(1, results[0]?.score ?? 1);
  const hits: SearchHit[] = [];
  if (direct) hits.push({ doc: direct, score: top * 10 });
  for (const r of results) {
    const doc = docsById.get(r.id);
    if (!doc || doc === direct || (reference && !reference(doc))) continue;
    // Preserve relevance within each tier. An archived reference still wins
    // outright, but a popular word in a closed bid should not bury open bids.
    const literal = r.queryTerms.every(term => r.terms.some(word => word.startsWith(term)));
    let tier = 0;
    // A replacement may carry the original tender number as an alias.
    // Keep the original first when that specific number was requested.
    if (!field && exactIdentifier(doc, id)) tier = norm(doc.tender_number) === id ? 5 : 4;
    else if (!numbered && literal) tier = doc.status === "active" ? 2 : 1;
    hits.push({ doc, score: tier * top + r.score });
  }
  return hits.sort(compareHits);
}

export function searchDocs(index: TenderIndex, docsById: Map<string, TenderDoc>, query: string): SearchHit[] {
  const strict = searchHits(index, docsById, query);
  return strict.length || !canRelax(query) ? strict : searchHits(index, docsById, query, "OR");
}

export function searchableText(d: TenderDoc, includeId = true, field?: SearchField): string {
  return textFields(d, includeId, field).join(" ").toLowerCase();
}

/** While the index builds, use the same token boundaries, prefix and identifier rules without fuzzy matching. */
export function basicHits(docs: TenderDoc[], query: string, combineWith: "AND" | "OR" = "AND", field?: SearchField): SearchHit[] {
  const q = norm(query);
  const terms = queryTerms(q);
  if (!terms.length) return [];
  const numbered = numeric.test(q);
  const id = identifier(q);
  const compact = !field && compactCode(q);
  const strict = numbered || combineWith === "AND";
  const reference = requirementMatcher(q, field);
  // Check the longest required token first. For an ID this usually skips
  // tokenizing every document sharing a common year or portal prefix.
  if (strict) terms.sort((a, b) => b.length - a.length);
  const tests = terms.map(term =>
    !numbered && prefix(term)
      ? (words: string[]) => words.some(word => word.startsWith(term))
      : (words: string[]) => words.includes(term),
  );
  const hits: SearchHit[] = [];
  for (const doc of docs) {
    if (!field && (norm(doc.id) === id || doc.previous_ids?.some(old => norm(old) === id))) {
      hits.push({ doc, score: terms.length + 4 });
      continue;
    }
    if (compact && exactIdentifier(doc, compact)) {
      hits.push({ doc, score: terms.length + (norm(doc.tender_number) === compact ? 3 : 2) });
      continue;
    }
    const text = searchableText(doc, false, field);
    // Skip tokenizing records that cannot match even one required term.
    if (strict ? !text.includes(terms[0]) : !terms.some(term => text.includes(term))) continue;
    const words = tokenize(text);
    let score = 0;
    for (const test of tests) {
      if (test(words)) score++;
      else if (strict) break;
    }
    if (score === terms.length || (!strict && score > 0)) {
      if (reference && !reference(doc)) continue;
      if (!field && exactIdentifier(doc, id)) score = terms.length + (norm(doc.tender_number) === id ? 3 : 2);
      else if (numbered && !field) {
        const refs = tokenize(norm(doc.tender_number) + " " + norm(doc.ref));
        if (tests.every(test => test(refs))) score++;
      } else if (!field) {
        const title = tokenize(norm(titleText(doc)));
        if (tests.every(test => test(title))) score += 0.25;
        if (doc.status === "active") score += 0.5;
      }
      hits.push({ doc, score });
    }
  }
  return hits.sort(compareHits);
}

export function quickSearch(docs: TenderDoc[], query: string, limit = 50): TenderDoc[] {
  return basicHits(docs, query).slice(0, limit).map((hit) => hit.doc);
}
