import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useData } from "../App";
import { Icon } from "../components/Icon";
import { assetUrl } from "../lib/data";
import { buildCsv, downloadBlob } from "../lib/export";
import { formatAuthority, formatDate, formatINRCompact } from "../lib/format";
import {
  awardCsv, awardSummary, BANK, buyerDirectory, matchesNotice, MSTC, noticeUrl, noticeYear, observedLowest,
  participants, type Notice, type Snapshot,
} from "../lib/market";

const panel = "mx-auto max-w-6xl space-y-4 px-4 py-4 sm:px-6 sm:py-6 lg:px-8";
const link = "text-accent-700 hover:underline";
const fmt = (n: number) => n.toLocaleString("en-IN");
const distinct = (values: (string | null | undefined)[]) => [...new Set(values.filter((v): v is string => !!v))].sort();

function useMarketFilters() {
  const [params, setParams] = useSearchParams();
  const [limit, setLimit] = useState(30);
  function change(key: string, value: string) {
    setLimit(30);
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }
  function select(key: string, title: string, options: string[], labels: Record<string, string> = {}) {
    return <select aria-label={title} className="input w-full min-w-0" value={params.get(key) ?? ""}
      onChange={e => change(key, e.target.value)}>
      <option value="">{title}</option>
      {options.map(o => <option key={o} value={o}>{labels[o] ?? o}</option>)}
    </select>;
  }
  const reset = params.toString() && <button className={link} onClick={() => { setParams({}); setLimit(30); }}>Clear filters</button>;
  const more = (label: string) => <button className="btn" onClick={() => setLimit(limit + 30)}>Show more {label}</button>;
  return { params, change, limit, reset, select, more };
}

function Summary({ notices, supplier }: { notices: Notice[]; supplier: string }) {
  const info = useMemo(() => awardSummary(notices, supplier), [notices, supplier]);
  const [params] = useSearchParams();
  function supplierLink(name: string) {
    const next = new URLSearchParams(params);
    next.delete("role");
    next.set("supplier", name);
    return "?" + next;
  }
  const stats = supplier ? [
    ["Named on", notices.length], ["Awarded", info.withRecipient], ["Rejected", info.rejected],
    ["Lowest evaluated", info.low],
  ] : [
    ["Matching notices", notices.length], ["Named suppliers", info.history.length],
    ["With named winner", info.withRecipient], ["Comparable notices", info.comparable],
  ];
  return <section className="card p-4">
    {supplier && <h2 className="mb-3 break-words font-semibold">Supplier history · {supplier}</h2>}
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {stats.map(([title, value]) => <div key={title}>
        <dt className="text-xs font-medium text-ink-600">{title}</dt>
        <dd className="text-xl font-semibold tabular-nums text-ink-900">{fmt(Number(value))}</dd>
      </div>)}
    </dl>
    <p className="mt-2 text-xs text-ink-500">
      {supplier && fmt(info.comparable) + " comparable notices. "}
      Lowest observed uses positive evaluated bids in one currency, including ties. Only the source confirms an award.
    </p>
    {!!info.history.length && <details className="mt-3 border-t border-ink-100 pt-2 text-sm">
      <summary className="cursor-pointer font-medium text-accent-700">Compare suppliers on matching notices</summary>
      <p className="my-2 text-xs text-ink-600">
        Counts use each name as published. A supplier can appear under multiple names.
        {info.history.length > 10 && " Showing the ten most frequent names."}
      </p>
      <table className="w-full table-fixed text-left text-xs sm:text-sm">
        <thead className="text-ink-600"><tr>
          <th className="py-2">Supplier</th>
          <th className="w-12 text-right sm:w-24">Listed</th>
          <th className="w-16 text-right sm:w-24">Awarded</th>
          <th className="w-16 text-right sm:w-24">Rejected</th>
        </tr></thead>
        <tbody className="tabular-nums">{info.history.slice(0, 10).map(row =>
          <tr key={row.name} className="border-t border-ink-100">
            <th className="py-2 pr-1 font-medium [overflow-wrap:anywhere]">
              <Link className={link} to={supplierLink(row.name)}>{row.name}</Link>
            </th>
            <td className="text-right">{fmt(row.notices)}</td>
            <td className="text-right">{fmt(row.awarded)}</td>
            <td className="text-right">{fmt(row.rejected)}</td>
          </tr>)}</tbody>
      </table>
      <button className="btn mt-2" onClick={() =>
        downloadBlob(buildCsv(info.history, ["name", "notices", "awarded", "rejected"]), "supplier-history.csv")}>
        Export all suppliers CSV
      </button>
    </details>}
    {info.signed > 0 && <details className="mt-3 border-t border-ink-100 pt-2 text-sm">
      <summary className="cursor-pointer font-medium text-accent-700">
        Compare {fmt(info.signed)} signed prices by currency
      </summary>
      <p className="my-2 text-xs text-ink-600">Positive signed amounts with a currency code. Contract scope and size can vary.</p>
      <div className="grid gap-2 sm:grid-cols-2">{info.ranges.map(r => <div key={r.currency} className="rounded-md bg-ink-50 p-2 text-xs">
        <b>{r.currency} · {fmt(r.count)}</b> · Median {fmt(r.median)}
        {r.count > 1 && <div>Range {fmt(r.min)} – {fmt(r.max)}</div>}
      </div>)}</div>
    </details>}
  </section>;
}

