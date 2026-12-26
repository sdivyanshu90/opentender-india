import { TASK_STATUSES, WORKFLOW_STATUSES, type BidTask, type CompanyProfile, type SavedSearch, type Workspace } from "./store";
import type { TenderSnapshot } from "./watch";

/**
 * Workspace backup restore (spec #20). The file is untrusted input: it is
 * parsed as JSON only, every field is shape-checked and copied, and nothing in
 * it is ever executed or rendered as HTML.
 */

export const MAX_BACKUP_BYTES = 5_000_000;

export interface ParsedBackup {
  bookmarks: Workspace["bookmarks"];
  savedSearches: SavedSearch[];
  profile: CompanyProfile | null;
  compliance: Workspace["compliance"];
  warning?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.length <= max ? v : null);
const strList = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length <= 200 && v.every((x) => typeof x === "string" && x.length <= 200) ? (v as string[]) : null;
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
const validKey = (key: string, max = 200) =>
  !!key && key.length <= max && !Object.prototype.hasOwnProperty.call(Object.prototype, key);

function dueDate(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value) ? value : undefined;
}

function parseTasks(value: unknown): BidTask[] | undefined {
  if (!Array.isArray(value)) return;
  const tasks: BidTask[] = [];
  const ids = new Set<string>();
  for (const raw of value) {
    if (!isObj(raw)) continue;
    const id = str(raw.id, 100);
    const title = str(raw.title, 300);
    if (!id || !title?.trim() || ids.has(id)) continue;
    ids.add(id);
    tasks.push({
      id, title, owner: str(raw.owner, 120) ?? undefined, dueDate: dueDate(raw.dueDate),
      status: TASK_STATUSES.find(status => status === raw.status) ?? "open",
      evidence: str(raw.evidence, 2000) ?? undefined,
    });
  }
  return tasks;
}

function parseSnapshot(value: unknown): TenderSnapshot | undefined {
  if (!isObj(value) || !str(value.status, 50)) return;
  return {
    title: str(value.title, 1000) ?? undefined, number: str(value.number, 200) ?? undefined,
    status: value.status as string, replacement: str(value.replacement, 200) ?? undefined,
    closing: str(value.closing, 64) ?? undefined, preBid: str(value.preBid, 64) ?? undefined,
    clarification: str(value.clarification, 64) ?? undefined,
    offline: str(value.offline, 64) ?? undefined, latest: str(value.latest, 64) ?? undefined,
    changes: num(value.changes) ?? 0, corrigenda: num(value.corrigenda) ?? 0,
  };
}

function parseBaseline(raw: unknown) {
  if (!isObj(raw)) return;
  const baseline: Record<string, string> = {};
  for (const [id, value] of Object.entries(raw)) {
    if (!validKey(id) || typeof value !== "string" || value.length > 500 || ![8, 9].includes(value.split("|").length)) return;
    baseline[id] = value;
  }
  return baseline;
}

/** Export only user workspace records. Never include API keys or other settings. */
export function workspaceBackup({ bookmarks, savedSearches, profile, compliance }: Workspace) {
  const create = (searches: SavedSearch[]) => new Blob([
    JSON.stringify({ bookmarks, savedSearches: searches, profile, compliance }),
  ], { type: "application/json" });
  let blob = create(savedSearches);
  const compact = blob.size > MAX_BACKUP_BYTES;
  // Keep the smaller histories when a broad query covers an entire release.
  if (compact) {
    const searches: SavedSearch[] = savedSearches.map(search => ({ ...search, baseline: undefined }));
    let remaining = MAX_BACKUP_BYTES - create(searches).size;
    const histories = savedSearches.flatMap(({ baseline }, index) => baseline ? [{
      index, baseline, size: new Blob([JSON.stringify({ baseline })]).size - 1, // insert a comma instead of two braces
    }] : []).sort((a, b) => a.size - b.size);
    for (const { index, baseline, size } of histories) {
      if (size > remaining) break;
      searches[index].baseline = baseline;
      remaining -= size;
    }
    blob = create(searches);
  }
  if (blob.size > MAX_BACKUP_BYTES) throw new Error("Workspace exceeds the 5 MB JSON restore limit.");
  return { blob, compact };
}

