import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("profile edits preserve typed phrases, validation and key removal in a second tab", async ({ page, context, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto("/for-you");
  const interests = page.getByLabel("Industries");
  await interests.pressSequentially("medical equipment, solar");
  await expect(interests).toHaveValue("medical equipment, solar");
  await page.getByLabel("Minimum contract size").fill("200");
  await page.getByLabel("Maximum contract size").fill("100");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByRole("alert")).toContainText("Minimum contract size");
  await page.getByLabel("Maximum contract size").fill("400");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(interests).toHaveCount(0);
  await page.goto("/settings");
  await expect(interests).toHaveValue("medical equipment, solar");
  await page.getByRole("button", { name: "Delete profile" }).click();
  await expect(interests).toHaveValue("");
  const key = page.getByLabel("Your OpenRouter API key");
  await key.fill("synthetic-placeholder");
  await page.getByRole("button", { name: "Save key" }).click();
  await expect(key).toHaveValue("");

  const second = await context.newPage();
  await second.goto("/settings");
  const remove = { name: "Remove", exact: true };
  await expect(second.getByRole("button", remove)).toBeVisible();
  await page.getByRole("button", remove).click();
  await second.getByLabel("Industries").fill("transport");
  await second.getByRole("button", { name: "Save profile" }).click();
  await page.reload();
  await expect(interests).toHaveValue("transport");
  await expect(page.getByRole("button", remove)).toHaveCount(0);
});

test("importing a profile and saved search backup twice reports the actual records restored", async ({ page }) => {
  const backup = {
    profile: { industries: ["solar"] },
    savedSearches: [{ id: "s1", name: "Solar bids", createdAt: 1, query: "q=solar" }],
    bookmarks: { id: { at: 1, notes: "Original", status: "new" } },
  };
  const file = { name: "test.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)) };
  await page.goto("/saved");
  const input = page.getByLabel("Backup file");
  await input.setInputFiles(file);
  await expect(page.getByText(/Restored 1 bookmark and 1 saved search/)).toContainText("Restored your company profile");
  await page.getByLabel("Private notes").fill("Newer local note");
  await input.setInputFiles(file);
  await expect(page.getByText(/No changes. This backup/)).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Private notes")).toHaveValue("Newer local note");
  await expect(page.getByText("Solar bids", { exact: true })).toHaveCount(1);
});

test("saved bids retain work when a tender is cancelled, replaced or archived", async ({ page }) => {
  const now = Date.now();
  const day = (offset: number) => new Date(now + offset * 86_400_000).toISOString();
  const tender = {
    id: "original", title: "Solar modules", tender_number: "TEST/7011", status: "active",
    first_seen_at: day(-1), closing_at: day(5), source: "state_portal", corrigenda_count: 0,
  };
  let release: object[] = [tender];
  await page.route("**/data/index/manifest.json", route => route.fulfill({ json: { generated_at: day(0) } }));
  await page.route("**/data/index/search-docs.json.gz", route => route.fulfill({ json: release }));
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();

  await page.goto("/discover?status=active");
  await page.locator('button[aria-label^="Bookmark"]').first().click();
  await click("Save this search");
  await page.getByLabel("Saved search name").fill("Open bids");
  await click("Save");
  await page.getByRole("link", { name: "Saved", exact: true }).click();
  await page.getByLabel("Bid owner").fill("Sam");
  await page.getByLabel("Private notes").fill("Bring originals");
  await page.getByLabel("Follow-up date").fill(day(-2).slice(0, 10));
  await page.getByText("Bid tasks").click();
  await page.getByLabel("Task", { exact: true }).fill("Get quote");
  await page.getByLabel("Task owner").fill("Raj");
  await page.getByLabel("Due date").fill(day(1).slice(0, 10));
  await page.getByLabel("Evidence or instructions").fill("RFQ page 9");
  await click("Add task");
  await page.getByLabel("Task status for Get quote").selectOption("reviewed");
  await expect(page.getByText(/Overdue/)).toBeVisible();

  const [backup] = await Promise.all([page.waitForEvent("download"), click("Backup JSON")]);
  const data = JSON.parse(await readFile((await backup.path())!, "utf8"));
  expect(data.bookmarks.original.tasks[0]).toMatchObject({ owner: "Raj", evidence: "RFQ page 9", status: "reviewed" });
  expect(data.prefs).toBeUndefined();

  release = [{ ...tender, id: "final", previous_ids: ["original"], closing_at: day(9),
    status: "cancelled", replaced_by: "TEST/7012" }];
  await page.reload();
  await expect(page.getByRole("link", { name: "Solar modules" })).toHaveAttribute("href", "/tender/final");
  await expect(page.getByLabel("Bid owner")).toHaveValue("Sam");
  await expect(page.getByText(/Bid deadline changed/)).toBeVisible();
  await expect(page.getByText(/Follow-up reminders paused/)).toBeVisible();
  await expect(page.getByText(/Find replacement/)).toBeVisible();
  await expect(page.getByText(/Overdue/)).toHaveCount(0);
  await click("Mark reviewed");
  await click("Check new matches and changes");
  await expect(page.getByText(/0 new matches · 1 updated/)).toBeVisible();
  await click("Mark reviewed");
  await page.reload();
  await click("Check new matches and changes");
  await expect(page.getByText(/0 new matches · 0 updated/)).toBeVisible();
  await expect(page.getByText("Changes to review")).toHaveCount(0);

  release = [];
  await page.reload();
  await expect(page.getByText(/missing from the current release/)).toBeVisible();
  await expect(page.getByLabel("Private notes")).toHaveValue("Bring originals");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});
