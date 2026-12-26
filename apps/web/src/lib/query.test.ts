import { describe, expect, it, vi } from "vitest";
import { filtersFromSearchParams, type Filters } from "./filters";
import { parseQuery } from "./nlq";
import { mergeParsed, preserveReference, queryToParams, runQuery } from "./query";
import { buildIndex, buildIndexAsync } from "./search";
import type { TenderDoc } from "./types";

function tender(id: string, title: string, fields: Partial<TenderDoc> = {}): TenderDoc {
  return {
    id, title, status: "active", state: "Kerala", authority: "PWD||District › Office",
    source: "kerala_pwd", ref: null, tender_number: null, first_seen_at: "2026-12-01T00:00:00Z",
    closing_at: null, published_at: null, category: null, type: null, value: 100,
    pre_bid_meeting_at: null, emd: null, url: "", corrigenda_count: 0, ...fields,
  };
}

const docs = [
  tender("one", "Solar panel installation", { tender_number: "GEM/2026/B/80756531", state: "Goa", value: 500 }),
  tender("two", "Solar inspection", { tender_number: "GEM/2026/B/8075653", status: "closed", ref: "PWD/26", value: 200 }),
  tender("three", "GEM/2026/B/8075653 PWD/26"),
  tender("four", "Solar panels", { value: null, corrigenda_count: 1, ref: "2026_LSGD_875715_6" }),
  tender("mixedCase", "जल शुद्धिकरण"),
];
const byId = new Map(docs.map(d => [d.id, d]));

