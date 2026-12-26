import { Link } from "react-router-dom";
import { useData } from "../App";
import { formatINRCompact } from "../lib/format";
import { EmptyState } from "../components/Badges";
import { matchTender } from "../lib/match";
import { useWorkspace } from "../lib/store";
import { useTenderDetails } from "../lib/details";
import { clearCompare } from "../lib/compare";
import { bidDateLabel, effectiveStatus, eligibilityRequirements, emdLabel, feeLabel } from "../lib/tenderDecision";
import type { TenderDoc } from "../lib/types";

function title(d: TenderDoc) {
  return d.title || d.tender_number || d.id;
}

function findReq(d: TenderDoc, re: RegExp): string {
  const r = d.ai?.eligibility?.requirements?.find(x => re.test(x.requirement));
  return r ? [r.requirement, r.operator, r.value, r.period, "(AI extraction)"].filter(Boolean).join(" ") : "—";
}

/** Side-by-side comparison of 2–5 tenders (spec #29). */
export default function Compare({ compareIds, toggleCompare }: { compareIds: string[]; toggleCompare: (id: string) => void }) {
  const { byId, loading, partial, error } = useData();
  const ws = useWorkspace();
  const missing = compareIds.filter(id => !byId.has(id));
  const pending = missing.length > 0 && !error && (loading || partial);
  const { docs: merged, state: detailState, retry } = useTenderDetails(compareIds.map(id => byId.get(id)));
  const docs = merged.filter((d): d is TenderDoc => !!d);
  const enough = docs.length >= 2;

  const rows: { label: string; get: (d: TenderDoc) => string; highlight?: boolean }[] = [
    { label: "Tender ID", get: d => d.tender_number || d.ref || d.id },
    { label: "Status", get: d => effectiveStatus(d) },
    { label: "Authority", get: d => d.authority ?? "—" },
    { label: "Location", get: d => [...new Set([d.city, d.district, d.state].filter(Boolean))].join(", ") || "—" },
    { label: "Scope", get: d => d.category ?? d.type ?? "—" },
    { label: "Value", get: d => formatINRCompact(d.value), highlight: true },
    { label: "EMD", get: emdLabel, highlight: true },
    { label: "Fee", get: feeLabel },
    { label: "Deadline", get: d => bidDateLabel(d.closing_at), highlight: true },
    { label: "Offline submission", get: d => bidDateLabel(d.offline_at) },
    { label: "Pre-bid meeting", get: d => bidDateLabel(d.pre_bid_meeting_at) },
    { label: "Clarifications", get: d => bidDateLabel(d.clarification_end) },
    { label: "Eligibility", get: d => {
      const n = eligibilityRequirements(d).length;
      return n ? `${n} checklist item${n === 1 ? "" : "s"}` : "Unknown";
    } },
    { label: "Turnover", get: d => d.turnover_requirement || findReq(d, /turnover/i) },
    { label: "Experience", get: d => d.experience_requirement || findReq(d, /experience|similar work/i) },
    { label: "Performance security", get: d => d.performance_security_pct == null ? "—" : `${d.performance_security_pct}%` },
    { label: "Certifications", get: d => findReq(d, /(iso|certif|licen[cs])/i) },
    { label: "Major risks", get: d => d.ai?.risk?.flags?.map(f => f.label).join(", ") || "No analysis available" },
    { label: "Match with profile", get: d => effectiveStatus(d) !== "active" ? "—" : ws.profile ? `${matchTender(d, ws.profile).score}%` : "Set up profile" },
  ];

  const remove = (id: string, label: string) => (
    <button onClick={() => toggleCompare(id)} aria-label={`Remove ${label}`} className="py-1 text-xs font-medium text-ink-600 hover:text-red-600">
      Remove
    </button>
  );

  return (
    <div className="mx-auto max-w-6xl space-y-3 px-4 py-6 [overflow-wrap:anywhere]">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-bold text-ink-900">Compare{docs.length > 0 && ` (${docs.length})`}</h1>
        {compareIds.length > 0 && <button onClick={clearCompare} className="btn">Clear all</button>}
      </div>
      {pending ? <p role="status">Loading selected tenders…</p> : missing.length > 0 && (
        <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <p>{error ? "Some selected tenders could not be loaded." : "These selections are missing from the current release."}</p>
          {missing.map(id => (
            <div key={id} className="mt-1 flex items-center justify-between gap-2"><code>{id}</code>{remove(id, id)}</div>
          ))}
        </div>
      )}
      {!enough && docs.map(d => (
        <div key={d.id} className="card flex items-center justify-between gap-3 p-3 text-sm">
          <Link className="font-medium text-accent-700 hover:underline" to={`/tender/${encodeURIComponent(d.id)}`}>{title(d)}</Link>
          {remove(d.id, title(d))}
        </div>
      ))}
      {!enough && !pending && (
        <>
          {!compareIds.length || docs.length === 1 ? (
            <EmptyState title={docs.length ? "Select at least one more tender" : "No tenders selected"}
              hint="Use the checkboxes in Discover or the Compare button on a tender page. Select 2–5 tenders." />
          ) : null}
          <Link className="btn" to="/discover">Find tenders</Link>
        </>
      )}
      {enough && (
        <>
          {detailState === "loading" && <p role="status" className="text-sm text-ink-600">Loading details…</p>}
          {detailState === "unavailable" && (
            <p role="status" className="text-sm text-amber-900">Some details are unavailable. <button className="font-semibold underline" onClick={retry}>Retry details</button></p>
          )}
          <p className="text-xs text-ink-600 sm:hidden">Swipe sideways to compare the selected tenders.</p>
          <div className="card overflow-x-auto" role="region" aria-label="Tender comparison" tabIndex={0}>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-ink-200">
                  <th scope="col" className="table-header sticky left-0 z-20 w-28 min-w-28 bg-ink-50 sm:w-40">Attribute</th>
                  {docs.map(d => (
                    <th scope="col" key={d.id} className="table-header min-w-44 align-top">
                      <Link to={`/tender/${encodeURIComponent(d.id)}`} className="block max-w-56 whitespace-normal font-semibold leading-snug !normal-case hover:text-accent-700">{title(d)}</Link>
                      {remove(d.id, title(d))}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {rows.map(row => {
                  const values = docs.map(row.get);
                  const highlight = row.highlight && new Set(values).size > 1;
                  return (
                    <tr key={row.label}>
                      <th scope="row" className="sticky left-0 bg-ink-50 px-3 py-2.5 text-left text-xs font-semibold text-ink-600">{row.label}</th>
                      {docs.map((d, i) => <td key={d.id} className={`px-3 py-2.5 align-top ${highlight ? "font-semibold text-ink-900" : "text-ink-700"}`}>{values[i]}</td>)}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-ink-600">
            Dates are recorded schedules. Check status and the latest official documents before bidding.
            Differences in value, EMD and deadline appear in bold.
          </p>
        </>
      )}
    </div>
  );
}
