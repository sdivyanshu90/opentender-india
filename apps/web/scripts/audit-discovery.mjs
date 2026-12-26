// Run with vite-node to exercise the same TypeScript search modules as Discover.
// The fixed samples and their public sources are in docs/platform-comparison.md.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { filtersFromSearchParams, isChanged } from "../src/lib/filters";
import { parseQuery } from "../src/lib/nlq";
import { mergeParsed, queryToParams, runQuery } from "../src/lib/query";
import { buildIndex } from "../src/lib/search";
import { effectiveStatus } from "../src/lib/tenderDecision";

const [, , path, when] = process.argv;
if (!path || !when || !Number.isFinite(Date.parse(when))) {
  throw new Error("Usage: vite-node scripts/audit-discovery.mjs search-docs.json.gz <ISO timestamp>");
}
const now = new Date(when);
const bytes = readFileSync(path);
const docs = JSON.parse(gunzipSync(bytes));
console.log("SHA-256", createHash("sha256").update(bytes).digest("hex"));
console.log("As of", now.toISOString(), "Rows", docs.length);
// Mirror status expiry in data.ts with a fixed clock for repeatability.
for (const d of docs) {
  d.status = effectiveStatus(d, now.getTime());
}
const active = docs.filter(d => d.status === "active");
const fields = ["tender_number", "ref", "state", "district", "city", "category", "value", "emd"];
function coverage(rows) {
  const populated = fields.map(key => [key, rows.filter(d => d[key] != null && d[key] !== "").length]);
  return {
    rows: rows.length, sources: new Set(rows.map(d => d.source)).size,
    ...Object.fromEntries(populated),
    inferredState: rows.filter(d => d.state_inferred).length,
    gemSource: rows.filter(d => d.source === "gem_bids").length,
    gemRef: rows.filter(d => /gem\//i.test(d.ref)).length,
    changedFilter: rows.filter(isChanged).length,
  };
}
console.table({ all: coverage(docs), active: coverage(active) });
const groups = new Map();
for (const row of active) {
  const key = [row.source, row.authority, row.title, row.ref, row.closing_at];
  if (key.every(Boolean)) {
    const name = JSON.stringify(key);
    groups.set(name, (groups.get(name) ?? 0) + 1);
  }
}
console.log("Potentially overlapping active groups", [...groups.values()].filter(n => n > 1).length);
console.log("Active estimates by source", [...new Set(active.filter(d => d.value != null).map(d => d.source))]);
const ctx = { byId: new Map(docs.map(d => [d.id, d])), index: buildIndex(docs) };
for (const doc of docs) for (const old of doc.previous_ids ?? []) ctx.byId.set(old, doc);
function search(raw) {
  const params = queryToParams(raw, undefined, docs);
  const filters = filtersFromSearchParams(params);
  const result = runQuery(docs, mergeParsed(filters, parseQuery(filters.keywords)), ctx, now);
  return { ...result, params: params.toString() };
}
const queries = [
  "active solar tenders", "solar tenders closing tomorrow", "solar", "solar panels", "solar pv", "solar plant Maharashtra", "solar power Rajasthan",
  "road construction in Maharashtra", "road construction in Maharashtra above ₹1 crore closing this month",
  "maintenance Kerala under 50 lakh", "road repair Kerala under 50 lakh", "laptop", "GeM laptop",
  "Joldapka", "2026_MoRTH_935393_1", "EE/NHD/KLB/CRIF-356/26-27/1162",
  "GEM/2026/B/8368500", "2026_SECI_858848_1", "SECI000303", "GEM/2026/B/8360108",
  "GEM/2026/B/8401826", "GEM/2026/B/8438534", "2026_SECI_859570_1",
  "2026_DOP_939563_1", "2026_MES_799229_1", "2026_SCIL_855406_1", "2026_TMC_937232_1",
  "2026_UPHDB_1228835_1", "GP/05/2627",
];
console.table(queries.map(query => {
  const { docs: hits, relaxed, hiddenUnknownValue, params } = search(query);
  return {
    params, total: hits.length, open: hits.filter(d => d.status === "active").length,
    hiddenUnknownValue, relaxed, first: hits[0]?.tender_number ?? hits[0]?.ref ?? "",
  };
}));
const solar = search("solar").docs.filter(d => d.status === "active");
console.log("Active solar work titles", runQuery(docs, { keywords: "solar", field: "title", status: "active" }, ctx, now).docs.length);
console.table(solar.map(d => ({
  id: d.tender_number, title: /solar/i.test(d.title), authority: /solar/i.test(d.authority),
})));

// CPPP ePublishing's IREL list observed 26 December 2026.
// Columns give the tender ID suffix, closing date and time in IST, and GeM reference suffix.
const irel = [
  [860099, "01-12T14:00", 8425608], [860009, "01-13T14:00", 8259826],
  [859919, "01-01T15:00", 8406583], [859928, "01-11T15:00", 8418643],
  [859917, "01-07T12:00", 8425632], [859745, "01-11T16:00", 8410416],
  [859633, "01-11T14:00", 8401138], [859638, "01-09T14:00", 8406576],
  [859560, "01-09T16:00", 8398039], [859500, "01-09T17:00", 8412791],
  [859467, "01-08T14:00", 8397333], [859470, "01-09T12:00", 8411711],
  [859386, "01-08T14:00", 8394983], [859348, "01-05T15:00", 8396395],
  [859232, "01-07T14:00", 8406148], [859113, "12-28T10:30", null],
  [858660, "01-05T11:00", 8392205], [858825, "01-06T11:00", 8399254],
  [858748, "01-05T16:00", 8396635], [858603, "12-29T16:00", 8387807],
  [858584, "01-04T15:00", 8328687],
];
const gemRef = number => `GEM/2026/B/${number}`;
console.table(irel.map(([id, date, ref]) => {
  const number = `2026_IRELD_${id}_1`;
  const first = search(number).docs[0];
  const closing = (date.startsWith("12") ? "2026-" : "2027-") + date + "+05:30";
  return {
    number, exactFirst: first?.tender_number === number,
    deadline: Date.parse(first?.closing_at) === Date.parse(closing),
    viaGem: ref ? search(gemRef(ref)).docs[0]?.tender_number === number : "n/a",
  };
}));

// First ten GeM BidPlus "solar" results ordered by ascending end date on 26 December.
const gem = [8356104, 8356473, 8325490, 8382580, 8382104, 8398897, 8337722, 8356662, 8400791, 8383088];
console.table(gem.map(id => ({ number: gemRef(id), hits: search(gemRef(id)).docs.length })));

// Optional full-release regression. A reissue may share an alias with the
// original. Require a first-place match for each distinct formal number, and
// inclusion for each row sharing the number or alias.
if (process.argv.includes("--exhaustive")) {
  for (const field of ["tender_number", "aliases", "previous_ids"]) {
    const groups = new Map();
    for (const doc of docs) {
      for (const value of [doc[field] ?? []].flat()) {
        const key = value.trim().toLowerCase();
        if (!groups.has(key)) groups.set(key, { value, records: [] });
        groups.get(key).records.push(doc);
      }
    }
    let missing = 0, first = 0, records = 0;
    for (const group of groups.values()) {
      const hits = search(group.value).docs;
      if (group.records.includes(hits[0])) first++;
      for (const doc of group.records) {
        records++;
        if (!hits.includes(doc)) {
          missing++;
          if (missing <= 5) console.error("Missed", field, group.value, doc.id);
        }
      }
    }
    console.log("Lookup", field, { records, distinct: groups.size, first, missing });
    if (missing || (field !== "aliases" && first !== groups.size)) process.exitCode = 1;
  }
}
