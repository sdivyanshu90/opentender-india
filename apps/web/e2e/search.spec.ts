import { expect, test } from "@playwright/test";

// Control dates and portal fields independently of the day the demo was seeded.
test.beforeEach(async ({ page }) => {
  const now = Date.now();
  const date = (days: number) => new Date(now + days * 86_400_000).toISOString();
  const base = {
    title: "Bridge repairs", authority: "Works department", source: "state_portal",
    state: "Kerala", category: "Civil works", status: "active", value: 5_000_000,
    closing_at: date(2), first_seen_at: date(-1), corrigenda_count: 0,
  };
  const docs = [
    { ...base, id: "a", tender_number: "2026_TEST_123456_1", corrigenda_count: 1 },
    { ...base, id: "b", tender_number: "2026_TEST_123456_2", title: "Bridge survey", value: null, first_seen_at: date(-5), closing_at: date(10) },
    { ...base, id: "c", title: "Bridge repairs in Goa", state: "Goa", closing_at: date(-1) },
  ];
  await page.route("**/data/index/search-docs.json.gz", route => route.fulfill({ json: docs }));
});

test("natural language, decimal value filters and clearing preserve submitted keywords", async ({ page }) => {
  await page.goto("/");
  const search = page.getByRole("searchbox");
  await search.fill("bridge Kerala under 50 lakh closing within 12 days");
  await search.press("Enter");
  await expect(page.getByLabel("State", { exact: true })).toHaveValue("Kerala");
  await expect(page.getByLabel("Closing window")).toHaveValue("12");
  await expect(page.getByTestId("unknown-value-note")).toContainText("1 tender hidden");
  await page.getByRole("button", { name: "Include them" }).click();
  await expect(page.locator('main a[href*="/tender/"]')).toHaveCount(2);
  await page.getByRole("button", { name: "More filters" }).click();
  await page.getByLabel("Min value").fill("0.75");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("alert")).toContainText("Minimum");
  await page.getByLabel("Min value").fill("0.25");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page).toHaveURL(/min=2500000/);
  await page.getByRole("button", { name: "Clear all" }).click();
  await expect(page).toHaveURL(/discover\?q=bridge$/);
  await expect(search).toHaveValue("bridge");
  await expect(page.locator('main a[href*="/tender/"]')).toHaveCount(3);
});

test("keyword queries keep the preset, including when saved and reopened", async ({ page }) => {
  for (const [path, count] of [["new", 2], ["closing-soon", 1], ["changed", 1]] as const) {
    await page.goto(`/${path}?q=bridge`);
    await expect(page.getByRole("status")).toContainText(`${count} of 3`);
    await expect(page.getByRole("status")).not.toContainText("indexing");
    await expect(page.locator('main a[href*="/tender/"]')).toHaveCount(count);
    await expect(page.getByText("Bridge survey", { exact: true })).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Save this search" }).click();
  await page.getByLabel("Saved search name").fill("Revised bridges");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("link", { name: "Saved", exact: true }).click();
  await page.getByLabel("Run saved search Revised bridges").click();
  await expect(page).toHaveURL(/scope=changed/);
  await expect(page.getByRole("status")).toContainText("1 of 3");
  await page.getByRole("link", { name: "Bridge repairs", exact: true }).click();
  await page.getByRole("button", { name: "Back to results" }).click();
  await expect(page).toHaveURL(/scope=changed/);
  await expect(page.getByRole("searchbox")).toHaveValue("bridge");
});

test("keyboard preview leads to the exact lot and escape restores focus", async ({ page }) => {
  await page.goto("/discover");
  const trigger = page.getByRole("button", { name: "Quick search" });
  await trigger.click();
  const box = page.getByRole("combobox", { name: "Search tenders and commands" });
  await box.fill("2026_TEST_123456_2");
  await expect(page.getByRole("option", { name: /Bridge survey/ })).toBeVisible();
  await box.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await box.fill("2026_TEST_123456_2");
  await expect(page.getByRole("dialog").getByRole("option")).toHaveCount(1);
  await box.press("ArrowDown");
  await box.press("Enter");
  await expect(page).toHaveURL(/tender\/b$/);
});

test("mobile More opens the destination menu and cards support comparison", async ({ page }, info) => {
  test.skip(info.project.name !== "chromium-mobile", "Mobile navigation only");
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Closing soon" }).click();
  await page.getByRole("checkbox", { name: /for comparison/ }).check();
  await expect(page.getByRole("link", { name: "Compare (1)" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Quick search" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("going back restores the expanded list and scroll position", async ({ page }) => {
  const rows = Array.from({ length: 65 }, (_, i) => ({
    id: "item" + i, title: "Repair work " + i, source: "state_portal", status: "active",
    first_seen_at: new Date().toISOString(), corrigenda_count: 0,
  }));
  await page.route("**/data/index/search-docs.json.gz", route => route.fulfill({ json: rows }));
  await page.goto("/discover");
  await page.getByRole("button", { name: "Show more" }).click();
  const link = page.getByRole("link", { name: "Repair work 55", exact: true });
  await link.scrollIntoViewIfNeeded();
  await link.click();
  await page.getByRole("button", { name: "Back to results" }).click();
  await expect(link).toBeInViewport();
});

test("the desktop table does not hide deadlines when switching to a phone width", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/discover?q=bridge");
  await expect(page.getByRole("table", { name: "Tender results" })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 760 });
  const result = page.locator("main article").first();
  await expect(result).toBeVisible();
  await expect(result.getByText("Deadline", { exact: true })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole("button", { name: "More filters" }).click();
  await expect(page.getByLabel("State", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Tender status")).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByRole("table", { name: "Tender results" })).toBeVisible();
});
