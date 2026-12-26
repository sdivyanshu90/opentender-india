import { describe, expect, it } from "vitest";
import { basicHits, buildIndex, canRelax, matchReason, searchHits, type SearchField } from "./search";
import type { TenderDoc } from "./types";

const docs = [
  { id: "a", title: "Solar power plant", authority: "Energy board", aliases: ["SECI000303", "GEM/2026/B/8368500"] },
  { id: "b", title: "Computers with power backup", authority: "Solar Energy Corporation", document_text: "Desktop computers\nTraining manual", previous_ids: ["deadbeef01"] },
  { id: "c", title: "Solar thermal power", authority: "Water", boq_text: "Copper cable glands" },
  { id: "d", title: "Solar", authority: "Power", status: "closed" },
].map(t => ({ status: "active", ...t } as TenderDoc));
const byId = new Map(docs.map(d => [d.id, d]));
byId.set("deadbeef01", docs[1]);
const index = buildIndex(docs);

describe.each([false, true])("full text ready = %s", ready => {
  function ids(q: string, field?: SearchField) {
    const hits = ready ? searchHits(index, byId, q, "AND", field) : basicHits(docs, q, "AND", field);
    return hits.map(h => h.doc.id);
  }

  it("keeps phrase words adjacent and within a single field", () => {
    expect(ids('"solar power"')).toEqual(["a"]);
    expect(ids('"solar energy" backup')).toEqual(["b"]);
    expect(ids('"solar powers"')).toEqual([]);
    expect(ids('"computers training"', "documents")).toEqual([]);
    expect(ids("deadbeef01")).toEqual(["b"]);
    expect(canRelax('"solar energy"')).toBe(false);
  });
  it("honours scopes even for aliases and separates item and buyer searches", () => {
    expect(ids("SECI000303")).toEqual(["a"]);
    expect(ids("SECI 000303")).toEqual(["a"]);
    expect(ids("SECI-000303")).toEqual(["a"]);
    expect(ids("SECI 00030")).toEqual([]);
    expect(ids("SECI 000303", "title")).toEqual([]);
    expect(ids("gem/2026/b/8368500")).toEqual(["a"]);
    expect(ids("gem/2026/b/8368500", "title")).toEqual([]);
    expect(ids("solar", "buyer")).toEqual(["b"]);
    expect(ids("solar", "title").sort()).toEqual(["a", "c", "d"]);
    expect(ids("computers", "documents")).toEqual(["b"]);
    expect(ids("copper", "boq")).toEqual(["c"]);
    expect(matchReason(docs[1], "solar")).toBe("buyer");
  });

  it("does not complete a spaced lot number with a number found elsewhere", () => {
    const lot = { ...docs[0], tender_number: "2026_TEST_123456_2", title: "Work on 3 pumps" };
    const q = "2026 TEST 123456 3";
    const hits = ready ? searchHits(buildIndex([lot]), new Map([[lot.id, lot]]), q) : basicHits([lot], q);
    expect(hits).toEqual([]);
  });
});

it("keeps one-edit spelling help without confusing drilling and drinking water", () => {
  const docs = [
    { id: "drinking", title: "Drinking water supply" }, { id: "drilling", title: "Drilling water wells" },
  ] as TenderDoc[];
  const index = buildIndex(docs);
  const map = new Map(docs.map(d => [d.id, d]));
  for (const text of ["drinking water", "drinkng water"]) {
    expect(searchHits(index, map, text).map(hit => hit.doc.id)).toEqual(["drinking"]);
  }
});
