import { afterEach, describe, expect, it, vi } from "vitest";
import { loadDetails, mergeDetails, shardKey } from "./details";
import type { TenderDoc } from "./types";

const base = { id: "9FA3c0ffee", title: "t", value: null } as unknown as TenderDoc;

describe("detail shards", () => {
  it("keys by first two chars, lowercased", () => {
    expect(shardKey("9FA3abc")).toBe("9f");
    expect(shardKey("fixture0001")).toBe("fi");
  });

  it("merges detail fields without overriding present ones", () => {
    const m = mergeDetails(base, { documents: [{ title: "d" }], portal: "p", fee: 5, city: "X" });
    expect(m.documents).toHaveLength(1);
    expect(m.fee).toBe(5);
    const keep = mergeDetails({ ...base, fee: 1 }, { fee: 9 });
    expect(keep.fee).toBe(1);
  });

  it("is a no-op without details", () => {
    expect(mergeDetails(base, null)).toBe(base);
  });
});

afterEach(() => vi.unstubAllGlobals());

it("retries after a transient shard outage while sharing concurrent requests", async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(new Response("", { status: 503 }))
    .mockResolvedValueOnce(Response.json({ "ab-row": { documents: [{ title: "Tender.pdf" }] } }));
  vi.stubGlobal("fetch", request);
  expect(await Promise.all([loadDetails("ab-row"), loadDetails("ab-row")])).toEqual([null, null]);
  expect(await loadDetails("ab-row")).toEqual({ documents: [{ title: "Tender.pdf" }] });
  expect(request).toHaveBeenCalledTimes(2);
});

it("rejects malformed entries without losing other tenders in the same shard", async () => {
  const entries = {
    "xy-empty": [],
    "xy-docs": { documents: [null] },
    "xy-change": { changes: [{ field: 4 }] },
    "xy-ai": { ai: { eligibility: { requirements: "none" } } },
    "xy-real": { documents: [], changes: [] },
  };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(entries)));
  expect(await Promise.all(Object.keys(entries).map(loadDetails))).toEqual([null, null, null, null, entries["xy-real"]]);
});
