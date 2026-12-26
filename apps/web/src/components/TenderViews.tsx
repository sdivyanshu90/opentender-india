import { memo } from "react";
import { Link } from "react-router-dom";
import { formatAuthority, formatINR, formatINRCompact } from "../lib/format";
import { dateLabel, effectiveStatus, emdLabel, feeLabel } from "../lib/tenderDecision";
import type { MatchResult } from "../lib/match";
import type { TenderDoc } from "../lib/types";
import { DeadlineBadge, NewBadge, SourceBadge, StatusBadge } from "./Badges";
import { Icon } from "./Icon";
import { AdditionalDates, LastSeen, MatchDetails, TenderQualifiers } from "./TenderQualifiers";

interface TenderProps {
  doc: TenderDoc;
  isNew: boolean;
  bookmarked: boolean;
  match?: MatchResult;
  matchField?: string;
  onToggleBookmark: (id: string) => void;
  onToggleCompare?: (id: string) => void;
  selected?: boolean;
  compareDisabled?: boolean;
}

interface RowProps extends TenderProps {
  selected: boolean;
  onToggleCompare: (id: string) => void;
}

export const TenderRow = memo(function TenderRow(props: RowProps) {
  const { doc, isNew, match, matchField, selected } = props;
  const status = effectiveStatus(doc);
  const { region, locality } = locationOf(doc);
  return (
    <tr className={`border-b border-ink-100 text-sm last:border-0 ${selected ? "bg-accent-50" : "hover:bg-ink-50"}`}>
      <td className="text-center"><CompareToggle {...props} /></td>
      <td className="px-3 py-2">
        <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-ink-600 md:hidden">
          <TenderStatus status={status} isNew={isNew} />
          <span className="line-clamp-1 [overflow-wrap:anywhere]">{[locality, region].filter(Boolean).join(", ")}</span>
          {doc.state && doc.state_inferred && <span className="text-[11px] text-ink-500">State inferred</span>}
        </div>
        <TenderHeading doc={doc} />
        <MatchDetails matchField={matchField} match={status === "active" ? match : undefined} />
        <TenderQualifiers doc={doc} />
      </td>
      <td className="hidden py-3 pl-3 pr-1 text-xs text-ink-700 md:table-cell">
        <span className="line-clamp-2 [overflow-wrap:anywhere]" title={region}>{region || "Not listed"}</span>
        {locality && <span className="mt-0.5 block truncate text-ink-500" title={locality}>{locality}</span>}
        {doc.state && doc.state_inferred && <span className="block text-[11px] text-ink-500">State inferred</span>}
      </td>
      <td className="py-3 pl-1 pr-3 text-right font-semibold tabular-nums text-ink-900">
        <Costs doc={doc} />
      </td>
      <td className="py-2 pl-3 pr-1">
        <Deadline doc={doc} status={status} />
        {status === "active" && <AdditionalDates doc={doc} stacked />}
      </td>
      <td className="hidden py-3 pl-3 pr-1 md:table-cell">
        <div className="flex flex-col items-start gap-1">
          <TenderStatus status={status} isNew={isNew} />
          <LastSeen doc={doc} />
        </div>
      </td>
      <td className="text-center"><BookmarkToggle {...props} /></td>
    </tr>
  );
});

export const TenderCard = memo(function TenderCard(props: TenderProps) {
  const { doc, isNew, match, matchField, selected } = props;
  const status = effectiveStatus(doc);
  const { region, locality } = locationOf(doc);
  const location = [locality, region].filter(Boolean).join(", ");
  return (
    <article className={`card flex min-w-0 flex-col px-4 py-3 transition-colors ${selected ? "border-accent-500 ring-1 ring-accent-500" : "hover:border-ink-300"}`}>
      <div className="-mr-2 -mt-2 flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <TenderStatus status={status} isNew={isNew} />
          <LastSeen doc={doc} />
        </div>
        <BookmarkToggle {...props} />
      </div>
      <TenderHeading doc={doc} card />
      <div className="mt-1 flex items-start gap-1.5 text-xs text-ink-600">
        <Icon name="pin" className="h-4 w-4 shrink-0 text-ink-500" />
        <span className="line-clamp-2 [overflow-wrap:anywhere]" title={location}>{location || "Location not listed"}</span>
        {doc.state && doc.state_inferred && <span className="shrink-0 text-[11px] text-ink-500">State inferred</span>}
      </div>
      <MatchDetails matchField={matchField} match={status === "active" ? match : undefined} />
      <dl className="mt-auto grid grid-cols-2 gap-x-3 pt-2.5 text-xs text-ink-500">
        <div>
          <dt>Value</dt>
          <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink-900">
            <Costs doc={doc} />
          </dd>
        </div>
        <div>
          <dt>Deadline</dt>
          <dd className="mt-0.5 text-sm"><Deadline doc={doc} status={status} /></dd>
        </div>
      </dl>
      {status === "active" && <AdditionalDates doc={doc} />}
      <div className="-mb-1 mt-2 flex items-start justify-between gap-2 border-t border-ink-100 pt-1">
        <div className="min-w-0 self-center"><TenderQualifiers doc={doc} /></div>
        <CompareToggle {...props} showLabel />
      </div>
    </article>
  );
});

