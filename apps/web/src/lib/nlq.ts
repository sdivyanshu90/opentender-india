/**
 * Deterministic natural-language query parsing (spec #14).
 * AI is only used as an optional fallback client-side; this parser handles the
 * common Indian procurement query patterns offline and instantly.
 *
 * Invariant: only text spans the parser consumed are removed. Everything else
 * (tender numbers such as "GEM/2026/B/8075653", "RSRDCC NIT 406/2026-27", bare
 * digits) survives verbatim into `keywords`.
 */

export interface ParsedQuery {
  keywords: string;
  exclude?: string;
  state?: string;
  category?: string;
  minValue?: number;
  maxValue?: number;
  closingWithinDays?: number;
  closingThisMonth?: boolean;
  closingTomorrow?: boolean;
  sourceHint?: string;
  status?: string;
}

/** Canonical state names as stored in the dataset. */
const STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat",
  "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka", "Kerala", "Madhya Pradesh",
  "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Punjab",
  "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh",
  "Uttarakhand", "West Bengal", "Delhi", "Jammu and Kashmir", "Ladakh", "Puducherry",
  "Chandigarh", "Lakshadweep", "Andaman and Nicobar Islands",
];

/** [regex source, canonical name]; longer/more specific patterns first. */
const STATE_PATTERNS: [string, string][] = [
  [String.raw`jammu(?:\s*(?:and|&))?\s*kashmir`, "Jammu and Kashmir"],
  [String.raw`j\s?&\s?k`, "Jammu and Kashmir"],
  [String.raw`jammu`, "Jammu and Kashmir"],
  [String.raw`kashmir`, "Jammu and Kashmir"],
  [String.raw`andaman\s*(?:and|&)\s*nicobar(?:\s+islands)?`, "Andaman and Nicobar Islands"],
  [String.raw`dadra\s+(?:and|&)\s+nagar\s+haveli(?:\s+(?:and|&)\s+daman\s+(?:and|&)\s+diu)?`, "Dadra and Nagar Haveli and Daman and Diu"],
  [String.raw`daman\s+(?:and|&)\s+diu`, "Dadra and Nagar Haveli and Daman and Diu"],
  [String.raw`(?:new|nct(?:\s+of)?)\s+delhi`, "Delhi"],
  [String.raw`orissa`, "Odisha"],
  [String.raw`pondicherry`, "Puducherry"],
  [String.raw`uttaranchal`, "Uttarakhand"],
  ...STATES.filter((s) => s !== "Jammu and Kashmir" && s !== "Andaman and Nicobar Islands").map(
    (s) => [s.replace(/ /g, String.raw`\s*`), s] as [string, string],
  ),
].map(([src, name]) => [src, name] as [string, string]);

const STATE_RES: [RegExp, string][] = STATE_PATTERNS.map(([src, name]) => [
  new RegExp(String.raw`(^|[\s,(])(${src})(?=$|[\s,)])`, "i"),
  name,
]);

/** Portal words only count when standalone, so "GEM/2026/B/1" stays a tender number. */
const SOURCES: [RegExp, string][] = [
  [/(^|\s)(?:gem(?:\s+bid(?:s|plus)?)?|ge\s?marketplace)(?=\s|$)/i, "gem_bids"],
  [/(^|\s)(?:cppp|epublish|central\s+public\s+procurement)(?=\s|$)/i, "cppp_epublish"],
  [/(^|\s)ireps(?=\s|$)/i, "ireps_works"],
];

/** Canonical comparison key so "J&K", "Jammu and Kashmir" and case variants agree. */
const STATE_ALIASES = new Map([
  ["j and k", "jammu and kashmir"],
  ["jammu kashmir", "jammu and kashmir"],
  ["orissa", "odisha"],
  ["uttaranchal", "uttarakhand"],
  ["pondicherry", "puducherry"],
  ["new delhi", "delhi"],
]);

export function stateKey(s: string | null | undefined): string {
  const normalized = (s ?? "").toLowerCase().replace(/&/g, " and ").replace(/\s+/g, " ").trim();
  return STATE_ALIASES.get(normalized) ?? normalized;
}

/** Remove a consumed span so it cannot leak into the keyword stream. */
function cut(text: string, match: RegExpMatchArray | null): string {
  if (!match || match.index === undefined) return text;
  return text.slice(0, match.index) + " " + text.slice(match.index + match[0].length) + " ";
}

const AMOUNT = String.raw`(?:(₹|rs\.?|inr)\s*)?(\d+(?:,\d+)*(?:\.\d+)?)(?:\s*(crores?|crs?|lakhs?|lacs?|l))?(?=\s|$|[,)](?:\s|$))`;
const MIN_RE = new RegExp(String.raw`(?:\b(?:above|over|more\s+than|at\s+least|min(?:imum)?)|>=?)\s*` + AMOUNT, "i");
const MAX_RE = new RegExp(String.raw`(?:\b(?:below|under|less\s+than|up\s*to|max(?:imum)?)|<=?)\s*` + AMOUNT, "i");
const RANGE_RE = new RegExp(String.raw`\b(?:between|from)\s+${AMOUNT}\s+(?:and|to)\s+${AMOUNT}`, "i");

