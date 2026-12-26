import { useEffect, useState } from "react";
import { assetUrl, decodeBody } from "./data";
import type { TenderDoc } from "./types";

/**
 * Heavy per-tender fields are not in the search index; they are sharded under
 * data/details/<first 2 id chars, lowercase>.json.gz as { id: TenderDetails }.
 */
export type TenderDetails = Pick<
  TenderDoc,
  "changes" | "documents" | "ai" | "award" | "portal" | "fee" | "pre_bid_meeting_at" | "city" | "opening_at" | "last_seen_at"
  | "evidence" | "corrigenda" | "bid_start_at" | "clarification_end" | "performance_security_pct" | "prequalification_text"
>;

export function shardKey(id: string): string {
  return id.slice(0, 2).toLowerCase();
}

/** Detail fields fill gaps only; anything already on the doc (e.g. fixtures) wins. */
export function mergeDetails(doc: TenderDoc, details: Partial<TenderDetails> | null | undefined): TenderDoc {
  if (!details) return doc;
  const out: TenderDoc = { ...doc };
  const rec = out as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(details)) {
    if (v !== undefined && rec[k] === undefined) rec[k] = v;
  }
  return out;
}

const shards = new Map<string, Promise<Record<string, TenderDetails> | null>>();

function loadShard(key: string): Promise<Record<string, TenderDetails> | null> {
  let p = shards.get(key);
  if (!p) {
    p = (async () => {
      try {
        const res = await fetch(assetUrl(`data/details/${key}.json.gz`));
        if (!res.ok) return null;
        const j: unknown = JSON.parse(await decodeBody(await res.arrayBuffer()));
        return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, TenderDetails>) : null;
      } catch {
        return null;
      }
    })();
    shards.set(key, p);
    // Share in-flight requests, but never pin a transient network or parse failure.
    void p.then(result => {
      if (!result && shards.get(key) === p) shards.delete(key);
    });
  }
  return p;
}

type JsonObject = Record<string, unknown>;
const isRecord = (value: unknown): value is JsonObject =>
  !!value && typeof value === "object" && !Array.isArray(value);

function validRows(value: unknown, required: string[], optional: string[] = []) {
  return value === undefined || (Array.isArray(value) && value.every(row =>
    isRecord(row) && required.every(k => typeof row[k] === "string")
      && optional.every(k => row[k] == null || typeof row[k] === "string")));
}

/** A broken shard should leave the search record usable, including its official link. */
function validDetails(data: unknown): data is TenderDetails {
  if (!isRecord(data) || !validRows(data.documents, [], ["title", "source_url", "url", "type", "hash"])
      || !validRows(data.changes, ["field", "detected_at"], ["summary"])
      || !validRows(data.corrigenda, [], ["title", "source_ref", "source_url", "published_at"])
      || !validRows(data.evidence, ["field", "text"], ["url"])) return false;
  const ai = data.ai;
  if (ai == null) return true;
  if (!isRecord(ai)) return false;
  const { eligibility, risk, summary } = ai;
  if (eligibility != null && (!isRecord(eligibility)
      || !validRows(eligibility.requirements, ["requirement"], ["operator", "value", "period", "source_clause"])
      || (eligibility.exemptions_noted != null && !Array.isArray(eligibility.exemptions_noted)))) return false;
  if (risk != null && (!isRecord(risk) || !validRows(risk.flags, ["label"]))) return false;
  return summary == null || (isRecord(summary)
    && validRows(summary.eligibility, ["value"]) && validRows(summary.critical_clauses, ["value"]));
}

export async function loadDetails(id: string): Promise<TenderDetails | null> {
  const shard = await loadShard(shardKey(id));
  const data = shard?.[id];
  return validDetails(data) ? data : null;
}

export type DetailsState = "ready" | "loading" | "unavailable";

/** Merge only the current selection. Rows already carrying documents are self-contained. */
export function useTenderDetails(docs: (TenderDoc | undefined)[]) {
  const needed = docs.flatMap(d => d && d.documents === undefined ? [d.id] : []);
  const key = JSON.stringify(needed);
  const [loaded, setLoaded] = useState(new Map<string, TenderDetails | null>());
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stop = false;
    const ids: string[] = JSON.parse(key);
    for (const id of ids) {
      void loadDetails(id).then(details => {
        if (!stop) setLoaded(cur => new Map(cur).set(id, details));
      });
    }
    return () => { stop = true; };
  }, [key, attempt]);

  const retry = () => {
    const next = new Map(loaded);
    for (const id of needed) {
      if (next.get(id) !== null) continue;
      shards.delete(shardKey(id));
      next.delete(id);
    }
    setLoaded(next);
    setAttempt(n => n + 1);
  };

  const merged = docs.map(d => d && d.documents === undefined ? mergeDetails(d, loaded.get(d.id)) : d);
  const pending = needed.some(id => !loaded.has(id));
  const missing = needed.some(id => loaded.get(id) === null);
  const state: DetailsState = pending ? "loading" : missing ? "unavailable" : "ready";
  return { docs: merged, state, retry };
}
