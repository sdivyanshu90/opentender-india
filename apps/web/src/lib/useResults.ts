import { useEffect, useMemo, useRef, useState } from "react";
import { useData } from "../App";
import type { Filters } from "./filters";
import { runQuery, type QueryResult } from "./query";
import type { SearchMessage } from "./search.worker";

let sequence = 0;
type Reply = Omit<QueryResult, "docs"> & { token: number; ids: string[] };

/** Ignore an old response even if navigation changes the query before the worker replies. */
export function useResults(filters: Filters, enabled = true, facets = false, limit?: number) {
  const { docs, index, byId, worker } = useData();
  const remote = enabled && filters.keywords ? worker : null;
  const request = useMemo(() => ({ remote, filters, facets, limit }), [remote, filters, facets, limit]);
  const [last, setLast] = useState<{ request: typeof request; result: QueryResult }>();

  useEffect(() => {
    if (!remote) return;
    const token = ++sequence;
    const receive = ({ data }: MessageEvent<Reply>) => {
      if (data.token !== token) return;
      const { ids, ...meta } = data;
      setLast({ request, result: { ...meta, docs: ids.map(id => byId.get(id)!) } });
    };
    remote.addEventListener("message", receive);
    remote.postMessage({ kind: "query", token, filters, facets, limit } satisfies SearchMessage);
    return () => remote.removeEventListener("message", receive);
  }, [byId, request, remote, filters, facets, limit]);

  const keywordIndex = filters.keywords ? index : null;
  const local = useMemo(() => {
    if (remote || !enabled) return null;
    return runQuery(docs, filters, { index: keywordIndex, byId, facets, limit });
  }, [remote, enabled, docs, filters, keywordIndex, byId, facets, limit]);
  // Keep the basic results (and any open save form) mounted during the
  // handoff to the worker. Never show an answer for different filters.
  const preview = useRef<{ docs: typeof docs; filters: Filters; result: QueryResult }>();
  useEffect(() => {
    if (!remote) preview.current = local ? { docs, filters, result: local } : undefined;
    else if (last?.request === request) preview.current = undefined;
  }, [local, remote, docs, filters, last, request]);
  if (!remote) return local;
  if (last?.request === request) return last.result;
  return preview.current?.docs === docs && preview.current.filters === filters ? preview.current.result : null;
}