function amount(currency: string | undefined, digits: string, unit?: string): number | undefined {
  // A plain number could be a tender reference or year. Require a currency or unit.
  if (!currency && !unit) return undefined;
  const n = Number(digits.replace(/,/g, ""));
  const value = Math.round(n * (!unit ? 1 : /^cr/i.test(unit) ? 1e7 : 1e5));
  return Number.isSafeInteger(value) ? value : undefined;
}

const FILLER = /(^|\s)(?:tenders?|closing|with|for|from|the|and|of|in)(?=\s|$)/gi;

export function parseQuery(input: string, literal = false): ParsedQuery {
  const q: ParsedQuery = { keywords: "" };
  // Keep quoted buyer names, locations and quantities entirely literal.
  // A minus is an exclusion only at a word boundary, never inside a lot ID.
  const phrases: string[] = [];
  const excluded: string[] = [];
  const normalized = input.replace(/[“”]/g, '"').replace(/\uE000/g, " ");
  const gemId = !literal && /\s/.test(normalized.trim()) &&
    normalized.trim().match(/^gem[\s/_-]+\d{4}[\s/_-]+(?:b|ra?)[\s/_-]+\d+$/i);
  if (gemId) return { keywords: gemId[0].replace(/[\s/_-]+/g, "/") };
  let text = (" " + normalized + " ").replace(/\s(?:(-?)"([^"]+)"(?=\s|$)|-(\p{L}[^\s"]*))/gu,
    (_, minus, phrase, word) => {
      if (minus || word) {
        excluded.push(word ?? '"' + phrase + '"');
        return " ";
      }
      return " \uE000" + (phrases.push(phrase) - 1) + "\uE000";
    });
  if (excluded.length) q.exclude = excluded.join(", ");
  const restore = (value: string) => value.replace(/\s+/g, " ").trim()
    .replace(/\uE000(\d+)\uE000/g, (_, index) => '"' + phrases[index] + '"');
  if (literal) return { ...q, keywords: restore(text) };

  // Status phrases require a tender context. "Open gym" and "closed circuit"
  // are procurement keywords, while "open tenders" means active bids.
  const status = text.match(/(?:^|\s)(open|active|closed|awarded|cancelled|retendered)(?=\s+(?:tenders?|bids?)\b|\s*$)/i)
    ?? text.match(/^\s*(active|awarded|cancelled|retendered|open(?!\s+gym\b)|closed(?!\s+circuit\b))\s+(?=.*\b(?:tenders?|bids?)\b)/i);
  if (status) {
    q.status = status[1].toLowerCase() === "open" ? "active" : status[1].toLowerCase();
    text = cut(text, status);
  }

  // ---- deadline constraints first (they overlap value phrases) --------------
  const withinDays = text.match(/\b(?:closing\s+(?:within|in)|within|next)\s+(\d{1,3})\s*days?\b/i);
  if (withinDays) {
    q.closingWithinDays = parseInt(withinDays[1], 10);
    text = cut(text, withinDays);
  }
  const day = text.match(/\b(?:closing|closes|due)\s+(today|tomorrow)\b/i);
  if (day) {
    if (day[1].toLowerCase() === "tomorrow") q.closingTomorrow = true;
    else q.closingWithinDays = 0;
    text = cut(text, day);
  }
  const monthM = text.match(/\b(?:closing\s+)?this\s+month\b/i);
  if (monthM) {
    q.closingThisMonth = true;
    text = cut(text, monthM);
  } else {
    const weekM = text.match(/\b(?:closing\s+)?this\s+week\b/i);
    if (weekM) {
      q.closingWithinDays = q.closingWithinDays ?? 7;
      text = cut(text, weekM);
    }
  }

  // ---- value constraints ----------------------------------------------------
  const range = text.match(RANGE_RE);
  if (range) {
    // "between 10 and 50 lakh" shares the second unit.
    const sharedUnit = !range[1] || Number(range[2]) <= Number(range[5]);
    const min = amount(range[1], range[2], range[3] ?? (sharedUnit ? range[6] : undefined));
    const max = amount(range[4], range[5], range[6]);
    if (min != null && max != null) {
      q.minValue = min;
      q.maxValue = max;
      text = cut(text, range);
    }
  }
  for (const [re, key] of [[MIN_RE, "minValue"], [MAX_RE, "maxValue"]] as const) {
    const m = text.match(re);
    if (!m) continue;
    const value = amount(m[1], m[2], m[3]);
    if (value == null) continue;
    q[key] = value;
    text = cut(text, m);
  }

  // ---- state -----------------------------------------------------------------
  for (const [re, name] of STATE_RES) {
    const m = text.match(re);
    if (m && m.index !== undefined) {
      q.state = name;
      text = cut(text, m);
      break;
    }
  }

  // ---- source hints ------------------------------------------------------------
  for (const [re, source] of SOURCES) {
    const m = text.match(re);
    if (m) {
      q.sourceHint = source;
      text = cut(text, m);
      break;
    }
  }

  // ---- residual filler never belongs in keyword search -------------------------
  // Numbers, slashes and units that were NOT consumed above are real keywords.
  if (q.status || q.sourceHint) text = text.replace(/(^|\s)bids?(?=\s|$)/gi, " ");
  q.keywords = restore(text.replace(/(^|\s)[,)](?=\s|$)/g, " ").replace(FILLER, " "));
  return q;
}
