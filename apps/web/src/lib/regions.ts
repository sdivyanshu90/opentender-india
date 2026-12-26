import directory from "./india.json";
import { stateKey } from "./nlq";
import { effectiveStatus } from "./tenderDecision";
import { NEW_WINDOW_MS } from "./format";
import type { SourceHealth, TenderDoc } from "./types";

export interface Region {
  name: string;
  source: string | null;
  url: string;
  alternate?: string;
}

// An official portal is a manual fallback even if it cannot be indexed.
// A city, buyer or CPPP notice tagged with a state never establishes a state feed.
export const regions: Region[] = Object.entries(directory).map(([name, info]) => ({ name, ...info }));
const byName = new Map(regions.map(region => [stateKey(region.name), region]));

export function findRegion(state?: string | null) {
  return state ? byName.get(stateKey(state)) : undefined;
}

export function hasRecentImport(health?: SourceHealth, now = Date.now()) {
  if (!health?.last_success || health.status !== "ACTIVE" || health.discovered_last_run === 0) return false;
  const age = now - Date.parse(health.last_success);
  return age >= 0 && age <= NEW_WINDOW_MS;
}

export function regionCoverage(docs: TenderDoc[], now = Date.now()) {
  const rows = regions.map(region => ({ ...region, total: 0, active: 0, inferred: 0, direct: 0 }));
  const mapped = new Map(rows.map(row => [stateKey(row.name), row]));
  const cache = new Map<string, typeof rows[number] | undefined>();
  let unassigned = 0;
  for (const doc of docs) {
    const name = doc.state ?? "";
    if (!cache.has(name)) cache.set(name, mapped.get(stateKey(name)));
    const region = cache.get(name);
    if (region) region.total++;
    if (effectiveStatus(doc, now) !== "active") continue;
    if (!region) { unassigned++; continue; }
    region.active++;
    if (doc.state_inferred) region.inferred++;
    if (doc.source === region.source) region.direct++;
  }
  return { rows, unassigned, represented: rows.filter(row => row.active > 0).length };
}
