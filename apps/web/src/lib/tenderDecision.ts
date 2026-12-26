import { formatDate, formatDateTime, formatINR, formatINRCompact, istDateKey, parseISO } from "./format";
import type { EligibilityRequirement, TenderDoc } from "./types";

type StatusFields = Pick<TenderDoc, "status" | "closing_at" | "offline_at" | "replaced_by">;
export function effectiveStatus(doc: StatusFields, now = Date.now()): string {
  if (doc.status === "active" && doc.replaced_by?.trim()) return "replaced";
  const end = doc.closing_at || doc.offline_at;
  if (end?.length === 10 && (doc.status === "active" || doc.status === "unknown")) {
    const today = istDateKey(now);
    if (!today || !scheduleDate(end)) return "unknown";
    // A published day alone cannot establish whether the cutoff has passed today.
    return end < today ? "closed" : end === today ? "unknown" : doc.status;
  }
  if (doc.status !== "active") return doc.status || "unknown";
  return end && Date.parse(end) <= now ? "closed" : "active";
}

export function isFixed(value: number | null | undefined, status: TenderDoc["emd_status"]): value is number {
  return (status == null || status === "fixed") && value != null && Number.isFinite(value);
}

function amountLabel(value: number | null | undefined, status: TenderDoc["emd_status"]) {
  if (status === "exempt") return "Exempt";
  if (status === "conditional") return "Conditional";
  return isFixed(value, status) ? formatINRCompact(value) : "Unknown";
}

export function emdLabel(doc: TenderDoc) {
  return amountLabel(doc.emd, doc.emd_status);
}

export function feeLabel(doc: TenderDoc) {
  return amountLabel(doc.fee, doc.fee_status);
}

export function safeHref(raw: string | null | undefined): string | undefined {
  if (!raw) return;
  try {
    const url = new URL(raw);
    if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password) return url.href;
  } catch {
    // Preserve the source text even if no usable link was captured.
  }
}

export function gemNumber(doc: TenderDoc) {
  return [doc.tender_number, doc.ref, ...(doc.aliases ?? [])].find(id => id && /^GEM\/\d{4}\/[BR]\/\d+$/i.test(id));
}

export function submissionUrl(doc: TenderDoc, now = Date.now()) {
  if (effectiveStatus(doc, now) !== "active") return;
  const url = safeHref(doc.submission_url);
  // GeM direct bid links serve PDFs. The bid list is where the bidder can
  // look up the official number and continue on the submission platform.
  if (url && !/^https?:\/\/bidplus\.gem\.gov\.in\/show(?:bid|(?:direct)?ra)document/i.test(url)) return url;
  if (url || doc.source === "gem_bids" || gemNumber(doc)) return "https://bidplus.gem.gov.in/all-bids";
}

export function eligibilityRequirements(doc: TenderDoc) {
  const criteria: EligibilityRequirement[] = [];
  if (doc.prequalification_text) criteria.push({ requirement: "Prequalification", value: doc.prequalification_text });
  if (doc.turnover_requirement) criteria.push({ requirement: "Turnover", value: doc.turnover_requirement });
  if (doc.experience_requirement) criteria.push({ requirement: "Experience", value: doc.experience_requirement });
  if (doc.performance_security_pct != null) criteria.push({ requirement: "Performance security", value: `${doc.performance_security_pct}%` });
  const extracted = doc.ai?.eligibility?.requirements ?? [];
  const seen = new Set<string>();
  return [...criteria, ...extracted].flatMap((r, i) => {
    const identity = [r.requirement, r.operator, r.value, r.period, r.source_page, r.source_clause];
    const signature = JSON.stringify([...identity, r.mandatory]);
    if (seen.has(signature)) return [];
    seen.add(signature);
    // Keep existing checklist keys for the first observation. If another row
    // contradicts the mandatory flag it needs independent review.
    const original = JSON.stringify(identity);
    const key = seen.has(original) ? signature : original;
    seen.add(original);
    return [{ ...r, key, source: i < criteria.length ? "Portal record" : "AI extraction" }];
  });
}

// JS normalizes impossible dates such as February 31 to another month. A
// timestamp without an offset would also use the viewer's device timezone.
function scheduleDate(value: string | null | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}(?:$|T)/i.test(value)) return null;
  const day = value.slice(0, 10);
  if (parseISO(day)?.toISOString().slice(0, 10) !== day) return null;
  return parseISO(value);
}

const hasOffset = (value: string) => /(?:Z|[+-]\d\d:?\d\d)$/i.test(value);
const clockWithSeconds = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true,
});

export function dateLabel(value: string | null | undefined) {
  const date = scheduleDate(value);
  if (!value || !date) return "Unknown";
  if (value.length === 10) return formatDate(value);
  if (!hasOffset(value)) return `${formatDate(value.slice(0, 10))}, ${value.slice(11)} (time zone unknown)`;
  if (date.getUTCSeconds()) return `${formatDate(value)}, ${clockWithSeconds.format(date)} IST`;
  return `${formatDateTime(value)} IST`;
}

export function bidDateLabel(value: string | null | undefined) {
  const date = dateLabel(value);
  return value?.length === 10 && date !== "Unknown" ? `${date} · Time not listed` : date;
}

