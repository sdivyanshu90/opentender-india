import { test, expect } from "@playwright/test";

test("regional coverage includes gaps and links directly to the filtered results", async ({ page }) => {
  await page.route("**/data/index/manifest.json", r => r.fulfill({ json: { total_tenders: 3 } }));
  const base = { source: "sample_municipal", title: "Repair of public park", status: "active",
    closing_at: "2099-01-03T17:00:00+05:30", state: "Gujarat", authority: "Municipal Corporation" };
  await page.route("**/data/index/search-docs.json.gz", r => r.fulfill({ json: [
    { ...base, id: "park" }, { ...base, id: "oldpark", status: "closed" },
    { ...base, id: "central", state: "Jammu and Kashmir", source: "cppp_epublish", state_inferred: true },
  ] }));
  await page.route("**/data/status-sources.json", r => r.fulfill({ json: { sources: {
    gepnic_jammu_kashmir: { status: "ACTIVE", last_success: "2020-01-01T10:00:00Z", discovered_last_run: 4 },
  } } }));
  await page.goto("/sources?view=states");
  const directory = page.getByRole("region", { name: "State coverage" });
  await expect(directory.getByRole("article")).toHaveCount(36);
  await expect(directory.getByText("2 of 36 regions")).toBeVisible();
  const search = directory.getByRole("searchbox");
  await search.fill("J&K");
  await expect(directory.getByRole("article")).toHaveCount(1);
  await expect(directory.getByText("Active · stale")).toBeVisible();
  await expect(directory.getByText("0 active from state portal · 1 inferred")).toBeVisible();
  await search.fill("Gujarat");
  await directory.getByLabel("Filter states").selectOption("missing");
  const gujarat = directory.getByRole("article", { name: "Gujarat" });
  await expect(gujarat.getByRole("link", { name: "Official portal for Gujarat" })).toHaveAttribute("href", "https://tender.nprocure.com/");
  await gujarat.getByRole("link", { name: "1 active" }).click();
  await expect(page).toHaveURL(/discover\?state=Gujarat&status=active/);
  await expect(page.getByText("Repair of public park", { exact: true })).toHaveCount(1);
  await expect(page.getByText(/Gujarat has no direct state portal feed/)).toBeVisible();
  await page.goBack();
  await expect(search).toHaveValue("Gujarat");
  await expect(directory.getByLabel("Filter states")).toHaveValue("missing");
  await expect(page.getByRole("link", { name: "Atom feeds" })).toHaveAttribute("href", /view=states.*#feeds/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