export function parseBackup(text: string): ParsedBackup {
  if (text.length > MAX_BACKUP_BYTES || new TextEncoder().encode(text).length > MAX_BACKUP_BYTES)
    throw new Error("File is too large to be a workspace backup.");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("Not a valid JSON file.");
  }
  if (!isObj(raw) || !("bookmarks" in raw || "savedSearches" in raw || "profile" in raw || "compliance" in raw))
    throw new Error("This does not look like an OpenTender workspace backup.");

  const bookmarks: ParsedBackup["bookmarks"] = {};
  if (raw.bookmarks != null) {
    if (!isObj(raw.bookmarks)) throw new Error("Backup bookmarks are malformed.");
    for (const [id, b] of Object.entries(raw.bookmarks)) {
      if (!validKey(id) || !isObj(b) || num(b.at) == null) continue;
      bookmarks[id] = {
        at: b.at as number, updatedAt: num(b.updatedAt), reviewedAt: num(b.reviewedAt),
        status: WORKFLOW_STATUSES.find(status => status === b.status) ?? "new",
        notes: str(b.notes, 5000) ?? "", owner: str(b.owner, 120) ?? undefined,
        followUp: dueDate(b.followUp), tasks: parseTasks(b.tasks), snapshot: parseSnapshot(b.snapshot),
      };
    }
  }

  const savedSearches: SavedSearch[] = [];
  if (raw.savedSearches != null) {
    if (!Array.isArray(raw.savedSearches)) throw new Error("Backup saved searches are malformed.");
    for (const s of raw.savedSearches) {
      if (!isObj(s)) continue;
      const id = str(s.id, 100);
      const name = str(s.name, 200);
      const query = str(s.query, 10000);
      if (!id || !name || query == null) continue;
      savedSearches.push({
        id, name, query, createdAt: num(s.createdAt) ?? Date.now(), reviewedAt: num(s.reviewedAt),
        baseline: parseBaseline(s.baseline), partial: s.partial === true,
      });
    }
  }

  let profile: CompanyProfile | null = null;
  if (isObj(raw.profile)) {
    const p = raw.profile;
    const lists = ["industries", "productCategories", "services", "preferredStates", "certifications", "pastProjectKeywords"] as const;
    const out: Record<string, unknown> = {};
    let ok = true;
    for (const k of lists) {
      const l = strList(p[k] ?? []);
      if (!l) ok = false;
      else out[k] = l;
    }
    if (ok)
      profile = {
        ...(out as unknown as CompanyProfile),
        msme: p.msme === true,
        startup: p.startup === true,
        minContractSize: num(p.minContractSize),
        maxContractSize: num(p.maxContractSize),
        turnover: num(p.turnover),
        yearsInBusiness: num(p.yearsInBusiness),
      };
  }
  let warning: string | undefined;
  if (raw.profile != null && (!profile || (profile.minContractSize ?? 0) > (profile.maxContractSize ?? Infinity))) {
    warning = "Skipped an invalid company profile.";
    profile = null;
  }
  const compliance: Workspace["compliance"] = {};
  if (raw.compliance != null && !isObj(raw.compliance)) throw new Error("Backup eligibility checks are malformed.");
  if (isObj(raw.compliance)) {
    for (const [id, checklist] of Object.entries(raw.compliance)) {
      if (!validKey(id) || !isObj(checklist)) continue;
      for (const [key, row] of Object.entries(checklist)) {
        if (!validKey(key, 5000) || !isObj(row) || !str(row.status, 50)) continue;
        (compliance[id] ??= {})[key] = {
          status: row.status as string, note: str(row.note, 5000) ?? undefined,
          owner: str(row.owner, 120) ?? undefined, dueDate: dueDate(row.dueDate),
          evidence: str(row.evidence, 2000) ?? undefined, updatedAt: num(row.updatedAt),
        };
      }
    }
  }
  if (!Object.keys(bookmarks).length && !savedSearches.length && !profile && !Object.keys(compliance).length) {
    if (warning) throw new Error("Backup company profile is malformed.");
    if ((isObj(raw.bookmarks) && Object.keys(raw.bookmarks).length) || (Array.isArray(raw.savedSearches) && raw.savedSearches.length) ||
      (isObj(raw.compliance) && Object.keys(raw.compliance).length)) {
      throw new Error("No valid workspace records were found in this backup.");
    }
  }
  return { bookmarks, savedSearches, profile, compliance, warning };
}

/** Merge: existing data is kept unless the backup's bookmark is newer; a profile is only adopted when none exists. */
export function mergeBackup(cur: Workspace, b: ParsedBackup): Workspace {
  const bookmarks = { ...cur.bookmarks };
  for (const [id, entry] of Object.entries(b.bookmarks)) {
    const local = bookmarks[id];
    if (!local || (local.updatedAt ?? local.at) < (entry.updatedAt ?? entry.at)) bookmarks[id] = entry;
  }
  const seen = new Map(cur.savedSearches.map((s, i) => [s.id, i]));
  const names = new Set(cur.savedSearches.map(s => JSON.stringify([s.name, s.query])));
  const savedSearches = [...cur.savedSearches];
  for (const s of b.savedSearches) {
    const index = seen.get(s.id);
    if (index != null) {
      const local = savedSearches[index];
      if (local.query === s.query && (s.reviewedAt ?? 0) > (local.reviewedAt ?? 0)) savedSearches[index] = s;
      continue;
    }
    const name = JSON.stringify([s.name, s.query]);
    if (names.has(name)) continue;
    seen.set(s.id, savedSearches.length);
    names.add(name);
    savedSearches.push(s);
  }
  const compliance = { ...cur.compliance };
  for (const [id, entries] of Object.entries(b.compliance)) {
    const merged = { ...compliance[id] };
    for (const [key, row] of Object.entries(entries)) {
      if (!merged[key] || (merged[key].updatedAt ?? 0) < (row.updatedAt ?? 0)) merged[key] = row;
    }
    compliance[id] = merged;
  }
  return { ...cur, bookmarks, savedSearches, profile: cur.profile ?? b.profile, compliance };
}