/** A publication or opening is informational. Only future bidder actions belong in a calendar. */
export function bidActions(doc: TenderDoc) {
  return [
    { key: "clarification", label: "Clarification deadline", at: doc.clarification_end },
    { key: "prebid", label: "Pre-bid meeting", at: doc.pre_bid_meeting_at },
    { key: "closing", label: doc.offline_at ? "Online submission" : "Bid closing", at: doc.closing_at },
    { key: "offline", label: "Offline submission", at: doc.offline_at },
  ].flatMap(({ key, label, at }) => {
    const start = scheduleDate(at);
    return at && start ? [{ key, label, at, start }] : [];
  }).sort((a, b) => a.start.getTime() - b.start.getTime());
}

export function calendarEvents(doc: TenderDoc, remind = false, now = Date.now()) {
  if (effectiveStatus(doc, now) !== "active") return [];
  const url = submissionUrl(doc, now) ?? safeHref(doc.buyer_url) ?? safeHref(doc.url);
  const title = (doc.title || doc.tender_number || doc.id).replace(/[\r\n]+/g, " ");
  const uid = doc.id.replace(/[\r\n]/g, "");
  const actions = bidActions(doc)
    // Never fabricate a midnight trigger when only a day was published.
    .filter(event => event.start.getTime() > now && hasOffset(event.at));
  const closing = actions.find(action => action.key === "closing");
  const offline = actions.find(action => action.key === "offline");
  if (closing && offline && closing.start.getTime() === offline.start.getTime()) {
    closing.label = "Online and offline submission";
    actions.splice(actions.indexOf(offline), 1);
  }
  return actions
    .map(({ key, label, start }) => ({
      uid: `${uid}-${key}`,
      title: `${label}: ${title}`,
      start,
      url,
      remind: remind && start.getTime() - now > 86_400_000,
    }));
}

type Change = NonNullable<TenderDoc["changes"]>[number];

const fields: Record<string, string> = {
  emd: "EMD",
  fee: "Tender fee",
  gem_number: "GeM bid",
  tender_number: "Tender ID",
  performance_security_pct: "Performance security",
  published_at: "Buyer publication",
  online_at: "Online submission",
  offline_at: "Offline submission",
  opening_at: "Bid opening",
  pre_bid_meeting_at: "Pre-bid meeting",
  "dates.bid_submission_end": "Bid closing",
  "dates.bid_submission_start": "Bid submission opens",
  "dates.bid_opening_at": "Bid opening",
  "dates.pre_bid_meeting_at": "Pre-bid meeting",
  "dates.clarification_end": "Clarification deadline",
  "financial.estimated_value": "Estimated value",
  "financial.emd_amount": "EMD",
  "financial.tender_fee": "Tender fee",
  "corrigenda.count": "Published amendment count",
};

export function fieldLabel(field: string) {
  return Object.prototype.hasOwnProperty.call(fields, field)
    ? fields[field] : field.split(".").pop()!.replace(/_/g, " ").replace(/^./, ch => ch.toUpperCase());
}

function changeValue(field: string, value: unknown) {
  if (value == null || value === "") return "Unknown";
  if (typeof value === "string" && (field.startsWith("dates.") || /deadline|_at$/i.test(field)) && parseISO(value)) return dateLabel(value);
  if (typeof value === "number" && field.startsWith("financial.") && !field.endsWith("_pct")) return formatINR(value);
  return String(value);
}

export function changeText(change: Change) {
  const { field, old, new: next, summary } = change;
  if (old === undefined && next === undefined) return summary || fieldLabel(field);
  return `${fieldLabel(field)} · ${changeValue(field, old)} → ${changeValue(field, next)}`;
}

/** Keep simultaneous changes to different fields, removing only replays of a single observation. */
export function observedChanges(doc: TenderDoc) {
  const unique = new Map<string, Change>();
  for (const change of doc.changes ?? []) {
    const { field, detected_at, old, new: next, summary } = change;
    const identity = [field, parseISO(detected_at)?.getTime() ?? detected_at, old, next];
    if (old === undefined && next === undefined) identity.push(summary);
    unique.set(JSON.stringify(identity), change);
  }
  return [...unique.values()].sort((a, b) => Date.parse(b.detected_at) - Date.parse(a.detected_at));
}

/** Several fields can change in one observation, which counts as a single update. */
export function changeEvents(doc: TenderDoc) {
  const groups = new Map<string, Change[]>();
  for (const change of observedChanges(doc)) {
    const key = parseISO(change.detected_at)?.toISOString() ?? change.detected_at;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(change);
  }
  return [...groups].map(([at, entries]) => ({ at, entries }));
}

/** A shared reference can cover multiple lots. Link directly only on an unambiguous identifier. */
export function relatedTenderUrl(number: string, docs: TenderDoc[], excludeId: string) {
  const search = `/discover?q=${encodeURIComponent(number)}`;
  let match: TenderDoc | undefined;
  for (const candidate of docs) {
    if (candidate.id === excludeId) continue;
    if (candidate.tender_number === number || candidate.ref === number || candidate.aliases?.includes(number)) {
      if (match) return search;
      match = candidate;
    }
  }
  return match ? `/tender/${encodeURIComponent(match.id)}` : search;
}
