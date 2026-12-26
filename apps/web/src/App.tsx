import { createContext, lazy, Suspense, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation, useNavigationType } from "react-router-dom";
import type { TenderDoc } from "./lib/types";
import { loadDataset } from "./lib/data";
import { buildIndexAsync, type TenderIndex } from "./lib/search";
import { MobileNav, Sidebar, TopBar } from "./components/Navigation";
import { clearCompare, toggleCompare, useCompareIds } from "./lib/compare";
import CommandPalette from "./components/CommandPalette";
import AiPanel from "./components/AiPanel";
import PrivateNotices from "./pages/PrivateNotices";
import Home from "./pages/Home";
import Discover from "./pages/Discover";

const Buyers = lazy(() => import("./pages/Market").then(m => ({ default: m.Buyers })));
const WorldBankNotices = lazy(() => import("./pages/Market").then(m => ({ default: m.WorldBankNotices })));
const MapViewer = lazy(() => import("./pages/MapViewer"));
const DocumentTools = lazy(() => import("./pages/DocumentTools"));
const Settings = lazy(() => import("./pages/Settings"));
const SourcesPage = lazy(() => import("./pages/SourcesPage"));
const Compare = lazy(() => import("./pages/Compare"));
const ForYou = lazy(() => import("./pages/ForYou"));
const Saved = lazy(() => import("./pages/Saved"));
const TenderDetail = lazy(() => import("./pages/TenderDetail"));

interface Ctx {
  requestIndex: () => void;
  indexFailed: boolean;
  docs: TenderDoc[];
  /** null until the (deferred, chunked) search index has been built */
  index: TenderIndex | null;
  worker: Worker | null;
  byId: Map<string, TenderDoc>;
  loading: boolean;
  partial: boolean;
  /** set when the dataset could not be loaded (production never falls back to fake data) */
  error: string | null;
  fixture: boolean;
  generatedAt: string | null;
}
const DataContext = createContext<Ctx>({
  requestIndex: () => {},
  indexFailed: false,
  docs: [],
  index: null,
  worker: null,
  byId: new Map(),
  loading: true,
  partial: false,
  error: null,
  fixture: false,
  generatedAt: null,
});
export const useData = () => useContext(DataContext);

