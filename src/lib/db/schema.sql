-- =============================================================================
-- AI Knowledge & Decision Assistant — SQLite schema
--
-- Multi-tenancy model: every tenant-owned row carries `org_id` and declares a
-- FOREIGN KEY ... ON DELETE CASCADE back to `organizations`. The application
-- layer (src/lib/db/repositories.ts) never exposes a query that omits org_id,
-- so isolation is enforced in exactly one place.
-- =============================================================================

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- -----------------------------------------------------------------------------
-- Tenants
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS organizations (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  slug               TEXT NOT NULL UNIQUE,
  email              TEXT NOT NULL UNIQUE,
  password_hash      TEXT NOT NULL,
  -- Public, rotatable identifier used in the assistant URL / embed snippet.
  -- Not a secret in the credential sense (it ships in public HTML), but it is
  -- validated server-side and can be regenerated at any time.
  assistant_token    TEXT NOT NULL UNIQUE,
  -- Optional comma-separated host allowlist for embedding. Empty = any host.
  allowed_origins    TEXT NOT NULL DEFAULT '',
  assistant_greeting TEXT NOT NULL DEFAULT 'Hi! Ask me anything about our policies and documents.',
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_org_token ON organizations (assistant_token);

-- -----------------------------------------------------------------------------
-- Dashboard sessions (admin auth). Assistant tokens can never mint one.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,          -- sha256 of the cookie value
  org_id     TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  FOREIGN KEY (org_id) REFERENCES organizations (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_org ON sessions (org_id);

-- -----------------------------------------------------------------------------
-- Knowledge base: documents -> chunks
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS documents (
  id            TEXT PRIMARY KEY,
  org_id        TEXT NOT NULL,
  filename      TEXT NOT NULL,
  stored_path   TEXT NOT NULL,
  byte_size     INTEGER NOT NULL,
  page_count    INTEGER NOT NULL,
  chunk_count   INTEGER NOT NULL DEFAULT 0,
  char_count    INTEGER NOT NULL DEFAULT 0,
  sha256        TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'processing'
                  CHECK (status IN ('processing', 'ready', 'failed')),
  error_message TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (org_id) REFERENCES organizations (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_documents_org ON documents (org_id);
-- The same file may not be uploaded twice within one organization, but two
-- different organizations may legitimately hold the same document.
CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_org_sha ON documents (org_id, sha256);

CREATE TABLE IF NOT EXISTS chunks (
  id            TEXT PRIMARY KEY,
  org_id        TEXT NOT NULL,
  document_id   TEXT NOT NULL,
  chunk_index   INTEGER NOT NULL,
  page_start    INTEGER NOT NULL,
  page_end      INTEGER NOT NULL,
  heading       TEXT NOT NULL DEFAULT '',
  text          TEXT NOT NULL,
  token_count   INTEGER NOT NULL DEFAULT 0,
  -- Float32Array of the dense embedding, or NULL when the dense channel is
  -- unavailable (retrieval then degrades to lexical-only).
  embedding     BLOB,
  embedding_dim INTEGER,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (org_id) REFERENCES organizations (id) ON DELETE CASCADE,
  FOREIGN KEY (document_id) REFERENCES documents (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_chunks_org ON chunks (org_id);
CREATE INDEX IF NOT EXISTS idx_chunks_doc ON chunks (document_id, chunk_index);

-- -----------------------------------------------------------------------------
-- System 1 decision rules.
--
-- Rules are extracted from policy documents at ingest time (one LLM pass,
-- offline) and stored as typed, machine-evaluable JSON. At question time the
-- rule engine evaluates them deterministically — no LLM is involved in any
-- decision. Every rule keeps document/page provenance so the final answer can
-- cite where the rule came from.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS decision_rules (
  id            TEXT PRIMARY KEY,
  org_id        TEXT NOT NULL,
  document_id   TEXT,                    -- NULL once the source doc is deleted
  name          TEXT NOT NULL,
  category      TEXT NOT NULL DEFAULT 'general',
  decision_type TEXT NOT NULL CHECK (decision_type IN ('boolean', 'score', 'choice')),
  -- JSON: { combinator: 'all'|'any'|'atLeast', threshold?, conditions: [...] }
  definition    TEXT NOT NULL,
  weight        REAL NOT NULL DEFAULT 1.0,
  source_page   INTEGER,
  source_quote  TEXT NOT NULL DEFAULT '',
  enabled       INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (org_id) REFERENCES organizations (id) ON DELETE CASCADE,
  FOREIGN KEY (document_id) REFERENCES documents (id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_rules_org ON decision_rules (org_id, enabled);
CREATE INDEX IF NOT EXISTS idx_rules_category ON decision_rules (org_id, category);

-- -----------------------------------------------------------------------------
-- Usage / observability. One row per visitor question.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS question_logs (
  id              TEXT PRIMARY KEY,
  org_id          TEXT NOT NULL,
  question        TEXT NOT NULL,
  question_type   TEXT NOT NULL DEFAULT 'unknown',
  outcome         TEXT NOT NULL CHECK (outcome IN ('answered', 'no_knowledge', 'needs_human', 'error')),
  confidence      REAL NOT NULL DEFAULT 0,
  decision_count  INTEGER NOT NULL DEFAULT 0,
  reference_count INTEGER NOT NULL DEFAULT 0,
  latency_ms      INTEGER NOT NULL DEFAULT 0,
  llm_calls       INTEGER NOT NULL DEFAULT 0,
  trace           TEXT NOT NULL DEFAULT '{}',   -- JSON pipeline trace
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (org_id) REFERENCES organizations (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_logs_org_time ON question_logs (org_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- Rate limiting for the public /api/ask endpoint (fixed window per token).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key   TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  hits         INTEGER NOT NULL DEFAULT 0
);
