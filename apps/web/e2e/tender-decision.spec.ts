import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { TenderDoc } from "../src/lib/types";

const replacement: TenderDoc = {
  id: "sample-new", source: "cppp_epublish", authority: "Sample buyer", state: null,
  tender_number: "GEM/2099/B/100002", ref: "2099_TEST_1", aliases: ["BUYER-100", "2099_TEST_1"],
  title: "Desktop purchase", type: "goods", category: "IT", value: null, emd: null, emd_status: "exempt",
  quantity: 55, performance_security_pct: 3, fee: 29500, fee_status: "fixed", status: "active",
  replaces: "GEM/2099/B/100001", url: "https://portal.example/2",
  submission_url: "https://bidplus.gem.gov.in/showbidDocument/1234",
  published_at: "2098-12-25T05:30:00+05:30", first_seen_at: "2098-12-27T06:10:00+05:30",
  last_seen_at: "2098-12-30T06:10:00+05:30", closing_at: "2099-01-15T15:00:00+05:30",
  offline_at: "2099-01-19T17:00:00+05:30", pre_bid_meeting_at: "2099-01-08T10:00:00+05:30",
  turnover_requirement: "Average for three years",
  evidence: [{ field: "emd", text: "No deposit required", url: "https://buyer.example/notice.pdf#page=3" }],
  documents: [{ title: "Supplier requirements", source_url: "https://buyer.example/notice.pdf", text_extracted: true }],
  corrigenda_count: 0, change_count: 1,
  changes: [
    { detected_at: "2098-12-30T05:30:00Z", field: "dates.bid_submission_end", summary: "Extended", old: "2099-01-10T12:00:00+05:30", new: "2099-01-15T15:00:00+05:30" },
    { detected_at: "2098-12-30T05:30:00Z", field: "dates.bid_opening_at", summary: "Opening rescheduled" },
  ],
};

const original: TenderDoc = {
  ...replacement, id: "sample-old", previous_ids: ["provisional"], tender_number: "GEM/2099/B/100001",
  title: "Original desktop purchase", status: "cancelled", replaced_by: replacement.tender_number!,
  replaces: undefined, url: "https://portal.example/1",
};

test("a cancelled deep link waits for history and leads to its active replacement", async ({ page }) => {
  const active = "active-0123456789abcdef.json.gz";
  const history = "history-0123456789abcdef.json.gz";
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/data/index/manifest.json", route => route.fulfill({ json: {
    generated_at: "2098-12-30T06:10:00+05:30", total_tenders: 2,
    parts: { active: { file: active, count: 1 }, history: { file: history, count: 1 } },
  } }));
  await page.route(`**/data/index/${active}`, route => route.fulfill({ json: [replacement] }));
  await page.route(`**/data/index/${history}`, async route => {
    await gate;
    await route.fulfill({ json: [original] });
  });
  const pending = page.waitForRequest(`**/data/index/${history}`);
  await page.goto("/tender/provisional");
  await pending;
  await expect(page.getByText("Loading tender…")).toBeVisible();
  await expect(page.getByText("Tender not found")).toHaveCount(0);
  release();
  await expect(page.getByText("This tender was cancelled.")).toBeVisible();
  await expect(page.getByRole("button", { name: /calendar|1-day reminder/i })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /open gem portal|bid portal/i })).toHaveCount(0);
  await page.getByRole("link", { name: /view replacement/i }).click();
  await expect(page).toHaveURL(/\/tender\/sample-new$/);
  await expect(page.getByRole("link", { name: /open gem portal/i })).toHaveAttribute("href", "https://bidplus.gem.gov.in/all-bids");
  await expect(page.getByText("Online submission", { exact: true })).toBeVisible();
  await expect(page.getByText("Offline submission", { exact: true })).toBeVisible();
  await expect(page.getByText("BUYER-100")).toHaveCount(1);
  const event = page.waitForEvent("download");
  await page.getByRole("button", { name: "1-day reminder" }).click();
  const calendar = await readFile(await (await event).path(), "utf8");
  expect(calendar.match(/TRIGGER:-P1D/g)).toHaveLength(3);
  expect(calendar).toContain("DTSTART:20990108T043000Z");
  expect(calendar).toContain("DTSTART:20990115T093000Z");
  expect(calendar).toContain("DTSTART:20990119T113000Z");
});

