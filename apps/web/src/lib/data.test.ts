import { afterEach, describe, expect, it, vi } from "vitest";
import { DatasetError, loadDataset } from "./data";

const active = "active-0123456789abcdef.json.gz";
const history = "history-abcdef0123456789.json.gz";
const legacy = "search-docs.json.gz";
const manifest = {
  generated_at: "2026-03-01T04:30:00Z", total_tenders: 2,
  parts: { active: { file: active, count: 1 }, history: { file: history, count: 1 } },
};

function serve(files: Record<string, unknown>) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (path: string) => {
    const name = path.split("/").pop()!;
    calls.push(name);
    return Object.prototype.hasOwnProperty.call(files, name)
      ? new Response(JSON.stringify(files[name]))
      : new Response(null, { status: 404 });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("release loading", () => {
  it("ignores invalid paths or inconsistent part counts", async () => {
    for (const bad of [{ ...manifest, total_tenders: 8 },
      { ...manifest, parts: { ...manifest.parts, active: { file: "../data/other", count: 1 } } }]) {
      const calls = serve({ "manifest.json": bad, [legacy]: [{ id: "legacy" }] });
      expect((await loadDataset()).docs).toEqual([{ id: "legacy" }]);
      expect(calls).toEqual(["manifest.json", legacy]);
    }
  });

  it("replaces a preview as a whole after an archive mismatch", async () => {
    const preview = vi.fn();
    serve({ "manifest.json": manifest, [active]: [{ id: "preview" }], [history]: [], [legacy]: [{ id: "all" }] });
    const data = await loadDataset(preview);
    expect(preview).toHaveBeenCalledWith({ docs: [{ id: "preview" }], fixture: false, generatedAt: manifest.generated_at });
    expect(data.docs).toEqual([{ id: "all" }]);
  });

  it("keeps the active preview and reports an error when history and fallback fail", async () => {
    const preview = vi.fn();
    const calls = serve({ "manifest.json": manifest, [active]: [{ id: "one", status: "active", closing_at: "2020-01-01" }] });
    await expect(loadDataset(preview)).rejects.toThrow(DatasetError);
    expect(preview.mock.calls[0][0].docs[0].status).toBe("closed");
    expect(calls).toEqual(["manifest.json", active, history, legacy]);
  });
});
