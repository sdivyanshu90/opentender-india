import { describe, expect, it } from "vitest";
import { findRegion, regionCoverage, regions } from "./regions";
import type { TenderDoc } from "./types";

describe("national coverage", () => {
  it("keeps all regions including ones without a direct feed", () => {
    expect(regions.length).toBe(36);
    expect(new Set(regions.map(r => r.name)).size).toBe(36);
    expect(findRegion("J&K")?.source).toBe("gepnic_jammu_kashmir");
    expect(findRegion("Orissa")?.name).toBe("Odisha");
    expect(findRegion("Gujarat")?.source).toBeNull();
    expect(findRegion("no state")).toBeUndefined();
    for (const region of regions) expect(new URL(region.url).protocol).toBe("https:");
  });

  it("keeps indirect, inferred and unassigned coverage separate", () => {
    const now = Date.parse("2026-03-10T09:00:00+05:30");
    const kerala = { source: "gepnic_kerala", state: "Kerala", status: "active" } as TenderDoc;
    const { rows, represented, unassigned } = regionCoverage([
      kerala, { ...kerala, source: "cppp_epublish", state_inferred: true },
      { ...kerala, closing_at: "2026-03-10T03:30Z" }, { ...kerala, status: "cancelled" },
      { ...kerala, source: "sample_municipal", state: "Gujarat" },
      { ...kerala, state: null }, { ...kerala, state: "Multiple states" },
    ], now);
    expect(represented).toBe(2);
    expect(unassigned).toBe(2);
    expect(rows.find(r => r.name === "Kerala")).toMatchObject({ total: 4, active: 2, inferred: 1, direct: 1 });
    expect(rows.find(r => r.name === "Gujarat")).toMatchObject({ active: 1, direct: 0 });
  });
});
