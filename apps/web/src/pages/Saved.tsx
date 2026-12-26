import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useData } from "../App";
import { EmptyState, StatusBadge } from "../components/Badges";
import BidTasks from "../components/BidTasks";
import RestoreBackup from "../components/RestoreBackup";
import SavedSearches from "../components/SavedSearches";
import { workspaceBackup } from "../lib/backup";
import { buildCsv, downloadBlob } from "../lib/export";
import { formatAuthority, formatDate, formatINRCompact, istDateKey } from "../lib/format";
import {
  updateBookmark, updateWorkspace, useWorkspace, useWorkspaceStorageError, WORKFLOW_STATUSES, type Bookmark,
} from "../lib/store";
import type { TenderDoc } from "../lib/types";
import { dateLabel } from "../lib/tenderDecision";
import { bookmarkChanges, followUpState, tenderSnapshot } from "../lib/watch";

function savedRow(id: string, meta: Bookmark, doc: TenderDoc | undefined, now: number) {
  const snapshot = doc && tenderSnapshot(doc, now);
  const title = doc?.title || doc?.tender_number || meta.snapshot?.title || meta.snapshot?.number || id;
  const changes = snapshot ? bookmarkChanges(meta, snapshot) : [];
  const followUp = followUpState(meta, snapshot, now);
  return { id, meta, doc, snapshot, changes, followUp, title };
}

type SavedRow = ReturnType<typeof savedRow>;

function exportBookmarks(rows: SavedRow[]) {
  const data = rows.map(({ id, doc, snapshot, meta, title }) => ({
    id: doc?.id ?? id, title, authority: doc?.authority, value: doc?.value != null ? Math.round(doc.value) : "",
    closing_at: snapshot?.closing, status: snapshot?.status ?? "unavailable", url: doc?.url,
    replaced_by: snapshot?.replacement, workflow: meta.status,
  }));
  downloadBlob(buildCsv(data, ["id", "title", "authority", "value", "closing_at", "status", "url", "replaced_by", "workflow"]),
    "opentender-bookmarks.csv");
}

function exportTasks(rows: SavedRow[]) {
  const data = rows.flatMap(({ id, title, doc, meta }) => (meta.tasks ?? []).map(task => ({
    tender_id: doc?.id ?? id, title, task: task.title, owner: task.owner, due_date_ist: task.dueDate,
    status: task.status, evidence: task.evidence,
  })));
  downloadBlob(buildCsv(data, ["tender_id", "title", "task", "owner", "due_date_ist", "status", "evidence"]),
    "opentender-bid-tasks.csv");
}

