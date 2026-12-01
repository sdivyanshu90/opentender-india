import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { serviceUrl } from "./PrivateNotices";
import { downloadBlob } from "../lib/export";

/** Page numbers are one-based and kept in the user's requested order. */
export function pageSelection(input: string, count: number): number[] {
  if (!input.trim()) return Array.from({ length: count }, (_, i) => i);
  const pages: number[] = [];
  for (const token of input.split(",")) {
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(token.trim());
    if (!m) throw Error("Use page numbers or ranges such as 1, 3-5.");
    const start = Number(m[1]), end = Number(m[2] ?? m[1]);
    if (start < 1 || end > count || start > end || pages.length + end - start + 1 > 5000)
      throw Error("The page selection is outside the document or exceeds 5,000 pages.");
    for (let n = start; n <= end; n++) pages.push(n - 1);
  }
  return pages;
}

interface Excerpt { tender_id: string; document: string; page: number | null; excerpt: string }

function EvidenceSearch() {
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  const [rows, setRows] = useState<Excerpt[]>([]);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!term) return;
    const controller = new AbortController();
    setRows([]);
    setMessage("Searching indexed documents…");
    fetch(`${serviceUrl}/evidence?${new URLSearchParams({ q: term })}`, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw Error();
        const results: Excerpt[] = await response.json();
        if (!controller.signal.aborted) { setRows(results); setMessage(results.length ? "" : "No matching excerpts."); }
      }).catch(() => { if (!controller.signal.aborted) setMessage("Document search is unavailable."); });
    return () => controller.abort();
  }, [term]);
  return <section className="space-y-2">
    <h2 className="font-semibold">Search tender documents and bills of quantities</h2>
    <form className="flex gap-2" onSubmit={e => { e.preventDefault(); setTerm(query.trim()); }}>
      <input className="input flex-1" aria-label="Words in indexed documents" value={query} maxLength={500} onChange={e => setQuery(e.target.value)} />
      <button className="btn" disabled={!query.trim()}>Search documents</button>
    </form>
    <p role="status">{message}</p>
    <ul>{rows.map((row, i) => <li key={i} className="card p-3">
      <Link className="text-accent-700" to={`/tender/${encodeURIComponent(row.tender_id)}`}>{row.document}{row.page != null && ` · p. ${row.page}`}</Link>
      <p className="text-sm">{row.excerpt}</p>
    </li>)}</ul>
  </section>;
}

export default function DocumentTools() {
  const [files, setFiles] = useState<File[]>([]);
  const [pages, setPages] = useState("");
  const [signature, setSignature] = useState<File>();
  const [stamp, setStamp] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function exportPdf() {
    setBusy(true);
    setMessage("");
    try {
      if (files.reduce((sum, f) => sum + f.size, 0) > 50_000_000) throw Error("Choose PDFs totalling at most 50 MB.");
      const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
      const output = await PDFDocument.create();
      const font = await output.embedFont(StandardFonts.Helvetica);
      if (signature && signature.size > 2_000_000) throw Error("Choose a PNG signature smaller than 2 MB.");
      const image = signature ? await output.embedPng(await signature.arrayBuffer()) : null;
      for (const file of files) {
        const source = await PDFDocument.load(await file.arrayBuffer());
        const indices = pageSelection(files.length === 1 ? pages : "", source.getPageCount());
        if (output.getPageCount() + indices.length > 5000) throw Error("Choose at most 5,000 output pages.");
        for (const page of await output.copyPages(source, indices)) {
          output.addPage(page);
          if (image) {
            const size = image.scaleToFit(Math.min(130, page.getWidth() / 3), 50);
            page.drawImage(image, { x: page.getWidth() - size.width - 12, y: 12, ...size });
          }
          if (stamp.trim()) page.drawText(stamp.trim(), { x: 24, y: 24, size: 10, font, color: rgb(0.1, 0.1, 0.1) });
        }
      }
      const data = await output.save({ useObjectStreams: true });
      downloadBlob(new Blob([new Uint8Array(data).buffer], { type: "application/pdf" }), "tender-documents.pdf");
      setMessage(`Exported ${output.getPageCount()} pages.`);
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not process the selected documents."); }
    finally { setBusy(false); }
  }
  return <section className="mx-auto max-w-3xl space-y-4 px-4 py-5">
    <h1 className="text-lg font-bold">PDF tools</h1>
    <p className="text-sm">Extract pages from one PDF, combine several PDFs, or add a text stamp. Files stay in your browser.</p>
    <label className="block text-sm">PDF documents<input className="input mt-1 block w-full" type="file" accept=".pdf,application/pdf" multiple
      onChange={e => { setFiles(Array.from(e.target.files ?? [])); setMessage(""); }} /></label>
    {files.length === 1 && <label className="block text-sm">Pages to extract<input className="input block w-full" value={pages} placeholder="All pages, or e.g. 1, 3-5" onChange={e => setPages(e.target.value)} /></label>}
    {files.length > 1 && <ol className="card divide-y">{files.map((file, i) => <li key={i} className="flex items-center justify-between p-2 text-sm">
      {i + 1}. {file.name}{i > 0 && <button className="btn" onClick={() => { const next = [...files]; [next[i - 1], next[i]] = [next[i], next[i - 1]]; setFiles(next); }}>Move up</button>}
    </li>)}</ol>}
    <label className="block text-sm">Text stamp (optional)<input className="input block w-full" value={stamp} maxLength={120} onChange={e => setStamp(e.target.value)} /></label>
    <label className="block text-sm">Signature image on each page (optional PNG)<input className="input block w-full" type="file" accept="image/png" onChange={e => setSignature(e.target.files?.[0])} /></label>
    <button className="btn btn-primary" disabled={!files.length || busy} onClick={() => void exportPdf()}>Download PDF</button>
    <p role="status">{message}</p>
    {serviceUrl && <EvidenceSearch />}
    <Link className="text-sm text-accent-700" to="/map">Open a KML or KMZ tender site map</Link>
  </section>;
}
