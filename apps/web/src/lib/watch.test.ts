import { describe, expect, it } from "vitest";
import { isBookmarked, type Bookmark, type SavedSearch } from "./store";
import type { TenderDoc } from "./types";
import { bookmarkChanges, followUpState, searchBaseline, searchUpdates, tenderSnapshot } from "./watch";

const now = Date.parse("2026-03-01T19:00:00Z"); // 2 March in IST
const original = {
  id: "original", title: "Power equipment", tender_number: "GEM/2026/7", status: "active",
  first_seen_at: "2026-02-01T00:00:00Z", closing_at: "2026-03-27T00:00:00Z", corrigenda_count: 0,
} as TenderDoc;
const bookmark: Bookmark = {
  at: now, notes: "", status: "bid", snapshot: tenderSnapshot(original, now), followUp: "2026-03-02",
};
const saved: SavedSearch = {
  id: "s1", name: "Open", query: "status=active", createdAt: now, baseline: searchBaseline([original], now),
};

describe("bookmarked bids", () => {
  it("uses IST for pending tasks, ignores reviewed work and pauses inactive reminders", () => {
    expect(followUpState(bookmark, bookmark.snapshot, now)?.label).toBe("Due today");
    const tasks = { ...bookmark, tasks: [
      { id: "1", title: "Done", dueDate: "2026-02-27", status: "reviewed" as const },
      { id: "2", title: "Bid", dueDate: "2026-03-01", status: "open" as const },
    ] };
    expect(followUpState(tasks, tasks.snapshot, now)).toMatchObject({ label: "Overdue", due: "2026-03-01" });
    for (const patch of [{ status: "cancelled" }, { replaced_by: "GEM/2026/8" }, { closing_at: new Date(now).toISOString() }]) {
      const current = tenderSnapshot({ ...original, ...patch }, now);
      expect(followUpState(tasks, current, now)).toBeNull();
      expect(bookmarkChanges(bookmark, current).length).toBeGreaterThan(0);
    }
    expect(followUpState(tasks, undefined, now)).toBeNull();
  });

  it("reports all deadline changes and stops repeating after review", () => {
    const current = tenderSnapshot({
      ...original, closing_at: "2026-04-04T06:00:00Z", pre_bid_meeting_at: "2026-03-05T05:30:00Z",
      offline_at: "2026-03-18T06:00:00Z", corrigenda_count: 1,
    }, now);
    const changes = bookmarkChanges(bookmark, current);
    expect(changes).toHaveLength(4);
    expect(changes[0]).toContain("Bid deadline changed");
    expect(changes[0]).toContain("IST");
    expect(bookmarkChanges({ ...bookmark, snapshot: current }, current)).toEqual([]);
  });

  it("ignores a timestamp representation change and preserves old bookmark IDs", () => {
    const current = { ...original, id: "stable", previous_ids: ["original"], closing_at: "2026-03-27T05:30:00+05:30" };
    expect(isBookmarked({ original: bookmark }, current)).toBe(true);
    expect(bookmarkChanges(bookmark, tenderSnapshot(current, now))).toEqual([]);
  });
});

describe("saved search updates", () => {
  it("catches cancelled and replaced notices outside the active filter exactly once", () => {
    const cancelled = { ...original, status: "cancelled", replaced_by: "GEM/2026/8" };
    const byId = new Map([[original.id, cancelled]]);
    const changes = searchUpdates(saved, [], byId, now);
    expect(changes).toHaveLength(1);
    expect(changes[0].details).toEqual(["Status changed from active to cancelled", "Replaced by GEM/2026/8"]);
    expect(searchUpdates({ ...saved, baseline: searchBaseline([], now) }, [], byId, now)).toEqual([]);
  });

  it("deduplicates old IDs and identifies changed terms even when status is unchanged", () => {
    const current = { ...original, id: "stable", previous_ids: ["original"], change_count: 1 };
    const byId = new Map([[current.id, current], [original.id, current]]);
    const updates = searchUpdates(saved, [current], byId, now);
    expect(updates).toHaveLength(1);
    expect(updates[0].kind).toBe("updated");
    expect(searchUpdates({ ...saved, baseline: searchBaseline([current], now) }, [current], byId, now)).toEqual([]);
  });

  it("does not mistake late-loading history for new matches", () => {
    const old = { ...original, id: "old" };
    const fresh = { ...original, id: "fresh", first_seen_at: new Date(now + 100).toISOString() };
    const updates = searchUpdates({ ...saved, partial: true }, [old, fresh], new Map(), now);
    expect(updates.map(item => item.doc.id)).toEqual(["fresh"]);
  });

  it("uses review timestamps for earlier backup formats", () => {
    const changed = { ...original, latest_change_at: new Date(now + 100).toISOString() };
    const legacy = { ...saved, baseline: undefined };
    expect(searchUpdates(legacy, [changed], new Map(), now)[0].kind).toBe("updated");
    expect(searchUpdates({ ...legacy, reviewedAt: now + 100 }, [changed], new Map(), now)).toEqual([]);
  });

  it("does not invent a clarification deadline from an eight-field backup history", () => {
    const [version] = Object.values(saved.baseline!);
    const legacy = { ...saved, baseline: { [original.id]: version.slice(0, -1) } };
    expect(searchUpdates(legacy, [original], new Map(), now)).toEqual([]);
    const changed = { ...original, clarification_end: "2026-03-10T09:00:00Z" };
    const details = searchUpdates(legacy, [changed], new Map(), now)[0].details;
    expect(details).toHaveLength(1);
    expect(details[0]).toContain("Clarification deadline changed");
  });
});
