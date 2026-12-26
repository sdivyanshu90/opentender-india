import { useRef, useState } from "react";
import { MAX_BACKUP_BYTES, mergeBackup, parseBackup } from "../lib/backup";
import { getWorkspace, updateWorkspace } from "../lib/store";

/** "Restore from backup": validates the chosen JSON file and merges it into the local workspace. */
export default function RestoreBackup() {
  const input = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new Error("File is too large to be a workspace backup.");
      const parsed = parseBackup(await file.text());
      const current = getWorkspace();
      const merged = mergeBackup(current, parsed);
      const bids = Object.keys(parsed.bookmarks).filter(id => merged.bookmarks[id] !== current.bookmarks[id]).length;
      const searches = merged.savedSearches.filter((s, i) => s !== current.savedSearches[i]).length;
      let checks = 0;
      for (const [id, rows] of Object.entries(parsed.compliance)) {
        for (const key of Object.keys(rows)) {
          if (merged.compliance[id][key] !== current.compliance[id]?.[key]) checks++;
        }
      }
      const profile = merged.profile !== current.profile;
      if (!bids && !searches && !checks && !profile) {
        setMsg({ ok: true, text: "No changes. This backup has no new or newer records for this browser." +
          (parsed.warning ? ` ${parsed.warning}` : "") });
      } else {
        updateWorkspace(cur => ({
          ...cur, profile: merged.profile, bookmarks: bids ? merged.bookmarks : cur.bookmarks,
          savedSearches: searches ? merged.savedSearches : cur.savedSearches,
          compliance: checks ? merged.compliance : cur.compliance,
        }));
        const summary = `Restored ${bids} bookmark${bids === 1 ? "" : "s"} and ${searches} saved search${searches === 1 ? "" : "es"}.`;
        setMsg({ ok: true, text: [
          summary, checks ? `Restored ${checks} eligibility check${checks === 1 ? "" : "s"}.` : "",
          profile ? "Restored your company profile." : "", parsed.warning,
        ].filter(Boolean).join(" ") });
      }
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not read that file." });
    }
    if (input.current) input.current.value = "";
  };

  return (
    <>
      <button type="button" className="btn" onClick={() => input.current?.click()}>
        Restore from backup
      </button>
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        aria-label="Backup file"
        className="hidden"
        onChange={(e) => void onFile(e.target.files?.[0])}
      />
      {msg && (
        <p role="status" className={`basis-full text-xs ${msg.ok ? "text-emerald-700" : "text-red-600"}`}>
          {msg.text}
        </p>
      )}
    </>
  );
}
