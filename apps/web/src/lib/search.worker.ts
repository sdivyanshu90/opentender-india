import { buildIndex, type TenderIndex } from "./search";
import { runQuery } from "./query";
import type { Filters } from "./filters";
import type { TenderDoc } from "./types";

export type SearchMessage =
  | { kind: "load"; batch: TenderDoc[]; last: boolean }
  | { kind: "query"; token: number; filters: Filters; limit?: number; facets: boolean };

const docs: TenderDoc[] = [];
const byId = new Map<string, TenderDoc>();
let index: TenderIndex;

// A worker belongs to one immutable dataset. Send IDs back so result views,
// bookmarks and exports use the original records instead of cloning full rows.
self.onmessage = ({ data }: MessageEvent<SearchMessage>) => {
  if (data.kind === "load") {
    docs.push(...data.batch);
    if (!data.last) return;
    for (const doc of docs) {
      byId.set(doc.id, doc);
      for (const alias of doc.previous_ids ?? []) byId.set(alias, doc);
    }
    index = buildIndex(docs);
    self.postMessage({ ready: true });
    return;
  }
  const { docs: matches, ...result } = runQuery(docs, data.filters, {
    index, byId, facets: data.facets, limit: data.limit,
  });
  self.postMessage({ token: data.token, ids: matches.map(d => d.id), ...result });
};
