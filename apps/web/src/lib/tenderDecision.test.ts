import { describe, expect, it } from "vitest";
import { buildIcs } from "./export";
import {
  bidActions, calendarEvents, changeEvents, changeText, dateLabel, effectiveStatus, emdLabel,
  feeLabel, observedChanges, relatedTenderUrl, safeHref, submissionUrl,
} from "./tenderDecision";
import type { TenderDoc } from "./types";

const now = Date.parse("2027-01-01T12:00:00+05:30");
const record: TenderDoc = {
  id: "sample", title: "Power plant", authority: null, state: null, category: null, type: null,
  value: null, emd: null, fee: null, source: "test", ref: null, tender_number: "TEST/1",
  published_at: null, first_seen_at: "2026-12-31T23:30:00Z", status: "active", corrigenda_count: 0,
  url: "https://notice.example/1", submission_url: "https://bid.example/1",
  closing_at: "2027-01-15T15:00:00+05:30", offline_at: "2027-01-19T17:00:00+05:30",
};

describe("bid status and calendar", () => {
  it.each(["cancelled", "retendered", "closed", "awarded", "unknown"])("suppresses submission for %s", status => {
    const doc = { ...record, status };
    expect(effectiveStatus(doc, now)).toBe(status);
    expect(submissionUrl(doc, now)).toBeUndefined();
    expect(calendarEvents(doc, true, now)).toEqual([]);
  });

  it("retires replaced bids and preserves an explicit cancellation", () => {
    const old = { ...record, replaced_by: "TEST/2" };
    expect(effectiveStatus(old, now)).toBe("replaced");
    expect(effectiveStatus({ ...old, status: "cancelled" }, now)).toBe("cancelled");
    expect(calendarEvents(old, true, now)).toEqual([]);
    expect(submissionUrl(old, now)).toBeUndefined();
  });

  it("does not keep accepting bids after the online deadline", () => {
    const cutoff = Date.parse(record.closing_at!);
    expect(effectiveStatus(record, cutoff)).toBe("closed");
    expect(calendarEvents(record, true, cutoff)).toEqual([]);
    expect(effectiveStatus({ ...record, closing_at: null }, cutoff)).toBe("active");
    expect(submissionUrl(record, now)).toBe(record.submission_url);
  });

  it("keeps separate milestones, includes earlier actions and suppresses elapsed reminders", async () => {
    const doc = {
      ...record, clarification_end: "2027-01-01T11:59:59+05:30",
      pre_bid_meeting_at: "2027-01-02T09:00:00+05:30", opening_at: "2027-01-20T09:00:00+05:30",
    };
    expect(bidActions(doc).map(event => event.key)).toEqual(["clarification", "prebid", "closing", "offline"]);
    const events = calendarEvents(doc, true, now);
    expect(events.map(event => event.remind)).toEqual([false, true, true]);
    expect(events.map(event => event.uid)).toEqual(["sample-prebid", "sample-closing", "sample-offline"]);
    const text = await buildIcs(events).text();
    expect(text).toContain("DTSTART:20270115T093000Z");
    expect(text).toContain("DTSTART:20270119T113000Z");
    expect(text.match(/TRIGGER:-P1D/g)).toHaveLength(2);
    expect(text).toContain("URL:https://bid.example/1");
    expect(calendarEvents(doc, false, now).some(event => event.remind)).toBe(false);
  });

  it("never invents missing dates or accepts unsafe links", () => {
    expect(calendarEvents({ ...record, closing_at: "invalid", offline_at: "2027-01-20" }, true, now)).toEqual([]);
    expect(dateLabel("2027-01-20")).not.toMatch(/am|pm|IST/);
    for (const url of ["javascript:alert(1)", "data:text/html,hello", "https://user:password@host.example/path", "bad"]) {
      expect(safeHref(url)).toBeUndefined();
    }
    expect(safeHref("https://official.example/notice.pdf#page=6")).toBe("https://official.example/notice.pdf#page=6");
  });

  it("avoids silently selecting a replacement among ambiguous matches", () => {
    const updated = { ...record, id: "new", tender_number: "TEST/2" };
    expect(relatedTenderUrl("TEST/2", [record, updated], record.id)).toBe("/tender/new");
    expect(relatedTenderUrl("TEST/2", [updated, { ...updated, id: "lot" }], record.id)).toBe("/discover?q=TEST%2F2");
    expect(relatedTenderUrl("TEST/2", [], record.id)).toBe("/discover?q=TEST%2F2");
  });
});

