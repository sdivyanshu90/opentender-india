import { describe, expect, it } from "vitest";
import { compileStructure, filtersFromSearchParams, filtersToSearchParams, sortDocs, valueVerdict } from "./filters";
import { daysRemaining, istDateKey, relativeDeadline } from "./format";
import type { TenderDoc } from "./types";

const now = new Date("2026-12-31T18:00Z"); // 23:30 in Kolkata
const lastMinute = "2026-12-31T23:59+05:30";
const tomorrow = "2026-12-31T18:30Z";

function tender(patch: Partial<TenderDoc> = {}): TenderDoc {
  return {
    id: "a", title: "School repairs", authority: "District Office", state: "J&K", category: "Civil works",
    type: null, value: null, emd: null, published_at: null, closing_at: lastMinute, status: "active",
    source: "cppp_epublish", ref: null, tender_number: null, url: "", first_seen_at: "2026-12-30T00:00Z",
    corrigenda_count: 0, ...patch,
  };
}

describe("structured tender filters", () => {
  it("keeps discovery scopes through sharing and limits results to that scope", () => {
    const shared = filtersToSearchParams({ keywords: "school", scope: "changed", closingWithinDays: 0 });
    const f = filtersFromSearchParams(shared);
    expect(f).toEqual({ keywords: "school", scope: "changed", closingWithinDays: 0 });
    const changed = compileStructure(f, now);
    expect(changed(tender())).toBe(false);
    expect(changed(tender({ corrigenda_count: 1 }))).toBe(true);
    expect(changed(tender({ change_count: 3 }))).toBe(true);
    const recent = compileStructure({ ...f, scope: "new" }, now);
    expect(recent(tender())).toBe(true);
    expect(recent(tender({ first_seen_at: "2026-12-29T17:59Z" }))).toBe(false);
  });

  it("ignores invalid numeric bounds, partial deadlines and unknown sort or scope values", () => {
    const sp = new URLSearchParams("min=-1&max=NaN&within=2days&sort=invalid&scope=invalid&from=2026-02-29&to=bad&field=unknown");
    expect(filtersFromSearchParams(sp)).toEqual({ keywords: "" });
  });

  it("recognises alias states, trimmed categories and comma-separated exclusions", () => {
    const matches = compileStructure({
      keywords: "", state: "Jammu and Kashmir", category: " CIVIL ", exclude: "rental, , OFFICE furniture",
    });
    expect(matches(tender())).toBe(true);
    expect(matches(tender({ title: "Rental of buses" }))).toBe(false);
    expect(matches(tender({ title: "Office Furniture" }))).toBe(false);
    expect(matches(tender({ state: null }))).toBe(false);
  });

  it("uses explicit GeM references and portal provenance without matching incidental text", () => {
    const gem = compileStructure({ keywords: "", source: "gem_bids" });
    expect(gem(tender({ source: "gem_bids" }))).toBe(true);
    expect(gem(tender({ ref: "NIT GEM/2026/B/123456" }))).toBe(true);
    expect(gem(tender({ aliases: ["GEM/2026/R/56780"] }))).toBe(true);
    expect(gem(tender({ title: "Gem and jewellery exhibition" }))).toBe(false);
    expect(gem(tender({ title: "GEM/2026/Bid portal" }))).toBe(false);
  });

  it("respects whole-word exclusions and limits them to the selected field", () => {
    const matches = compileStructure({ keywords: "", field: "title", exclude: 'car, "solar plant", office' });
    expect(matches(tender({ title: "Carpet, solar thermal plant", authority: "Office" }))).toBe(true);
    expect(matches(tender({ title: "Solar-plant repairs" }))).toBe(false);
    expect(matches(tender({ title: "Electric car" }))).toBe(false);
    const anywhere = compileStructure({ keywords: "", exclude: '"solar plant"' });
    expect(anywhere(tender({ title: "Solar", authority: "Plant" }))).toBe(true);
  });

  it("limits browsing a document scope to tenders with searchable text", () => {
    const matches = compileStructure({ keywords: "", field: "boq" });
    expect(matches(tender({ boq_text: "Copper cable" }))).toBe(true);
    expect(matches(tender({ document_text: "Copper cable" }))).toBe(false);
  });

  it("includes the full IST closing range, including archived bids and excluding undated tenders", () => {
    const f = { keywords: "", closingFrom: "2026-12-30", closingTo: "2026-12-31" };
    expect(filtersFromSearchParams(filtersToSearchParams(f))).toEqual(f);
    const matches = compileStructure(f, now);
    expect(matches(tender({ closing_at: "2026-12-29T18:29:59.999Z" }))).toBe(false);
    expect(matches(tender({ closing_at: "2026-12-29T18:30Z", status: "closed" }))).toBe(true);
    expect(matches(tender({ closing_at: "2026-12-31T18:29:59.999Z" }))).toBe(true);
    expect(matches(tender({ closing_at: tomorrow }))).toBe(false);
    expect(matches(tender({ closing_at: null }))).toBe(false);
  });

  it("includes only active, strictly upcoming deadlines in rolling windows", () => {
    const upcoming = compileStructure({ keywords: "", closingWithinDays: 1 }, now);
    expect(upcoming(tender({ closing_at: tomorrow }))).toBe(true);
    expect(upcoming(tender({ closing_at: "2027-01-01T18:00Z" }))).toBe(true);
    expect(upcoming(tender({ closing_at: "2027-01-01T18:01Z" }))).toBe(false);
    for (const status of ["cancelled", "awarded", "closed", "unknown"]) {
      expect(upcoming(tender({ status }))).toBe(false);
    }
    for (const closing_at of [null, "invalid", now.toISOString(), "2026-12-31T17:59Z"]) {
      expect(upcoming(tender({ closing_at }))).toBe(false);
    }
  });

  it("checks current time even if the status snapshot still says active", () => {
    const stale = tender({ closing_at: "2026-12-31T17:59Z" });
    expect(compileStructure({ keywords: "", status: "active" }, now)(stale)).toBe(false);
    expect(compileStructure({ keywords: "", status: "closed" }, now)(stale)).toBe(true);
  });

  it("uses IST midnight for today and this month across the year boundary", () => {
    for (const window of [{ closingWithinDays: 0 }, { closingThisMonth: true }]) {
      const matches = compileStructure({ keywords: "", ...window }, now);
      expect(matches(tender())).toBe(true);
      expect(matches(tender({ closing_at: tomorrow }))).toBe(false);
    }
    expect(istDateKey(tomorrow)).toBe("2027-01-01");
    expect(relativeDeadline(lastMinute, +now)).toBe("closes today");
    expect(relativeDeadline(tomorrow, +now)).toBe("closes tomorrow");
    const earlier = "2026-12-31T17:59Z";
    expect(relativeDeadline(earlier, +now)).toBe("closed today");
    expect(daysRemaining(earlier, +now)).toBeLessThan(0);
  });

  it("treats tomorrow as a full IST calendar day and reevaluates saved links", () => {
    const saved = filtersToSearchParams({ keywords: "", closingTomorrow: true });
    expect(saved.toString()).toBe("tomorrow=1");
    const f = filtersFromSearchParams(saved);
    const match = compileStructure(f, now);
    expect(match(tender())).toBe(false);
    expect(match(tender({ closing_at: tomorrow }))).toBe(true);
    expect(match(tender({ closing_at: "2027-01-01T18:29:59.999Z" }))).toBe(true);
    expect(match(tender({ closing_at: "2027-01-01T18:30Z" }))).toBe(false);
    expect(match(tender({ closing_at: tomorrow, status: "cancelled" }))).toBe(false);
    const later = compileStructure(f, new Date(tomorrow));
    expect(later(tender({ closing_at: "2027-01-01T18:30Z" }))).toBe(true);
  });

  it("keeps status counts, rolling windows and replaced bids consistent with the detail page", () => {
    const facets = { states: new Map(), statuses: new Map(), sources: new Map() };
    const show = compileStructure({ keywords: "" }, now, facets);
    const expired = tender({ closing_at: "2026-12-30T12:30Z" });
    const replaced = tender({ replaced_by: "GEM/2026/B/8438534" });
    [expired, replaced, tender()].forEach(d => show(d));
    expect(facets.statuses).toEqual(new Map([["active", 1], ["closed", 1], ["replaced", 1]]));
    expect(compileStructure({ keywords: "", status: "active" }, now)(replaced)).toBe(false);
    expect(compileStructure({ keywords: "", closingWithinDays: 1 }, now)(replaced)).toBe(false);
    expect(compileStructure({ keywords: "", status: "active" }, now)(tender({
      closing_at: null, offline_at: "2026-12-30T12:30Z",
    }))).toBe(false);
  });

  it("preserves undisclosed estimates separately from zero", () => {
    const f = { keywords: "", minValue: 1 };
    expect(valueVerdict(tender(), f)).toBe("unknown");
    expect(valueVerdict(tender({ value: 0 }), f)).toBe("fail");
    expect(valueVerdict(tender(), { ...f, includeUnknownValue: true })).toBe("ok");
  });

  it("sorts upcoming deadlines first and uses first-seen if publication time is missing", () => {
    const older = tender({ id: "old", closing_at: "2026-12-30T00:00Z", published_at: "2026-12-01T00:00Z" });
    const later = tender({ id: "later", closing_at: tomorrow, first_seen_at: "2026-12-31T17:00Z" });
    const undated = tender({ id: "undated", closing_at: null, first_seen_at: "2026-12-03T00:00Z" });
    const earlier = tender();
    const docs = [older, later, undated, earlier];
    expect(sortDocs(docs, "closing", now)).toEqual([earlier, later, older, undated]);
    expect(sortDocs(docs, "newest", now)).toEqual([later, earlier, undated, older]);
    expect(docs).toEqual([older, later, undated, earlier]);
  });
});
