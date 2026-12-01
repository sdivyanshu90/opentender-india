import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useData } from "../App";
import { assetUrl } from "../lib/data";
import { formatINRCompact } from "../lib/format";

interface Notice {
  id: string;
  title: string;
  country: string | null;
  buyer: string | null;
  project: string | null;
  reference: string | null;
  type: string | null;
  published: string | null;
  deadline: string | null;
  time: string | null;
  bidders?: { name: string; role: string; opening_price?: string; evaluated_price?: string; signed_price?: string }[];
  awards: { name: string; signed_price: string | null }[];
  url: string;
}

interface Snapshot { generated_at: string; notices: Notice[] }

export function WorldBankNotices({ indianAwards = false }: { indianAwards?: boolean }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState(false);
  const [limit, setLimit] = useState(50);
  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  const country = params.get("country") ?? "";
  const supplier = params.get("supplier") ?? "";
  const role = params.get("role") ?? "";
  const awards = params.get("type") === "awards";
  useEffect(() => {
    const controller = new AbortController();
    setSnapshot(null);
    setError(false);
    setLimit(50);
    fetch(assetUrl(indianAwards ? "data/india-awards.json" : "data/world-bank.json"), { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw Error();
        const data: Snapshot = await res.json();
        if (!Array.isArray(data.notices)) throw Error();
        if (!controller.signal.aborted) setSnapshot(data);
      }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [indianAwards]);
  const countries = useMemo(() => [...new Set(snapshot?.notices.flatMap(n => n.country ? [n.country] : []))].sort(), [snapshot]);
  const notices = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return snapshot?.notices.filter(n => {
      if ((country && n.country !== country) || (awards && n.type !== "Contract Award")) return false;
      const participants = n.bidders ?? n.awards;
      if (supplier && !participants.some(a => a.name === supplier)) return false;
      if (role && !n.bidders?.some(b => b.role === role && (!supplier || b.name === supplier))) return false;
      const text = [n.title, n.id, n.reference, n.buyer, n.project, ...participants.map(a => a.name)].join(" ").toLowerCase();
      return terms.every(term => text.includes(term));
    }) ?? [];
  }, [snapshot, query, country, awards, supplier, role]);
  function change(key: string, value: string) {
    setLimit(50);
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }
  return <section className="mx-auto max-w-5xl space-y-4 px-4 py-5">
    <h1 className="text-lg font-bold">{indianAwards ? "Indian contract awards" : "Global notices and awards"}</h1>
    <p className="text-sm text-ink-600">
      {indianAwards ? "World Bank-financed contracts in India. Bidder roles and prices come from the official award notice." : "Recent World Bank procurement notices."} {snapshot && `${snapshot.notices.length} notices refreshed ${new Date(snapshot.generated_at).toLocaleDateString("en-IN")}.`}
    </p>
    <Link className="text-sm text-accent-700 underline" to={indianAwards ? "/global" : "/awards"}>{indianAwards ? "Browse global procurement notices" : "Browse Indian contract awards and bidder history"}</Link>
    <div className="flex flex-wrap gap-2">
      <input className="input flex-1" type="search" aria-label="Search global notices" placeholder="Title, buyer, bidder or reference" value={query} onChange={e => change("q", e.target.value)} />
      {indianAwards && <select aria-label="Bidder role" className="input" value={role} onChange={e => change("role", e.target.value)}>
        <option value="">All bidder roles</option>{["Awarded", "Evaluated", "Rejected", "Unsuccessful"].map(name => <option key={name}>{name}</option>)}
      </select>}
      {!indianAwards && <select aria-label="Country" className="input" value={country} onChange={e => change("country", e.target.value)}>
        <option value="">All countries</option>{countries.map(c => <option key={c}>{c}</option>)}
      </select>}
      {!indianAwards && <select aria-label="Notice type" className="input" value={awards ? "awards" : ""} onChange={e => change("type", e.target.value)}>
        <option value="">All notices</option><option value="awards">Contract awards</option>
      </select>}
    </div>
    {supplier && <button className="chip" onClick={() => change("supplier", "")}>{supplier} ×</button>}
    <p role="status" className="text-sm">{error ? "The global notice dataset could not be loaded." : !snapshot ? "Loading notices…" : `${notices.length} matching notices`}</p>
    <ul className="card divide-y divide-ink-100">{notices.slice(0, limit).map(n => <li key={n.id} className="space-y-1 p-4">
      <a className="font-semibold text-accent-700" href={`https://projects.worldbank.org/en/projects-operations/procurement-detail/${encodeURIComponent(n.id)}`}>{n.title} ↗</a>
      <p className="text-sm">{[n.country, n.buyer || n.project, n.type, n.published].filter(Boolean).join(" · ")}</p>
      {n.deadline && <p className="text-sm">Submission deadline {n.deadline} {n.time} (portal local time)</p>}
      {!indianAwards && n.awards.map((award, i) => <p className="text-sm" key={i}>Awarded to{" "}
        <button className="text-accent-700 underline" onClick={() => change("supplier", award.name)}>{award.name}</button>
        {award.signed_price && ` · Signed price ${award.signed_price}`}
      </p>)}
      {indianAwards && n.bidders?.map((b, i) => <p key={i} className="text-sm">{b.role} ·{" "}
        <button className="text-accent-700 underline" onClick={() => change("supplier", b.name)}>{b.name}</button>
        {b.opening_price && ` · Opening price ${b.opening_price}`}{b.evaluated_price && ` · Evaluated price ${b.evaluated_price}`}
        {b.signed_price && ` · Signed price ${b.signed_price}`}
      </p>)}
      <p className="text-xs text-ink-500">{[n.id, n.reference].filter(Boolean).join(" · ")}</p>
    </li>)}</ul>
    {notices.length > limit && <button className="btn mr-3" onClick={() => setLimit(limit + 50)}>Show more notices</button>}
    <a className="text-sm text-accent-700" href="https://projects.worldbank.org/en/projects-operations/procurement">Search the World Bank procurement portal ↗</a>
  </section>;
}

