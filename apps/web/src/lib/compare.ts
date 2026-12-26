import { useEffect, useMemo, useSyncExternalStore } from "react";

/** Ephemeral cross-page compare-selection state (max 5 tenders, spec #29). */

export const MAX_COMPARE = 5;

const KEY = "opentender-compare";

function readSelection(): string[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? [...new Set(saved.filter((id): id is string => typeof id === "string" && !!id.trim()))].slice(0, MAX_COMPARE) : [];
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
    : [...ids, id].slice(0, MAX_COMPARE);
  emit();
}

export function clearCompare(): void {
  ids = [];
  emit();
}

export function getCompareIds(): string[] {
  return ids;
}

export function useCompareIds(byId?: ReadonlyMap<string, { id: string }>): string[] {
  const selected = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => ids,
    () => ids,
  );
  // A provisional ID and its replacement can both survive in a tab. Keep
  // unknown IDs while history loads so cancelled records remain selectable.
  const resolved = useMemo(() => {
    if (!byId || !selected.some(id => byId.has(id) && byId.get(id)!.id !== id)) return selected;
    return [...new Set(selected.map(id => byId.get(id)?.id ?? id))];
  }, [selected, byId]);
  useEffect(() => {
    if (ids === selected && resolved !== selected) {
      ids = resolved;
      emit();
    }
  }, [selected, resolved]);
  return resolved;
}
