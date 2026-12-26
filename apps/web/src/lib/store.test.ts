import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TenderDoc } from "./types";

const db = vi.hoisted(() => ({ createStore: vi.fn(), getMany: vi.fn(), set: vi.fn(), setMany: vi.fn() }));
vi.mock("idb-keyval", () => db);

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  db.getMany.mockResolvedValue([undefined, undefined]);
  db.set.mockResolvedValue(undefined);
  db.setMany.mockResolvedValue(undefined);
});

const doc = { id: "tender", title: "Test", status: "active", closing_at: "2038-01-02" } as TenderDoc;

describe("local workspace writes", () => {
  it("requests a commit as soon as the last put is queued, before navigation", async () => {
    const calls: string[] = [];
    db.createStore.mockReturnValue((_mode: string, action: (store: unknown) => void) =>
      action({ transaction: { commit: () => calls.push("commit") } }));
    const { addSavedSearch, initWorkspace } = await import("./store");
    await initWorkspace();
    addSavedSearch("Test", "q=test", [doc]);
    const store = db.set.mock.calls[0][2];
    store("readonly", () => calls.push("read"));
    store("readwrite", () => calls.push("write"));
    expect(calls).toEqual(["read", "write", "commit"]);
  });

  it("migrates existing searches and saves their versions independently of bid notes", async () => {
    const { addSavedSearch, getWorkspace, initWorkspace, toggleBookmark, updateBookmark } = await import("./store");
    db.getMany.mockResolvedValue([{
      savedSearches: [{ id: "1", name: "Old", query: "q=solar" }],
      profile: { industries: ["solar"] }, prefs: { view: "cards", apiKey: "local-key" },
    }, undefined]);
    await initWorkspace();
    expect(getWorkspace().prefs.aiMode).toBe("local");
    const migration = Object.fromEntries(db.setMany.mock.calls[0][0]);
    expect(migration["opentender-workspace-v1"]).toEqual({ bookmarks: {}, compliance: {} });
    expect(migration["opentender-profile-v1"].profile.industries).toEqual(["solar"]);
    expect(migration["opentender-access-v1"].prefs.apiKey).toBe("local-key");
    expect(migration["opentender-display-v1"].prefs.view).toBe("cards");
    expect(migration["opentender-saved-searches-v1"].savedSearches[0].name).toBe("Old");
    addSavedSearch("Test", "q=test", [doc]);
    addSavedSearch("Test", "q=test", [doc]);
    expect(getWorkspace().savedSearches).toHaveLength(2);
    expect(db.setMany).toHaveBeenCalledOnce();
    const searchEntry = db.set.mock.calls[0];
    expect(searchEntry[1].savedSearches[1].baseline.tender).toContain("active");
    await Promise.resolve();
    toggleBookmark(doc);
    updateBookmark(doc.id, { notes: "Follow up" });
    expect(db.setMany).toHaveBeenCalledOnce();
    const stored = db.set.mock.calls[2][1];
    expect(stored.bookmarks.tender.notes).toBe("Follow up");
    expect(stored.savedSearches).toBeUndefined();
    expect(stored.prefs).toBeUndefined();
  });

  it("persists rapid key removal independently of unrelated edits in a stale tab", async () => {
    const { updateWorkspace, initWorkspace, toggleBookmark } = await import("./store");
    await initWorkspace();
    updateWorkspace(cur => ({ ...cur, prefs: { ...cur.prefs, apiKey: "temp" } }));
    toggleBookmark(doc);
    updateWorkspace(cur => ({ ...cur, prefs: { ...cur.prefs, apiKey: undefined } }));
    expect(db.set.mock.calls.map(([key]) => key)).toEqual([
      "opentender-access-v1", "opentender-workspace-v1", "opentender-access-v1",
    ]);
    expect(db.set.mock.calls[1][1].prefs).toBeUndefined();
    expect(db.set.mock.calls[2][1].prefs.apiKey).toBeUndefined();
  });

  it("keeps a legacy workspace available for export if migration fails", async () => {
    db.getMany.mockResolvedValue([{ savedSearches: [{ id: "1", name: "Test", query: "q=solar" }] }]);
    db.setMany.mockRejectedValue(new Error("quota"));
    const { getWorkspace, initWorkspace, toggleBookmark } = await import("./store");
    await initWorkspace();
    toggleBookmark(doc);
    expect(getWorkspace().savedSearches[0].name).toBe("Test");
    expect(db.set).not.toHaveBeenCalled();
  });

  it("reads separate saved searches and recognizes a previously bookmarked identifier", async () => {
    db.getMany.mockResolvedValue([
      { bookmarks: { provisional: { at: 1, notes: "", status: "new" } } },
      { savedSearches: [{ id: "1", query: "q=solar", baseline: { tender: "active" } }] },
    ]);
    const { getWorkspace, initWorkspace, isBookmarked, toggleBookmark } = await import("./store");
    await initWorkspace();
    expect(getWorkspace().savedSearches[0].baseline?.tender).toBe("active");
    const final = { ...doc, previous_ids: ["provisional"] };
    expect(isBookmarked(getWorkspace().bookmarks, final)).toBe(true);
    toggleBookmark(final);
    expect(getWorkspace().bookmarks).toEqual({});
  });

  it("keeps local edits available for backup without overwriting an unreadable workspace", async () => {
    db.getMany.mockRejectedValue(new Error("storage unavailable"));
    const { getWorkspace, initWorkspace, toggleBookmark } = await import("./store");
    await initWorkspace();
    toggleBookmark(doc);
    expect(getWorkspace().bookmarks.tender.snapshot?.title).toBe("Test");
    expect(db.set).not.toHaveBeenCalled();
    expect(db.setMany).not.toHaveBeenCalled();
  });
});
