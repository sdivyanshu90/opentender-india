import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useData } from "../App";
import { filtersFromSearchParams, type Filters } from "../lib/filters";
import { formatAuthority, formatINRCompact } from "../lib/format";
import { parseQuery } from "../lib/nlq";
import { useResults } from "../lib/useResults";
import { mergeParsed, queryToParams } from "../lib/query";
import { Icon } from "./Icon";

interface Choice {
  label: string;
  detail?: string;
  to?: string;
}

const SUGGESTIONS = [
  { label: "solar EPC Maharashtra" },
  { label: "closing this week above ₹1 Cr" },
  { label: "maintenance Kerala closing within 30 days" },
  { label: "road works Rajasthan" },
];

const COMMANDS = [
  { label: "Go to saved tenders", to: "/saved" },
  { label: "Show closing soon", to: "/closing-soon" },
  { label: "Show new tenders", to: "/new" },
  { label: "View source health", to: "/sources" },
  { label: "Open settings", to: "/settings" },
];

function describeFilters(f: Filters) {
  const hints = [];
  if (f.keywords) hints.push(`Keywords “${f.keywords}”`);
  if (f.state) hints.push(f.state);
  if (f.exclude) hints.push(`Exclude ${f.exclude}`);
  if (f.category) hints.push(f.category);
  if (f.status) hints.push(`Status ${f.status}`);
  if (f.source) hints.push(f.source.replace(/_/g, " ").toUpperCase());
  if (f.minValue != null) hints.push(`Min ${formatINRCompact(f.minValue)}`);
  if (f.maxValue != null) hints.push(`Max ${formatINRCompact(f.maxValue)}`);
  if (f.closingThisMonth) hints.push("Closing this month");
  if (f.closingTomorrow) hints.push("Closing tomorrow");
  const days = f.closingWithinDays;
  if (days === 0) hints.push("Closing today");
  else if (days != null) hints.push(`Closing within ${days} ${days === 1 ? "day" : "days"}`);
  return hints.length ? hints : ["All tenders"];
}

const choiceKey = (item: Choice) => item.to ?? item.label;

