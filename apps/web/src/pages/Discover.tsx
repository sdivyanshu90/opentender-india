import { useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useData } from "../App";
import ResultsList from "../components/ResultsList";
import { filtersFromSearchParams, filtersToSearchParams, type Filters } from "../lib/filters";
import { mergeParsed, preserveReference } from "../lib/query";
import { parseQuery } from "../lib/nlq";

const titles = {
  all: "Tender search",
  new: "New tenders",
  closing: "Closing soon",
  changed: "Changes and corrigenda",
};

export default function Discover({ mode }: { mode: keyof typeof titles }) {
  const [sp] = useSearchParams();
  const { docs } = useData();
  const navigate = useNavigate();

  // Resolve route presets before the first query, including direct links with
  // keywords. Save and share the resolved filters so /discover can replay them.
  const filters = useMemo(() => {
    const raw = filtersFromSearchParams(sp);
    const text = raw.field ? raw.keywords : preserveReference(raw.keywords, docs);
    const f = mergeParsed(raw, parseQuery(text));
    if (mode === "new" || mode === "changed") f.scope = mode;
    if (mode === "new") f.sort ??= "newest";
    if (mode === "closing") {
      if (!f.closingThisMonth && !f.closingTomorrow) f.closingWithinDays ??= 7;
      f.sort ??= "closing";
    }
    return f;
  }, [mode, sp, docs]);

  function change(next: Filters) {
    const params = filtersToSearchParams(next);
    const leavePreset = ((mode === "new" || mode === "changed") && next.scope !== mode)
      || (mode === "closing" && next.closingWithinDays == null && !next.closingThisMonth && !next.closingTomorrow);
    navigate({ pathname: leavePreset ? "/discover" : undefined, search: params.toString() });
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-4 sm:px-6 sm:py-6 lg:px-8">
      <h1 className={`mb-4 text-2xl font-bold tracking-tight text-ink-900 ${mode === "all" ? "max-sm:sr-only" : ""}`}>{titles[mode]}</h1>
      <ResultsList filters={filters} onChange={change} />
    </div>
  );
}
