import { expect, test } from "@playwright/test";

const active = {
  source: "cppp_epublish", id: "lighting", title: "Lighting in Mumbai", status: "active",
  authority: "Solar Energy Corporation", state: "Maharashtra", aliases: ["SECI000303"],
  ref: "GEM/2026/B/123456", first_seen_at: "2026-01-01T10:00:00Z", closing_at: "2099-12-01T10:00:00Z",
  emd_status: "exempt", value: null, document_text: "Desktop systems", boq_text: "Copper cabling", corrigenda_count: 0,
};
const manifest = {
  generated_at: "2026-12-26T00:00:00Z", total_tenders: 2,
  parts: {
    active: { file: "active-0123456789abcdef.json.gz", count: 1 },
    history: { file: "history-0123456789abcdef.json.gz", count: 1 },
  },
};

test("active results are usable before history arrives and cannot be exported as a complete release", async ({ page }) => {
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  await page.route("**/index/manifest.json", r => r.fulfill({ json: manifest }));
  await page.route("**/index/active-*.json.gz", r => r.fulfill({ json: [active] }));
  await page.route("**/index/history-*.json.gz", async r => {
    await gate;
    await r.fulfill({ json: [{ ...active, id: "archived", status: "closed", title: "Solar installation" }] });
  });
  await page.goto("/discover?q=solar", { waitUntil: "domcontentloaded" });
  try {
    await expect(page.getByText("Lighting in Mumbai")).toBeVisible();
    await expect(page.getByRole("button", { name: "Export CSV" })).toBeDisabled();
    await expect(page.getByText(/Active listings ready/)).toBeVisible();
  } finally { resume(); }
  await expect(page.getByText("Solar installation")).toBeVisible();
  await expect(page.getByRole("button", { name: "Export CSV" })).toBeEnabled();
  await page.getByLabel("Search in", { exact: true }).selectOption("title");
  await expect(page.getByText("Lighting in Mumbai")).toHaveCount(0);
  await expect(page.getByText("Solar installation")).toBeVisible();
});

test("large releases rank on a worker and honour field changes and aliases", async ({ page }) => {
  const others = Array.from({ length: 10_002 }, (_, n) => ({
    ...active, id: `row-${n}`, aliases: [], ref: null, title: "Civil repairs", authority: "PWD", boq_text: null,
  }));
  await page.route("**/index/search-docs.json.gz", r => r.fulfill({ json: [active, ...others] }));
  const started = page.waitForEvent("worker");
  await page.goto("/discover?q=solar");
  await started;
  await expect(page.getByRole("status")).toContainText("1 of 10,003");
  await expect(page.getByRole("status")).not.toContainText("indexing", { timeout: 15_000 });
  await page.getByLabel("Search in", { exact: true }).selectOption("title");
  await expect(page.getByText("No tenders match your search")).toBeVisible();
  await page.getByLabel("Search in", { exact: true }).selectOption("boq");
  const box = page.getByRole("searchbox");
  await box.fill("copper");
  await box.press("Enter");
  await expect(page.getByText("Lighting in Mumbai")).toBeVisible();
  await page.getByLabel("Search in", { exact: true }).selectOption("");
  await box.fill("SECI000303");
  await box.press("Enter");
  await expect(page.getByRole("status")).toContainText("1 of 10,003");
  await expect(page.getByText("Lighting in Mumbai")).toBeVisible();
});

test("the active index cannot enable incomplete exports during the handoff to history", async ({ page }) => {
  const part = manifest.parts;
  const open = Array.from({ length: 1801 }, (_, n) => ({
    ...active, id: "open-" + n, title: "Work " + n, authority: "PWD", aliases: [], ref: null,
  }));
  const closed = Array.from({ length: 8300 }, (_, n) => ({
    ...active, id: "closed-" + n, status: "closed", title: n < 2 ? "Installation" : "Repair", aliases: [], ref: null,
  }));
  await page.route("**/index/manifest.json", r => r.fulfill({ json: {
    ...manifest, total_tenders: open.length + closed.length,
    parts: { active: { ...part.active, count: open.length }, history: { ...part.history, count: closed.length } },
  } }));
  await page.route("**/index/active-*.json.gz", r => r.fulfill({ json: open }));
  await page.route("**/index/history-*.json.gz", r => r.fulfill({ json: closed }));
  await page.addInitScript(() => {
    new MutationObserver(() => {
      const status = document.querySelector<HTMLElement>("main [role=status]")?.innerText;
      if (status?.includes("10,101") && !status.includes("indexing") && !status.startsWith("2 of")) {
        document.documentElement.dataset.incompleteIndex = status;
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  const worker = page.waitForEvent("worker");
  await page.goto("/discover?q=installation");
  await worker;
  await expect(page.getByRole("button", { name: "Export CSV" })).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByRole("status")).toContainText("2 of 10,101");
  expect(await page.locator("html").getAttribute("data-incomplete-index")).toBeNull();
});