test("observed changes, source evidence and the local checklist survive tab navigation", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.route("**/data/index/manifest.json", route => route.fulfill({ json: {} }));
  await page.route("**/data/index/search-docs.json.gz", route => route.fulfill({ json: [replacement, original] }));
  await page.goto("/tender/sample-new?tab=corrigenda");
  await expect(page.getByText("Published corrigenda · 0")).toBeVisible();
  await expect(page.getByText("Observed changes · 1")).toBeVisible();
  await expect(page.getByText(/Bid closing .*10 Jan 2099.*15 Jan 2099/)).toHaveCount(1);
  await expect(page.getByText("Opening rescheduled")).toHaveCount(1);
  await expect(page.getByText(/has not changed/)).toHaveCount(0);
  await page.getByRole("tab", { name: /corrigenda/i }).press("ArrowLeft");
  await expect(page.getByRole("tab", { name: /documents/i })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("link", { name: /buyer.example.*page 3/ })).toHaveAttribute("href", "https://buyer.example/notice.pdf#page=3");
  await page.getByRole("tab", { name: /eligibility/i }).click();
  await page.getByLabel("Owner", { exact: true }).first().fill("Team A");
  await page.getByLabel("Due date").first().fill("2099-01-06");
  await page.getByLabel("Evidence", { exact: true }).first().fill("Statement p. 6");
  await page.getByLabel("Mark reviewed: Turnover").check();
  await page.getByRole("tab", { name: /timeline/i }).click();
  await page.getByRole("tab", { name: /eligibility/i }).click();
  await expect(page.getByLabel("Mark reviewed: Turnover")).toBeChecked();
  const event = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export checklist" }).click();
  const csv = await readFile(await (await event).path(), "utf8");
  expect(csv).toContain("Team A,2099-01-06,Statement p. 6,true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("comparison reconciles previous IDs, preserves missing records and can clear one remaining bid", async ({ page }) => {
  await page.route("**/data/index/manifest.json", route => route.fulfill({ json: {} }));
  await page.route("**/data/index/search-docs.json.gz", route => route.fulfill({ json: [replacement, original] }));
  await page.addInitScript(() => sessionStorage.setItem("opentender-compare", JSON.stringify(["provisional", "sample-old", "missing", "sample-new"])));
  await page.goto("/compare");
  await expect(page.getByRole("columnheader", { name: /Original desktop/ })).toHaveCount(1);
  const width = await page.getByRole("columnheader", { name: "Attribute" }).evaluate(el => el.clientWidth);
  expect(width).toBeGreaterThanOrEqual(100);
  await expect(page.getByText("missing", { exact: true })).toBeVisible();
  await expect(page.getByRole("row", { name: /EMD/ })).toContainText("Exempt");
  await expect(page.getByRole("row", { name: /Offline submission/ })).toContainText("19 Jan 2099");
  await expect(page.getByRole("row", { name: /Deadline/ })).toContainText("IST");
  await expect(page.getByRole("row", { name: /Turnover/ })).toContainText("Average for three years");
  await page.getByRole("button", { name: "Remove missing" }).click();
  await page.getByRole("button", { name: "Remove Original desktop purchase" }).click();
  await expect(page.getByText("Select at least one more tender")).toBeVisible();
  await page.getByRole("button", { name: "Clear all" }).click();
  await expect(page.getByText("No tenders selected")).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("opentender-compare")!))).toEqual([]);
});

