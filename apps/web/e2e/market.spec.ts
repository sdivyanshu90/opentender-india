import { test, expect } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { readFile } from "node:fs/promises";
import { zipSync, strToU8 } from "fflate";

test("exports the requested PDF pages", async ({ page }) => {
  const pdf = await PDFDocument.create();
  pdf.addPage([100, 200]);
  pdf.addPage([300, 400]);
  await page.goto("/documents");
  await page.getByLabel("PDF documents").setInputFiles({ name: "notice.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) });
  await page.getByLabel("Pages to extract").fill("2,1");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PDF" }).click();
  const result = await PDFDocument.load(await readFile((await (await download).path())!));
  expect(result.getPages().map(p => p.getWidth())).toEqual([300, 100]);
});

test("opens a compressed KML site map", async ({ page }) => {
  const kml = "<kml><Placemark><name>Project site</name><Point><coordinates>77,28,0</coordinates></Point></Placemark></kml>";
  await page.goto("/map");
  await page.locator('input[type=file]').setInputFiles({ name: "site.kmz", mimeType: "application/vnd.google-earth.kmz", buffer: Buffer.from(zipSync({ "doc.kml": strToU8(kml) })) });
  await page.getByLabel("Highlight geometry").selectOption({ label: "Project site" });
  await expect(page.getByText(/first longitude, latitude 77, 28/)).toBeVisible();
});

test("filters World Bank awards by named supplier", async ({ page }) => {
  const rows = ["Buyer A", "Buyer B"].map((buyer, i) => ({ id: "OP" + i, title: "Road construction", buyer, type: "Contract Award", country: "India", awards: [{ name: "Supplier " + i, signed_price: "INR 120000" }] }));
  await page.route("**/data/world-bank.json", route => route.fulfill({ json: { generated_at: "2026-12-01", notices: rows } }));
  await page.goto("/global");
  await page.getByRole("button", { name: "Supplier 0" }).click();
  await expect(page).toHaveURL(/supplier=/);
  await expect(page.getByRole("status").filter({ hasText: "1 matching notices" })).toBeVisible();
  await expect(page.getByText(/Signed price INR 120000/)).toHaveCount(1);
});

test("preserves Indian contract bidder roles and filters participation history", async ({ page }) => {
  const rows = [1, 2].map(i => ({ id: "OP" + i, title: "Engineering " + i, type: "Contract Award", country: "India",
    awards: [], bidders: [{ name: "Bidder " + i, role: "Rejected", opening_price: "INR 28000" }] }));
  await page.route("**/data/india-awards.json", route => route.fulfill({ json: { generated_at: "2026-12-01", notices: rows } }));
  await page.goto("/awards");
  await page.getByRole("button", { name: "Bidder 1" }).click();
  await expect(page.getByText(/Rejected · Bidder 1 · Opening price INR 28000/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Bidder 2" })).toHaveCount(0);
});
