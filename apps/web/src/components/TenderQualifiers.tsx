import { useNavigate } from "react-router-dom";
import { parseISO, timeAgo } from "../lib/format";
import type { MatchResult } from "../lib/match";
import { changeEvents, dateLabel } from "../lib/tenderDecision";
import type { TenderDoc } from "../lib/types";
import { ChangedBadge, MatchScore } from "./Badges";
import { Icon } from "./Icon";

export function LastSeen({ doc }: { doc: TenderDoc }) {
  const seen = doc.last_seen_at;
  const age = timeAgo(seen);
  if (!seen || !age) return null;
  return (
    <time dateTime={seen} title={dateLabel(seen)} className="text-[11px] leading-4 text-ink-500">
      Last seen <span className="whitespace-nowrap">{age}</span>
    </time>
  );
}

export function MatchDetails({ matchField, match }: { matchField?: string; match?: MatchResult }) {
  if (!matchField && !match) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 text-[11px] leading-4 [overflow-wrap:anywhere]">
      {matchField && <span className="font-medium text-accent-700">Matched on {matchField}</span>}
      {match && <MatchScore {...match} />}
    </div>
  );
}

/** Only show additional dates that the portal supplied. A hard-copy-only bid uses the main deadline column. */
export function AdditionalDates({ doc, stacked }: { doc: TenderDoc; stacked?: boolean }) {
  const preBid = doc.pre_bid_meeting_at;
  const hardCopy = doc.closing_at && doc.offline_at;
  if (!preBid && !hardCopy) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
      {preBid && <Milestone label="Pre-bid" at={preBid} stacked={stacked} />}
      {hardCopy && <Milestone label="Hard copy" at={hardCopy} stacked={stacked} />}
    </div>
  );
}

function Milestone({ label, at, stacked }: { label: string; at: string; stacked?: boolean }) {
  const date = parseISO(at);
  if (!date) return null;
  const past = date.getTime() <= Date.now();
  return (
    <div className={`flex items-start gap-1 text-[11px] leading-4 ${past ? "text-ink-500" : "text-ink-700"}`}>
      {!stacked && <Icon name="calendar" className="h-4 w-4 shrink-0" />}
      <span>
        <b className="font-semibold">{label}{past && " passed"}</b>{" "}
        <time className={stacked ? "block text-balance" : undefined} dateTime={at}>{dateLabel(at)}</time>
      </span>
    </div>
  );
}

/** Counts describe entries in the index. They do not promise a working public download. */
export function TenderQualifiers({ doc }: { doc: TenderDoc }) {
  const navigate = useNavigate();
  const openTab = (tab: string) => navigate(`/tender/${doc.id}?tab=${tab}`, { state: { fromResults: true } });
  const documents = doc.document_count ?? doc.documents?.length;
  const changes = doc.change_count ?? (doc.changes ? changeEvents(doc).length : 0);
  const corrigenda = Math.max(doc.corrigenda_count ?? 0, doc.corrigenda?.length ?? 0);
  const replacement = doc.replaced_by?.trim();
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 text-[11px] leading-4 text-ink-600">
      {replacement && (
        <button
          type="button"
          className="w-full py-1 text-left font-semibold text-accent-700 underline underline-offset-2 [overflow-wrap:anywhere]"
          onClick={() => navigate(`/discover?q=${encodeURIComponent(replacement)}`)}
        >
          Replaced by {replacement}
        </button>
      )}
      {documents === 0 ? (
        <span className="py-1 text-ink-500">No documents indexed</span>
      ) : (
        <button type="button" className="inline-flex items-center gap-1 py-1 font-medium text-accent-700 hover:underline"
          onClick={() => openTab("documents")}>
          <Icon name="file" className="h-3.5 w-3.5 shrink-0" />
          {documents == null ? "Check documents" : `${documents} ${documents === 1 ? "document" : "documents"}`}
        </button>
      )}
      {(corrigenda > 0 || changes > 0) && (
        <button type="button" className="py-1 text-left hover:underline" onClick={() => openTab("corrigenda")}>
          <ChangedBadge count={corrigenda} changes={changes} />
        </button>
      )}
      <Conditions doc={doc} />
    </div>
  );
}

function Conditions({ doc }: { doc: TenderDoc }) {
  const turnover = doc.turnover_requirement?.trim();
  const experience = doc.experience_requirement?.trim();
  if (!turnover && !experience) return null;
  return (
    <details className="min-w-0 open:w-full">
      <summary className="cursor-pointer py-1 font-medium text-accent-700 hover:underline">
        {turnover && experience ? "Turnover & experience" : turnover ? "Turnover" : "Experience"}
      </summary>
      <dl className="mb-1 space-y-1 text-xs [overflow-wrap:anywhere]">
        {turnover && <div><dt className="font-semibold">Turnover</dt><dd>{turnover}</dd></div>}
        {experience && <div><dt className="font-semibold">Experience</dt><dd>{experience}</dd></div>}
      </dl>
    </details>
  );
}
