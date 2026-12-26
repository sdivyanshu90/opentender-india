import { useMemo, useState } from "react";
import { isGem, type Facets, type Filters } from "../lib/filters";
import { useData } from "../App";
import { formatINRCompact } from "../lib/format";
import { stateKey } from "../lib/nlq";
import { effectiveStatus } from "../lib/tenderDecision";
import { Icon } from "./Icon";

const windows = [1, 3, 7, 15, 30];
const windowName = (days: number) => days === 0 ? "Closing today" : days === 1 ? "Next 24 hours" : `Next ${days} days`;
const withSelected = (options: string[], value?: string) =>
  value && !options.includes(value) ? [...options, value] : options;
const fields = { title: "Work title", buyer: "Buyer", documents: "Documents", boq: "BOQ" };
const sourceName = (source: string) => source === "gem_bids" ? "GeM incl. mirrored bids"
  : source.replace(/_/g, " ").toUpperCase();
const count = (counts: Map<string, number> | undefined, key: string) =>
  counts ? ` (${(counts.get(key) ?? 0).toLocaleString("en-IN")})` : "";

interface Props {
  filters: Filters;
  facets?: Facets;
  onChange: (next: Filters) => void;
}

export default function FilterBar({ filters: f, facets, onChange }: Props) {
  const [expanded, setExpanded] = useState(false);
  const { docs, loading } = useData();
  const { states, statuses, sources, coverage } = useMemo(() => {
    const states = new Set<string>(), statuses = new Set<string>(), sources = new Set<string>();
    const coverage = { documents: 0, boq: 0 };
    const now = Date.now();
    for (const doc of docs) {
      if (doc.state) states.add(doc.state);
      statuses.add(effectiveStatus(doc, now));
      if (doc.source) sources.add(doc.source);
      if (doc.buyer_source) sources.add(doc.buyer_source);
      if (doc.mirror_source) sources.add(doc.mirror_source);
      if (!sources.has("gem_bids") && isGem(doc)) sources.add("gem_bids");
      if (doc.document_text) coverage.documents++;
      if (doc.boq_text) coverage.boq++;
    }
    return { states: [...states].sort(), statuses: [...statuses].sort(), sources: [...sources].sort(), coverage };
  }, [docs]);
  const days = f.closingWithinDays;
  const customDates = !!(f.closingFrom || f.closingTo);
  const stateOptions = new Map(withSelected(states, f.state).map(s => [stateKey(s), s]));
  if (f.state) stateOptions.set(stateKey(f.state), f.state);
  const stateCounts = new Map<string, number>();
  facets?.states.forEach((value, s) => {
    const key = stateKey(s);
    stateCounts.set(key, (stateCounts.get(key) ?? 0) + value);
  });
  const set = (patch: Partial<Filters>) => onChange({ ...f, ...patch });
  const chips: [string, Partial<Filters>][] = [];
  if (f.scope) chips.push([f.scope === "new" ? "New in 48 hours" : "Revisions and corrigenda", { scope: undefined }]);
  if (f.field) chips.push([`Search in: ${fields[f.field]}`, { field: undefined }]);
  if (f.closingFrom) chips.push([`Closes from ${f.closingFrom}`, { closingFrom: undefined }]);
  if (f.closingTo) chips.push([`Closes by ${f.closingTo}`, { closingTo: undefined }]);
  if (f.exclude) chips.push([`Exclude: ${f.exclude}`, { exclude: undefined }]);
  if (f.buyer) chips.push([`Buyer: ${f.buyer}`, { buyer: undefined }]);
  if (f.state) chips.push([`State: ${f.state}`, { state: undefined }]);
  if (f.category) chips.push([`Category: ${f.category}`, { category: undefined }]);
  if (f.minValue != null) chips.push([`Min ${formatINRCompact(f.minValue)}`, { minValue: undefined }]);
  if (f.maxValue != null) chips.push([`Max ${formatINRCompact(f.maxValue)}`, { maxValue: undefined }]);
  if (days != null) chips.push([windowName(days), { closingWithinDays: undefined }]);
  if (f.closingTomorrow) chips.push(["Closing tomorrow", { closingTomorrow: false }]);
  if (f.closingThisMonth) chips.push(["Closing this month", { closingThisMonth: false }]);
  if (f.source) chips.push([`Source: ${sourceName(f.source)}`, { source: undefined }]);
  if (f.status) chips.push([`Status: ${f.status}`, { status: undefined }]);

  return (
    <div className="space-y-3">
      {(days != null || f.closingThisMonth || f.closingTomorrow) && f.status && f.status !== "active" && (
        <p className="text-sm text-amber-800">Only active tenders have upcoming deadlines. Remove the deadline or change the status.</p>
      )}
      <div className="grid grid-cols-[1fr_1.2fr_auto] gap-1.5 sm:flex sm:flex-wrap sm:gap-2 [&>select]:truncate">
        <label className="flex min-w-0 items-center gap-2 text-xs font-medium text-ink-600">
          <span className="max-sm:sr-only">Search in</span>
          <select aria-label="Search in" value={f.field ?? ""} className="input grow truncate text-xs max-sm:px-1 sm:text-sm"
            onChange={e => set({ field: (e.target.value || undefined) as Filters["field"] })}>
            <option value="">All fields</option>
            <option value="title">{fields.title}</option>
            <option value="buyer">{fields.buyer}</option>
            {(["documents", "boq"] as const).map(field =>
              (coverage[field] > 0 || f.field === field) && <option key={field} value={field}>{fields[field]}</option>)}
          </select>
        </label>
        {(states.length > 0 || f.state) && (
          <select aria-label="State" value={f.state ?? ""} onChange={e => set({ state: e.target.value || undefined })} className={`input truncate text-xs max-sm:row-start-2 max-sm:px-1 sm:max-w-[13rem] sm:text-sm ${expanded ? "" : "max-sm:hidden"}`}>
            <option value="">All states</option>
            {[...stateOptions].map(([key, s]) => <option key={key} value={s}>{s}{count(facets && stateCounts, key)}</option>)}
          </select>
        )}
        <select aria-label="Closing window" value={days ?? (f.closingTomorrow ? "tomorrow" : f.closingThisMonth ? "month" : customDates ? "custom" : "")}
          onChange={e => {
            const v = e.target.value;
            if (v === "custom") {
              setExpanded(true);
              requestAnimationFrame(() => document.getElementById("closing-from")?.focus());
              return;
            }
            set({ closingThisMonth: v === "month", closingTomorrow: v === "tomorrow", closingWithinDays: /^\d+$/.test(v) ? Number(v) : undefined,
              closingFrom: undefined, closingTo: undefined });
          }} className="input text-xs max-sm:px-1 sm:text-sm">
          <option value="">Any deadline</option>
          <option value="0">Today</option>
          <option value="tomorrow">Tomorrow</option>
          {(days && !windows.includes(days) ? [...windows, days] : windows).map(n =>
            <option key={n} value={n}>{n === 1 ? "Next 24h" : windowName(n)}</option>
          )}
          <option value="month">This month</option>
          <option value="custom">Custom dates</option>
        </select>
        <select aria-label="Tender status" value={f.status ?? ""} onChange={e => set({ status: e.target.value || undefined })} className={`input text-xs max-sm:col-span-2 max-sm:row-start-2 max-sm:px-1 sm:text-sm ${expanded ? "" : "max-sm:hidden"}`}>
          <option value="">All statuses</option>
          {withSelected(statuses, f.status).map(s => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}{count(facets?.statuses, s)}</option>)}
        </select>
        <button onClick={() => setExpanded(!expanded)} className="btn whitespace-nowrap text-xs max-sm:px-2 sm:text-sm" aria-expanded={expanded} aria-controls="advanced-filters"
          aria-label={expanded ? "Fewer filters" : "More filters"}>
          <Icon name="settings" className="h-4 w-4 max-[360px]:hidden" />
          <span className="hidden sm:inline">{expanded ? "Fewer filters" : "More filters"}</span>
          <span className="sm:hidden">{expanded ? "Less" : "Filters"}</span>
        </button>
      </div>
      {!loading && (f.field === "documents" || f.field === "boq") && (
        <p className="text-xs text-ink-600">
          {f.field === "boq" ? "BOQ" : "Document"} names or excerpts are searchable for{" "}
          {coverage[f.field].toLocaleString("en-IN")} of {docs.length.toLocaleString("en-IN")} tenders. Scanned pages may be missing.
        </p>
      )}
      {expanded && (
        <Advanced key={JSON.stringify([f.category, f.exclude, f.source, f.minValue, f.maxValue, f.closingFrom, f.closingTo])}
          filters={f} sources={sources} facets={facets} onChange={next => { onChange(next); setExpanded(false); }} />
      )}
      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Active filters">
          {chips.map(([label, patch]) => (
            <button key={label} aria-label={`Remove ${label}`} onClick={() => set(patch)}
              className="chip max-w-full border-accent-100 bg-accent-50 py-1.5 text-accent-700 hover:border-accent-300">
              <span className="truncate">{label}</span><Icon name="x" className="h-3.5 w-3.5 shrink-0" />
            </button>
          ))}
          <button className="px-2 py-1.5 text-xs font-semibold text-accent-700 hover:underline"
            onClick={() => onChange({ keywords: f.keywords, sort: f.sort })}>Clear all</button>
        </div>
      )}
    </div>
  );
}

