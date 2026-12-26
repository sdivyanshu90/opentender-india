import { describe, expect, it } from "vitest";
import { emptyWorkspace } from "./store";
import { MAX_BACKUP_BYTES, mergeBackup, parseBackup, workspaceBackup } from "./backup";

describe("workspace backup restore", () => {
  it("rejects non-backup input", () => {
    expect(() => parseBackup("nope")).toThrow();
    expect(() => parseBackup("[1,2]")).toThrow();
    expect(() => parseBackup('{"hello":1}')).toThrow();
    expect(() => parseBackup('{"bookmarks":{"a":{"at":"invalid"}}}')).toThrow(/no valid/i);
    expect(() => parseBackup('{"profile":{"industries":"not a list"}}')).toThrow(/profile/i);
    expect(() => parseBackup('{"profile":{"minContractSize":4,"maxContractSize":1}}')).toThrow(/profile/i);
    expect(() => parseBackup('{"compliance":42}')).toThrow(/checks/i);
    expect(() => parseBackup(JSON.stringify({ value: "₹".repeat(1_700_000) }))).toThrow(/too large/i);
  });

  it("keeps only well-formed entries", () => {
    const b = parseBackup(
      JSON.stringify({
        bookmarks: { a: { at: 5, status: "bid", notes: "n" }, b: { at: "x" }, c: 7 },
        savedSearches: [{ id: "1", name: "Roads", query: "q=road" }, { id: 2 }],
        profile: { industries: ["roads"], msme: true },
      }),
    );
    expect(Object.keys(b.bookmarks)).toEqual(["a"]);
    expect(b.savedSearches).toHaveLength(1);
    expect(b.profile?.industries).toEqual(["roads"]);
  });

  it("keeps valid work when a legacy profile has reversed size limits", () => {
    const restored = parseBackup(JSON.stringify({
      bookmarks: { id: { at: 1, notes: "Keep me" } }, profile: { minContractSize: 4, maxContractSize: 1 },
    }));
    expect(restored.bookmarks.id.notes).toBe("Keep me");
    expect(restored.profile).toBeNull();
    expect(restored.warning).toContain("invalid company profile");
  });

  it("merges without duplicating or overwriting a profile", () => {
    const cur = emptyWorkspace();
    cur.bookmarks.a = { at: 10, status: "new", notes: "mine" };
    cur.savedSearches.push({ id: "1", name: "Roads", query: "q=road", createdAt: 1 });
    const b = parseBackup(
      JSON.stringify({
        bookmarks: { a: { at: 5, status: "bid", notes: "old" }, z: { at: 1, status: "skip", notes: "" } },
        savedSearches: [{ id: "9", name: "Roads", query: "q=road" }, { id: "2", name: "Solar", query: "q=solar" }],
      }),
    );
    const m = mergeBackup(cur, b);
    expect(m.bookmarks.a.notes).toBe("mine");
    expect(m.bookmarks.z.status).toBe("skip");
    expect(m.savedSearches.map((s) => s.id)).toEqual(["1", "2"]);
  });
});

describe("bid workspace portability", () => {
  it("only omits histories that do not fit in the restore limit", async () => {
    const ws = emptyWorkspace();
    const history = Object.fromEntries(Array.from({ length: 12_000 }, (_, i) =>
      ["notice-" + i, "active||||1|1||" + "x".repeat(420)]));
    ws.savedSearches = [
      { id: "1", name: "All", query: "", createdAt: 1, reviewedAt: 5, baseline: history },
      { id: "2", name: "Solar", query: "q=solar", createdAt: 1, baseline: { a: "active||||0|0||" } },
    ];
    const { blob, compact } = workspaceBackup(ws);
    expect(compact).toBe(true);
    expect(blob.size).toBeLessThanOrEqual(MAX_BACKUP_BYTES);
    const { savedSearches } = parseBackup(await blob.text());
    expect(savedSearches[0].reviewedAt).toBe(5);
    expect(savedSearches[0].baseline).toBeUndefined();
    expect(savedSearches[1].baseline).toEqual({ a: "active||||0|0||" });
  });

  it("restores local tasks, evidence and review state and omits preferences", async () => {
    const ws = emptyWorkspace();
    ws.prefs.apiKey = "test-private-value";
    ws.bookmarks.a = {
      at: 1, updatedAt: 4, reviewedAt: 3, status: "reviewing", notes: "Delivery", owner: "Sam",
      followUp: "2027-01-03", snapshot: { status: "active", changes: 1, corrigenda: 1 },
      tasks: [{ id: "t", title: "Get quote", owner: "Raj", dueDate: "2027-01-05", status: "done", evidence: "RFQ page 9" }],
    };
    ws.compliance.a = { item: { status: "reviewed", evidence: "Clause three", owner: "Ravi", updatedAt: 6 } };
    ws.savedSearches = [{ id: "s", name: "N", createdAt: 1, query: "q=solar", reviewedAt: 4,
      baseline: { a: "active||||1|1||" } }];
    const raw = await workspaceBackup(ws).blob.text();
    expect(raw).not.toContain("test-private-value");
    const restored = mergeBackup(emptyWorkspace(), parseBackup(raw));
    expect(restored.bookmarks).toEqual(ws.bookmarks);
    expect(restored.compliance).toEqual(ws.compliance);
    expect(restored.savedSearches[0].baseline).toEqual(ws.savedSearches[0].baseline);
    expect(restored.savedSearches[0].reviewedAt).toBe(4);
  });

  it("merges edits by the latest change, independent of initial bookmark time", () => {
    const ws = emptyWorkspace();
    ws.bookmarks.a = { at: 1, updatedAt: 8, notes: "mine", status: "new" };
    const incoming = parseBackup(JSON.stringify({ bookmarks: { a: { at: 2, updatedAt: 5, notes: "stale" } } }));
    expect(mergeBackup(ws, incoming).bookmarks.a.notes).toBe("mine");
    incoming.bookmarks.a.updatedAt = 9;
    expect(mergeBackup(ws, incoming).bookmarks.a.notes).toBe("stale");
  });

  it("validates imported nested data and ignores unsafe record keys", () => {
    const backup = parseBackup(JSON.stringify({
      bookmarks: {
        constructor: { at: 1 }, a: {
          at: 1, followUp: "2026-02-30", owner: 5,
          tasks: [null, { title: "No id" }, { id: "a", title: "Valid", status: "invalid" }, { id: "a", title: "Duplicate" }],
        },
      },
      compliance: { a: { constructor: { status: "bad" }, good: { status: "reviewed", owner: [] } } },
    }));
    expect(Object.keys(backup.bookmarks)).toEqual(["a"]);
    expect(backup.bookmarks.a.tasks).toEqual([{ id: "a", title: "Valid", status: "open" }]);
    expect(backup.bookmarks.a.followUp).toBeUndefined();
    expect(backup.bookmarks.a.owner).toBeUndefined();
    expect(Object.keys(backup.compliance.a)).toEqual(["good"]);
  });
});
