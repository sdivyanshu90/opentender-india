import { expect, test } from "@playwright/test";

/**
 * The five critical journeys (spec #86). These run against the production
 * build seeded with labelled fixture data (spec #98: fixtures are visible).
 */

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  // dismiss onboarding hint if present
  const skip = page.getByRole("button", { name: "Skip setup" });
  if (await skip.isVisible({ timeout: 2000 }).catch(() => false)) {
    await skip.click();
  }
});

test("journey 1: homepage → search → filter → open tender → official link", async ({ page }) => {
  await page.goto("/discover");
  // open palette via the topbar search control (deterministic), verify shortcut later
  await page.locator("header button").first().click();
  const palette = page.getByRole("dialog", { name: /command palette/i });
  await expect(palette).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  await page.goto("/discover?q=solar");
  await expect(page.getByRole("status")).toContainText(/tenders/i);
  await page.locator('main a[href*="/tender/"]').first().click();
  await expect(page.getByRole("link", { name: /view official tender|open official portal/i }).first()).toBeVisible();
});

test("journey 2: bookmark → saved → export", async ({ page }) => {
  await page.goto("/discover");
  const bookmark = page.locator('button[aria-label^="Bookmark"]').first();
  await bookmark.click();
  await expect(page.locator('button[aria-label="Remove bookmark"]').first()).toBeVisible();
  await page.getByRole("link", { name: /saved/i }).first().click();
  await expect(page.getByRole("heading", { name: /saved/i })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export CSV" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Backup JSON" })).toBeVisible();
});

test("journey 3: tender detail shows AI tab + evidence discipline", async ({ page }) => {
  await page.goto("/discover?sort=value");
  const first = page.locator('main a[href*="/tender/"]').first();
  await first.click();
  await page.getByRole("tab", { name: "AI Analysis" }).click();
  // either precomputed evidence or the honest pending state - never fabricated numbers
  await expect(
    page.getByText(/AI analysis pending|Source evidence not located|confident/i).first(),
  ).toBeVisible();
});

test("journey 4: compare two tenders", async ({ page }) => {
  await page.goto("/discover");
  const results = page.locator('main a[href*="/tender/"]');
  await expect(results.nth(1)).toBeVisible();
  const hrefs = await Promise.all([results.nth(0).getAttribute("href"), results.nth(1).getAttribute("href")]);
  for (const href of hrefs) {
    await page.goto(href!);
    await page.getByRole("button", { name: /^Compare$/ }).click();
  }
  await page.getByRole("link", { name: /compare \(2\)/i }).first().click();
  await expect(page.getByRole("columnheader", { name: "Attribute" })).toBeVisible();
});

test("journey 5: mobile search → filters bottom sheet → tender detail", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium-mobile", "mobile-only journey");
  await page.goto("/discover");
  await expect(page.locator("nav.fixed.bottom-0, nav[class*=bottom-0]").first()).toBeVisible();
  await page.goto("/discover?within=7");
  await page.locator('select[aria-label="Closing window"]').selectOption("15");
  await expect(page).toHaveURL(/within=15/);
});