/** Command palette / global search (spec #53, #54). */
export default function CommandPalette({ onClose }: { onClose: () => void }) {
  const { docs, index, indexFailed, worker, loading, partial, error } = useData();
  const navigate = useNavigate();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const [query, setQuery] = useState("");
  const [previewQuery, setPreviewQuery] = useState("");
  const [active, setActive] = useState<string | null>(null);
  const text = query.trim();

  // Native modality keeps the rest of the page inert. Close before React
  // removes the dialog so the browser can restore focus to the opener.
  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    const overflow = document.body.style.overflow;
    // A mobile keyboard can shrink the visible area without changing 100dvh.
    const viewport = window.visualViewport;
    const fit = () => {
      if (viewport) dialog.style.setProperty("--visible-height", `${viewport.height}px`);
    };
    dialog.showModal();
    document.body.style.overflow = "hidden";
    fit();
    viewport?.addEventListener("resize", fit);
    return () => {
      viewport?.removeEventListener("resize", fit);
      dialog.close();
      document.body.style.overflow = overflow;
    };
  }, []);

  // Interpret and submit immediately. Only the dataset lookup waits for typing to pause.
  const params = useMemo(() => queryToParams(text, undefined, docs), [text, docs]);
  const filters = useMemo(() => {
    // Discover also interprets the keywords remaining in a deep link.
    const f = filtersFromSearchParams(params);
    return mergeParsed(f, parseQuery(f.keywords));
  }, [params]);
  // Avoid a full substring scan while a large index is being built.
  const waitForIndex = !index && !worker && !indexFailed && docs.length > 25_000 && !!filters.keywords && !/\d{5}/.test(text);
  useEffect(() => {
    if (!text) return;
    const timer = window.setTimeout(() => setPreviewQuery(text), 150);
    return () => window.clearTimeout(timer);
  }, [text]);
  const preview = useResults(filters, !!text && text === previewQuery && !loading && (!error || partial) && !waitForIndex, false, 6);

  let notice = "";
  if (error && !partial) notice = "Tender data could not be loaded.";
  else if (waitForIndex) notice = "Preparing the search index. You can still submit your search.";
  else if (loading || !preview) notice = "Searching tenders…";
  else if (partial) notice = error ? "Only active listings available." : "Showing active listings while history loads…";
  else if (!docs.length) notice = "No tenders are available yet.";
  else if (!preview.indexed && !indexFailed && filters.keywords) notice = "Building the search index…";
  else if (!preview.docs.length && preview.hiddenUnknownValue) {
    notice = "Some tenders have no published value. Open results and select “Include them” to see those tenders.";
  } else if (!preview.docs.length) notice = "No matching tenders. Try fewer filters or a different keyword.";
  else if (indexFailed && filters.keywords) notice = "Using basic keyword matching.";

  const groups: { label: string; items: Choice[] }[] = [
    { label: "Try a search", items: text ? [] : SUGGESTIONS },
    {
      label: preview?.relaxed ? "Closest matches" : "Top matches",
      items: (preview?.docs ?? []).map((doc) => ({
        label: doc.title || doc.tender_number || doc.id,
        detail: [doc.title && (doc.tender_number || doc.ref), doc.state, formatAuthority(doc.authority)]
          .filter(Boolean).join(" · "),
        to: `/tender/${encodeURIComponent(doc.id)}`,
      })),
    },
    { label: "Commands", items: COMMANDS.filter((item) => item.label.toLowerCase().includes(text.toLowerCase())) },
  ].filter((group) => group.items.length);
  const choices = groups.flatMap((group) => group.items);
  // A preview can arrive while a command is selected. Keep the same command active.
  const activeIndex = choices.findIndex((item) => choiceKey(item) === active);
  const activeId = activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined;
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  const open = (to: string) => {
    navigate(to);
    onClose();
  };

  const choose = (item: Choice) => {
    if (item.to) return open(item.to);
    setQuery(item.label);
    setActive(null);
    inputRef.current?.focus();
  };

  const handleKey = (e: KeyboardEvent<HTMLDialogElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "Tab") {
      const first = e.shiftKey ? closeRef.current : inputRef.current;
      const last = e.shiftKey ? inputRef.current : closeRef.current;
      if (e.target === last) {
        e.preventDefault();
        first?.focus();
      }
    } else if (e.target === inputRef.current) {
      if (e.key === "Enter" && activeIndex >= 0) {
        e.preventDefault();
        choose(choices[activeIndex]);
      } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && choices.length) {
        e.preventDefault();
        const next = e.key === "ArrowDown"
          ? (activeIndex + 1) % choices.length
          : (Math.max(activeIndex, 0) + choices.length - 1) % choices.length;
        setActive(choiceKey(choices[next]));
      } else if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
        setActive(null);
      }
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-label="Command palette"
      aria-modal="true"
      onCancel={onClose}
      onKeyDown={handleKey}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className="fixed inset-x-0 bottom-auto top-2 mx-auto my-0 max-h-none w-[calc(100%-1rem)] max-w-xl overflow-hidden rounded-lg border border-ink-200 bg-white p-0 text-ink-800 shadow-2xl backdrop:bg-ink-900/50 sm:top-[10dvh]"
    >
      <div className="flex max-h-[calc(var(--visible-height,100dvh)-1rem)] flex-col sm:max-h-[calc(var(--visible-height,100dvh)*0.8)]">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            open(params.size ? `/discover?${params}` : "/discover");
          }}
          className="flex shrink-0 items-center gap-1 border-b border-ink-200 p-2 sm:gap-2 sm:pl-4"
        >
          <Icon name="search" className="hidden h-5 w-5 text-ink-500 sm:block" />
          <input
            ref={inputRef}
            role="combobox"
            type="search"
            aria-label="Search tenders and commands"
            aria-autocomplete="list"
            aria-expanded={choices.length > 0}
            aria-controls={listId}
            aria-activedescendant={activeId}
            aria-describedby={`${listId}-help`}
            autoComplete="off"
            enterKeyHint="search"
            value={query}
            onClick={() => setActive(null)}
            onChange={(e) => { setQuery(e.target.value); setActive(null); }}
            onBlur={() => setActive(null)}
            placeholder="Find tenders…"
            className="h-11 min-w-0 flex-1 rounded-md px-2 text-base outline-none placeholder:text-ink-500 focus-visible:ring-2 focus-visible:ring-accent-500"
          />
          <button type="submit" className="btn btn-primary h-11 sm:h-10">Search</button>
          <button
            ref={closeRef}
            type="button"
            aria-label="Close command palette"
            className="grid h-11 w-11 place-items-center rounded-md text-ink-500 hover:bg-ink-100 focus-visible:ring-2 focus-visible:ring-accent-500"
            onClick={onClose}
          >
            <Icon name="x" className="h-5 w-5" />
          </button>
        </form>
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          {text && (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-ink-100 bg-ink-50 px-4 py-3 text-xs text-ink-600">
              <span>Interpreted as</span>
              {describeFilters(filters).map((hint) => (
                <span key={hint} className="max-w-full truncate rounded-md border border-accent-100 bg-accent-50 px-2 py-1 font-medium text-accent-700">
                  {hint}
                </span>
              ))}
            </div>
          )}
          <div role="status" className="text-sm text-ink-600">
            {text && notice && <p className="p-4">{notice}</p>}
            {preview && !notice && (
              <span className="sr-only">Showing {preview.docs.length} tender {preview.docs.length === 1 ? "match" : "matches"}.</span>
            )}
          </div>
          <div id={listId} role="listbox" aria-label="Suggestions and results" hidden={!choices.length} className="divide-y divide-ink-100">
            {groups.map((group) => (
              <div role="group" aria-label={group.label} key={group.label} className="p-2">
                <p aria-hidden className="px-2 py-1 text-xs font-semibold text-ink-500">{group.label}</p>
                {group.items.map((item) => {
                  const selected = active === choiceKey(item);
                  return (
                    <div
                      key={choiceKey(item)}
                      id={`${listId}-${choices.indexOf(item)}`}
                      role="option"
                      aria-selected={selected}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => choose(item)}
                      className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 py-2 text-sm ${selected ? "bg-accent-50 text-accent-700" : "hover:bg-ink-50"}`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 font-medium [overflow-wrap:anywhere]">{item.label}</span>
                        {item.detail && <span className="mt-0.5 block truncate text-xs text-ink-500">{item.detail}</span>}
                      </span>
                      <Icon name={item.to ? "arrowRight" : "search"} className="h-4 w-4 shrink-0 text-ink-500" />
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        <p id={`${listId}-help`} className="hidden shrink-0 border-t border-ink-100 bg-ink-50 px-4 py-2 text-xs text-ink-500 sm:block">
          ↑ ↓ Navigate · Enter Select or search · Esc Close
        </p>
      </div>
    </dialog>
  );
}