test("documents recover from temporary failure and distinguish multiple portal-only files", async ({ page }) => {
  const tender = { ...replacement, source: "gepnic_up", documents: undefined, document_count: 2 };
  await page.route("**/data/index/manifest.json", route => route.fulfill({ json: {} }));
  await page.route("**/data/index/search-docs.json.gz", route => route.fulfill({ json: [tender] }));
  let attempts = 0;
  await page.route("**/data/details/sa.json.gz", route => {
    if (!attempts++) return route.fulfill({ status: 503 });
    return route.fulfill({ json: { [tender.id]: { documents: [
      { title: "Specifications.pdf", source_url: tender.url },
      { title: "Price list.xls", source_url: tender.url },
    ] } } });
  });
  await page.goto("/tender/sample-new?tab=documents");
  await expect(page.getByText("Details unavailable")).toBeVisible();
  await page.getByRole("button", { name: "Retry details" }).click();
  await expect(page.getByRole("tabpanel").getByRole("link", { name: /Open portal/ })).toHaveCount(2);
  await expect(page.getByRole("tabpanel")).toContainText("Specifications.pdf");
  await expect(page.getByRole("tabpanel")).toContainText("Price list.xls");
  expect(attempts).toBe(2);
});

test("duplicate extractions do not inflate or cross-check eligibility", async ({ page }) => {
  const row = { requirement: "ISO certificate", value: "9001", mandatory: true, source_page: 1 };
  const tender = { ...replacement, ai: { eligibility: { requirements: [row, row, { ...row, source_page: 2 }] } } };
  await page.route("**/data/index/manifest.json", route => route.fulfill({ json: {} }));
  await page.route("**/data/index/search-docs.json.gz", route => route.fulfill({ json: [tender] }));
  await page.goto("/tender/sample-new?tab=eligibility");
  const checks = page.getByLabel("Mark reviewed: ISO certificate");
  await expect(checks).toHaveCount(2);
  await checks.first().check();
  await expect(checks.nth(1)).not.toBeChecked();
  await expect(page.getByText(/1 of 4 reviewed/)).toBeVisible();
});

test("Copilot settings link closes the overlay and answers stay scoped to the current request", async ({ page }) => {
  const requests: string[] = [];
  // The fake key must never leave the browser. Intercept every external request.
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return route.continue();
    if (url.hostname !== "openrouter.ai") return route.abort();
    requests.push(route.request().postData()!);
    if (requests.length > 1) return route.fulfill({ status: 503, json: {} });
    return route.fulfill({ json: { choices: [{ message: { content: JSON.stringify({
      answer: "This bid is cancelled.", citations: [{ document_title: "Tender metadata", quote: "cancelled" }],
    }) } }] } });
  });
  await page.route("**/data/index/manifest.json", route => route.fulfill({ json: {} }));
  await page.route("**/data/index/search-docs.json.gz", route => route.fulfill({ json: [original] }));
  await page.route("**/data/index/chunks/**", route => route.fulfill({ status: 404 }));
  const detail = "/tender/provisional?tab=eligibility";
  await page.goto(detail);
  const panel = page.getByRole("complementary", { name: "Tender Copilot" });
  const open = page.getByRole("button", { name: "Ask AI about this tender" });
  await open.click();
  await panel.getByRole("link", { name: /Settings/ }).click();
  await expect(panel).toBeHidden();
  await page.getByLabel("Your OpenRouter API key").fill("fake-key-only");
  await page.getByRole("button", { name: "Save key" }).click();
  await page.goBack();
  await open.click();
  await expect(panel.getByText(/Enable public tender AI/)).toBeVisible();
  expect(requests).toHaveLength(0);
  await panel.getByRole("link", { name: /privacy settings/ }).click();
  await page.getByRole("radio", { name: /Public tender AI/ }).check();
  await page.goBack();
  await page.getByLabel("Owner", { exact: true }).first().fill("Private checklist value");
  await open.click();
  await expect(panel.getByText(/What turnover is required/)).toBeVisible();
  const question = panel.getByLabel("Ask about this tender");
  await expect(question).toBeInViewport();
  await question.fill("Is bidding open?");
  await question.press("Enter");
  await expect(panel.getByText("This bid is cancelled.")).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(requests[0]).toContain("cancelled");
  expect(requests[0]).not.toContain("Private checklist value");
  await question.fill("What is the replacement?");
  await question.press("Enter");
  await expect(panel.getByText(/AI request failed/)).toBeVisible();
  await expect(panel.getByText("This bid is cancelled.")).toHaveCount(0);
});

