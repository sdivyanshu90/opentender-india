import { Link } from "react-router-dom";
import { useState } from "react";
import { updateWorkspace, useWorkspace, useWorkspaceStorageError } from "../lib/store";
import type { CompanyProfile } from "../lib/store";
import { serviceUrl } from "./PrivateNotices";
import RestoreBackup from "../components/RestoreBackup";

/** Settings: BYOK AI, privacy mode, company profile (all local). */
export default function Settings() {
  const ws = useWorkspace();
  const storageError = useWorkspaceStorageError();
  const [keyInput, setKeyInput] = useState("");

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-6">
      <div>
        <h1 className="text-lg font-bold text-ink-900">Settings</h1>
        <p className="mt-0.5 text-sm text-ink-600">These settings are stored in this browser.</p>
        {storageError && <p role="alert" className="mt-2 text-sm text-amber-900">
          Storage unavailable. Changes may be lost on reload. <Link className="underline" to="/saved">Download a backup</Link>.
        </p>}
      </div>

      <nav className="flex flex-wrap gap-2" aria-label="More pages">
        {serviceUrl && <Link className="btn" to="/private">Private tenders</Link>}
        <Link className="btn" to="/documents">PDF tools</Link>
        <Link className="btn" to="/buyers">Buyer activity</Link>
        <Link className="btn" to="/awards">Indian awards and bidders</Link>
        <Link className="btn" to="/global">Global notices and awards</Link>
        <Link className="btn" to="/sources">Source coverage and feeds</Link>
      </nav>

      {/* Privacy + AI */}
      <section className="card p-4">
        <h2 className="font-semibold text-ink-900">AI &amp; privacy</h2>
        <p className="mt-1 text-xs leading-relaxed text-ink-500">
          Live questions use your OpenRouter key. Only add a key on a device you trust. Your key is excluded from workspace backups.
        </p>

        <fieldset className="mt-3">
          <legend className="text-xs font-semibold uppercase tracking-wide text-ink-400">Privacy mode</legend>
          {(
            [
              ["local", "Local only", "No tender or profile data is ever sent to external AI."],
              ["public", "Public tender AI", "Your question and public tender evidence are sent when you ask."],
              ["personal", "Personalised AI", "Permits profile context. The current assistant sends your question and public tender evidence."],
            ] as const
          ).map(([value, label, hint]) => (
            <label key={value} className={`mt-2 flex cursor-pointer items-start gap-2.5 rounded-md border p-2.5 ${ws.prefs.aiMode === value ? "border-accent-400 bg-accent-50/60" : "border-ink-200"}`}>
              <input
                type="radio"
                name="aiMode"
                checked={ws.prefs.aiMode === value}
                onChange={() => updateWorkspace((cur) => ({ ...cur, prefs: { ...cur.prefs, aiMode: value } }))}
                className="mt-0.5"
              />
              <span>
                <span className="block text-sm font-medium text-ink-800">{label}</span>
                <span className="block text-xs text-ink-500">{hint}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <div className="mt-4 flex flex-wrap items-end gap-2">
          <label className="min-w-0 basis-full text-xs font-medium text-ink-600 sm:flex-1">
            Your OpenRouter API key
            <input
              type="password"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              placeholder="sk-or-v1-…"
              autoComplete="off"
              className="input mt-1 w-full font-mono"
            />
          </label>
          <button
            className="btn btn-primary"
            disabled={!keyInput.trim()}
            onClick={() => {
              updateWorkspace((cur) => ({
                ...cur,
                prefs: { ...cur.prefs, apiKey: keyInput.trim() },
              }));
              setKeyInput("");
            }}
          >
            Save key
          </button>
          {ws.prefs.apiKey && (
            <button
              className="btn !border-red-200 !text-red-600"
              onClick={() => {
                setKeyInput("");
                updateWorkspace((cur) => ({ ...cur, prefs: { ...cur.prefs, apiKey: undefined } }));
              }}
            >
              Remove
            </button>
          )}
        </div>
        {ws.prefs.apiKey && !storageError && <p role="status" className="mt-2 text-xs text-emerald-700">Key stored in this browser.</p>}
      </section>

      <ProfileSection />

      <section className="card p-4">
        <h2 className="font-semibold text-ink-900">Workspace backup</h2>
        <p className="mt-1 text-xs leading-relaxed text-ink-500">
          <Link className="font-medium text-accent-700 underline" to="/saved">Download Backup JSON from Saved</Link> or
          merge an existing backup here. It includes your notes, tasks, eligibility checks and profile. Keep the file private.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <RestoreBackup />
        </div>
      </section>
    </div>
  );
}

function ProfileSection() {
  const ws = useWorkspace();
  return (
    <section className="card p-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-ink-900">Company capability profile</h2>
        {ws.profile && (
          <button onClick={() => updateWorkspace((cur) => ({ ...cur, profile: null }))} className="text-xs font-medium text-red-600 hover:underline">
            Delete profile
          </button>
        )}
      </div>
      <p className="mt-1 text-xs leading-relaxed text-ink-500">
        Set interests, states or a contract range to rank opportunities locally. Separate multiple entries with commas.
      </p>
      <ProfileFields />
    </section>
  );
}

const listFields = [
  ["industries", "Industries", "Solar, roads, medical equipment"],
  ["productCategories", "Product categories", "Lighting, cables"],
  ["services", "Services", "EPC, O&M, installation"],
  ["preferredStates", "Preferred states", "Maharashtra, Gujarat"],
] as const;

export function ProfileFields({ onSaved, onCancel }: { onSaved?: () => void; onCancel?: () => void }) {
  const { profile } = useWorkspace();
  const storageError = useWorkspaceStorageError();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const save = (fields: FormData) => {
    const next: CompanyProfile = {
      industries: [], productCategories: [], services: [], preferredStates: [], certifications: [], pastProjectKeywords: [],
      ...profile, msme: fields.has("msme"), startup: fields.has("startup"),
    };
    for (const [name, label] of listFields) {
      // Split only on submit. Users need to type spaces and commas freely.
      const items = String(fields.get(name) ?? "").split(",").map(item => item.trim()).filter(Boolean);
      if (items.some(item => item.length > 200) || items.length > 200) {
        setError(`${label} allows up to 200 entries of 200 characters each.`);
        return;
      }
      next[name] = [...new Set(items)];
    }
    const min = fields.get("minContractSize");
    const max = fields.get("maxContractSize");
    next.minContractSize = min ? Number(min) : undefined;
    next.maxContractSize = max ? Number(max) : undefined;
    if (min && max && Number(min) > Number(max)) {
      setError("Minimum contract size must be less than or equal to the maximum.");
      return;
    }
    if (!min && !max && !listFields.some(([key]) => next[key].length)) {
      setError("Enter an industry, product category, service, state or contract range to find matches.");
      return;
    }
    updateWorkspace(cur => ({ ...cur, profile: next, prefs: { ...cur.prefs, onboarded: true } }));
    setSaved(true);
    onSaved?.();
  };

  return (
    <form key={JSON.stringify(profile)} className="mt-3 space-y-3"
      onChange={() => { setError(""); setSaved(false); }}
      onSubmit={e => { e.preventDefault(); save(new FormData(e.currentTarget)); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        {listFields.map(([name, label, placeholder]) => (
          <label key={name} className="min-w-0 text-xs font-medium text-ink-600">
            {label}
            <input name={name} defaultValue={profile?.[name]?.join(", ")} placeholder={placeholder} className="input mt-1 w-full" />
          </label>
        ))}
        {(["minContractSize", "maxContractSize"] as const).map(name => (
          <label key={name} className="min-w-0 text-xs font-medium text-ink-600">
            {name === "minContractSize" ? "Minimum" : "Maximum"} contract size (₹)
            <input name={name} type="number" step="0.01" min={0} defaultValue={profile?.[name]} className="input mt-1 w-full" />
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-4 pt-1">
        <label className="flex items-center gap-2 text-sm text-ink-700">
          <input type="checkbox" name="msme" defaultChecked={profile?.msme} /> MSME registered
        </label>
        <label className="flex items-center gap-2 text-sm text-ink-700">
          <input type="checkbox" name="startup" defaultChecked={profile?.startup} /> DPIIT startup
        </label>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className="btn btn-primary">Save profile</button>
        {onCancel && <button type="button" className="btn" onClick={onCancel}>Cancel</button>}
        {saved && profile && !storageError && <span role="status" className="text-sm text-ink-700">
          Profile saved · <Link className="text-accent-700 underline" to="/for-you">View matches</Link>
        </span>}
      </div>
    </form>
  );
}
