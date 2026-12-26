import { describe, expect, it } from "vitest";
import { matchTender } from "./match";
import type { CompanyProfile } from "./store";
import type { TenderDoc } from "./types";

const profile: CompanyProfile = {
  industries: ["roads"], services: [], productCategories: [], preferredStates: [],
  certifications: [], pastProjectKeywords: [], startup: true, msme: true,
};
const tender = { title: "Road upgrade", category: "Civil works", status: "active" } as TenderDoc;

describe("local profile matching", () => {
  it("uses whole interests, including plurals and multi-word categories", () => {
    expect(matchTender(tender, profile).score).toBe(100);
    expect(matchTender({ ...tender, title: "Broadcasting facility" }, { ...profile, industries: ["IT"] }).score).toBe(0);
    expect(matchTender({ ...tender, title: "Broadcasting facility" }, profile).score).toBe(0);
    expect(matchTender(tender, { ...profile, industries: ["civil-works"] }).score).toBe(100);
  });

  it("requires a matching interest when one is specified and normalizes preferred states", () => {
    const state = { ...profile, preferredStates: ["J&K"] };
    const doc = { ...tender, state: "JAMMU AND KASHMIR" };
    expect(matchTender(doc, state).score).toBe(100);
    expect(matchTender({ ...doc, title: "IT support" }, state).score).toBe(0);
    expect(matchTender(doc, { ...state, industries: [] }).score).toBe(100);
  });

  it("ignores unsupported profile traits and never assumes an unknown contract size fits", () => {
    const size = { ...profile, industries: [], maxContractSize: 100 };
    expect(matchTender(tender, { ...profile, industries: [] }).score).toBe(0);
    expect(matchTender(tender, size).score).toBe(0);
    expect(matchTender({ ...tender, value: 100 }, size).score).toBe(100);
    expect(matchTender({ ...tender, value: 101 }, size).score).toBe(0);
  });

  it("omits cancelled, replaced and expired notices", () => {
    expect(matchTender({ ...tender, status: "cancelled" }, profile).score).toBe(0);
    expect(matchTender({ ...tender, replaced_by: "NEW" }, profile).score).toBe(0);
    expect(matchTender({ ...tender, closing_at: "2020-02-01" }, profile, Date.parse("2020-02-02")).score).toBe(0);
  });
});
