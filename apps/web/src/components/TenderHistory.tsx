import { DetailGate } from "./TenderEvidence";
import type { DetailsState } from "../lib/details";
import { bidActions, changeText, dateLabel, changeEvents, safeHref } from "../lib/tenderDecision";
import type { TenderDoc } from "../lib/types";

interface Props { doc: TenderDoc; detail: DetailsState }

export function ChangeLog({ doc, detail }: Props) {
  const changes = changeEvents(doc);
  const amendments = doc.corrigenda ?? [];
  const count = Math.max(amendments.length, doc.corrigenda_count);
  return (
    <div className="space-y-4">
      {detail !== "ready" && <DetailGate detail={detail} what="change history" />}
      <section className="card divide-y divide-ink-100 text-sm">
        <h2 className="px-4 py-3 font-semibold">Published corrigenda · {count}</h2>
        {amendments.map((entry, i) => {
          const href = safeHref(entry.source_url);
          const title = entry.title || entry.source_ref || "Corrigendum";
          return (
            <div className="px-4 py-3" key={i}>
              {href ? <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="font-medium text-accent-600 hover:underline">{title} ↗</a> : title}
              {entry.published_at && <p className="mt-1 text-xs text-ink-500">Published {dateLabel(entry.published_at)}</p>}
            </div>
          );
        })}
        {count === 0 && <p className="px-4 py-3 text-ink-600">No published corrigenda are indexed. The portal may have other updates.</p>}
        {count > amendments.length && detail === "ready" && <p className="px-4 py-3 text-ink-600">Some amendment details are missing. Check the official portal for the full list.</p>}
      </section>
      <section className="card divide-y divide-ink-100 text-sm">
        <div className="px-4 py-3">
          <h2 className="font-semibold">Observed changes · {changes.length || doc.change_count || (doc.changes ? 0 : "Unknown")}</h2>
          <p className="mt-1 text-xs text-ink-600">These times show when OpenTender detected each difference. The buyer may have made the change earlier.</p>
        </div>
        {changes.map(({ at, entries }) => (
          <div className="px-4 py-3" key={at}>
            <p className="mb-1 text-xs text-ink-500">Observed {dateLabel(at)}</p>
            {entries.map((entry, i) => <p key={i} className="font-medium text-ink-900">{changeText(entry)}</p>)}
          </div>
        ))}
        {detail === "ready" && changes.length === 0 && (
          <p className="px-4 py-3 text-ink-600">
            {doc.change_count ? "The change history is incomplete." : "No field changes are recorded here."}
            {doc.latest_change_at && ` Last change observed ${dateLabel(doc.latest_change_at)}.`}
          </p>
        )}
      </section>
    </div>
  );
}

export function Timeline({ doc, detail }: Props) {
  const events = [
    { at: doc.published_at, label: "Published on the source portal" },
    { at: doc.buyer_published_at, label: "Published by buyer" },
    { at: doc.first_seen_at, label: "First observed by OpenTender" },
    ...bidActions(doc).map(({ at, label }) => ({ at, label: `${label} (scheduled)` })),
    { at: doc.opening_at, label: "Bid opening (scheduled)" },
    ...(doc.corrigenda ?? []).map(c => ({ at: c.published_at, label: `Corrigendum published · ${c.title || c.source_ref}` })),
    ...changeEvents(doc).map(({ at, entries }) => ({ at, label: `Change observed · ${entries.map(changeText).join(" · ")}` })),
    { at: doc.award?.awarded_at, label: "Award date" },
    { at: doc.last_seen_at, label: "Last observed by OpenTender" },
  ].filter(e => e.at && Number.isFinite(Date.parse(e.at)));
  events.sort((a, b) => Date.parse(a.at!) - Date.parse(b.at!));
  return (
    <div className="space-y-3">
      {detail !== "ready" && <DetailGate detail={detail} what="full timeline" />}
      <ol className="card divide-y divide-ink-100">
        {events.map((event, i) => (
          <li key={i} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-baseline sm:gap-4">
            <time dateTime={event.at!} className="w-52 shrink-0 text-xs tabular-nums text-ink-600">{dateLabel(event.at)}</time>
            <span className="text-sm text-ink-800">{event.label}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