describe.each([false, true])("tender search with index ready = %s", (indexed) => {
  const ctx = { byId, index: indexed ? buildIndex(docs) : null };
  const query = (keywords: string, filters: Partial<Filters> = {}, subset = docs) =>
    runQuery(subset, { keywords, ...filters }, ctx);
  const ids = (keywords: string) => query(keywords).docs.map(d => d.id);

  it("ranks exact references, numbers and canonical IDs first without duplicates", () => {
    expect(ids(" gem/2026/b/8075653 ")).toEqual(["two", "three"]);
    expect(ids("pwd/26")).toEqual(["two", "three"]);
    expect(ids("2026 LSGD 875715 6")).toEqual(["four"]);
    expect(ids("MIXEDCASE")).toEqual(["mixedCase"]);
    expect(ids("TWO")).toEqual(["two"]);
  });

  it("keeps the original CPPP number ahead of a live reissue that lists it as an alias", () => {
    for (const original of ["2026_SECI_858898_1", "39"]) {
      const current = tender("reissue", "New licence", {
        tender_number: "GEM/2026/B/8438534", aliases: [original], ref: original,
      });
      const old = tender("original", "Old licence", {
        tender_number: original, status: "retendered", replaced_by: current.tender_number!,
      });
      const rows = [current, old];
      const context = { index: indexed ? buildIndex(rows) : null, byId: new Map(rows.map(d => [d.id, d])) };
      expect(runQuery(rows, { keywords: original }, context).docs).toEqual([old, current]);
      expect(runQuery(rows, { keywords: original, status: "active" }, context).docs).toEqual([current]);
    }
  });

  it("keeps numeric terms mandatory and exact, including missing numbers", () => {
    expect(ids("8075653")).toEqual(["two", "three"]);
    expect(ids("807565")).toEqual([]);
    expect(query("GEM/2026/B/8075654")).toMatchObject({ docs: [], relaxed: false });
    expect(query("solar 404")).toMatchObject({ docs: [], relaxed: false });
    expect(ids("GEM/2026/B/26")).toEqual([]); // 26 is in the reference only
    expect(ids("GEM/2026/8075653/B")).toEqual([]);
    expect(query("2026_LSGD_875715_3")).toMatchObject({ docs: [], relaxed: false });
    expect(ids("2026 LSGD 875715 3")).toEqual([]);
    expect(ids('"GEM/2026/B/8075653"')).toEqual(["two", "three"]);
    expect(ids('"two"')).toEqual(["two"]);
  });

  it("matches word prefixes, portal separators and combining marks", () => {
    expect(ids("शुद्धि")).toEqual(["mixedCase"]);
    expect(ids("kerala_pwd district office")).toHaveLength(docs.length);
    expect(ids("sol")).toHaveLength(3);
    expect(ids("of")).toEqual([]);
  });

  it("counts alternate choices without relaxing other selected filters or exposing hidden estimates", () => {
    const result = runQuery(docs, { keywords: "solar", state: "Kerala", status: "active", minValue: 1 },
      { ...ctx, facets: true });
    expect(result.docs).toEqual([]);
    expect(result.hiddenUnknownValue).toBe(1);
    expect(result.facets?.states).toEqual(new Map([["Goa", 1]]));
    expect(result.facets?.statuses).toEqual(new Map([["closed", 1]]));
    expect(result.facets?.sources.size).toBe(0);
    const limited = runQuery(docs, { keywords: "solar" }, { ...ctx, facets: true, limit: 1 });
    expect(limited.docs).toHaveLength(1);
    expect(limited.facets?.states).toEqual(new Map([["Goa", 1], ["Kerala", 2]]));
    expect(limited.facets?.sources.get("gem_bids")).toBe(2);
  });

  it("changes the cached lookup when changing field and preserves quoted phrases across shared URLs", () => {
    expect(query("solar", { field: "title" }).docs).toHaveLength(3);
    expect(query("solar", { field: "buyer" }).docs).toEqual([]);
    expect(query("solar", { field: "title" }).docs).toHaveLength(3);
    const params = queryToParams('“solar panel” -inspection -"annual rental"');
    const parsed = filtersFromSearchParams(params);
    expect(parsed).toMatchObject({ keywords: '"solar panel"', exclude: 'inspection, "annual rental"' });
    expect(runQuery(docs, parsed, ctx).docs).toEqual([docs[0]]);
  });

  it("counts a mirrored buyer once while retaining both source filters", () => {
    const records = [tender("mirror", "Gases", { source: "cppp_epublish", buyer_source: "irel" }),
      tender("direct", "Gases", { source: "irel", buyer_source: "irel" })];
    const result = runQuery(records, { keywords: "", source: "irel" }, { ...ctx, facets: true });
    expect(result.docs).toHaveLength(2);
    expect(result.facets?.sources).toEqual(new Map([["cppp_epublish", 1], ["irel", 2]]));
  });

  it("quotes only exact references when their own text would exclude the matching record", () => {
    const refs = ["NCRA WF103 CPPP 2026-27", "Domestic OT -E/E242/2026/2763/Q/1",
      "S.P.D.C.No.B1/02064-1/2026 -Package -1", "NHAI/RO/DL/ Delhi Meerut Expressway/NE-3/IE/RFP",
      "Open tender RFx No 2600010112", "Selection of Operator for Maintenance of Himachal Niketan at Dwarka New Delhi"];
    const rows = refs.map((ref, i) => tender("lot" + i, "Works", { ref, status: "closed", state: "Uttar Pradesh" }));
    const context = { index: indexed ? buildIndex(rows) : null, byId: new Map(rows.map(d => [d.id, d])) };
    for (const [i, ref] of refs.entries()) {
      const params = queryToParams(ref, undefined, rows);
      const f = filtersFromSearchParams(params);
      expect(f).toEqual({ keywords: '"' + ref + '"' });
      expect(runQuery(rows, mergeParsed(f, parseQuery(f.keywords)), context).docs).toEqual([rows[i]]);
    }
    const scoped = queryToParams(refs[0], new URLSearchParams("status=active"), rows);
    expect(runQuery(rows, filtersFromSearchParams(scoped), context).docs).toEqual([]);
    expect(preserveReference(refs[0], [])).toBe(refs[0]);
    expect(preserveReference("NCRA WF104 CPPP 2026-27", rows)).toBe("NCRA WF104 CPPP 2026-27");
  });

  it("finds independent buyer titles in all fields and title searches, respecting phrase boundaries", () => {
    const record = tender("merged", "Procurement of Space", { buyer_title: "Grade spectrometer" });
    const rows = [record];
    const context = { index: indexed ? buildIndex(rows) : null, byId: new Map([[record.id, record]]) };
    for (const field of [undefined, "title"] as const) {
      const results = (keywords: string, exclude?: string) => runQuery(rows, { keywords, field, exclude }, context).docs;
      expect(results("spectrometer")).toEqual(rows);
      expect(results("Procurement")).toEqual(rows);
      expect(results('"space grade"')).toEqual([]);
      expect(results("space", '"space grade"')).toEqual(rows);
      expect(results("space", "spectrometer")).toEqual([]);
    }
    expect(runQuery(rows, { keywords: "spectrometer", field: "buyer" }, context).docs).toEqual([]);
  });

  it("finds a reconciled notice under every observed source exactly once", () => {
    const rows = [
      tender("merged", "Solar kit", { source: "gepnic_defproc", mirror_source: "cppp_state", buyer_source: "seci" }),
      tender("same", "Solar kit", { source: "cppp_state", mirror_source: "cppp_state" }),
      tender("gem", "Solar kit", { source: "seci", buyer_source: "gem_bids", mirror_source: "gem_bids" }),
    ];
    const context = { index: indexed ? buildIndex(rows) : null, byId: new Map(rows.map(d => [d.id, d])), facets: true };
    const result = runQuery(rows, { keywords: "solar", source: "cppp_state" }, context);
    expect(result.docs.map(d => d.id).sort()).toEqual(["merged", "same"]);
    expect(result.facets?.sources).toEqual(new Map([
      ["gepnic_defproc", 1], ["cppp_state", 2], ["seci", 2], ["gem_bids", 1],
    ]));
    expect(runQuery(rows, { keywords: "", source: "gem_bids" }, context).docs).toEqual([rows[2]]);
    expect(runQuery(rows, { keywords: "cppp_state" }, context).docs.map(d => d.id).sort()).toEqual(["merged", "same"]);
  });

  it("never leaves the caller's subset on exact matches or relaxed keywords", () => {
    expect(query("GEM/2026/B/8075653", {}, [docs[0]]).docs).toEqual([]);
    expect(query("solar inspection", {}, [docs[0]])).toMatchObject({ docs: [docs[0]], relaxed: true });
    expect(query("solar", {}, []).docs).toEqual([]);
    expect(query("solar inspection", { scope: "changed" })).toMatchObject({ docs: [docs[3]], relaxed: true });
  });

  it("relaxes only words when the strict match fails a structured or value filter", () => {
    const partial = query("solar inspection", { state: "Goa", minValue: 400 });
    expect(partial).toMatchObject({ docs: [docs[0]], relaxed: true });
    expect(query("solar inspection", { minValue: 400 })).toMatchObject({ docs: [docs[0]], relaxed: true });
    expect(query("solar panels", { state: "Kerala", maxValue: 50 })).toMatchObject({
      docs: [], relaxed: false, hiddenUnknownValue: 1,
    });
    expect(query("solar panels", { maxValue: 50, includeUnknownValue: true }).docs).toEqual([docs[3]]);
  });

  it("prioritizes active records while respecting explicit sorts and suggestion limits", () => {
    expect(ids("")).toEqual(["one", "three", "four", "mixedCase", "two"]);
    for (const sort of ["value", "relevance"] as const) {
      for (const keywords of ["", "solar"]) {
        const f = { keywords, sort };
        const all = runQuery(docs, f, ctx).docs;
        expect(runQuery(docs, f, { ...ctx, limit: 2 }).docs).toEqual(all.slice(0, 2));
      }
    }
  });
});

