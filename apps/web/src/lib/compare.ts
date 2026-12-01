import { useSyncExternalStore } from "react";

/** Ephemeral cross-page compare-selection state (max 5 tenders, spec #29). */

const MAX_COMPARE = 5;

const KEY = "opentender-compare";

function readSelection(): string[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? [...new Set(saved.filter((id): id is string => typeof id === "string"))].slice(0, MAX_COMPARE) : [];
  } catch {
    return [];
  }
}

let ids = readSelection();
const listeners = new Set<() => void>();

function emit() {
  try { sessionStorage.setItem(KEY, JSON.stringify(ids)); } catch { /* restricted browser storage */ }
  for (const fn of listeners) fn();
}

export function toggleCompare(id: string): void {
  ids = ids.includes(id)
    ? ids.filter((x) => x !== id)
    : [...ids, id].slice(-MAX_COMPARE);
  emit();
}

export function clearCompare(): void {
  ids = [];
  emit();
}

export function getCompareIds(): string[] {
  return ids;
}

export function useCompareIds(): string[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => ids,
    () => ids,
  );
}
