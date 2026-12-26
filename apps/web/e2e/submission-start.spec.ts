import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { TenderDoc } from "../src/lib/types";

test("upcoming Surat work shows the submission start from its detail file separately from bid opening", async ({ page }) => {
  const notice: TenderDoc = {
    id: "ab-sample", source: "sample_municipal", authority: "Surat Municipal Corporation", state: "Gujarat",
    title: "Sample depot work", status: "unknown", url: "https://portal.example/tenders",
    tender_number: null, ref: null, category: null, type: null, value: null, emd: null, published_at: null,
    first_seen_at: "2098-12-26T11:00:00+05:30", closing_at: "2099-01-13T18:00:00+05:30", corrigenda_count: 0,
  };
  await page.route("**/data/index/manifest.json", route => route.fulfill({ json: {} }));
  await page.route("**/data/index/search-docs.json.gz", route => route.fulfill({ json: [notice] }));
  await page.route("**/data/details/ab.json.gz", route => route.fulfill({ json: {
    [notice.id]: { bid_start_at: "2098-12-28T05:30:00Z", opening_at: "2099-01-15T10:00:00+05:30" },
  } }));
  await page.goto("/tender/ab-sample");
  await expect(page.getByText("Bid submission starts").locator("..")).toContainText(/28 Dec 2098, 11:00 am IST/i);
  await expect(page.getByText("Scheduled opening").locator("..")).toContainText(/15 Jan 2099, 10:00 am IST/i);
  await expect(page.getByText("Recorded closing").locator("..")).toContainText(/13 Jan 2099, 06:00 pm IST/i);
  await expect(page.getByRole("button", { name: "Add to calendar" })).toHaveCount(0);
  const event = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const csv = await readFile(await (await event).path(), "utf8");
  expect(csv).toContain("bid_start_at,2098-12-28T05:30:00Z");
});