export default function Saved() {
  const { byId, loading, partial, error } = useData();
  const ws = useWorkspace();
  const storageError = useWorkspaceStorageError();
  const [backupNote, setBackupNote] = useState("");
  const [view, setView] = useState("all");
  const [removed, setRemoved] = useState<SavedRow | null>(null);
  const pending = !error && (loading || partial);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const rows = useMemo(() => Object.entries(ws.bookmarks)
    .map(([id, meta]) => savedRow(id, meta, byId.get(id), now))
    .sort((a, b) => b.meta.at - a.meta.at), [ws.bookmarks, byId, now]);
  // Give legacy bookmarks a starting point without dismissing pending updates.
  useEffect(() => {
    if (pending || error) return;
    const legacy = rows.filter(row => row.snapshot && !row.meta.snapshot && !row.changes.length);
    if (!legacy.length) return;
    updateWorkspace(cur => {
      const bookmarks = { ...cur.bookmarks };
      for (const { id, snapshot } of legacy) {
        if (bookmarks[id] && !bookmarks[id].snapshot) bookmarks[id] = { ...bookmarks[id], snapshot };
      }
      return { ...cur, bookmarks };
    });
  }, [rows, pending, error]);
  const changed = rows.filter(row => row.changes.length);
  const due = rows.filter(row => row.followUp?.urgent).sort((a, b) => a.followUp!.due.localeCompare(b.followUp!.due));
  const visible = view === "changed" ? changed : view === "due" ? due : rows;

  const exportJson = () => {
    try {
      const { blob, compact } = workspaceBackup(ws);
      downloadBlob(blob, `opentender-workspace-${istDateKey(Date.now())}.json`);
      setBackupNote(compact ? "This large backup includes saved search review dates. After restoring, check updates to rebuild the list of previous matches." : "");
    } catch (e) {
      setBackupNote(e instanceof Error ? e.message : "Could not create the backup.");
    }
  };

  const remove = (row: SavedRow) => {
    setRemoved(row);
    updateWorkspace(cur => {
      const bookmarks = { ...cur.bookmarks };
      delete bookmarks[row.id];
      return { ...cur, bookmarks };
    });
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-5 sm:px-6 lg:px-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Saved</h1>
        <p className="mt-1 text-sm text-ink-600">
          Your bid plans stay in this browser. Assigning an owner sends no notifications.
        </p>
        {storageError && <p role="alert" className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          Browser storage is unavailable. Download a JSON backup before leaving this page.
        </p>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button onClick={exportJson} className="btn" title="Includes your profile, private notes, tasks and eligibility checklist">Backup JSON</button>
          {rows.length > 0 && <button onClick={() => exportBookmarks(rows)} className="btn">Export CSV</button>}
          {rows.some(row => row.meta.tasks?.length) && <button onClick={() => exportTasks(rows)} className="btn">Export tasks CSV</button>}
          <RestoreBackup />
        </div>
        {backupNote && <p className="mt-2 text-xs text-amber-800" role="status">{backupNote}</p>}
      </div>
      {ws.savedSearches.length > 0 && <SavedSearches searches={ws.savedSearches} />}
      {removed && (
        <div role="status" className="flex items-center justify-between gap-2 rounded-lg border border-ink-200 bg-white px-4 py-2 text-sm">
          Bookmark removed.
          <button className="btn" onClick={() => {
            updateWorkspace(cur => cur.bookmarks[removed.id] ? cur :
              { ...cur, bookmarks: { ...cur.bookmarks, [removed.id]: removed.meta } });
            setRemoved(null);
          }}>Undo</button>
        </div>
      )}
      {!rows.length ? (
        <EmptyState title="No bookmarks yet" hint="Bookmark tenders from search results to track changes and plan your bid." />
      ) : (
        <section>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-ink-900">Bookmarked tenders</h2>
            <div role="group" aria-label="Bookmark filter" className="flex flex-wrap gap-1">
              {[["all", `All ${rows.length}`], ["changed", `Changes ${changed.length}`], ["due", `Due ${due.length}`]].map(([key, label]) => (
                <button key={key} aria-pressed={key === view} onClick={() => setView(key)}
                  className={`rounded-lg px-3 py-2 text-xs font-medium ${view === key ? "bg-accent-600 text-white" : "text-ink-600 hover:bg-ink-100"}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          {pending && <p role="status" className="mb-3 text-sm text-ink-600">Checking the latest tender records…</p>}
          {error && <p className="mb-3 text-sm text-amber-800">Updates are unavailable. Your saved notes and tasks remain accessible.</p>}
          {!visible.length && !loading && !partial && <p className="card p-4 text-sm text-ink-600">
            {view === "changed" ? "No changes to review." : "No follow-ups or tasks due today or overdue."}
          </p>}
          <ul className="space-y-3">
            {visible.map(row => (
              <BookmarkCard key={row.id} row={row} loading={pending} onRemove={() => remove(row)} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function BookmarkCard({ row, loading, onRemove }: { row: SavedRow; loading: boolean; onRemove: () => void }) {
  const { id, meta, title, doc, snapshot, changes, followUp } = row;
  const paused = !snapshot || snapshot.status !== "active" || !!snapshot.replacement || meta.status === "skip";
  const update = (patch: Partial<Bookmark>) => updateBookmark(id, patch);
  return (
    <li className="card min-w-0 p-4 [overflow-wrap:anywhere]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="mb-1.5 flex flex-wrap items-center gap-2 text-xs text-ink-500">
            {snapshot && <StatusBadge status={snapshot.status} />}
            {snapshot?.number || meta.snapshot?.number}
            {followUp && <span className={`rounded-md px-2 py-1 font-medium ${followUp.urgent ? "bg-amber-50 text-amber-900" : "bg-accent-50 text-accent-700"}`}>
              {followUp.label} · {formatDate(followUp.due)}
            </span>}
          </div>
          {doc ? (
            <Link to={`/tender/${encodeURIComponent(doc.id)}`} className="font-semibold text-ink-900 hover:text-accent-700 hover:underline">
              {title}
            </Link>
          ) : <p className="font-semibold text-ink-800">{title}</p>}
        </div>
        <button className="shrink-0 py-2 text-xs text-ink-500 hover:text-red-700" aria-label={`Remove ${title} from saved`} onClick={onRemove}>
          Remove
        </button>
      </div>
      {doc && snapshot ? (
        <div className="mt-1 space-y-1 text-xs text-ink-600">
          <p>{[formatAuthority(doc.authority), doc.value == null ? "Amount unavailable" : formatINRCompact(doc.value),
            snapshot.status === "active" && snapshot.closing && `Closes ${dateLabel(snapshot.closing)}`,
            snapshot.status === "active" && snapshot.offline && `Offline submission ${dateLabel(snapshot.offline)}`]
            .filter(Boolean).join(" · ")}</p>
          {snapshot.replacement && <Link className="inline-block font-medium text-accent-700 underline"
            to={`/discover?q=${encodeURIComponent(snapshot.replacement)}`}>Find replacement {snapshot.replacement}</Link>}
        </div>
      ) : <p className="mt-1 text-xs text-ink-600">{loading ? "Looking up this tender…" : "This tender is missing from the current release."}</p>}
      {snapshot && changes.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <div>
            <p className="mb-1 font-semibold">Changes to review</p>
            {changes.map(change => <p key={change}>{change}</p>)}
          </div>
          <button className="btn text-xs" onClick={() => update({ reviewedAt: Date.now(), snapshot })}>Mark reviewed</button>
        </div>
      )}
      <div className="mt-3 grid min-w-0 grid-cols-1 gap-3 text-xs font-medium text-ink-600 sm:grid-cols-3">
        <label>Workflow status
          <select className="input mt-1 w-full" aria-label="Workflow status" value={meta.status}
            onChange={e => update({ status: e.target.value as Bookmark["status"] })}>
            {WORKFLOW_STATUSES.map(status => <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>)}
          </select>
        </label>
        <label>Bid owner
          <input className="input mt-1 w-full" value={meta.owner ?? ""} maxLength={120} placeholder="Unassigned"
            onChange={e => update({ owner: e.target.value })} />
        </label>
        <label className="min-w-0">Follow-up date
          <input className="input mt-1 w-full" type="date" value={meta.followUp ?? ""}
            onChange={e => update({ followUp: e.target.value || undefined })} />
        </label>
      </div>
      {paused && (meta.followUp || !!meta.tasks?.length) && (
        <p className="mt-2 text-xs text-ink-600">Follow-up reminders paused for this tender. Your tasks are retained.</p>
      )}
      <label className="mt-3 block text-xs font-medium text-ink-600">Private notes
        <textarea value={meta.notes} rows={2} maxLength={5000} className="input mt-1 block w-full resize-y"
          placeholder="Private notes (never uploaded)…" onChange={e => update({ notes: e.target.value })} />
      </label>
      <BidTasks owner={meta.owner} tasks={meta.tasks ?? []} paused={paused} onChange={tasks => update({ tasks })} />
    </li>
  );
}