export default function App() {
  const [docs, setDocs] = useState<TenderDoc[]>([]);
  // An active-only index may finish between history resolving and the effect
  // cleanup. An index is usable only with the exact rows it was built from.
  const [ready, setReady] = useState<{
    docs: TenderDoc[]; worker?: Worker; index?: TenderIndex; failed?: boolean;
  }>();
  const current = ready?.docs === docs ? ready : undefined;
  const worker = current?.worker ?? null;
  const index = current?.index ?? null;
  const indexFailed = !!current?.failed;
  const [partial, setPartial] = useState(false);
  const mounted = useRef(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fixture, setFixture] = useState(false);
  const [generatedAt, setGeneratedAt] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [indexRequested, setIndexRequested] = useState(false);
  const pending = useRef<ReturnType<typeof loadDataset>>();
  const { pathname } = useLocation();
  const navigation = useNavigationType();

  useLayoutEffect(() => {
    if (navigation !== "POP") window.scrollTo(0, 0);
  }, [pathname, navigation]);

  useEffect(() => {
    // Share the in-flight request across StrictMode's setup/cleanup cycle.
    let live = true;
    mounted.current = true;
    pending.current ??= loadDataset(active => {
      if (!mounted.current) return;
      setDocs(active.docs);
      setGeneratedAt(active.generatedAt);
      setPartial(true);
      setLoading(false);
    });
    pending.current
      .then((d) => {
        if (!live) return;
        setReady(undefined);
        setPartial(false);
        setDocs(d.docs);
        setFixture(d.fixture);
        setGeneratedAt(d.generatedAt);
      })
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : "The tender dataset could not be loaded."))
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; mounted.current = false; };
  }, []);

  // Reading a tender or browsing the briefing does not need a full text index.
  useEffect(() => {
    if (paletteOpen) setIndexRequested(true);
  }, [paletteOpen]);

  useEffect(() => {
    if (!indexRequested || !docs.length) return;
    let stop = false;
    let background: Worker | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const fallback = () => {
      background?.terminate();
      clearTimeout(timer);
      if (stop) return;
      setReady(undefined);
      void buildIndexAsync(docs, () => stop).then((built) => {
        if (!stop && built) setReady({ docs, index: built });
      }).catch(() => {
        if (!stop) setReady({ docs, failed: true });
      });
    };
    if (docs.length > 10_000 && typeof Worker !== "undefined") {
      try {
        const job = new Worker(new URL("./lib/search.worker.ts", import.meta.url), { type: "module" });
        background = job;
        job.onerror = fallback;
        job.onmessageerror = fallback;
        job.onmessage = event => {
          if (event.data.ready && !stop) setReady({ docs, worker: job });
        };
        // Bounded structured clones avoid a long main-thread pause on large releases.
        let offset = 0;
        const send = () => {
          const batch = docs.slice(offset, offset + 1000);
          offset += batch.length;
          job.postMessage({ kind: "load", batch, last: offset >= docs.length });
          if (offset < docs.length) timer = setTimeout(send, 0);
        };
        send();
      } catch {
        fallback();
      }
    } else {
      fallback();
    }
    return () => {
      stop = true;
      clearTimeout(timer);
      background?.terminate();
    };
  }, [docs, indexRequested]);

  const byId = useMemo(() => {
    const map = new Map<string, TenderDoc>();
    for (const doc of docs) {
      map.set(doc.id, doc);
      for (const oldId of doc.previous_ids ?? []) map.set(oldId, doc);
    }
    return map;
  }, [docs]);

  const compareIds = useCompareIds(byId);
  const ctx = useMemo<Ctx>(() => ({
    docs, index, worker, indexFailed, byId, loading, partial, error, fixture, generatedAt,
    requestIndex: () => setIndexRequested(true),
  }), [docs, index, worker, indexFailed, byId, loading, partial, error, fixture, generatedAt]);

  // keyboard shortcuts (spec #53/#54)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const typing = /input|textarea|select/i.test(target.tagName) || target.isContentEditable;
      if ((e.key === "/" && !typing) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) {
        e.preventDefault();
        setPaletteOpen(true);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        setCopilotOpen((v) => !v);
      }
      if (e.key === "Escape" && !paletteOpen) setCopilotOpen(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [paletteOpen]);

  return (
    <DataContext.Provider value={ctx}>
      <div className="flex min-h-screen">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          {fixture && (
            <div className="border-b border-amber-200 bg-amber-50 px-2 py-1 text-center text-xs font-medium text-amber-900">
              Development preview · Synthetic tender data
            </div>
          )}
          <TopBar generatedAt={generatedAt} onOpenPalette={() => setPaletteOpen(true)} compareCount={compareIds.length} />
          {partial && !error && (
            <div className="border-b border-accent-100 bg-accent-50 px-4 py-2 text-center text-xs text-accent-800" aria-live="polite">
              Active listings ready · Loading closed, cancelled and other notices…
            </div>
          )}
          {error && (
            <div role="alert" className="border-b border-red-300 bg-red-50 px-4 py-2 text-center text-sm text-red-800">
              {partial ? "Only the active release is available. History and cancellations could not be loaded." : error} <button className="font-semibold underline" onClick={() => window.location.reload()}>Try again</button>
            </div>
          )}
          <main className={`min-w-0 flex-1 ${compareIds.length ? "pb-40 lg:pb-24" : "pb-24 lg:pb-6"}`}>
            <Suspense fallback={<p className="p-6 text-ink-500">Loading…</p>}>
              <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/discover" element={<Discover mode="all" />} />
                <Route path="/for-you" element={<ForYou />} />
                <Route path="/new" element={<Discover mode="new" />} />
                <Route path="/closing-soon" element={<Discover mode="closing" />} />
                <Route path="/changed" element={<Discover mode="changed" />} />
                <Route
                  path="/tender/:id"
                  element={
                    <TenderDetail
                      copilotOpen={copilotOpen}
                      setCopilotOpen={setCopilotOpen}
                      compareIds={compareIds}
                      toggleCompare={toggleCompare}
                    />
                  }
                />
                <Route path="/saved" element={<Saved />} />
                <Route path="/compare" element={<Compare compareIds={compareIds} toggleCompare={toggleCompare} />} />
                <Route path="/private" element={<PrivateNotices />} />
                <Route path="/map" element={<MapViewer />} />
                <Route path="/documents" element={<DocumentTools />} />
                <Route path="/buyers" element={<Buyers />} />
                <Route path="/awards" element={<WorldBankNotices indianAwards />} />
                <Route path="/global" element={<WorldBankNotices />} />
                <Route path="/sources" element={<SourcesPage />} />
                <Route path="/settings" element={<Settings />} />
                <Route path="/home" element={<Navigate to="/" replace />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </main>
        </div>

        {/* Right Copilot panel (desktop, contextual) */}
        <AiPanel open={copilotOpen} onClose={() => setCopilotOpen(false)} />

        <MobileNav />
        {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} />}
        {compareIds.length > 0 && !copilotOpen && pathname !== "/compare" && (
          <CompareBar ids={compareIds} clear={clearCompare} />
        )}
      </div>
    </DataContext.Provider>
  );
}

function CompareBar({ ids, clear }: { ids: string[]; clear: () => void }) {
  return (
    <div className="fixed bottom-[calc(4rem+env(safe-area-inset-bottom))] left-1/2 z-40 whitespace-nowrap -translate-x-1/2 lg:bottom-4">
      <div className="flex items-center gap-3 rounded-full border border-ink-200 bg-ink-900 py-2 pl-4 pr-2 text-white shadow-lg">
        <span className="text-sm">{ids.length} selected</span>
        <Link to="/compare" className="rounded-full bg-accent-500 px-3 py-1 text-sm font-medium hover:bg-accent-600">
          Compare →
        </Link>
        <button onClick={clear} className="rounded-full px-2 text-ink-300 hover:text-white" aria-label="Clear selection">
          ✕
        </button>
      </div>
    </div>
  );
}