function NoticeRow({ row: n, change, supplier }: {
  row: Notice; change: (key: string, value: string) => void; supplier: string;
}) {
  const bidders = participants(n);
  const lowest = observedLowest(n, bidders);
  const mstc = n.source === "mstc";
  return <li className="space-y-2 p-4 text-sm [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-600">
      <span className="rounded bg-ink-100 px-2 py-1 font-medium">{mstc ? "MSTC" : "World Bank"}</span>
      {[n.country, n.type, n.published, n.award_date && "Contract dated " + formatDate(n.award_date)].filter(Boolean).join(" · ")}
    </div>
    <a className={"block text-base font-semibold " + link} href={noticeUrl(n)} target="_blank" rel="noreferrer">{n.title} ↗</a>
    {n.buyer && <p>Buyer · <button className={"text-left " + link} onClick={() => change("buyer", n.buyer!)}>{n.buyer}</button></p>}
    {n.project && <p>Project · <button className={"text-left " + link} onClick={() => change("project", n.project!)}>{n.project}</button></p>}
    {n.deadline && <p>Submission deadline {n.deadline} {n.time} (portal local time)</p>}
    {bidders.map((b, i) => <p key={i} className={"rounded-md px-2.5 py-2 " +
      (supplier === b.name ? "bg-accent-50 ring-1 ring-accent-200" : "bg-ink-50")}>
      <strong className={b.role === "Awarded" ? "text-emerald-800" : "font-medium"}>{b.role}</strong> ·{" "}
      <button className={"text-left font-medium " + link} onClick={() => change("supplier", b.name)}>{b.name}</button>
      {b.opening_price && " · Opening price " + b.opening_price}
      {b.evaluated_price && " · Evaluated price " + b.evaluated_price}
      {b.signed_price && " · Signed price " + b.signed_price}
      {lowest.includes(b) && <span className="ml-1 inline-block rounded bg-blue-100 px-1.5 py-0.5 text-xs text-blue-900">
        Lowest observed{lowest.length > 1 ? " (tie)" : ""}</span>}
    </p>)}
    {n.type === "Contract Award" && !bidders.some(b => b.role === "Awarded")
      && <p className="text-xs text-ink-500">Award recipient unavailable in this record.</p>}
    {mstc && <p className="text-sm text-ink-600">{[
      n.contract_value && "Contract value " + n.contract_value + " (currency unspecified)",
      n.bids_received != null && fmt(n.bids_received) + " bids received",
      n.awarded_to_l1 != null && "MSTC reports award to L1 · " + (n.awarded_to_l1 ? "Yes" : "No"),
    ].filter(Boolean).join(" · ")}</p>}
    <p className="text-xs text-ink-500">{[n.id, n.reference].filter(Boolean).join(" · ")}</p>
  </li>;
}