test("precomputed AI evidence avoids invented PDF deep links and marks empty summaries as pending", async ({ page }) => {
  const title = "Tendernotice_1.pdf";
  const portal = "https://portal.example/app";
  const doc = {
    ...replacement, url: portal, source: "gepnic_odisha",
    documents: [{ title, source_url: "https://portal.example/app?service=direct&session=T" }],
    ai: { summary: {
      opportunity: { value: "Buy desktop computers", confidence: 0.9, citation: { document_title: title, page: 4 } },
      buyer: { value: "Uncited buyer name", confidence: 0.99 },
    } },
  };
  await page.route("**/data/index/manifest.json", route => route.fulfill({ json: {} }));
  await page.route("**/data/index/search-docs.json.gz", route => route.fulfill({ json: [doc, { ...original, ai: { summary: {} } }] }));
  await page.goto("/tender/sample-new?tab=ai");
  const panel = page.getByRole("tabpanel");
  await expect(panel.getByRole("link", { name: /page 4.*Open portal/ })).toHaveAttribute("href", portal);
  await expect(panel.getByText("Uncited buyer name")).toHaveCount(0);
  await expect(panel).toContainText("Source evidence not located.");
  await page.goto("/tender/sample-old?tab=ai");
  await expect(panel).toContainText("AI analysis pending");
});

test("incomplete details never prevent using the official notice or loading another bid", async ({ page }) => {
  await page.route("**/data/index/manifest.json", route => route.fulfill({ json: {} }));
  await page.route("**/data/index/search-docs.json.gz", route => route.fulfill({
    json: [original, replacement].map(doc => ({ ...doc, documents: undefined, changes: undefined })),
  }));
  await page.route("**/data/details/sa.json.gz", route => route.fulfill({
    json: {
      [original.id]: { documents: [null] },
      [replacement.id]: { documents: [{ title: "Unknown source", source_url: "javascript:void(0)" }] },
    },
  }));
  await page.goto("/tender/sample-old?tab=documents");
  await expect(page.getByText("Details unavailable")).toBeVisible();
  await expect(page.getByRole("link", { name: /View official tender/ }).first()).toHaveAttribute("href", original.url);
  await page.getByRole("link", { name: /view replacement/i }).click();
  await page.getByRole("tab", { name: /documents/i }).click();
  await expect(page.getByRole("tabpanel")).toContainText("No direct link recorded");
  await expect(page.locator('a[href^="javascript:"]')).toHaveCount(0);
});

test("a day-only bid cutoff stays uncertain through the evening in India", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2099-01-15T23:59:59+05:30"));
  const doc = { ...replacement, closing_at: "2099-01-15", pre_bid_meeting_at: null, offline_at: undefined,
    buyer_title: "Supply of workstations", mirror_source: "cppp_state" };
  await page.route("**/data/index/manifest.json", route => route.fulfill({ json: {} }));
  await page.route("**/data/index/search-docs.json.gz", route => route.fulfill({ json: [doc] }));
  await page.goto("/tender/sample-new");
  await expect(page.getByText("15 Jan 2099 · Time not listed")).toBeVisible();
  await expect(page.getByText(/Buyer’s title.*Supply of workstations/)).toBeVisible();
  await expect(page.getByRole("button", { name: /calendar|1-day reminder/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /open gem portal|bid portal/i })).toHaveCount(0);
  const event = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const csv = await readFile(await (await event).path(), "utf8");
  expect(csv).toContain("status,unknown");
  expect(csv).toContain("buyer_title,Supply of workstations");
  expect(csv).toContain("mirror_source,cppp_state");
  expect(csv).toContain("closing_at,2099-01-15\r\n");
});
