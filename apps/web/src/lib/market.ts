import { buildCsv } from "./export";
import { isChanged } from "./filters";
import type { TenderDoc } from "./types";

export interface Participant {
  name: string;
  role: string;
  opening_price?: string | null;
  evaluated_price?: string | null;
  signed_price?: string | null;
}

export interface Notice {
  id: string;
  title: string;
  source?: "world_bank" | "mstc";
  country?: string | null;
  buyer?: string | null;
  project?: string | null;
  reference?: string | null;
  type?: string | null;
  published?: string | null;
  deadline?: string | null;
  time?: string | null;
  bidders?: Participant[];
  awards?: Pick<Participant, "name" | "signed_price">[];
  award_date?: string | null;
  awarded_to_l1?: boolean | null;
  bids_received?: number | null;
  contract_value?: string | null;
}

export interface Snapshot {
  generated_at: string;
  refreshed_at?: Record<string, string>;
  notices: Notice[];
}

export const MSTC = "https://www.mstcindia.co.in/Contracts_Concluded/disContractCon.aspx";
export const BANK = "https://projects.worldbank.org/en/projects-operations/procurement";

export function noticeUrl(n: Notice) {
  return n.source === "mstc" ? MSTC : BANK + "-detail/" + encodeURIComponent(n.id);
}

/** Older snapshots only listed recipients. Do not count the same award twice. */
export function participants(n: Notice): Participant[] {
  return n.bidders?.length ? n.bidders : (n.awards ?? []).map(a => ({ ...a, role: "Awarded" }));
}

/** Retain raw price strings for display. Only compare explicit, positive and unambiguous amounts. */
function price(raw?: string | null) {
  const match = raw?.trim().match(/^([A-Z]{3})\s+(\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const amount = Number(match[2]);
  return amount > 0 && Number.isFinite(amount) ? { currency: match[1], amount } : null;
}

/** Never infer an award or a rejection from price. Require complete, comparable evaluated bids. */
export function observedLowest(n: Notice, bidders = participants(n)) {
  const evaluated = bidders.filter(b => b.role === "Evaluated" || b.role === "Awarded");
  if (new Set(evaluated.map(b => b.name)).size < 2 || evaluated.filter(b => b.role === "Awarded").length > 1) return [];
  const prices = evaluated.map(b => price(b.evaluated_price));
  if (prices.some(p => !p || p.currency !== prices[0]?.currency)) return [];
  const lowest = Math.min(...prices.map(p => p!.amount));
  return evaluated.filter((_, i) => prices[i]?.amount === lowest);
}

export function noticeYear(n: Notice): string {
  return (n.award_date ?? n.published)?.match(/\b(?:19|20)\d\d\b/)?.[0] ?? "";
}

export function matchesNotice(n: Notice, filters: URLSearchParams) {
  for (const key of ["country", "buyer", "project"] as const) {
    if (filters.get(key) && filters.get(key) !== n[key]) return false;
  }
  if (filters.get("source") && filters.get("source") !== (n.source ?? "world_bank")) return false;
  if (filters.get("year") && filters.get("year") !== noticeYear(n)) return false;
  if (filters.get("type") === "awards" && n.type !== "Contract Award") return false;
  const bidders = participants(n);
  const supplier = filters.get("supplier"), role = filters.get("role");
  const lowest = role === "lowest" ? observedLowest(n, bidders) : [];
  if ((supplier || role) && !bidders.some(b => (!supplier || b.name === supplier)
    && (!role || b.role === role || lowest.includes(b)))) return false;
  const terms = filters.get("q")?.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms?.length) return true;
  const text = [n.title, n.id, n.reference, n.buyer, n.project, n.country, ...bidders.map(a => a.name)].join(" ").toLowerCase();
  return terms.every(t => text.includes(t));
}

export function awardSummary(notices: Notice[], supplier = "") {
  const suppliers = new Map<string, { name: string; notices: number; awarded: number; rejected: number }>();
  const values = new Map<string, number[]>();
  let withRecipient = 0, comparable = 0, low = 0, rejected = 0, signed = 0;
  for (const n of notices) {
    const all = participants(n);
    const chosen = supplier ? all.filter(b => b.name === supplier) : all;
    if (chosen.some(b => b.role === "Awarded")) withRecipient++;
    if (chosen.some(b => b.role === "Rejected")) rejected++;
    const lowest = observedLowest(n, all);
    if (lowest.length && chosen.some(b => b.role === "Evaluated" || b.role === "Awarded")) comparable++;
    if (lowest.some(b => chosen.includes(b))) low++;
    for (const name of new Set(all.map(b => b.name))) {
      const history = suppliers.get(name) ?? { name, notices: 0, awarded: 0, rejected: 0 };
      history.notices++;
      if (all.some(b => b.name === name && b.role === "Awarded")) history.awarded++;
      if (all.some(b => b.name === name && b.role === "Rejected")) history.rejected++;
      suppliers.set(name, history);
    }
    for (const b of chosen) {
      if (b.role !== "Awarded") continue;
      const p = price(b.signed_price);
      if (!p) continue;
      signed++;
      if (!values.has(p.currency)) values.set(p.currency, []);
      values.get(p.currency)!.push(p.amount);
    }
  }
  const ranges = Array.from(values, ([currency, amounts]) => {
    amounts.sort((a, b) => a - b);
    const mid = Math.floor(amounts.length / 2);
    return { currency, count: amounts.length, min: amounts[0], max: amounts[amounts.length - 1],
      median: amounts.length % 2 ? amounts[mid] : (amounts[mid - 1] + amounts[mid]) / 2 };
  }).sort((a, b) => b.count - a.count);
  const history = [...suppliers.values()].sort((a, b) => b.notices - a.notices || a.name.localeCompare(b.name));
  return { history, withRecipient, rejected, comparable, low, signed, ranges };
}

export function awardCsv(notices: Notice[]): Blob {
  const rows = notices.flatMap(n => {
    const all = participants(n);
    const lowest = observedLowest(n, all);
    return (all.length ? all : [null]).map(b => ({
      id: n.id, reference: n.reference, source: n.source ?? "world_bank", title: n.title, country: n.country,
      buyer: n.buyer, project: n.project, type: n.type, published: n.published, deadline: n.deadline,
      local_time: n.time, award_date: n.award_date, supplier: b?.name, role: b?.role,
      opening_price: b?.opening_price, evaluated_price: b?.evaluated_price, signed_price: b?.signed_price,
      lowest_observed_evaluated: lowest.length && b && ["Awarded", "Evaluated"].includes(b.role) ? lowest.includes(b) : null,
      awarded_to_l1_reported: n.awarded_to_l1, bids_received: n.bids_received,
      contract_value_as_published: n.contract_value, url: noticeUrl(n),
    }));
  });
  return buildCsv(rows, Object.keys(rows[0] ?? {}));
}

export function buyerDirectory(docs: TenderDoc[]) {
  const buyers = new Map<string, { name: string; total: number; active: number; changed: number;
    awarded: number; disclosed: number; estimated_inr: number | null }>();
  for (const d of docs) {
    if (!d.authority) continue;
    const row = buyers.get(d.authority) ?? {
      name: d.authority, total: 0, active: 0, changed: 0, awarded: 0, disclosed: 0, estimated_inr: null,
    };
    row.total++;
    if (d.status === "active") row.active++;
    if (d.status === "awarded") row.awarded++;
    if (isChanged(d)) row.changed++;
    if (d.value != null) {
      row.disclosed++;
      row.estimated_inr = (row.estimated_inr ?? 0) + d.value;
    }
    buyers.set(d.authority, row);
  }
  return [...buyers.values()];
}
