import { createStore, getMany, set, setMany, type UseStore } from "idb-keyval";
import { useSyncExternalStore } from "react";
import type { TenderDoc } from "./types";
import { searchBaseline, tenderSnapshot, type TenderSnapshot } from "./watch";

/**
 * Browser-local workspace (spec #64). Everything stays on this device unless
 * the user explicitly exports it. No accounts, no server.
 */

export const WORKFLOW_STATUSES = ["new", "reviewing", "interested", "bid", "skip", "submitted"] as const;
export type WorkflowStatus = (typeof WORKFLOW_STATUSES)[number];
export const TASK_STATUSES = ["open", "in progress", "done", "reviewed"] as const;

export interface BidTask {
  id: string;
  title: string;
  owner?: string;
  dueDate?: string;
  evidence?: string;
  status: (typeof TASK_STATUSES)[number];
}

export interface Bookmark {
  at: number;
  status: WorkflowStatus;
  notes: string;
  owner?: string;
  followUp?: string;
  tasks?: BidTask[];
  reviewedAt?: number;
  updatedAt?: number;
  snapshot?: TenderSnapshot;
}

export interface SavedSearch {
  id: string;
  name: string;
  query: string;
  createdAt: number;
  reviewedAt?: number;
  baseline?: Record<string, string>;
  partial?: boolean;
}

export interface CompanyProfile {
  industries: string[];
  productCategories: string[];
  services: string[];
  preferredStates: string[];
  minContractSize?: number;
  maxContractSize?: number;
  turnover?: number;
  yearsInBusiness?: number;
  certifications: string[];
  msme: boolean;
  startup: boolean;
  pastProjectKeywords: string[];
}

export interface Workspace {
  bookmarks: Record<string, Bookmark>;
  savedSearches: SavedSearch[];
  profile: CompanyProfile | null;
  prefs: {
    view: "table" | "cards";
    mobileView?: "table" | "cards";
    aiMode: "local" | "public" | "personal"; // privacy modes (spec #34)
    apiKey?: string; // user's OWN OpenRouter key (BYOK) — never leaves this browser
    model?: string;
    onboarded: boolean;
  };
  compliance: Record<string, Record<string, {
    status: string;
    note?: string;
    owner?: string;
    dueDate?: string;
    evidence?: string;
    updatedAt?: number;
  }>>;
}

const KEY = "opentender-workspace-v1";
const SEARCHES_KEY = "opentender-saved-searches-v1";
const PROFILE_KEY = "opentender-profile-v1";
const ACCESS_KEY = "opentender-access-v1";
const MODE_KEY = "opentender-privacy-v1";
const DISPLAY_KEY = "opentender-display-v1";
// Keep idb-keyval's original database and object store for existing workspaces.
const db = createStore("keyval-store", "keyval");
const workspaceStore: UseStore = (mode, action) => db(mode, store => {
  const result = action(store);
  // All puts are queued synchronously. Commit before the next browser task
  // so immediate navigation cannot interrupt the default auto-commit.
  if (mode === "readwrite") store.transaction.commit?.();
  return result;
});

export const emptyWorkspace = (): Workspace => ({
  bookmarks: {},
  savedSearches: [],
  profile: null,
  prefs: {
    view: "table",
    aiMode: "local",
    onboarded: false,
  },
  compliance: {},
});

let state: Workspace = emptyWorkspace();
let channel: BroadcastChannel | undefined;
let loaded = false;
let storageError = false;
let readFailed = false;
let writing = 0;
let refreshPending = false;
const failedKeys = new Set<string>();
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

async function readWorkspace(migrate = false): Promise<Workspace> {
  const [stored, searches, profile, access, privacy, display] = await getMany<Partial<Workspace>>(
    [KEY, SEARCHES_KEY, PROFILE_KEY, ACCESS_KEY, MODE_KEY, DISPLAY_KEY], workspaceStore,
  );
  const defaults = emptyWorkspace();
  const ws = {
    ...defaults, ...stored,
    savedSearches: searches?.savedSearches ?? stored?.savedSearches ?? [],
    profile: profile ? profile.profile ?? null : stored?.profile ?? null,
    prefs: { ...defaults.prefs, ...stored?.prefs, ...display?.prefs, ...access?.prefs, ...privacy?.prefs },
  };
  // Split legacy workspaces atomically, removing the old copy of the key.
  if (migrate && stored && ("prefs" in stored || "savedSearches" in stored || "profile" in stored)) {
    try {
      await setMany(changedRows(ws), workspaceStore);
    } catch {
      // Preserve the readable data for backup without risking a partial migration.
      readFailed = storageError = true;
    }
  }
  return ws;
}

async function refreshWorkspace() {
  if (storageError) return;
  if (writing) {
    refreshPending = true;
    return;
  }
  refreshPending = false;
  const before = state;
  try {
    const fresh = await readWorkspace();
    if (state !== before) return;
    state = fresh;
    emit();
  } catch {
    // Keep the current local edits if a background refresh fails.
  }
}

