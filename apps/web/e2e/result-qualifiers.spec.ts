import { expect, test } from "@playwright/test";

test("result conditions and recorded activity open without losing the search", async ({ page }) => {
  const tender = {
    id: "solar", title: "Solar roof installation", source: "state_portal", status: "active",
    state: "Kerala", authority: "Public Works", tender_number: "SOL/1", value: 1_000_000,
    emd_status: "conditional", turnover_requirement: "Average turnover of 30 lakh over three years",
    first_seen_at: new Date().toISOString(), closing_at: new Date(Date.now() + 86400000).toISOString(),
    documents: [{ title: "Roof specifications.pdf", type: "nit" }], document_count: 1,
    corrigenda_count: 1, change_count: 2,
  };
  await page.route("**/data/index/manifest.json", route => route.fulfill({ json: {} }));
  await page.route("**/data/index/search-docs.json.gz", route => route.fulfill({ json: [tender] }));
  await page.goto("/discover?q=solar");

  const result = page.locator("main article, main tbody tr").filter({ hasText: tender.title });
  await expect(result).toHaveCount(1);
  await expect(result).toContainText("EMD Conditional");
  await result.getByText("Turnover", { exact: true }).first().press("Enter");
  await expect(result.getByText(tender.turnover_requirement)).toBeVisible();

  await result.getByRole("button", { name: "1 document", exact: true }).click();
  await expect(page.getByRole("tab", { name: /documents/i, selected: true })).toBeVisible();
  await expect(page.getByRole("tabpanel")).toContainText("Roof specifications.pdf");
  await page.getByRole("button", { name: "Back to results" }).click();
  await expect(page).toHaveURL(/\/discover\?q=solar$/);
  await result.getByRole("button", { name: /1 corrigendum · 2 changes/ }).click();
  await expect(page.getByRole("tab", { name: /corrigenda/i, selected: true })).toBeVisible();
  await expect(page.getByRole("tabpanel")).toContainText("Observed changes · 2");
});
