import { istDateKey } from "./format";
import type { Bookmark, SavedSearch } from "./store";
import { dateLabel, effectiveStatus } from "./tenderDecision";
import type { TenderDoc } from "./types";

/** A saved notice keeps its last reviewed values even when it leaves the public index. */
export interface TenderSnapshot {
  title?: string;
  number?: string;
  status: string;
  closing?: string;
  preBid?: string;
  clarification?: string;
  offline?: string;
  replacement?: string;
  changes: number;
  corrigenda: number;
  latest?: string;
}

export function tenderSnapshot(doc: TenderDoc, now = Date.now()): TenderSnapshot {
  return {
    title: doc.title?.slice(0, 1000) || undefined,
    number: (doc.tender_number || doc.ref)?.slice(0, 200),
    status: effectiveStatus(doc, now),
    closing: doc.closing_at || undefined,
    preBid: doc.pre_bid_meeting_at || undefined,
    clarification: doc.clarification_end || undefined,
    offline: doc.offline_at || undefined,
    replacement: doc.replaced_by || undefined,
    changes: doc.change_count ?? 0,
    corrigenda: doc.corrigenda_count ?? 0,
    latest: doc.latest_change_at,
  };
}

function stamp(date?: string): string {
  if (!date) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  const ms = Date.parse(date);
  return Number.isFinite(ms) ? ms.toString(36) : "";
}

function describeChange(before: TenderSnapshot, after: TenderSnapshot): string[] {
  const changes: string[] = [];
  if (before.status !== after.status) changes.push(`Status changed from ${before.status} to ${after.status}`);
  if (after.replacement && before.replacement !== after.replacement) changes.push(`Replaced by ${after.replacement}`);
  if (before.replacement && !after.replacement) changes.push("Replacement link removed");
  const dates = [
    ["closing", "Bid deadline"], ["preBid", "Pre-bid meeting"],
    ["offline", "Offline submission"], ["clarification", "Clarification deadline"],
  ] as const;
  for (const [key, label] of dates) {
    if (stamp(before[key]) === stamp(after[key])) continue;
    changes.push(`${label} changed from ${dateLabel(before[key])} to ${dateLabel(after[key])}`);
  }
  if (after.corrigenda > before.corrigenda) changes.push("New corrigendum");
  if (!changes.length && (after.changes > before.changes || stamp(after.latest) !== stamp(before.latest))) {
    changes.push("Tender details updated");
  }
  return changes;
}

export function bookmarkChanges(bookmark: Bookmark, current: TenderSnapshot): string[] {
  if (bookmark.snapshot) return describeChange(bookmark.snapshot, current);
  // Older backups don't have a previous snapshot. Only report changes we can establish.
  if (current.replacement) return [`Replaced by ${current.replacement}`];
  if (current.status === "cancelled" || current.status === "retendered") return [`Tender ${current.status}`];
  return Date.parse(current.latest ?? "") > (bookmark.reviewedAt ?? bookmark.at) ? ["Tender details updated"] : [];
}

/** Suppress stale reminders, retaining tasks and evidence for review. */
export function followUpState(bookmark: Bookmark, current: TenderSnapshot | undefined, now = Date.now()) {
  if (!current || current.status !== "active" || current.replacement || bookmark.status === "skip") return null;
  const due = [bookmark.followUp, ...(bookmark.tasks ?? [])
    .filter(task => task.status !== "done" && task.status !== "reviewed").map(task => task.dueDate)]
    .filter((date): date is string => !!date).sort()[0];
  if (!due) return null;
  const today = istDateKey(now)!;
  return { due, label: due < today ? "Overdue" : due === today ? "Due today" : "Next follow-up", urgent: due <= today };
}

// Search snapshots omit titles and use compact timestamps. They let us find a
// cancelled or rescheduled tender even after an active/deadline filter excludes it.
function version(s: TenderSnapshot): string {
  return [s.status, stamp(s.closing), stamp(s.preBid), stamp(s.offline), s.changes,
    s.corrigenda, stamp(s.latest), s.replacement, stamp(s.clarification)].join("|");
}

function decodeVersion(key: string): TenderSnapshot {
  const [status, closing, preBid, offline, changes, corrigenda, latest, replacement, clarification] = key.split("|");
  const date = (value: string) => {
    if (!value) return;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const time = new Date(parseInt(value, 36));
    return Number.isFinite(time.getTime()) ? time.toISOString() : undefined;
  };
  return { status, closing: date(closing), preBid: date(preBid), offline: date(offline), clarification: date(clarification),
    changes: Number(changes), corrigenda: Number(corrigenda), latest: date(latest), replacement: replacement || undefined };
}

export function searchBaseline(docs: TenderDoc[], now = Date.now()): Record<string, string> {
  const baseline: Record<string, string> = Object.create(null);
  for (const doc of docs) baseline[doc.id] = version(tenderSnapshot(doc, now));
  return baseline;
}

export interface SearchUpdate {
  doc: TenderDoc;
  kind: "new" | "updated";
  details: string[];
}

export function searchUpdates(
  search: SavedSearch, matches: TenderDoc[], byId: Map<string, TenderDoc>, now = Date.now(),
): SearchUpdate[] {
  const since = search.reviewedAt ?? search.createdAt;
  const baseline = search.baseline;
  const updates: SearchUpdate[] = [];
  const seen = new Set<string>();
  const check = (doc: TenderDoc, matched: boolean) => {
    if (seen.has(doc.id)) return;
    seen.add(doc.id);
    const key = baseline && [doc.id, ...(doc.previous_ids ?? [])].find(id => Object.prototype.hasOwnProperty.call(baseline, id));
    if (key && baseline) {
      const current = tenderSnapshot(doc, now);
      if (baseline[key] === version(current)) return;
      const details = describeChange(decodeVersion(baseline[key]), current);
      if (details.length) updates.push({ doc, kind: "updated", details });
    } else if (matched) {
      if ((baseline && !search.partial) || Date.parse(doc.first_seen_at) > since) {
        updates.push({ doc, kind: "new", details: [] });
      } else if (Date.parse(doc.latest_change_at ?? "") > since) {
        updates.push({ doc, kind: "updated", details: ["Tender details updated"] });
      }
    }
  };
  for (const doc of matches) check(doc, true);
  if (baseline) {
    for (const id of Object.keys(baseline)) {
      if (seen.has(id)) continue;
      const doc = byId.get(id);
      if (doc) check(doc, false);
    }
  }
  return updates;
}