export async function initWorkspace(): Promise<void> {
  if (loaded) return;
  try {
    state = await readWorkspace(true);
  } catch {
    // A failed read must never overwrite a previously persisted workspace.
    readFailed = true;
    storageError = true;
    state = emptyWorkspace();
  }
  if (typeof window !== "undefined" && !readFailed) {
    try {
      // Only signal a refresh. Private data always stays in IndexedDB.
      channel = new BroadcastChannel(KEY);
      channel.onmessage = refreshWorkspace;
    } catch {
      window.addEventListener("focus", refreshWorkspace);
    }
  }
  loaded = true;
  emit();
}

// Isolate preferences and credentials from other edits. A stale tab saving
// a bid must not restore a key, profile or privacy choice removed elsewhere.
// Search history can be large, so only write it when the searches change.
function changedRows(next: Workspace, previous?: Workspace) {
  const { savedSearches, profile, prefs, bookmarks, compliance } = next;
  const { apiKey, aiMode, ...display } = prefs;
  const changes: [string, unknown][] = [];
  if (bookmarks !== previous?.bookmarks || compliance !== previous?.compliance) {
    changes.push([KEY, { bookmarks, compliance }]);
  }
  if (savedSearches !== previous?.savedSearches) changes.push([SEARCHES_KEY, { savedSearches }]);
  if (profile !== previous?.profile) changes.push([PROFILE_KEY, { profile }]);
  if (!previous || apiKey !== previous.prefs.apiKey) changes.push([ACCESS_KEY, { prefs: { apiKey } }]);
  if (aiMode !== previous?.prefs.aiMode) changes.push([MODE_KEY, { prefs: { aiMode } }]);
  if (display.view !== previous?.prefs.view || display.mobileView !== previous?.prefs.mobileView ||
    display.model !== previous?.prefs.model || display.onboarded !== previous?.prefs.onboarded) {
    changes.push([DISPLAY_KEY, { prefs: display }]);
  }
  return changes;
}

async function persist(changes: [string, unknown][]) {
  writing++;
  try {
    if (changes.length === 1) await set(changes[0][0], changes[0][1], workspaceStore);
    else await setMany(changes, workspaceStore);
    for (const [key] of changes) failedKeys.delete(key);
    channel?.postMessage(null);
  } catch {
    for (const [key] of changes) failedKeys.add(key);
  }
  writing--;
  if (storageError !== !!failedKeys.size) {
    storageError = !!failedKeys.size;
    emit();
  }
  if (!writing && refreshPending) void refreshWorkspace();
}

export function updateWorkspace(mutate: (ws: Workspace) => Workspace): void {
  const next = mutate(state);
  if (state === next) return;
  // Compare to the immediately preceding edit, even before its write completes.
  const changes = changedRows(next, state);
  state = next;
  if (!readFailed && changes.length) void persist(changes);
  emit();
}

export function getWorkspace(): Workspace {
  return state;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useWorkspace(): Workspace {
  return useSyncExternalStore(subscribe, getWorkspace, getWorkspace);
}

export function useWorkspaceStorageError(): boolean {
  return useSyncExternalStore(subscribe, () => storageError, () => false);
}

export function workspaceId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `s-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function savedKey(bookmarks: Workspace["bookmarks"], doc: TenderDoc) {
  return [doc.id, ...(doc.previous_ids ?? [])].find(id => Object.prototype.hasOwnProperty.call(bookmarks, id));
}

export function isBookmarked(bookmarks: Workspace["bookmarks"], doc: TenderDoc): boolean {
  return savedKey(bookmarks, doc) !== undefined;
}

export function toggleBookmark(doc: TenderDoc) {
  updateWorkspace(cur => {
    const bookmarks = { ...cur.bookmarks };
    const key = savedKey(bookmarks, doc);
    if (key) delete bookmarks[key];
    else bookmarks[doc.id] = { at: Date.now(), status: "new", notes: "", snapshot: tenderSnapshot(doc) };
    return { ...cur, bookmarks };
  });
}

export function updateBookmark(id: string, patch: Partial<Bookmark>) {
  updateWorkspace(cur => {
    if (!cur.bookmarks[id]) return cur;
    const next = { ...cur.bookmarks[id], ...patch, updatedAt: Date.now() };
    return { ...cur, bookmarks: { ...cur.bookmarks, [id]: next } };
  });
}

/** Saves the current Discover URL params (query + filters + sort) under a name. */
export function addSavedSearch(name: string, query: string, results?: TenderDoc[], partial = false): void {
  const trimmed = name.trim().slice(0, 200) || "Untitled search";
  if (state.savedSearches.some(s => s.name === trimmed && s.query === query)) return;
  const search: SavedSearch = {
    id: workspaceId(), name: trimmed, query, createdAt: Date.now(),
    baseline: results && searchBaseline(results), partial,
  };
  updateWorkspace((cur) => ({
    ...cur,
    savedSearches: [...cur.savedSearches, search],
  }));
}
