import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Filters } from "../lib/filters";
import type { TenderDoc } from "../lib/types";
import CoverageNotice, { coverageMessage, focusedSource } from "./CoverageNotice";

const data = vi.hoisted(() => ({ docs: [{}], index: {}, partial: false, error: null as string | null }));
vi.mock("../App", () => ({ useData: () => data }));

const ref = "GEM/2026/B/1234567";
const mirror = { id: "local", source: "cppp_epublish", aliases: [ref, "NIT-15"] } as TenderDoc;

function render(filters: Filters, results: TenderDoc[] = []) {
  return renderToStaticMarkup(
    createElement(StaticRouter, { location: "/discover" }, createElement(CoverageNotice, { filters, results })),
  );
}

describe("source coverage", () => {
  it("only calls out a source when selected or identified by the query", () => {
    expect(render({ keywords: "wiring" }, [mirror])).toBe("");
    expect(focusedSource({ keywords: "NIT-15" }, mirror)).toBe("gem_bids");
    expect(focusedSource({ keywords: ref, source: "cppp_epublish" }, mirror)).toBe("cppp_epublish");
    expect(focusedSource({ keywords: "GeM", field: "buyer" }, mirror)).toBeUndefined();
    const html = render({ keywords: ref }, [mirror]);
    expect(html).toContain("1 GeM match came from another portal");
    expect(html).toContain("https://bidplus.gem.gov.in/all-bids");
  });

  it("distinguishes recent imports, empty checks and unavailable history", () => {
    const now = Date.parse("2026-12-27T00:00Z");
    const health = { status: "ACTIVE", last_success: "2026-12-26T19:00Z", discovered_last_run: 12 };
    const report = { generated_at: null, sources: { gem_bids: health } };
    expect(coverageMessage("gem_bids", report, now)).toMatchObject({
      limited: false, detail: expect.stringMatching(/27 Dec 2026.*IST/),
    });
    expect(coverageMessage("gem_bids", report, now + 48 * 3600000).limited).toBe(true);
    health.discovered_last_run = 0;
    expect(coverageMessage("gem_bids", report, now)).toMatchObject({
      limited: true, detail: expect.stringContaining("returned no listings"),
    });
    expect(coverageMessage("gem_bids", null, now).detail).toContain("unavailable");
  });

  it("offers a scoped retry preserving the remaining filters and only uses fixed portal links", () => {
    const html = render({ keywords: "road", scope: "changed", state: "Kerala", source: "gepnic_kerala" });
    expect(html).toContain("Include unchanged notices");
    expect(html).toContain("/discover?q=road&amp;state=Kerala&amp;source=gepnic_kerala");
    // Kerala's legacy /nicgep/app route now returns expired-session HTML.
    expect(html).toContain('href="https://etenders.kerala.gov.in/"');
    expect(html).toContain('href="/sources"');
    expect(render({ keywords: "", source: "javascript:alert(1)" })).not.toContain('href="javascript:');
  });

  it("waits for history before advising on empty results and offers a fallback if it fails", () => {
    data.partial = true;
    try {
      expect(render({ keywords: ref })).toBe("");
      data.error = "history failed";
      const html = render({ keywords: ref });
      expect(html).toContain("older notices");
      expect(html).toContain("https://bidplus.gem.gov.in/all-bids");
    } finally {
      data.partial = false;
      data.error = null;
    }
  });
});