export function Buyers() {
  const { docs, loading, error } = useData();
  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  const [limit, setLimit] = useState(50);
  const buyers = useMemo(() => {
    const rows = new Map<string, { name: string; total: number; active: number; disclosed: number; value: number }>();
    for (const d of docs) {
      if (!d.authority) continue;
      let row = rows.get(d.authority);
      if (!row) {
        row = { name: d.authority, total: 0, active: 0, disclosed: 0, value: 0 };
        rows.set(d.authority, row);
      }
      row.total++;
      if (d.status === "active") row.active++;
      if (d.value != null) { row.disclosed++; row.value += d.value; }
    }
    return [...rows.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  }, [docs]);
  const matches = buyers.filter(b => b.name.toLowerCase().includes(query.toLowerCase()));
  return <section className="mx-auto max-w-5xl space-y-4 px-4 py-5">
    <h1 className="text-lg font-bold">Buyer activity</h1>
    <p className="text-sm text-ink-600">Tender counts and disclosed estimates in the current Indian index. Select a buyer to see its notices.</p>
    <input className="input w-full" type="search" aria-label="Search buyers" placeholder="Department or organisation" value={query}
      onChange={e => { setParams(e.target.value ? { q: e.target.value } : {}, { replace: true }); setLimit(50); }} />
    <p className="text-sm" role="status">{loading ? "Loading buyers…" : error ? "Buyer data unavailable." : `${matches.length.toLocaleString()} buyers`}</p>
    <ul className="card divide-y divide-ink-100">{matches.slice(0, limit).map(b => <li key={b.name} className="p-3">
      <Link className="font-medium text-accent-700" to={`/discover?${new URLSearchParams({ buyer: b.name })}`}>{b.name}</Link>
      <p className="text-sm">{b.total} tracked · {b.active} active · {b.disclosed ? `${formatINRCompact(b.value)} estimated across ${b.disclosed} disclosures` : "No disclosed estimates"}</p>
    </li>)}</ul>
    {matches.length > limit && <button className="btn" onClick={() => setLimit(limit + 50)}>Show more buyers</button>}
  </section>;
}
