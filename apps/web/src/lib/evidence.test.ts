import { describe, expect, it } from "vitest";
import { parseAIAnswer } from "./ai";
import { buildIcs } from "./export";

describe("cited answers", () => {
  const excerpts = [{ doc: "Notice", page: 2, text: "Provide two references at submission." }];
  const citation = { document_title: "Notice", page: 2, quote: "two references" };
  const response = (citations: unknown) => JSON.stringify({ answer: "Two references are required.", citations });
  it("accepts a quote from the referenced page", () => {
    expect(parseAIAnswer(response([citation]), "test", excerpts).citations).toEqual([citation]);
  });
  it("withholds answers lacking matching evidence", () => {
    for (const raw of ["invalid JSON", response([]), response([{ ...citation, page: 1 }]), response([{ ...citation, quote: "ten references" }])])
      expect(parseAIAnswer(raw, "test", excerpts).answer).toBe("Source evidence not located.");
  });
});

it("calendar reminders preserve the portal deadline in UTC", async () => {
  const file = buildIcs([{ uid: "sample", title: "Bid", start: new Date("2026-12-01T12:30:25+05:30"), remind: true }]);
  const text = await file.text();
  expect(text).toContain("DTSTART:20261201T070025Z");
  expect(text).toContain("TRIGGER:-P1D");
});
