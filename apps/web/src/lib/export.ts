/** Local .ics generation (spec #65) and safe CSV export (spec #66). */
import { effectiveStatus, isFixed, safeHref } from "./tenderDecision";
import type { TenderDoc } from "./types";

function icsEscape(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n?|\n/g, "\\n");
}

/** Calendar lines are limited to 75 UTF-8 bytes, including the continuation space. */
function foldLine(line: string): string {
  let folded = "";
  let length = 0;
  for (const char of line) {
    const point = char.codePointAt(0)!;
    const bytes = point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
    if (length + bytes > 75) {
      folded += "\r\n ";
      length = 1;
    }
    folded += char;
    length += bytes;
  }
  return folded;
}

function toIcsStamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

export function buildIcs(events: { uid: string; title: string; start: Date; url?: string; remind?: boolean }[]): Blob {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//OpenTender India//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];
  for (const ev of events) {
    if (!Number.isFinite(ev.start.getTime())) continue;
    const href = safeHref(ev.url);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${icsEscape(ev.uid)}@opentender`,
      `DTSTAMP:${toIcsStamp(new Date())}`,
      `DTSTART:${toIcsStamp(ev.start)}`,
      `SUMMARY:${icsEscape(ev.title)}`,
      ...(href ? [`URL:${href}`] : []),
      ...(ev.remind ? ["BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-P1D",
        `DESCRIPTION:${icsEscape(ev.title)}`, "END:VALARM"] : []),
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return new Blob([lines.map(foldLine).join("\r\n") + "\r\n"], { type: "text/calendar;charset=utf-8" });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** CSV with formula-injection protection (=, +, -, @ prefixes neutralized). */
export function buildCsv(rows: Record<string, unknown>[], columns: string[]): Blob {
  const esc = (v: unknown): string => {
    let s = v == null ? "" : String(v);
    if (typeof v !== "number" && /^(?:[\t\r\n]|[\s\u0000-\u001f]*[=+\-@])/.test(s)) s = `'${s}`;
    if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const head = columns.map(esc).join(",");
  const body = rows.map((r) => columns.map((c) => esc(r[c])).join(",")).join("\r\n");
  return new Blob(["\uFEFF" + head + "\r\n" + body], { type: "text/csv;charset=utf-8" });
}

export const TENDER_EXPORT_COLUMNS = [
  "id",
  "tender_number",
  "title",
  "authority",
  "state",
  "category",
  "type",
  "value",
  "emd",
  "fee",
  "published_at",
  "closing_at",
  "status",
  "source",
  "corrigenda_count",
  "url",
  "ref",
  "aliases",
  "state_inferred",
  "district",
  "emd_status",
  "fee_status",
  "clarification_end",
  "pre_bid_meeting_at",
  "offline_at",
  "change_count",
  "latest_change_at",
  "replaced_by",
  "buyer_url",
  "buyer_source",
  "buyer_title",
  "mirror_source",
  "buyer_published_at",
  "buyer_observed_at",
  "submission_url",
  "last_seen_at",
  "replaces",
  "quantity",
  "turnover_requirement",
  "experience_requirement",
  "performance_security_pct",
  "bid_start_at",
] as const;

type ExportableTender = Partial<Pick<TenderDoc, (typeof TENDER_EXPORT_COLUMNS)[number]>>;

/** Flat export rows; undisclosed values stay empty (null), never 0. */
export function tenderExportRows(docs: ExportableTender[]): Record<string, unknown>[] {
  const now = Date.now();
  return docs.map(d => {
    const row: Record<string, unknown> = Object.fromEntries(TENDER_EXPORT_COLUMNS.map(c => [c, d[c] ?? null]));
    if (d.status) row.status = effectiveStatus({
      status: d.status, closing_at: d.closing_at ?? null, offline_at: d.offline_at, replaced_by: d.replaced_by,
    }, now);
    if (!isFixed(d.emd, d.emd_status)) row.emd = null;
    if (!isFixed(d.fee, d.fee_status)) row.fee = null;
    row.url = safeHref(d.url) ?? null;
    row.buyer_url = safeHref(d.buyer_url) ?? null;
    row.submission_url = row.status === "active" ? safeHref(d.submission_url) ?? null : null;
    return row;
  });
}

export function buildTendersCsv(docs: ExportableTender[]): Blob {
  return buildCsv(tenderExportRows(docs), [...TENDER_EXPORT_COLUMNS]);
}

export function buildTendersJson(docs: ExportableTender[]): Blob {
  return new Blob([JSON.stringify(tenderExportRows(docs), null, 1)], { type: "application/json" });
}
