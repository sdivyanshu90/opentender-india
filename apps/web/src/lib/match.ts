import { stateKey } from "./nlq";
import type { CompanyProfile } from "./store";
import { effectiveStatus } from "./tenderDecision";
import type { TenderDoc } from "./types";

export interface MatchResult {
  score: number;
  reasons: string[];
}

// Match whole words and phrases, including common English plurals. "IT" is
// an interest, for example, but the letters inside "facility" are not.
const words = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
  .replace(/\b([a-z]{3,}[a-rt-z])s\b/g, "$1").trim();

function preferences(profile: CompanyProfile) {
  const interests = [...profile.industries, ...profile.productCategories, ...profile.services]
    .map(label => ({ label, phrase: words(label) })).filter(i => i.phrase);
  const states = new Set(profile.preferredStates.map(stateKey).filter(Boolean));
  const size = profile.minContractSize != null || profile.maxContractSize != null;
  const total = (interests.length ? 60 : 0) + (states.size ? 25 : 0) + (size ? 15 : 0);
  return { interests, states, size, total };
}

// The workspace replaces its profile on save. Reuse prepared criteria while
// ranking a release, including when the same profile is used in search.
const prepared = new WeakMap<CompanyProfile, ReturnType<typeof preferences>>();

/** Fraction of the bidder's stated preferences that have supporting data. */
export function matchTender(tender: TenderDoc, profile: CompanyProfile | null, now = Date.now()): MatchResult {
  if (!profile || effectiveStatus(tender, now) !== "active") return { score: 0, reasons: [] };
  let criteria = prepared.get(profile);
  if (!criteria) {
    criteria = preferences(profile);
    prepared.set(profile, criteria);
  }
  const { interests, states, size, total } = criteria;
  const reasons: string[] = [];
  let points = 0;
  if (interests.length) {
    const title = ` ${words(tender.title ?? "")} `;
    const category = ` ${words(tender.category ?? "")} `;
    const hit = interests.find(i => title.includes(` ${i.phrase} `) || category.includes(` ${i.phrase} `));
    if (!hit) return { score: 0, reasons: ["No listed interest matched the title or category"] };
    points += 60;
    reasons.push(`Matches your interest “${hit.label}”`);
  }
  if (states.size) {
    if (states.has(stateKey(tender.state))) {
      points += 25;
      reasons.push(`Preferred state · ${tender.state}${tender.state_inferred ? " (inferred)" : ""}`);
    } else reasons.push(tender.state ? "Outside your preferred states" : "State unavailable");
  }
  if (size) {
    if (tender.value == null || !Number.isFinite(tender.value)) reasons.push("Contract value unavailable");
    else if (tender.value < (profile.minContractSize ?? 0)) reasons.push("Below your minimum contract size");
    else if (tender.value > (profile.maxContractSize ?? Infinity)) reasons.push("Above your maximum contract size");
    else {
      points += 15;
      reasons.push("Contract size fits your range");
    }
  }
  return { score: total ? Math.round(points * 100 / total) : 0, reasons };
}
