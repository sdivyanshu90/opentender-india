import { daysRemaining, relativeDeadline } from "../lib/format";
import { Icon } from "./Icon";

export function SourceBadge({ source }: { source: string }) {
  const label = source.replace(/_/g, " ").replace(/^gepnic /, "").toUpperCase();
  return (
    <span className="max-w-full truncate rounded bg-ink-100 px-1.5 py-0.5 text-[10px] font-semibold leading-4 tracking-wide text-ink-600" title={`Source portal: ${source}`}>
      {label}
    </span>
  );
}

const statusStyles: Record<string, string> = {
  active: "bg-emerald-50 text-emerald-700",
  awarded: "bg-sky-50 text-sky-700",
  closed: "bg-ink-100 text-ink-600",
  cancelled: "bg-red-50 text-red-700",
  retendered: "bg-violet-50 text-violet-700",
  replaced: "bg-violet-50 text-violet-700",
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-1.5 py-0.5 text-xs font-medium capitalize ${statusStyles[status] ?? statusStyles.closed}`}>
      {status === "active" && <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />}
      {status || "Unknown"}
    </span>
  );
}

export function DeadlineBadge({ closingAt }: { closingAt: string | null }) {
  const days = daysRemaining(closingAt);
  let tone = "text-ink-500";
  if (days != null && days >= 0) {
    if (days <= 3) tone = "text-red-700";
    else if (days <= 7) tone = "text-amber-700";
  }
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-medium leading-4 ${tone}`}>
      <Icon name="clock" className="h-3.5 w-3.5 shrink-0" />
      {relativeDeadline(closingAt)}
    </span>
  );
}

export function NewBadge() {
  return (
    <span className="rounded bg-accent-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase leading-4 tracking-wide text-accent-700">
      New
    </span>
  );
}

/** A single corrigendum may change multiple fields. Keep both figures separate. */
export function ChangedBadge({ count, changes = 0 }: { count: number; changes?: number }) {
  const labels = [
    count > 0 && `${count} ${count === 1 ? "corrigendum" : "corrigenda"}`,
    changes > 0 && `${changes} ${changes === 1 ? "change" : "changes"}`,
  ].filter(Boolean);
  if (!labels.length) return null;
  return (
    <span className="text-[11px] font-medium leading-4 text-amber-800">
      {labels.join(" · ")}
    </span>
  );
}

export function MatchScore({ score, reasons }: { score: number; reasons: string[] }) {
  const tone = score >= 70 ? "text-emerald-700" : "text-ink-600";
  const result = <span className={`text-[11px] font-semibold leading-4 tabular-nums ${tone}`}>{score}% profile match</span>;
  if (reasons.length === 0) return result;
  return (
    <details className="min-w-0 text-[11px] leading-4 text-ink-600 open:w-full">
      <summary className="cursor-pointer py-1 hover:underline">{result}</summary>
      <ul className="mb-1 list-disc space-y-1 pl-4 text-xs [overflow-wrap:anywhere]">
        {reasons.map((reason, i) => <li key={i}>{reason}</li>)}
      </ul>
    </details>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="card mx-auto mt-8 max-w-md p-8 text-center [overflow-wrap:anywhere]">
      <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-accent-50 text-accent-600">
        <Icon name="search" />
      </div>
      <p className="font-semibold text-ink-800">{title}</p>
      {hint && <p className="mt-1 text-sm text-ink-500">{hint}</p>}
    </div>
  );
}

export function SkeletonRows({ rows = 8 }: { rows?: number }) {
  return (
    <div className="space-y-2 p-4" aria-hidden>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-12 rounded-md bg-ink-100 motion-safe:animate-pulse" />
      ))}
    </div>
  );
}
