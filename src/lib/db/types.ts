/** Row shapes as stored in SQLite. */

export interface OrganizationRow {
  id: string;
  name: string;
  slug: string;
  email: string;
  password_hash: string;
  assistant_token: string;
  allowed_origins: string;
  assistant_greeting: string;
  created_at: string;
  updated_at: string;
}

/** An organization with credential material stripped — safe to send to a client. */
export interface PublicOrganization {
  id: string;
  name: string;
  slug: string;
  email: string;
  assistantToken: string;
  allowedOrigins: string[];
  assistantGreeting: string;
  createdAt: string;
}

export interface DocumentRow {
  id: string;
  org_id: string;
  filename: string;
  stored_path: string;
  byte_size: number;
  page_count: number;
  chunk_count: number;
  char_count: number;
  sha256: string;
  status: "processing" | "ready" | "failed";
  error_message: string | null;
  created_at: string;
}

export interface ChunkRow {
  id: string;
  org_id: string;
  document_id: string;
  chunk_index: number;
  page_start: number;
  page_end: number;
  heading: string;
  text: string;
  token_count: number;
  embedding: Buffer | null;
  embedding_dim: number | null;
  created_at: string;
}

export interface DecisionRuleRow {
  id: string;
  org_id: string;
  document_id: string | null;
  name: string;
  category: string;
  decision_type: "boolean" | "score" | "choice";
  definition: string;
  weight: number;
  source_page: number | null;
  source_quote: string;
  enabled: number;
  created_at: string;
}

export interface QuestionLogRow {
  id: string;
  org_id: string;
  question: string;
  question_type: string;
  outcome: "answered" | "no_knowledge" | "needs_human" | "error";
  confidence: number;
  decision_count: number;
  reference_count: number;
  latency_ms: number;
  llm_calls: number;
  trace: string;
  created_at: string;
}

export function toPublicOrganization(row: OrganizationRow): PublicOrganization {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    email: row.email,
    assistantToken: row.assistant_token,
    allowedOrigins: row.allowed_origins
      ? row.allowed_origins.split(",").map((s) => s.trim()).filter(Boolean)
      : [],
    assistantGreeting: row.assistant_greeting,
    createdAt: row.created_at,
  };
}