it("preserves NLQ and reuses the loaded release when checking pasted references", () => {
  const rows = ["solar Kerala", "solar Kerala under 50 lakh", "open solar tenders", "Delhi Office 123"]
    .map((ref, i) => tender(String(i), "Solar", { ref, state: "Goa", status: "closed" }));
  const visits = vi.spyOn(rows, Symbol.iterator);
  expect(queryToParams("solar Kerala", undefined, rows).get("state")).toBe("Kerala");
  expect(queryToParams("solar Kerala under 50 lakh", undefined, rows).get("max")).toBe("5000000");
  expect(queryToParams("open solar tenders", undefined, rows).get("status")).toBe("active");
  expect(visits).not.toHaveBeenCalled();
  for (const n of [1, 12, 123, 1234]) preserveReference("Delhi Office " + n, rows);
  expect(visits).toHaveBeenCalledTimes(1);
});

it("ranks literal matches above typos and avoids enumerating the corpus for ID lookup", () => {
  const sample = [tender("a", "Road works"), tender("b", "Crane", { ref: "Load" })];
  const byId = new Map(sample.map(d => [d.id, d]));
  const spy = vi.spyOn(byId, "values");
  const ctx = { index: buildIndex(sample), byId };
  expect(runQuery(sample, { keywords: "road" }, ctx).docs).toEqual(sample);
  expect(runQuery(sample, { keywords: "rood" }, ctx).docs[0]).toBe(sample[0]);
  expect(spy).not.toHaveBeenCalled();
});

