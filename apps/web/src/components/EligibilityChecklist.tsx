import { buildCsv, downloadBlob } from "../lib/export";
import { updateWorkspace, useWorkspace, type Workspace } from "../lib/store";
import { eligibilityRequirements, safeHref } from "../lib/tenderDecision";
import type { DetailsState } from "../lib/details";
import type { TenderDoc } from "../lib/types";
import { DetailGate, EvidenceList } from "./TenderEvidence";
import { EmptyState } from "./Badges";

type Review = Workspace["compliance"][string][string];

export default function EligibilityChecklist({ doc, detail }: { doc: TenderDoc; detail: DetailsState }) {
  const { compliance } = useWorkspace();
  const id = doc.id;
  const checklist: Record<string, Review> = {};
  for (const previous of [...(doc.previous_ids ?? []), id]) {
    for (const [key, review] of Object.entries(compliance[previous] ?? {})) {
      if ((review.updatedAt ?? 0) >= (checklist[key]?.updatedAt ?? 0)) checklist[key] = review;
    }
  }
  const rows = eligibilityRequirements(doc);
  const evidence = doc.evidence?.filter(item => /eligib|qualification|experience|turnover|security|guarantee|preference|exempt|emd|msme/i.test(item.field));
  const exemptions = doc.ai?.eligibility?.exemptions_noted;

  const update = (key: string, patch: Partial<Review>) => updateWorkspace(cur => {
    const current = cur.compliance[id] ?? {};
    const review = { ...(checklist[key] ?? { status: "pending" }), ...patch, updatedAt: Date.now() };
    return { ...cur, compliance: { ...cur.compliance, [id]: { ...current, [key]: review } } };
  });

  const exportChecklist = () => {
    const values = rows.map(r => ({
      tender_number: doc.tender_number ?? doc.ref ?? doc.id,
      requirement: r.requirement, operator: r.operator, value: r.value, period: r.period,
      mandatory: r.mandatory, source: r.source, page: r.source_page, clause: r.source_clause,
      official_url: safeHref(doc.buyer_url) ?? safeHref(doc.url),
      owner: checklist[r.key]?.owner, due_date: checklist[r.key]?.dueDate, evidence: checklist[r.key]?.evidence,
      reviewed: checklist[r.key]?.status === "reviewed",
    }));
    downloadBlob(buildCsv(values, Object.keys(values[0])), `eligibility-${doc.id}.csv`);
  };

  return (
    <div className="space-y-4">
      {detail !== "ready" && <DetailGate detail={detail} what="full eligibility criteria" />}
      <EvidenceList evidence={evidence} />
      {rows.length ? (
        <section className="card divide-y divide-ink-100 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 p-4">
            <div>
              <h2 className="font-semibold">Eligibility checklist · {rows.filter(r => checklist[r.key]?.status === "reviewed").length} of {rows.length} reviewed</h2>
              <p className="mt-1 text-xs text-ink-600">Review notes stay in this browser. Check the original clauses before bidding.</p>
            </div>
            <button className="btn" onClick={exportChecklist}>Export checklist</button>
          </div>
          {rows.map(r => {
            const review = checklist[r.key];
            const citation = [
              r.source, r.source_page != null && `page ${r.source_page}`, r.source_clause && `clause ${r.source_clause}`,
              r.mandatory == null ? "" : r.mandatory ? "Mandatory" : "Optional",
              r.confidence != null && `${Math.round(r.confidence * 100)}% confident`,
            ].filter(Boolean).join(" · ");
            return (
              <div key={r.key} className="p-4">
                <label className="flex cursor-pointer items-start gap-2 font-semibold">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-accent-600"
                    aria-label={`Mark reviewed: ${r.requirement}`} checked={review?.status === "reviewed"}
                    onChange={event => update(r.key, { status: event.target.checked ? "reviewed" : "pending" })} />
                  {r.requirement}
                </label>
                <p className="mt-1 text-ink-700">{[r.operator, r.value, r.period].filter(Boolean).join(" ")}</p>
                <p className="mt-1 text-xs text-ink-500">{citation}</p>
                <div className="mt-3 grid gap-2 text-xs font-medium text-ink-600 sm:grid-cols-[1fr_10rem_2fr]">
                  <label>Owner
                    <input className="input mt-1 w-full" maxLength={120} value={review?.owner ?? ""} onChange={event => update(r.key, { owner: event.target.value })} />
                  </label>
                  <label>Due date
                    <input className="input mt-1 w-full" type="date" value={review?.dueDate ?? ""} onChange={event => update(r.key, { dueDate: event.target.value })} />
                  </label>
                  <label>Evidence
                    <input className="input mt-1 w-full" maxLength={2000} value={review?.evidence ?? ""} onChange={event => update(r.key, { evidence: event.target.value })} />
                  </label>
                </div>
              </div>
            );
          })}
        </section>
      ) : detail === "ready" && !evidence?.length && (
        <EmptyState title="Eligibility details unavailable" hint="Check the official tender documents and amendments for qualifying criteria." />
      )}
      {!!exemptions?.length && <p className="card p-4 text-sm">Exemptions identified by AI · {exemptions.join(" · ")}</p>}
    </div>
  );
}