/** A single submit permits decimal crore input and avoids filtering on every keystroke. */
function Advanced({ filters: f, onChange, sources, facets }: Props & { sources: string[] }) {
  const [error, setError] = useState("");
  return (
    <form id="advanced-filters" className="grid grid-cols-2 items-end gap-3 border-t border-ink-100 pt-3 text-xs font-medium text-ink-600 lg:grid-cols-4 [&>label]:min-w-0"
      onSubmit={e => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const field = (name: string) => String(form.get(name) ?? "").trim() || undefined;
        const crore = (name: string) => field(name) ? Math.round(Number(field(name)) * 1e7) : undefined;
        const minValue = crore("min"), maxValue = crore("max");
        if (minValue != null && maxValue != null && minValue > maxValue) return setError("Minimum value must be at or below the maximum.");
        const closingFrom = field("from"), closingTo = field("to");
        if (closingFrom && closingTo && closingFrom > closingTo) return setError("Closing dates must be in chronological order.");
        const relative = closingFrom || closingTo ? { closingWithinDays: undefined, closingThisMonth: false, closingTomorrow: false } : {};
        onChange({ ...f, minValue, maxValue, ...relative, closingFrom, closingTo,
          source: field("source"), category: field("category"), exclude: field("exclude") });
      }}>
      <label className="min-w-0">Source
        <select name="source" defaultValue={f.source ?? ""} className="input mt-1 w-full">
          <option value="">All sources</option>
          {withSelected(sources, f.source).map(s => <option key={s} value={s}>{sourceName(s)}{count(facets?.sources, s)}</option>)}
        </select>
      </label>
      <label>Category<input name="category" defaultValue={f.category} placeholder="e.g. solar" className="input mt-1 w-full" /></label>
      <label>Min value (₹ Cr)<input name="min" type="number" step="any" min={0} defaultValue={f.minValue != null ? f.minValue / 1e7 : ""} placeholder="0.5" className="input mt-1 w-full" /></label>
      <label>Max value (₹ Cr)<input name="max" type="number" step="any" min={0} defaultValue={f.maxValue != null ? f.maxValue / 1e7 : ""} placeholder="10" className="input mt-1 w-full" /></label>
      <label className="max-[360px]:col-span-2">Closing from (IST)<input id="closing-from" name="from" type="date" defaultValue={f.closingFrom} className="input mt-1 w-full max-sm:px-1" /></label>
      <label className="max-[360px]:col-span-2">Closing to (IST)<input name="to" type="date" defaultValue={f.closingTo} className="input mt-1 w-full max-sm:px-1" /></label>
      <label>Exclude keywords<input name="exclude" defaultValue={f.exclude} placeholder="rent, hire" className="input mt-1 w-full" /></label>
      <button className="btn btn-primary py-2 text-xs sm:text-sm">Apply filters</button>
      {error && <p role="alert" className="col-span-full text-red-700">{error}</p>}
      <p className="col-span-full text-ink-500">Use “water supply” for an exact phrase or <span className="whitespace-nowrap">-rental</span> to exclude a word. Custom dates replace the closing window.</p>
    </form>
  );
}
