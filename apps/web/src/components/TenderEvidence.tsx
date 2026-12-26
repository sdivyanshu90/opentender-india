import { EmptyState } from "./Badges";
import type { DetailsState } from "../lib/details";
import { fieldLabel, safeHref } from "../lib/tenderDecision";
import type { EvidenceField, TenderDoc } from "../lib/types";

export function DetailGate({ detail, what }: { detail: DetailsState; what: string }) {
  if (detail === "loading") return <p className="card p-4 text-sm text-ink-500" role="status">Loading {what}…</p>;
  return <EmptyState title="Details unavailable" hint={`We could not load the ${what} for this tender. Check the official notice for the full record.`} />;
}

export function EvidenceList({ evidence }: Pick<TenderDoc, "evidence">) {
  if (!evidence?.length) return null;
  return (
    <section className="card divide-y divide-ink-100">
      <h2 className="px-4 py-3 text-sm font-semibold">Source evidence</h2>
      {evidence.map(({ field, text, url }, i) => {
        const href = safeHref(url);
        const page = href?.match(/#page=(\d+)/)?.[1];
        return (
          <div key={i} className="px-4 py-3 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-medium text-ink-900">{fieldLabel(field)}</h3>
              {href && (
                <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-xs font-medium text-accent-600 hover:underline">
                  {new URL(href).hostname}{page && ` · page ${page}`} ↗
                </a>
              )}
            </div>
            <p className="mt-1 whitespace-pre-line text-ink-700">{text}</p>
          </div>
        );
      })}
    </section>
  );
}

interface Props { doc: TenderDoc; detail: DetailsState }

function documentLink(doc: TenderDoc, file: NonNullable<TenderDoc["documents"]>[number]) {
  const href = safeHref(file.source_url) ?? safeHref(file.url);
  const portal = safeHref(doc.portal);
  const notice = safeHref(doc.url);
  // Old NIC releases include transient session download links. Their stable
  // landing pages still let users locate each named file by tender ID.
  if (href && doc.source.startsWith("gepnic") &&
    (href === portal || href === notice || /[?&]session=T(?:$|&)/i.test(href))) {
    return { href: notice ?? portal, portalOnly: true };
  }
  return { href, portalOnly: false };
}

export function Documents({ doc, detail }: Props) {
  return (
    <div className="space-y-4">
      {doc.documents === undefined && detail !== "ready" ? (
        <DetailGate detail={detail} what="documents" />
      ) : doc.documents?.length ? (
        <ul className="card divide-y divide-ink-100">
          {doc.documents.map((d, i) => {
            const { href, portalOnly } = documentLink(doc, d);
            const info = [
              d.type?.toUpperCase(),
              d.file_size != null && `${d.file_size.toLocaleString("en-IN")} bytes`,
              d.text_extracted === true ? "Text extracted" : d.text_extracted === false ? "Text not extracted" : "",
              href && portalOnly && `Find this file using ${doc.tender_number || doc.ref || "the tender ID"}`,
              !href && "No direct link recorded",
            ].filter(Boolean).join(" · ");
            return (
              <li key={i} className="px-4 py-3 text-sm">
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="font-medium text-accent-600 hover:underline">
                    {d.title || "Official document"}{portalOnly && " · Open portal"} ↗
                  </a>
                ) : <span className="font-medium">{d.title || "Document"}</span>}
                {info && <p className="mt-1 text-xs text-ink-600">{info}</p>}
                {d.hash && <p className="mt-1 font-mono text-xs text-ink-500">File hash {d.hash}</p>}
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState
          title={doc.document_count ? "Document links unavailable" : "No documents indexed"}
          hint="Check the official portal for files. Some downloads require a portal session or CAPTCHA."
        />
      )}
      {([["Bill of quantities", doc.boq_text], ["Document", doc.document_text]] as const).map(([label, text]) =>
        text && <details key={label} className="card p-4 text-sm">
          <summary className="cursor-pointer font-medium text-accent-600">{label} excerpt</summary>
          <p className="mt-2 max-h-80 overflow-y-auto whitespace-pre-wrap">{text}</p>
        </details>
      )}
      <EvidenceList evidence={doc.evidence} />
    </div>
  );
}

export function AiAnalysis({ doc, detail }: Props) {
  if (doc.ai === undefined && detail !== "ready") return <DetailGate detail={detail} what="AI analysis" />;
  const summary = doc.ai?.summary ?? {};
  const fields: [string, EvidenceField | undefined][] = [
    ["Opportunity", summary.opportunity],
    ["Buyer", summary.buyer],
    ["Contract value", summary.contract_value],
    ["Deadline in the source document", summary.deadline],
  ];
  for (const field of summary.eligibility ?? []) fields.push(["Eligibility", field]);
  for (const field of summary.critical_clauses ?? []) fields.push(["Critical clause", field]);
  if (!fields.some(([, field]) => field)) {
    return <EmptyState title="AI analysis pending" hint="No summary is available. Review the official documents and amendments before bidding." />;
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-600">AI-extracted information may predate a change. Check the latest official notice.</p>
      <div className="card divide-y divide-ink-100">
        {fields.map(([label, field], i) => field && <EvidenceRow key={i} doc={doc} label={label} field={field} />)}
      </div>
    </div>
  );
}

function EvidenceRow({ doc, label, field }: { doc: TenderDoc; label: string; field: EvidenceField }) {
  const citation = field.citation;
  const found = field.value && field.value !== "NOT_FOUND" && citation?.document_title;
  const file = doc.documents?.find(d => d.title === citation?.document_title);
  const { href, portalOnly } = file ? documentLink(doc, file) : {};
  const url = href && !portalOnly && citation?.page ? `${href.split("#")[0]}#page=${citation.page}` : href;
  const source = [citation?.document_title, citation?.page && `page ${citation.page}`, citation?.clause && `clause ${citation.clause}`].filter(Boolean).join(" · ");
  return (
    <div className="px-4 py-3 text-sm">
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-medium text-ink-700">{label}</h3>
        {found && Number.isFinite(field.confidence) && <span className="text-right text-xs text-ink-500">{Math.round(field.confidence * 100)}% confident</span>}
      </div>
      {found ? (
        <>
          <p className="my-1 text-ink-900">{field.value}</p>
          {citation?.quote && <blockquote className="my-2 border-l-2 border-ink-200 pl-3 text-ink-600">{citation.quote}</blockquote>}
          {url ? <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="text-xs text-accent-600 hover:underline">{source}{portalOnly && " · Open portal"} ↗</a>
            : <span className="text-xs text-ink-500">{source}</span>}
        </>
      ) : <p className="mt-1 text-ink-500">Source evidence not located.</p>}
    </div>
  );
}
