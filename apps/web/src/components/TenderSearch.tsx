import { useState } from "react";
import { useData } from "../App";
import { parseQuery } from "../lib/nlq";
import { preserveReference } from "../lib/query";
import { Icon } from "./Icon";

/** The parent keys this form by the submitted keywords so parsed phrases become chips. */
export default function TenderSearch({ value, onSubmit, home = false, literal = false }: {
  value: string; onSubmit: (text: string) => void; home?: boolean; literal?: boolean;
}) {
  const { docs, requestIndex } = useData();
  const [text, setText] = useState(value);
  return (
    <form role="search" onSubmit={event => {
      event.preventDefault();
      const raw = literal ? text.trim() : preserveReference(text.trim(), docs);
      onSubmit(raw);
      if (!home) setText(parseQuery(raw, literal).keywords);
    }}
      className={`flex items-center gap-2 rounded-xl bg-white p-1.5 focus-within:ring-2 focus-within:ring-accent-400 ${home ? "shadow-lg" : "border border-ink-300"}`}>
      <Icon name="search" className="ml-2 hidden h-5 w-5 shrink-0 text-ink-500 sm:block" />
      <input type="search" aria-label={home ? "Search all tenders" : "Search tenders"} enterKeyHint="search"
        value={text} onChange={e => setText(e.target.value)} onFocus={requestIndex}
        placeholder="Keyword or ID" title="Search by keyword, tender ID, reference or buyer. Try road repair Kerala under 50 lakh."
        className="min-w-0 flex-1 bg-transparent px-1 py-2 text-base text-ink-900 outline-none placeholder:text-ink-500 focus-visible:outline-none" />
      <button type="submit" className="btn btn-primary shrink-0 rounded-lg px-3 py-2.5 sm:px-6">Search</button>
    </form>
  );
}