it("keeps interpreted filters visible in URLs and respects explicit deep links", () => {
  const raw = "open tenders solar Kerala closing today";
  const params = queryToParams(raw, new URLSearchParams("month=1&sort=value&status=closed"));
  expect(filtersFromSearchParams(params)).toEqual({
    keywords: "solar", state: "Kerala", status: "active", closingWithinDays: 0, sort: "value",
  });
  expect(mergeParsed({ keywords: raw, status: "closed" }, parseQuery(raw)).status).toBe("closed");
  const buyer = queryToParams("Kerala Water Authority", new URLSearchParams("field=buyer"));
  const f = filtersFromSearchParams(buyer);
  expect(f).toEqual({ keywords: "Kerala Water Authority", field: "buyer" });
  expect(mergeParsed(f, parseQuery(f.keywords)).state).toBeUndefined();
  const deadline = queryToParams("closing today", new URLSearchParams("from=2026-01-01&to=2027-01-01"));
  expect(deadline.toString()).toBe("within=0");
  expect(queryToParams("closing tomorrow", deadline).toString()).toBe("tomorrow=1");
  expect(queryToParams("closing this month", new URLSearchParams("tomorrow=1")).toString()).toBe("month=1");
  const manual = mergeParsed({ keywords: raw, closingFrom: "2027-01-03" }, parseQuery(raw));
  expect(manual.closingWithinDays).toBeUndefined();
  expect(manual.closingFrom).toBe("2027-01-03");
});

it("allows a pending index build to be cancelled between batches", async () => {
  let stop = false;
  const building = buildIndexAsync(docs, () => stop, 1);
  stop = true;
  await expect(building).resolves.toBeNull();
});

it("reuses a ranked keyword lookup across facet changes without caching filters", () => {
  const index = buildIndex(docs);
  const search = vi.spyOn(index, "search");
  const ctx = { index, byId };
  const all = runQuery(docs, { keywords: "solar" }, ctx);
  const narrowed = runQuery(docs, { keywords: "solar", state: "Goa" }, ctx);
  expect(all.docs).toHaveLength(3);
  expect(narrowed.docs).toEqual([docs[0]]);
  expect(search).toHaveBeenCalledTimes(1);
});

it("puts open keyword matches above expired ones while prioritizing exact tender references", () => {
  const sample = [
    tender("old", "Road", { status: "closed", ref: "Road widening" }),
    tender("current", "Repairs to the main road by the railway station"),
    tender("reference", "Works", { status: "closed", ref: "Road" }),
    tender("typo", "Transportation", { ref: "Load" }),
  ];
  const byId = new Map(sample.map(d => [d.id, d]));
  for (const index of [null, buildIndex(sample)]) {
    const { docs } = runQuery(sample, { keywords: "road" }, { index, byId });
    expect(docs.slice(0, 3).map(d => d.id)).toEqual(["reference", "current", "old"]);
  }
});

it("reuses prior rankings across searches but expires old lookups and recomputes dates", () => {
  const item = tender("power", "Power plant", { closing_at: "2027-01-02T00:00Z" });
  const rows = [item];
  const index = buildIndex(rows);
  const search = vi.spyOn(index, "search");
  const ctx = { index, byId: new Map([[item.id, item]]) };
  const filter = { keywords: "power", status: "active" };
  expect(runQuery(rows, filter, ctx, new Date("2027-01-01")).docs).toEqual(rows);
  runQuery(rows, { keywords: "plant" }, ctx);
  expect(runQuery(rows, filter, ctx, new Date("2027-01-03")).docs).toEqual([]);
  expect(search).toHaveBeenCalledTimes(2);
  for (let i = 0; i < 12; i++) runQuery(rows, { keywords: "query" + i }, ctx);
  runQuery(rows, filter, ctx);
  expect(search).toHaveBeenCalledTimes(15);
});