export function WorldBankNotices({ indianAwards = false }: { indianAwards?: boolean }) {
  return <Market key={indianAwards ? "india" : "global"} indianAwards={indianAwards} />;
}

function Market({ indianAwards }: { indianAwards: boolean }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState(false);
  const { params, change, select, limit, more, reset } = useMarketFilters();
  const supplier = params.get("supplier") ?? "";
  useEffect(() => {
    const controller = new AbortController();
    fetch(assetUrl(indianAwards ? "data/india-awards.json" : "data/world-bank.json"), { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw Error();
        const data: Snapshot = await res.json();
        if (!Array.isArray(data.notices)) throw Error();
        if (!controller.signal.aborted) setSnapshot(data);
      }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [indianAwards]);

  const options = useMemo(() => {
    const data = snapshot?.notices ?? [];
    return {
      countries: distinct(data.map(n => n.country)), buyers: distinct(data.map(n => n.buyer)),
      projects: distinct(data.map(n => n.project)), years: distinct(data.map(noticeYear)).reverse(),
      sources: distinct(data.map(n => n.source ?? "world_bank")),
      suppliers: distinct(data.flatMap(n => participants(n).map(b => b.name))),
    };
  }, [snapshot]);
  const notices = useMemo(() => snapshot?.notices.filter(n => matchesNotice(n, params)) ?? [], [snapshot, params]);
  const buyer = params.get("buyer");
  const sourceNames: Record<string, string> = { mstc: "MSTC Limited", world_bank: "World Bank" };
  return <section className={panel}>
    <header>
      <h1 className="text-2xl font-bold tracking-tight text-ink-900">{indianAwards ? "Indian contract awards" : "Global notices and awards"}</h1>
      <p className="my-1 text-sm text-ink-600">{indianAwards ? "Published contracts from participating sources in India." : "Recent World Bank procurement notices."}
        {" "}Select a supplier to see its reported roles and prices.</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {options.sources.map(s => <a key={s} className={link} href={s === "mstc" ? MSTC : BANK}>
          {sourceNames[s]} ↗ · refreshed {formatDate(snapshot?.refreshed_at?.[s] ?? snapshot?.generated_at)}</a>)}
        <Link className={link} to={indianAwards ? "/global" : "/awards"}>{indianAwards ? "Global notices →" : "Indian awards →"}</Link>
        <Link className={link} to="/buyers">Buyer activity →</Link>
      </div>
    </header>
    <div className="card grid grid-cols-2 gap-2 p-3 lg:grid-cols-3">
      <input className="input col-span-2 w-full" type="search" aria-label="Search global notices" placeholder="Title, buyer, bidder or reference"
        value={params.get("q") ?? ""} onChange={e => change("q", e.target.value)} />
      {select("role", "Bidder role", ["Awarded", "Evaluated", "Rejected", "Unsuccessful", "lowest"], { lowest: "Lowest observed evaluated price" })}
      {indianAwards ? select("source", "All sources", options.sources, sourceNames) : select("country", "Country", options.countries)}
      {select("year", "All years", options.years)}
      {!indianAwards && select("type", "Notice type", ["awards"], { awards: "Contract awards" })}
      {options.projects.length > 0 && select("project", "All projects", options.projects)}
      {(options.buyers.length > 0 || buyer) && select("buyer", "All buyers", distinct([...options.buyers, buyer]))}
      <input type="search" className="input w-full" aria-label="Exact supplier" list="supplier-names" placeholder="Exact supplier"
        value={supplier} onChange={e => change("supplier", e.target.value)} />
      <datalist id="supplier-names">{options.suppliers.filter(name => name.toLowerCase().includes(supplier.toLowerCase()))
        .slice(0, 50).map(name => <option key={name} value={name} />)}</datalist>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <p role="status">{error ? "The notice dataset could not be loaded." : !snapshot ? "Loading notices…" : fmt(notices.length) + " matching notices"}</p>
      {reset}
      <button className="btn" disabled={!notices.length} title="Include all reported bidders on matching notices"
        onClick={() => downloadBlob(awardCsv(notices), indianAwards ? "india-awards.csv" : "global-notices.csv")}>
        <Icon name="download" className="h-4 w-4" />Export notices CSV
      </button>
    </div>
    {notices.length > 0 && <>
      <Summary notices={notices} supplier={supplier} />
      <ul className="card divide-y divide-ink-100">{notices.slice(0, limit).map(n =>
        <NoticeRow row={n} key={n.id} supplier={supplier} change={change} />)}</ul>
    </>}
    {snapshot && !notices.length && <p className="card p-4 text-sm">
      No matching notices in this snapshot. Try part of a name in the main search or clear a filter.
    </p>}
    {notices.length > limit && more("notices")}
    <footer className="flex flex-wrap gap-3 text-sm">
      <a className={link} href={BANK}>Search the World Bank procurement portal ↗</a>
      {indianAwards && <a className={link} href={MSTC}>MSTC contract register ↗</a>}
    </footer>
  </section>;
}

export function Buyers() {
  const { docs, loading, partial, error } = useData();
  const { params, change, limit, more, reset, select } = useMarketFilters();
  const query = params.get("q") ?? "";
  const sort = params.get("sort") || "total";
  const buyers = useMemo(() => buyerDirectory(docs), [docs]);
  const matches = useMemo(() => {
    const key = sort === "active" || sort === "changed" || sort === "awarded" ? sort : "total";
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return buyers.filter(b => terms.every(t => b.name.toLowerCase().includes(t)))
      .sort((a, b) => b[key] - a[key] || b.total - a.total || a.name.localeCompare(b.name));
  }, [buyers, query, sort]);
  return <section className={panel}>
    <h1 className="text-2xl font-bold tracking-tight text-ink-900">Buyer activity</h1>
    <p className="text-sm text-ink-600">Counts and tender estimates in the Indian index. Select a count to see the underlying notices.
      {" "}<Link to="/awards" className={link}>Browse contract awards and suppliers →</Link></p>
    <div className="grid gap-2 sm:grid-cols-3">
      <input className="input w-full sm:col-span-2" type="search" aria-label="Search buyers" placeholder="Department or organisation"
        value={query} onChange={e => change("q", e.target.value)} />
      {select("sort", "Most tracked", ["active", "changed", "awarded"], { active: "Most active", changed: "Most changed", awarded: "Most awarded" })}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <p role="status">{loading ? "Loading buyers…" : partial ?
        error ? "Showing active listings only. Buyer history unavailable." : "Showing active listings while buyer history loads…"
        : error ? "Buyer data unavailable." : fmt(matches.length) + " buyers"}</p>
      {reset}
      <button className="btn" disabled={!matches.length || partial} onClick={() =>
        downloadBlob(buildCsv(matches, Object.keys(matches[0])), "buyers.csv")}>Export buyers CSV</button>
    </div>
    {!!matches.length && <ul className="card divide-y divide-ink-100">{matches.slice(0, limit).map(b => {
      const url = "/discover?" + new URLSearchParams({ buyer: b.name });
      return <li key={b.name} className="space-y-1 p-4 text-sm [overflow-wrap:anywhere]">
        <Link className={"font-semibold " + link} to={url}>{formatAuthority(b.name)}</Link>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <Link className={link} to={url}>{fmt(b.total)} tracked</Link>
          <Link className={link} to={url + "&status=active"}>{fmt(b.active)} active</Link>
          <Link className={link} to={url + "&scope=changed"}>{fmt(b.changed)} changed</Link>
          <Link className={link} to={url + "&status=awarded"}>{fmt(b.awarded)} marked awarded</Link>
        </div>
        <p className="text-xs text-ink-600">{b.disclosed
          ? formatINRCompact(b.estimated_inr) + " estimated across " + fmt(b.disclosed) + (b.disclosed === 1 ? " tender" : " tenders")
          : "No disclosed estimates"}</p>
      </li>;
    })}</ul>}
    {matches.length > limit && more("buyers")}
  </section>;
}
