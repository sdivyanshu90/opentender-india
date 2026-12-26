/** Canonical tender document as shipped by the pipeline (data/indexes/search-docs.json.gz). */

export interface EvidenceCitation {
  document_title: string;
  page?: number | null;
  clause?: string | null;
  quote?: string | null;
}

export interface EvidenceField {
  value: string;
  confidence: number;
  citation?: EvidenceCitation | null;
}

export interface AISummary {
  opportunity?: EvidenceField;
  buyer?: EvidenceField;
  contract_value?: EvidenceField;
  deadline?: EvidenceField;
  eligibility?: EvidenceField[];
  critical_clauses?: EvidenceField[];
  overall_confidence?: number;
}

export interface EligibilityRequirement {
  requirement: string;
  operator?: string | null;
  value?: string | null;
  period?: string | null;
  mandatory?: boolean;
  source_page?: number | null;
  source_clause?: string | null;
  confidence?: number;
}

export interface RiskFlag {
  label: "INFO" | "REVIEW" | "IMPORTANT" | "CRITICAL";
  risk: string;
  basis: string;
}

export interface TenderDoc {
  id: string;
  aliases?: string[];
  /** Old internal IDs retained for links and saved items after provisional duplicates resolve. */
  previous_ids?: string[];
  change_count?: number;
  latest_change_at?: string;
  document_count?: number;
  document_text?: string;
  boq_text?: string;
  emd_status?: "fixed" | "exempt" | "conditional" | "unknown";
  fee_status?: TenderDoc["emd_status"];
  turnover_requirement?: string;
  experience_requirement?: string;
  prequalification_text?: string;
  quantity?: number;
  performance_security_pct?: number | null;
  offline_at?: string;
  clarification_end?: string;
  replaced_by?: string;
  replaces?: string;
  evidence?: { field: string; text: string; url: string }[];
  buyer_url?: string;
  buyer_source?: string;
  buyer_title?: string;
  /** Other portal that listed this same notice before reconciliation. */
  mirror_source?: string;
  buyer_published_at?: string;
  buyer_observed_at?: string;
  submission_url?: string;
  state_inferred?: boolean;
  corrigenda?: { title?: string | null; source_ref: string; source_url?: string | null; published_at?: string | null }[];
  title: string | null;
  authority: string | null;
  state: string | null;
  district?: string | null;
  city?: string | null;
  category: string | null;
  type: string | null;
  value: number | null;
  emd: number | null;
  fee?: number | null;
  published_at: string | null;
  closing_at: string | null;
  pre_bid_meeting_at?: string | null;
  /** detail shard only (not in the search index) */
  bid_start_at?: string | null;
  opening_at?: string | null;
  status: string;
  source: string;
  portal?: string;
  ref: string | null;
  tender_number: string | null;
  url: string;
  first_seen_at: string;
  /** last time the pipeline observed the tender on its portal (ISO); absent in older datasets */
  last_seen_at?: string | null;
  /** pipeline emits `source_url`; legacy/dev fixtures used `url` */
  documents?: { title: string; source_url?: string | null; url?: string | null; type?: string | null; text_extracted?: boolean; hash?: string | null; file_size?: number | null }[];
  changes?: { detected_at: string; field: string; summary: string; old?: unknown; new?: unknown; severity?: string }[];
  corrigenda_count: number;
  award?: { winning_bidder?: string | null; award_value?: number | null; source_url?: string | null; awarded_at?: string | null } | null;
  ai?: {
    summary?: AISummary | null;
    eligibility?: { requirements?: EligibilityRequirement[]; exemptions_noted?: string[] } | null;
    risk?: { flags?: RiskFlag[] } | null;
  };
  /** present only on dev fixture data */
  _fixture?: boolean;
}

export interface SourceHealth {
  name?: string;
  portal_url?: string;
  region?: string;
  policy_notes?: string | null;
  last_issue?: string | null;
  status: string;
  last_success?: string | null;
  last_attempt?: string | null;
  discovered_last_run?: number | null;
  new_last_run?: number | null;
  changed_last_run?: number | null;
  http_failures_total?: number;
  parser_failures_total?: number;
  latency_ms?: number | null;
  parser_version?: string | null;
}

export interface DatasetManifest {
  generated_at: string;
  total_tenders: number;
  shards: { source: string; file: string; count: number; sha256: string }[];
}
