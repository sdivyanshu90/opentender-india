import { useEffect, useState } from "react";

interface Notice {
  id: number; title: string; publisher: string; reference: string; deadline: string; url: string;
}

export const serviceUrl = import.meta.env.VITE_OPENTENDER_API_URL?.replace(/\/$/, "");

export default function PrivateNotices() {
  const [rows, setRows] = useState<Notice[]>([]);
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!serviceUrl) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    fetch(`${serviceUrl}/private-notices?${new URLSearchParams({ q: query, offset: String(offset) })}`, { signal: controller.signal })
      .then(async r => {
        if (!r.ok) throw Error();
        const data: Notice[] = await r.json();
        if (!Array.isArray(data)) throw Error();
        if (!controller.signal.aborted) setRows(data);
      }).catch(() => { if (!controller.signal.aborted) setError("Private notices could not be loaded."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [query, offset, refresh]);

  async function publish(form: HTMLFormElement) {
    const values = new FormData(form);
    const deadline = new Date(String(values.get("deadline")));
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`${serviceUrl}/private-notices`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${values.get("key")}` },
        body: JSON.stringify({ title: values.get("title"), reference: values.get("reference"),
          url: values.get("url"), deadline: deadline.toISOString() }),
      });
      if (!response.ok) throw Error(response.status === 401 ? "The publisher key was rejected." : "Check the notice fields and future deadline.");
      form.reset();
      setOffset(0);
      setQuery("");
      setRefresh(r => r + 1);
      setMessage("Notice published.");
    } catch (e) { setMessage(e instanceof Error ? e.message : "Publishing failed."); }
    finally { setBusy(false); }
  }
  async function withdraw(form: HTMLFormElement) {
    const values = new FormData(form);
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`${serviceUrl}/private-notices/${encodeURIComponent(String(values.get("notice")))}`, {
        method: "DELETE", headers: { Authorization: `Bearer ${values.get("key")}` },
      });
      if (!response.ok) throw Error(response.status === 401 ? "The publisher key was rejected." : "This notice could not be withdrawn with this key.");
      form.reset();
      setOffset(0);
      setRefresh(r => r + 1);
      setMessage("Notice withdrawn.");
    } catch (e) { setMessage(e instanceof Error ? e.message : "Withdrawal failed."); }
    finally { setBusy(false); }
  }
  return <section className="mx-auto max-w-4xl space-y-4 px-4 py-5">
    <h1 className="text-lg font-bold">Private-sector tenders</h1>
    {!serviceUrl ? <p>This site has no publishing service configured.</p> : <>
      <input className="input w-full" type="search" aria-label="Search private notices" placeholder="Title, publisher or reference" value={query}
        onChange={e => { setQuery(e.target.value); setOffset(0); }} />
      {loading ? <p role="status">Loading notices…</p> : error ? <p role="alert">{error}</p> : <>
        {!rows.length && <p>No open private notices match this search.</p>}
        <ul className="card divide-y divide-ink-100">{rows.map(n => <li className="p-3" key={n.id}>
          <a className="font-medium text-accent-700" href={n.url}>{n.title} ↗</a>
          <p className="text-sm">{n.publisher} · {n.reference} · closes {new Date(n.deadline).toLocaleString()}</p>
        </li>)}</ul>
        <div className="flex gap-2">{offset > 0 && <button className="btn" onClick={() => setOffset(offset - 50)}>Previous</button>}
          {rows.length === 50 && <button className="btn" onClick={() => setOffset(offset + 50)}>Next</button>}</div>
      </>}
      <details className="card p-4"><summary className="cursor-pointer font-semibold">Publish or update a tender</summary>
        <form className="mt-3 grid gap-3" onSubmit={e => { e.preventDefault(); void publish(e.currentTarget); }}>
          <p className="text-sm">Use your organisation’s publisher key. Reusing a reference updates its existing notice. Enter the deadline in your local time zone.</p>
          {([["title", "Notice title", "text"], ["reference", "Publisher reference", "text"], ["url", "Official notice URL", "url"],
            ["deadline", "Submission deadline", "datetime-local"], ["key", "Publisher key", "password"]] as const).map(([name, label, type]) =>
            <label className="text-sm" key={name}>{label}<input className="input block w-full" name={name} type={type} autoComplete="off" required /></label>)}
          <button className="btn btn-primary" disabled={busy}>Publish notice</button>
        </form>
      </details>
      {!!rows.length && <details className="card p-4"><summary className="cursor-pointer font-semibold">Withdraw a tender</summary>
        <form className="mt-3 grid gap-3" onSubmit={e => { e.preventDefault(); void withdraw(e.currentTarget); }}>
          <label>Notice to withdraw<select className="input block w-full" name="notice" defaultValue="" required>
            <option value="" disabled>Select a notice</option>
            {rows.map(n => <option key={n.id} value={n.id}>{n.publisher} · {n.reference} · {n.title}</option>)}
          </select></label>
          <label>Publisher key for withdrawal<input className="input block w-full" type="password" name="key" autoComplete="off" required /></label>
          <button className="btn" disabled={busy}>Withdraw selected notice</button>
        </form>
      </details>}
      <p role="status">{message}</p>
      <a className="text-sm text-accent-700" href={`${serviceUrl}/docs`}>Client API documentation ↗</a>
    </>}
  </section>;
}
