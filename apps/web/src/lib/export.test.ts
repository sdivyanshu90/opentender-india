import { describe, expect, it } from "vitest";
import { buildCsv, buildIcs, buildTendersJson, tenderExportRows } from "./export";

describe("exported files", () => {
  it("quotes headers and protects formula-like text behind whitespace without changing numbers", async () => {
    const data = await buildCsv([
      { "title,ref": "  =1+1", title: "\n +12", cost: -20 },
      { "title,ref": "@A1", title: "a\"b", cost: 0 },
    ], ["title,ref", "title", "cost"]).text();
    expect(data).toBe("\"title,ref\",title,cost\r\n'  =1+1,\"'\n +12\",-20\r\n'@A1,\"a\"\"b\",0");
  });

  it("does not export a superseded bid as active or conditional fees as fixed amounts", async () => {
    const [row] = tenderExportRows([{
      id: "original", status: "active", replaced_by: "next", emd_status: "conditional", emd: 1000,
      fee_status: "exempt", fee: 0, url: "javascript:alert(1)", submission_url: "https://portal.example/app",
    }]);
    expect(row).toMatchObject({ status: "replaced", emd: null, fee: null, url: null, submission_url: null });
    const data = JSON.parse(await buildTendersJson([{ status: "active", fee: 0, closing_at: "2001-01-02T00:00:00Z" }]).text());
    expect(data[0]).toMatchObject({ status: "closed", fee: 0, emd: null });
  });

  it("folds long UTF-8 titles and preserves valid calendar events when another date is invalid", async () => {
    const title = "निविदा ₹".repeat(25) + "\r\nline 2\rline 3";
    const text = await buildIcs([
      { uid: "valid", title, start: new Date("2099-01-01T10:00:00Z"), remind: true, url: "javascript:test" },
      { uid: "bad", title: "Invalid", start: new Date(NaN) },
    ]).text();
    expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(text).not.toContain("javascript");
    expect(text).toMatch(/END:VCALENDAR\r\n$/);
    for (const line of text.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(text.replace(/\r\n /g, "")).toContain("SUMMARY:" + "निविदा ₹".repeat(25) + "\\nline 2\\nline 3");
  });
});
