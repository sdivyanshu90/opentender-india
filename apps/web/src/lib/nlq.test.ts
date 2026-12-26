import { describe, expect, it } from "vitest";
import { parseQuery } from "./nlq";

describe("parseQuery (spec #14)", () => {
  it("parses the flagship query without leaking consumed phrases", () => {
    const q = parseQuery("solar EPC Maharashtra above ₹1 Cr closing within 30 days");
    expect(q.keywords).toBe("solar EPC");
    expect(q.state).toBe("Maharashtra");
    expect(q.minValue).toBe(1e7);
    expect(q.closingWithinDays).toBe(30);
  });

  it("handles lakh bounds and this week", () => {
    const q = parseQuery("road works Gujarat above ₹50 lakh closing this week");
    expect(q.minValue).toBe(5_000_000);
    expect(q.closingWithinDays).toBe(7);
    expect(q.state).toBe("Gujarat");
    expect(q.keywords).toBe("road works");
  });

  it("keeps GeM bid numbers and bare digits as keywords", () => {
    expect(parseQuery("GEM/2026/B/8075653").keywords).toBe("GEM/2026/B/8075653");
    expect(parseQuery("GEM/2026/B/8075653").sourceHint).toBeUndefined();
    expect(parseQuery("8075653").keywords).toBe("8075653");
    expect(parseQuery("2026_LSGD_875715_6").keywords).toBe("2026_LSGD_875715_6");
  });

  it("keeps NIT references intact", () => {
    const q = parseQuery("RSRDCC NIT 406/2026-27");
    expect(q.keywords).toBe("RSRDCC NIT 406/2026-27");
    expect(q.minValue).toBeUndefined();
    for (const ref of ["NIT.KERALA.2026", "CPPP:DELHI:25", "GEM-OPEN-2026", "PWD/Jammu/408"]) {
      expect(parseQuery(ref)).toEqual({ keywords: ref });
    }
  });

  it("accepts pasted spacing around GeM separators", () => {
    expect(parseQuery("GEM / 2026 / B / 8368500")).toEqual({ keywords: "GEM/2026/B/8368500" });
    expect(parseQuery("GeM 2026 RA 8368500")).toEqual({ keywords: "GeM/2026/RA/8368500" });
    expect(parseQuery("GEM/2026/B/8368500 -rental")).toEqual({ keywords: "GEM/2026/B/8368500", exclude: "rental" });
  });

  it("only strips the numbers a value phrase consumed", () => {
    const q = parseQuery("road 4075 under 50 lakh");
    expect(q.maxValue).toBe(5_000_000);
    expect(q.keywords).toBe("road 4075");
  });

  it("parses under/below crore and lakh as maxValue", () => {
    expect(parseQuery("bridge works below ₹2 crore").maxValue).toBe(2e7);
    expect(parseQuery("under Rs. 1.5 cr repair").maxValue).toBe(1.5e7);
    expect(parseQuery("repair under 10 lakh").keywords).toBe("repair");
    expect(parseQuery("above 5 lakh below 20 lakh")).toMatchObject({ minValue: 5e5, maxValue: 2e6, keywords: "" });
  });

  it("allows Indian currency grouping and shared units without consuming plain years", () => {
    expect(parseQuery("NIT 2026 under ₹1,25,000")).toEqual({ keywords: "NIT 2026", maxValue: 125000 });
    expect(parseQuery("roads between 10 and 50 lakh")).toEqual({ keywords: "roads", minValue: 1e6, maxValue: 5e6 });
    expect(parseQuery("from Rs. 50 lakh to 1.25 crore")).toEqual({ keywords: "", minValue: 5e6, maxValue: 12.5e6 });
    expect(parseQuery("under 2026")).toEqual({ keywords: "under 2026" });
    expect(parseQuery("above 50L")).toEqual({ keywords: "", minValue: 5e6 });
    expect(parseQuery("between ₹10 and ₹50 lakh")).toEqual({ keywords: "", minValue: 1e6, maxValue: 5e6 });
    expect(parseQuery("between ₹50,000 and ₹1 crore")).toEqual({ keywords: "", minValue: 50_000, maxValue: 1e7 });
  });

  it("keeps status and tomorrow separate from the work being sought", () => {
    expect(parseQuery("active solar tenders closing tomorrow")).toEqual({
      keywords: "solar", status: "active", closingTomorrow: true,
    });
    expect(parseQuery("open solar GeM bids")).toEqual({ keywords: "solar", status: "active", sourceHint: "gem_bids" });
    expect(parseQuery("closed road tenders in Kerala")).toEqual({ keywords: "road", status: "closed", state: "Kerala" });
    expect(parseQuery("open gym tenders")).toEqual({ keywords: "open gym" });
    expect(parseQuery("closed circuit camera tenders")).toEqual({ keywords: "closed circuit camera" });
  });

  it("separates explicit status and deadline phrases from ordinary keywords", () => {
    expect(parseQuery("open tenders in Tamilnadu closing today")).toEqual({
      keywords: "", state: "Tamil Nadu", status: "active", closingWithinDays: 0,
    });
    expect(parseQuery("closed tenders in Daman and Diu")).toEqual({
      keywords: "", state: "Dadra and Nagar Haveli and Daman and Diu", status: "closed",
    });
    expect(parseQuery("open gym Kerala, closing in 12 days")).toEqual({
      keywords: "open gym", state: "Kerala", closingWithinDays: 12,
    });
    expect(parseQuery("closed circuit cameras")).toEqual({ keywords: "closed circuit cameras" });
  });

  it("maps Jammu and Kashmir variants to the canonical state", () => {
    for (const s of ["Jammu and Kashmir", "J&K", "Jammu & Kashmir", "kashmir"]) {
      const q = parseQuery(`road repair ${s}`);
      expect(q.state).toBe("Jammu and Kashmir");
      expect(q.keywords).toBe("road repair");
    }
  });

  it("detects a state typed alone and keeps the rest", () => {
    const q = parseQuery("Kerala");
    expect(q.state).toBe("Kerala");
    expect(q.keywords).toBe("");
  });

  it("recognises standalone portal words only", () => {
    expect(parseQuery("GeM laptop").sourceHint).toBe("gem_bids");
    expect(parseQuery("GeM bids")).toEqual({ keywords: "", sourceHint: "gem_bids" });
    expect(parseQuery("GeM laptop").keywords).toBe("laptop");
    expect(parseQuery("IREPS signalling tenders").sourceHint).toBe("ireps_works");
    expect(parseQuery("railway track").sourceHint).toBeUndefined();
  });

  it("preserves quoted phrases and parses exclusions before state and amount hints", () => {
    expect(parseQuery('"Kerala Water Authority" in Delhi -Goa -"under 5 lakh" repair-maintenance')).toEqual({
      keywords: '"Kerala Water Authority" repair-maintenance', state: "Delhi", exclude: 'Goa, "under 5 lakh"',
    });
    expect(parseQuery('"GeM" "supply of pumps"')).toEqual({ keywords: '"GeM" "supply of pumps"' });
    expect(parseQuery("NIT 45/2026-27 -2025")).toEqual({ keywords: "NIT 45/2026-27 -2025" });
  });

  it("plain keyword queries pass through", () => {
    expect(parseQuery("hospital equipment maintenance").keywords).toBe(
      "hospital equipment maintenance",
    );
  });
});