function locationOf(doc: TenderDoc) {
  const state = doc.state?.trim();
  const place = doc.city?.trim() || doc.district?.trim();
  return {
    region: state || place,
    locality: state && place && state.toLowerCase() !== place.toLowerCase() ? place : undefined,
  };
}

function TenderStatus({ status, isNew }: { status: string; isNew: boolean }) {
  return (
    <>
      <StatusBadge status={status} />
      {isNew && <NewBadge />}
    </>
  );
}

function TenderHeading({ doc, card }: { doc: TenderDoc; card?: boolean }) {
  const title = doc.title?.trim() || "Untitled tender";
  const authority = formatAuthority(doc.authority);
  return (
    <>
      <h3 id={`tender-${doc.id}`} className="text-sm font-semibold leading-5 text-ink-900">
        <Link
          to={`/tender/${doc.id}`}
          state={{ fromResults: true }}
          title={title}
          className={`rounded-sm [overflow-wrap:anywhere] hover:text-accent-700 hover:underline focus-visible:outline-accent-500 ${card ? "line-clamp-3" : "line-clamp-2"}`}
        >
          {title}
        </Link>
      </h3>
      {authority && <p className="mt-0.5 truncate text-xs text-ink-600" title={authority}>{authority}</p>}
      <div className="mt-1 flex items-center gap-2">
        <span className="inline-flex max-w-[48%] shrink-0"><SourceBadge source={doc.source} /></span>
        <TenderReference doc={doc} />
      </div>
    </>
  );
}

function TenderReference({ doc }: { doc: TenderDoc }) {
  const number = doc.tender_number?.trim();
  const ref = doc.ref?.trim();
  const reference = [number, ref && ref !== number ? `Ref ${ref}` : null].filter(Boolean).join(" · ");
  if (!reference) return null;
  return (
    <span className="truncate font-mono text-[11px] leading-4 text-ink-500" title={reference}>
      {reference}
    </span>
  );
}

function Costs({ doc }: { doc: TenderDoc }) {
  const emd = emdLabel(doc);
  const fee = feeLabel(doc);
  return (
    <>
      {doc.value == null
        ? <span className="text-xs font-normal text-ink-500">Not disclosed</span>
        : <span title={formatINR(doc.value)} className="[overflow-wrap:anywhere]">{formatINRCompact(doc.value)}</span>}
      <div className="mt-0.5 text-[11px] font-normal leading-4 text-ink-600 [overflow-wrap:anywhere]">
        <div title="Earnest money deposit">EMD <span className={emd === "Conditional" ? "text-amber-800" : ""}>{emd}</span></div>
        {fee !== "Unknown" && <div>Fee {fee}</div>}
      </div>
    </>
  );
}

function Deadline({ doc, status }: { doc: TenderDoc; status: string }) {
  const at = doc.closing_at || doc.offline_at;
  const label = dateLabel(at);
  if (!at || label === "Unknown") return <span className="text-xs text-ink-500">Not listed</span>;
  const [date, time] = label.split(", ");
  const withdrawn = status === "cancelled" || status === "replaced" || status === "retendered";
  return (
    <div className="flex flex-col items-start gap-0.5">
      {!doc.closing_at && <span className="text-[11px] text-ink-600">Hard copy</span>}
      <time dateTime={at} title={label} className={`font-medium tabular-nums ${withdrawn ? "text-ink-500 line-through" : "text-ink-800"}`}>
        {date}
        {(time || at.length === 10) && <span className="block text-xs font-normal text-ink-600">{time || "Verify closing time"}</span>}
      </time>
      {status === "active" && <DeadlineBadge closingAt={at} />}
    </div>
  );
}

function CompareToggle({ doc, selected, onToggleCompare, compareDisabled, showLabel }: TenderProps & { showLabel?: boolean }) {
  if (!onToggleCompare) return null;
  const disabled = compareDisabled && !selected;
  return (
    <label
      className={`inline-flex h-10 min-w-10 shrink-0 items-center justify-center gap-2 rounded-md text-xs font-medium ${disabled ? "cursor-not-allowed text-ink-500" : "cursor-pointer text-ink-700 hover:text-accent-700"}`}
      title={disabled ? "Deselect a tender before adding another" : selected ? "Remove from comparison" : "Add to comparison"}
    >
      <input
        type="checkbox"
        className="h-4 w-4 cursor-inherit rounded accent-accent-600 focus-visible:outline-accent-500"
        checked={!!selected}
        disabled={disabled}
        onChange={() => onToggleCompare(doc.id)}
        aria-label={`Select ${doc.title || "tender"} for comparison`}
      />
      {showLabel && "Compare"}
    </label>
  );
}

function BookmarkToggle({ doc, bookmarked, onToggleBookmark }: TenderProps) {
  const label = bookmarked ? "Remove bookmark" : "Bookmark";
  return (
    <button
      type="button"
      onClick={() => onToggleBookmark(doc.id)}
      title={label}
      aria-label={label}
      aria-describedby={`tender-${doc.id}`}
      aria-pressed={bookmarked}
      className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md hover:bg-accent-50 hover:text-accent-700 focus-visible:outline-accent-500 ${bookmarked ? "text-accent-600" : "text-ink-500"}`}
    >
      <Icon name="bookmark" className={`h-5 w-5 ${bookmarked ? "fill-current" : ""}`} />
    </button>
  );
}
