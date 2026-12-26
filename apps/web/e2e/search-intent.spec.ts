import { expect, test } from "@playwright/test";

test("active bids closing tomorrow stay distinct from today, a rolling day and cancelled lots", async ({ page }) => {
  // 23:30 IST near a year boundary makes tomorrow's last hour fall
  // outside the next 24 hours. Pin the clock to keep that distinction.
  await page.clock.setFixedTime(new Date("2026-12-31T18:00:00Z"));
  const bid = {
    source: "cppp_epublish", authority: "Energy board", status: "active", state: "Delhi",
    first_seen_at: "2026-12-30T00:00:00Z", closing_at: "2027-01-01T18:15:00Z", corrigenda_count: 0,
  };
  const docs = [
    { ...bid, id: "tomorrow", title: "Solar panels", aliases: ["GEM/2026/B/1234567"] },
    { ...bid, id: "today", title: "Solar plants", closing_at: "2026-12-31T18:20:00Z" },
    { ...bid, id: "cancelled", title: "Solar power", status: "cancelled" },
    { ...bid, id: "expired", title: "Solar maintenance", closing_at: "2026-12-30T18:20:00Z" },
  ];
  await page.route("**/index/manifest.json", r => r.fulfill({ status: 404 }));
  await page.route("**/index/search-docs.json.gz", r => r.fulfill({ json: docs }));
  await page.goto("/discover");
  const box = page.getByRole("searchbox");
  await box.fill("active solar tenders closing tomorrow");
  await box.press("Enter");
  await expect(page.getByLabel("Closing window")).toHaveValue("tomorrow");
  await expect(page.getByRole("status")).toContainText("1 of 4");
  await expect(page.getByRole("link", { name: "Solar panels" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Remove Closing tomorrow" })).toBeVisible();
  await page.getByLabel("Closing window").selectOption("1");
  await expect(page.getByRole("status")).toContainText("1 of 4");
  await expect(page.getByRole("link", { name: "Solar plants" })).toBeVisible();
  await page.getByRole("button", { name: "Clear all" }).click();
  await box.fill("GEM / 2026 / B / 1234567");
  await box.press("Enter");
  await expect(page.getByRole("link", { name: "Solar panels" })).toBeVisible();
  await expect(box).toHaveValue("GEM/2026/B/1234567");
  await expect(page.getByRole("status")).toContainText("1 of 4");
});

test("a mirrored portal is selectable without duplicating search results", async ({ page }) => {
  const bid = {
    source: "gepnic_defproc", authority: "Works department", status: "active", state: "Delhi",
    first_seen_at: "2026-12-30T00:00:00Z", closing_at: "2099-01-01T10:00:00Z", corrigenda_count: 0,
  };
  await page.route("**/index/manifest.json", r => r.fulfill({ status: 404 }));
  await page.route("**/index/search-docs.json.gz", r => r.fulfill({ json: [
    { ...bid, id: "merged", title: "Pump installation", mirror_source: "cppp_state" },
    { ...bid, id: "direct", title: "Pump maintenance" },
  ] }));
  await page.goto("/discover?q=pump");
  await page.getByRole("button", { name: "More filters" }).click();
  const source = page.locator("select[name=source]");
  await expect(source.locator('option[value="cppp_state"]')).toHaveText("CPPP STATE (1)");
  await source.selectOption("cppp_state");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("status")).toContainText("1 of 2");
  await expect(page.getByRole("link", { name: "Pump installation" })).toBeVisible();
  await page.getByRole("button", { name: "Remove Source: CPPP STATE" }).click();
  await expect(page.locator('main a[href^="/tender/"]')).toHaveCount(2);
});

test("pasted office references agree across deep links, search and the command palette", async ({ page }) => {
  const ref = "NHAI/RO/DL/ Delhi Meerut Expressway/NE-3/IE/RFP";
  const bid = {
    source: "gepnic_central_etenders", authority: "Road division", status: "closed", state: "Uttar Pradesh",
    first_seen_at: "2026-01-01T00:00:00Z", closing_at: "2026-02-01T00:00:00Z", corrigenda_count: 0,
  };
  await page.route("**/index/manifest.json", r => r.fulfill({ status: 404 }));
  await page.route("**/index/search-docs.json.gz", r => r.fulfill({ json: [
    { ...bid, id: "pasted", title: "Expressway inspection", ref },
    { ...bid, id: "other", title: "Scientific instruments", buyer_title: "Grade spectrometer" },
  ] }));
  await page.goto("/discover?q=" + encodeURIComponent(ref));
  const item = page.getByRole("link", { name: "Expressway inspection" });
  await expect(item).toBeVisible();
  await expect(page.getByRole("searchbox")).toHaveValue('"' + ref + '"');
  await page.getByLabel("Search in", { exact: true }).selectOption("title");
  await page.getByRole("searchbox").fill("spectrometer");
  await page.getByRole("searchbox").press("Enter");
  await expect(page.getByRole("link", { name: "Scientific instruments" })).toBeVisible();
  await page.getByLabel("Search in", { exact: true }).selectOption("");
  await page.getByRole("searchbox").fill(ref);
  await page.getByRole("searchbox").press("Enter");
  await expect(item).toBeVisible();
  await page.getByRole("button", { name: "Quick search" }).click();
  const palette = page.getByRole("combobox", { name: "Search tenders and commands" });
  await palette.fill(ref);
  await expect(page.getByRole("option", { name: /Expressway inspection/ })).toBeVisible();
  await palette.press("Enter");
  await expect(item).toBeVisible();
  await expect(page.getByLabel("State", { exact: true })).toHaveValue("");
});