describe("recorded evidence", () => {
  it("distinguishes unknown, zero, exempt, conditional and fixed amounts", () => {
    expect(emdLabel(record)).toBe("Unknown");
    expect(emdLabel({ ...record, emd: 0 })).toBe("₹0");
    expect(emdLabel({ ...record, emd_status: "exempt" })).toBe("Exempt");
    expect(emdLabel({ ...record, emd_status: "conditional", emd: 100000 })).toBe("Conditional");
    expect(emdLabel({ ...record, emd_status: "fixed", emd: 3800000 })).toBe("₹38 L");
    expect(feeLabel({ ...record, fee_status: "unknown", fee: 0 })).toBe("Unknown");
    expect(feeLabel({ ...record, fee_status: "fixed", fee: 29500 })).toBe("₹29,500");
  });

  it("separates amendment counts and observed changes while removing replays", () => {
    const move = {
      field: "dates.bid_submission_end", detected_at: "2026-12-31T12:00:00Z", summary: "Deadline extended",
      old: "2026-12-31T12:00:00+05:30", new: record.closing_at,
    };
    const opening = { ...move, field: "dates.bid_opening_at" };
    const doc = { ...record, changes: [move, opening, { ...move, detected_at: "2026-12-31T17:30:00+05:30" }] };
    expect(doc.corrigenda_count).toBe(0);
    expect(observedChanges(doc)).toHaveLength(2);
    expect(changeEvents(doc)).toHaveLength(1);
    expect(changeEvents(doc)[0].entries).toHaveLength(2);
    expect(changeText(move)).toContain("Bid closing");
    expect(changeText(move)).toMatch(/31 Dec 2026.*IST → 15 Jan 2027.*IST/);
    expect(changeText({ ...move, old: undefined, new: undefined })).toBe(move.summary);
  });
});

it("skips impossible dates and times with an unknown timezone for calendar import", () => {
  const doc = { ...record, closing_at: "2027-02-31T14:00:00+05:30", offline_at: "2027-03-05T13:00:00" };
  expect(calendarEvents(doc, true, now)).toEqual([]);
  expect(dateLabel(doc.closing_at)).toBe("Unknown");
  expect(dateLabel(doc.offline_at)).not.toContain("IST");
});

it("suppresses duplicate alerts for the same online and offline instant", () => {
  const doc = { ...record, offline_at: "2027-01-15T09:30:00Z" };
  expect(calendarEvents(doc, true, now)).toHaveLength(1);
  expect(calendarEvents(doc, true, now)[0].title).toMatch(/online and offline/i);
  expect(dateLabel("2027-01-15T12:30:04Z")).toMatch(/06:00:04\s*pm IST/i);
});

it("treats a day-only closing as uncertain for the entire Indian calendar day", () => {
  const opening = Date.parse("2027-01-15T00:00:00+05:30");
  const nextDay = opening + 86_400_000;
  const doc = { ...record, closing_at: "2027-01-15", offline_at: undefined };
  for (const status of ["active", "unknown"]) {
    const notice = { ...doc, status };
    expect(effectiveStatus(notice, opening - 1)).toBe(status);
    expect(effectiveStatus(notice, opening)).toBe("unknown");
    expect(effectiveStatus(notice, nextDay - 1)).toBe("unknown");
    expect(effectiveStatus(notice, nextDay)).toBe("closed");
  }
  expect(dateLabel(doc.closing_at)).toBe("15 Jan 2027");
  expect(calendarEvents(doc, true, opening - 86_400_000)).toEqual([]);
  expect(submissionUrl(doc, opening)).toBeUndefined();
  expect(effectiveStatus({ ...doc, status: "cancelled" }, opening)).toBe("cancelled");
  expect(effectiveStatus({ ...doc, replaced_by: "new" }, opening)).toBe("replaced");
});
