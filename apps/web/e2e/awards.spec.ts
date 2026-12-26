import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("distinguishes official award, observed evaluated minimum and register values", async ({ page }) => {
  const notices = [
    { id: "OP101", title: "Works order", country: "India", type: "Contract Award", project: "Solar", published: "16-Dec-2026",
      bidders: [{ name: "Alpha", role: "Awarded", evaluated_price: "INR 240", signed_price: "INR 245" },
        { name: "Beta", role: "Evaluated", evaluated_price: "INR 230" }] },
    { id: "MSTC/HO/1", title: "IT purchase", type: "Contract Award", buyer: "MSTC Limited", reference: "GEM/2026/B/1234",
      source: "mstc", award_date: "2026-03-19", contract_value: "12345", awarded_to_l1: true,
      bidders: [{ name: "Gamma", role: "Awarded" }] },
  ];
  await page.route("**/data/india-awards.json", route => route.fulfill({ json: { generated_at: "2026-12-01", notices } }));
  await page.goto("/awards");
  await expect(page.getByText("Lowest observed", { exact: true })).toBeVisible();
  await expect(page.getByText(/Contract value 12345 .*currency unspecified/)).toBeVisible();
  await expect(page.getByRole("link", { name: /IT purchase/ })).toHaveAttribute("href", /mstcindia\.co\.in/);
  await page.getByText("Compare suppliers on matching notices").click();
  await expect(page.getByRole("row", { name: /Alpha 1 1 0/ })).toBeVisible();
  const supplierExport = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export all suppliers CSV" }).click();
  expect(await readFile(await (await supplierExport).path(), "utf8")).toContain("Beta,1,0,0");
  await page.getByLabel("All projects").selectOption("Solar");
  await page.getByRole("button", { name: "Beta", exact: true }).click();
  await page.getByLabel("Bidder role").selectOption("Awarded");
  await expect(page.getByText("0 matching notices")).toBeVisible();
  await page.getByLabel("Bidder role").selectOption("lowest");
  await expect(page.getByText("1 matching notices")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export notices CSV" }).click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv).toContain("Alpha,Awarded");
  expect(csv).toContain("Beta,Evaluated");
  expect(csv).not.toContain("Gamma");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.getByLabel("All sources").selectOption("mstc");
  await expect(page.getByText("1 matching notices")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("buyer activity separates tender estimates and awarded status and opens the original filter", async ({ page }) => {
  const notices = [
    { id: "n1", title: "Solar pumps", authority: "State || Water", status: "active", value: 500000, source: "dept" },
    { id: "n2", title: "Battery maintenance", authority: "State || Water", status: "awarded", source: "dept" },
    { id: "n3", title: "Roads", authority: "Roads agency", status: "active", source: "dept" },
  ];
  await page.route("**/data/index/search-docs.json.gz", route => route.fulfill({ json: notices }));
  await page.goto("/buyers");
  await page.getByLabel("Search buyers").fill("Water");
  await expect(page.getByText("₹5 L estimated across 1 tender")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export buyers CSV" }).click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv).toContain("State || Water,2,1,0,1,1,500000");
  expect(csv).not.toContain("Roads agency");
  await page.getByRole("link", { name: "1 marked awarded" }).click();
  await expect(page).toHaveURL(/buyer=State\+%7C%7C\+Water&status=awarded/);
  await expect(page.getByText("Battery maintenance").first()).toBeVisible();
});
