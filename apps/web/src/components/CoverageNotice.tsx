import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useData } from "../App";
import { loadSourceStatus, type SourceStatusFile } from "../lib/data";
import { filtersToSearchParams, isGem, type Filters } from "../lib/filters";
import { formatDateTime, parseISO } from "../lib/format";
import { findRegion, hasRecentImport, regions } from "../lib/regions";
import type { TenderDoc } from "../lib/types";
import { Icon } from "./Icon";

// Stable public entry points from the source configs. Never reconstruct a
// portal link from user input or forward a query via a session-bound URL.
export const portals = new Map<string, [string, string]>([
  ["seci", ["SECI", "https://www.seci.co.in/tenders"]],
  ["irel", ["IREL", "https://www.irel.co.in/tender-information"]],
  ["gem_bids", ["GeM", "https://bidplus.gem.gov.in/all-bids"]],
  ["cppp_epublish", ["CPPP ePublishing", "https://eprocure.gov.in/epublish/app"]],
  ["cppp_state", ["CPPP", "https://eprocure.gov.in/cppp/"]],
  ["gepnic_central_eprocure", ["CPPP eProcure", "https://eprocure.gov.in/eprocure/app"]],
  ["ireps_works", ["IREPS", "https://www.ireps.gov.in/"]],
  ["sail_tenders", ["SAIL", "https://sailtenders.co.in/Home/AdvancedSearch"]],
  ["sccl_civil", ["SCCL civil tenders", "https://scclmines.com/scclnew/tenders_civil_civil-tenders.asp"]],
  ["surat_municipal", ["Surat Municipal Corporation", "https://www.suratmunicipal.gov.in/Information/Tender/Tenders"]],
  ["isro_tenders", ["ISRO", "https://eproc.isro.gov.in/home.html"]],
  ["world_bank_india", ["World Bank", "https://projects.worldbank.org/en/projects-operations/opportunities"]],
]);

for (const region of regions) {
  if (region.source) portals.set(region.source, [region.name + " eProcurement", region.url]);
}

interface Props {
  filters: Filters;
  results: TenderDoc[];
}

export function focusedSource(f: Filters, first?: TenderDoc) {
  if (f.source) return f.source;
  if (f.field) return;
  const q = f.keywords.trim().toLowerCase().replace(/^"|"$/g, "");
  if (/\bgem[\s/_-]+\d{4}[\s/_-]/.test(q)) return "gem_bids";
  if (!first || !q) return;
  const refs = [first.id, first.ref, first.tender_number, ...(first.aliases ?? [])];
  if (refs.some(value => value?.trim().toLowerCase() === q)) return isGem(first) ? "gem_bids" : first.source;
}

function broaden(f: Filters) {
  if (f.field) return { label: "Search all fields", filters: { ...f, field: undefined } };
  if (f.scope) return {
    label: f.scope === "new" ? "Include older notices" : "Include unchanged notices",
    filters: { ...f, scope: undefined },
  };
  if (f.source) return { label: "Search all sources", filters: { ...f, source: undefined } };
  if (f.status || f.closingWithinDays != null || f.closingThisMonth || f.closingTomorrow || f.closingFrom || f.closingTo)
    return { label: "Try all dates and statuses", filters: {
      ...f, status: undefined, closingWithinDays: undefined, closingThisMonth: false, closingTomorrow: false, closingFrom: undefined, closingTo: undefined,
    } };
}

export function coverageMessage(source: string, report: SourceStatusFile | null, now = Date.now()) {
  const health = report && Object.prototype.hasOwnProperty.call(report.sources, source) ? report.sources[source] : undefined;
  const name = portals.get(source)?.[0] ?? health?.name ?? source.replace(/_/g, " ");
  const success = parseISO(health?.last_success);
  const zero = health?.discovered_last_run === 0;
  const limited = !hasRecentImport(health, now);
  const title = limited ? `${name} coverage may be incomplete.` : `${name} coverage`;
  const detail = success ? `Last successful import ${formatDateTime(health?.last_success)} IST.`
    : health ? "No successful import recorded." : "Import history unavailable.";
  const checked = !success && parseISO(health?.last_attempt) ? ` on ${formatDateTime(health?.last_attempt)} IST` : "";
  return { limited, title, detail: zero ? detail + ` The latest check${checked} returned no listings.` : detail };
}

const linkStyle = "font-semibold text-accent-700 underline underline-offset-2";

export default function CoverageNotice({ filters, results }: Props) {
  const data = useData();
  const unavailable = data.loading || (data.error && !data.partial);
  const selected = focusedSource(filters, results[0]);
  const region = !selected ? findRegion(filters.state) : undefined;
  const source = selected ?? region?.source;
  const [report, setReport] = useState<SourceStatusFile | null>();
  const pending = useRef<Promise<SourceStatusFile | null>>();
  const needsReport = !!source && !data.fixture && !unavailable;
  useEffect(() => {
    if (!needsReport || report !== undefined) return;
    let live = true;
    pending.current ??= loadSourceStatus();
    void pending.current.then(snapshot => { if (live) setReport(snapshot); });
    return () => { live = false; };
  }, [needsReport, report]);

  const mirrored = useMemo(() => source === "gem_bids"
    ? results.reduce((n, d) => n + Number(d.source !== "gem_bids" && isGem(d)), 0) : 0, [results, source]);
  const empty = !results.length;
  if (unavailable || (!source && !region && !empty)) return null;
  if (empty && data.partial && !data.error) return null;
  if (empty && filters.keywords && data.docs.length && !data.index && !data.worker && !data.indexFailed) return null;
  const message = region && !region.source ? {
    limited: true, title: region.name + " has no direct state portal feed.",
    detail: "These results cover notices found on other portals.",
  } : source && needsReport && report !== undefined ? coverageMessage(source, report) : null;
  if (region && !empty && !message?.limited) return null;
  const destinations = source ? [source] : ["cppp_state", "gem_bids"];
  const suggestion = empty && broaden(filters);
  if (!empty && !message && !mirrored) return null;
  return (
    <aside aria-label="Source coverage" className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-5 ${message?.limited
      ? "border-amber-200 bg-amber-50 text-amber-950" : "border-ink-200 bg-white text-ink-700"}`}>
      <Icon name="sources" className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 [overflow-wrap:anywhere]">
        {message && <><strong>{message.title}</strong>{message.limited ? " " : " · "}{message.detail} </>}
        {mirrored > 0 && <>{mirrored.toLocaleString("en-IN")} {mirrored === 1 ? "GeM match came from another portal." : "GeM matches came from other portals."} </>}
        {empty && (data.partial ? "For older notices, check the tender number on the official portal. "
          : "Verify the tender number on the official portal. ")}
        <span className="inline-flex max-w-full flex-wrap gap-x-3">
          {suggestion && <Link className={linkStyle} to={{ pathname: "/discover", search: filtersToSearchParams(suggestion.filters).toString() }}>{suggestion.label}</Link>}
          {region ? <a className={linkStyle} href={region.url} target="_blank" rel="noopener noreferrer">Check {region.name} portal</a>
            : destinations.map(id => {
            const portal = portals.get(id);
            return portal && <a key={id} className={linkStyle} href={portal[1]} target="_blank" rel="noopener noreferrer">Check {portal[0]}</a>;
          })}
          <Link className={linkStyle} to={region ? "/sources?view=states" : "/sources"}>{region ? "State coverage" : "Source health"}</Link>
        </span>
      </div>
    </aside>
  );
}
