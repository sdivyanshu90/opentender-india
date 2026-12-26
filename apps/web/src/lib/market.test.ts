import { describe, expect, it } from "vitest";
import { awardCsv, awardSummary, buyerDirectory, matchesNotice, observedLowest, type Notice } from "./market";
import type { TenderDoc } from "./types";

const work: Notice = {
  id: "OP1", title: "Works", buyer: "Department", project: "Road safety", type: "Contract Award", published: "16-Dec-2026",
  bidders: [
    { name: "One", role: "Awarded", evaluated_price: "INR 16", signed_price: "INR 20" },
    { name: "Two", role: "Evaluated", evaluated_price: "INR 14" },
    { name: "Three", role: "Rejected", evaluated_price: "INR 1" },
  ],
};

describe("award evidence", () => {
  it("distinguishes the observed evaluated minimum from a named winner and supports ties", () => {
    expect(observedLowest(work).map(b => b.name)).toEqual(["Two"]);
    const tied = { ...work, bidders: [...work.bidders!, { name: "Four", role: "Evaluated", evaluated_price: "INR 14" }] };
    expect(observedLowest(tied).map(b => b.name)).toEqual(["Two", "Four"]);
    expect(awardSummary([work], "Two")).toMatchObject({ low: 1, withRecipient: 0, signed: 0 });
  });

  it.each([null, "INR 0.00", "USD 40", "unclear", "15"])("avoids ranking incomplete or incompatible amounts (%s)", value => {
    expect(observedLowest({ ...work, bidders: [work.bidders![0], { name: "Other", role: "Evaluated", evaluated_price: value }] })).toEqual([]);
  });

  it("joins role and supplier on one entry and keeps projects distinct from buyers", () => {
    const matches = (q: string) => matchesNotice(work, new URLSearchParams(q));
    expect(matches("supplier=Two&role=Awarded")).toBe(false);
    expect(matches("supplier=Two&role=lowest&year=2026")).toBe(true);
    expect(matches("buyer=Road+safety")).toBe(false);
    expect(matches("project=Road+safety&buyer=Department")).toBe(true);
  });

  it("counts a supplier once per notice even if it is listed more than once", () => {
    const duplicate = { ...work, bidders: [...work.bidders!, work.bidders![0]] };
    const summary = awardSummary([duplicate, { ...work, id: "OP2" }]);
    expect(summary.history.find(row => row.name === "One")).toEqual({ name: "One", notices: 2, awarded: 2, rejected: 0 });
    expect(summary.history.find(row => row.name === "Three")?.rejected).toBe(2);
  });

  it("separates currency ranges and ignores unspecified values", () => {
    const prices = ["INR 9.10", "USD 1.50", "INR 0", "12000", "INR 15", "USD 1.90"];
    const summary = awardSummary([work, ...prices.map((p, i) => ({ id: String(i), title: "Contracts", awards: [{ name: "Two", signed_price: p }] }))]);
    expect(summary.signed).toBe(5);
    expect(summary.ranges).toEqual([
      { currency: "INR", count: 3, min: 9.1, median: 15, max: 20 },
      { currency: "USD", count: 2, min: 1.5, median: 1.7, max: 1.9 },
    ]);
  });

  it("exports each bidder and notices with no recipient, keeping blanks and neutralizing formulas", async () => {
    const text = await awardCsv([work, { id: "OP2", title: "=TEST()" }]).text();
    expect(text.split("\r\n")).toHaveLength(5);
    expect(text).toContain("Two,Evaluated,,INR 14,,true");
    expect(text).toContain("'=TEST()");
    expect(text).toContain("procurement-detail/OP2");
  });

  it("counts tenders independently of estimates and award status", () => {
    const docs = [{ authority: "A", value: null, status: "active", change_count: 2 },
      { authority: "A", value: 10, status: "awarded" }, { authority: "B", value: null, status: "closed" }] as TenderDoc[];
    expect(buyerDirectory(docs)).toEqual([
      { name: "A", total: 2, active: 1, changed: 1, awarded: 1, disclosed: 1, estimated_inr: 10 },
      { name: "B", total: 1, active: 0, changed: 0, awarded: 0, disclosed: 0, estimated_inr: null },
    ]);
  });
});
