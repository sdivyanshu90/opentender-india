import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TenderDoc } from "../lib/types";
import { TenderCard, TenderRow } from "./TenderViews";

const base: TenderDoc = {
  id: "solar", title: "Solar works", authority: "City works", source: "portal",
  state: "Kerala", category: "Works", type: "works", value: null, emd: null,
  status: "active", tender_number: "SOL/1", ref: "REF/001", url: "", published_at: null,
  first_seen_at: "2026-03-01T10:00:00Z", closing_at: "2026-03-03T19:30:00Z", corrigenda_count: 0,
};

describe.each(["card", "row"])("tender %s", view => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-01T11:00:00Z"));
  });
  afterEach(() => { vi.useRealTimers(); });

  function render(doc: Partial<TenderDoc>, props: Partial<ComponentProps<typeof TenderRow>> = {}) {
    const input = {
      doc: { ...base, ...doc }, isNew: false, selected: false, bookmarked: false,
      onToggleBookmark: vi.fn(), onToggleCompare: vi.fn(), ...props,
    };
    const result = view === "card" ? createElement(TenderCard, input) : createElement(TenderRow, input);
    return renderToStaticMarkup(createElement(StaticRouter, { location: "/discover" }, result));
  }

  it("shows separate IST deadlines and meeting times without fabricating a time for date-only records", () => {
    const html = render({ pre_bid_meeting_at: "2026-03-02T04:30:00Z", offline_at: "2026-03-05T05:30:00Z" });
    expect(html).toMatch(/04 Mar 2026.*01:00 am IST/i);
    expect(html).toMatch(/Pre-bid.*02 Mar 2026, 10:00 am IST/i);
    expect(html).toMatch(/Hard copy.*05 Mar 2026, 11:00 am IST/i);
    expect(render({ closing_at: "2026-03-04" })).not.toContain(" IST");
    expect(render({ closing_at: null, offline_at: "2026-03-05" })).toMatch(/Hard copy.*05 Mar 2026/);
  });

  it("keeps unknown, conditional, exempt and fixed deposits distinct", () => {
    expect(render({ emd: 0, emd_status: "unknown" })).toMatch(/EMD .*Unknown/);
    expect(render({ emd_status: "conditional" })).toContain("Conditional");
    expect(render({ emd_status: "exempt" })).toContain("Exempt");
    expect(render({ emd: 0, emd_status: "fixed" })).toContain("₹0");
    expect(render({})).toContain("Not disclosed");
  });

  it("distinguishes unknown and empty document indexes, and never sums changes with corrigenda", () => {
    expect(render({})).toContain("Check documents");
    expect(render({ document_count: 0 })).toContain("No documents indexed");
    expect(render({ documents: [{ title: "Conditions" }] })).toContain("1 document");
    const html = render({ document_count: 4, change_count: 2, corrigenda_count: 1 });
    expect(html).toContain("4 documents");
    expect(html).toContain("1 corrigendum · 2 changes");
    expect(html.match(/href="\/tender\//g)).toHaveLength(1);
  });

  it("does not encourage action on withdrawn, superseded or elapsed notices", () => {
    const meeting = { pre_bid_meeting_at: "2026-03-02T04:30:00Z" };
    for (const fields of [{ status: "cancelled" }, { replaced_by: "SOL/2" }, { closing_at: "2026-03-01T08:30:00Z" }]) {
      expect(render({ ...meeting, ...fields })).not.toMatch(/days left|closes today|Pre-bid/);
    }
    expect(render({ replaced_by: "SOL/2" })).toContain("Replaced by SOL/2");
  });

  it("counts simultaneous field updates as one observation on legacy records", () => {
    const detected_at = "2026-03-01T10:00:00Z";
    const html = render({ changes: [
      { detected_at, field: "dates.bid_submission_end", summary: "Deadline extended" },
      { detected_at, field: "financial.emd_amount", summary: "Deposit adjusted" },
    ] });
    expect(html).toContain("1 change");
    expect(html).not.toContain("2 changes");
  });

  it("keeps profile reasons distinct from search fields and includes the source condition text", () => {
    const html = render(
      { turnover_requirement: "Two crore", experience_requirement: "Three years" },
      { matchField: "reference", match: { score: 55, reasons: ["Preferred state"] } },
    );
    expect(html).toContain("Matched on reference");
    expect(html).toContain("55% profile match");
    expect(html).toContain("Preferred state");
    expect(html).toContain("Two crore");
    expect(html).toContain("Three years");
  });
});
