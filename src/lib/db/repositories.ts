/**
 * Data access layer.
 *
 * ---------------------------------------------------------------------------
 * TENANT ISOLATION INVARIANT
 * ---------------------------------------------------------------------------
 * Every function that touches tenant-owned data (documents, chunks, rules,
 * logs) takes `orgId` as its FIRST parameter and includes `org_id = ?` in the
 * WHERE clause — including the by-primary-key lookups, where it is redundant
 * for correctness but guarantees that a leaked or guessed id from one tenant
 * can never resolve inside another. There is deliberately no "get document by
 * id" that omits the organization.
 *
 * tests/isolation.test.ts asserts this behaviour directly.
 */
import { getDb, transaction } from "@/lib/db";
import { newAssistantToken, newId, sha256, slugify } from "@/lib/util/ids";
import type {
  ChunkRow,
  DecisionRuleRow,
  DocumentRow,
  OrganizationRow,
  QuestionLogRow,
} from "@/lib/db/types";
import { config } from "@/lib/config";

// =============================================================================
// Organizations
// =============================================================================

export function createOrganization(input: {
  name: string;
  email: string;
  passwordHash: string;
}): OrganizationRow {
  const db = getDb();
  const id = newId("org");

  // Slugs are unique; append a short discriminator if the base is taken.
  const base = slugify(input.name);
  let slug = base;
  for (let attempt = 1; findOrganizationBySlug(slug); attempt += 1) {
    slug = `${base}-${attempt + 1}`;
    if (attempt > 50) {
      slug = `${base}-${newId("x", 6).split("_")[1]}`;
      break;
    }
  }

  db.prepare(
    `INSERT INTO organizations (id, name, slug, email, password_hash, assistant_token)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, input.name.trim(), slug, input.email.trim().toLowerCase(), input.passwordHash, newAssistantToken());

  return requireOrganization(id);
}

export function findOrganizationById(orgId: string): OrganizationRow | undefined {
  return getDb()
    .prepare<[string], OrganizationRow>(`SELECT * FROM organizations WHERE id = ?`)
    .get(orgId);
}

export function requireOrganization(orgId: string): OrganizationRow {
  const row = findOrganizationById(orgId);
  if (!row) throw new Error(`Organization ${orgId} not found`);
  return row;
}

export function findOrganizationByEmail(email: string): OrganizationRow | undefined {
  return getDb()
    .prepare<[string], OrganizationRow>(`SELECT * FROM organizations WHERE email = ?`)
    .get(email.trim().toLowerCase());
}

export function findOrganizationBySlug(slug: string): OrganizationRow | undefined {
  return getDb()
    .prepare<[string], OrganizationRow>(`SELECT * FROM organizations WHERE slug = ?`)
    .get(slug);
}

/** Resolves the tenant behind a public assistant token. */
export function findOrganizationByAssistantToken(token: string): OrganizationRow | undefined {
  if (!token || !token.startsWith("asst_")) return undefined;
  return getDb()
    .prepare<[string], OrganizationRow>(`SELECT * FROM organizations WHERE assistant_token = ?`)
    .get(token);
}

export function regenerateAssistantToken(orgId: string): string {
  const token = newAssistantToken();
  getDb()
    .prepare(
      `UPDATE organizations SET assistant_token = ?, updated_at = datetime('now') WHERE id = ?`,
    )
    .run(token, orgId);
  return token;
}

export function updateOrganizationSettings(
  orgId: string,
  patch: { allowedOrigins?: string[]; assistantGreeting?: string },
): OrganizationRow {
  const current = requireOrganization(orgId);
  const allowedOrigins =
    patch.allowedOrigins === undefined
      ? current.allowed_origins
      : patch.allowedOrigins.map((s) => s.trim()).filter(Boolean).join(",");
  const greeting = patch.assistantGreeting?.trim() || current.assistant_greeting;

  getDb()
    .prepare(
      `UPDATE organizations
          SET allowed_origins = ?, assistant_greeting = ?, updated_at = datetime('now')
        WHERE id = ?`,
    )
    .run(allowedOrigins, greeting, orgId);

  return requireOrganization(orgId);
}

export function listOrganizations(): OrganizationRow[] {
  return getDb()
    .prepare<[], OrganizationRow>(`SELECT * FROM organizations ORDER BY created_at ASC`)
    .all();
}

// =============================================================================
// Sessions (dashboard auth)
// =============================================================================

export function createSession(orgId: string, rawToken: string): void {
  const expires = new Date(Date.now() + config.security.sessionTtlHours * 3600_000).toISOString();
  getDb()
    .prepare(`INSERT INTO sessions (id, org_id, expires_at) VALUES (?, ?, ?)`)
    .run(sha256(rawToken), orgId, expires);
}

export function findSessionOrg(rawToken: string): OrganizationRow | undefined {
  const row = getDb()
    .prepare<[string], { org_id: string; expires_at: string }>(
      `SELECT org_id, expires_at FROM sessions WHERE id = ?`,
    )
    .get(sha256(rawToken));
  if (!row) return undefined;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    deleteSession(rawToken);
    return undefined;
  }
  return findOrganizationById(row.org_id);
}

export function deleteSession(rawToken: string): void {
  getDb().prepare(`DELETE FROM sessions WHERE id = ?`).run(sha256(rawToken));
}

export function pruneExpiredSessions(): void {
  getDb().prepare(`DELETE FROM sessions WHERE expires_at < datetime('now')`).run();
}

// =============================================================================
// Documents  (org-scoped)
// =============================================================================

export function countDocuments(orgId: string): number {
  const row = getDb()
    .prepare<[string], { n: number }>(`SELECT COUNT(*) AS n FROM documents WHERE org_id = ?`)
    .get(orgId);
  return row?.n ?? 0;
}

export function listDocuments(orgId: string): DocumentRow[] {
  return getDb()
    .prepare<[string], DocumentRow>(
      `SELECT * FROM documents WHERE org_id = ? ORDER BY created_at DESC`,
    )
    .all(orgId);
}

/** Scoped by org_id as well as id — see the isolation invariant above. */
export function findDocument(orgId: string, documentId: string): DocumentRow | undefined {
  return getDb()
    .prepare<[string, string], DocumentRow>(
      `SELECT * FROM documents WHERE org_id = ? AND id = ?`,
    )
    .get(orgId, documentId);
}

export function findDocumentBySha(orgId: string, sha: string): DocumentRow | undefined {
  return getDb()
    .prepare<[string, string], DocumentRow>(
      `SELECT * FROM documents WHERE org_id = ? AND sha256 = ?`,
    )
    .get(orgId, sha);
}

export function createDocument(
  orgId: string,
  input: {
    filename: string;
    storedPath: string;
    byteSize: number;
    pageCount: number;
    sha256: string;
  },
): DocumentRow {
  const id = newId("doc");
  getDb()
    .prepare(
      `INSERT INTO documents (id, org_id, filename, stored_path, byte_size, page_count, sha256, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'processing')`,
    )
    .run(id, orgId, input.filename, input.storedPath, input.byteSize, input.pageCount, input.sha256);
  const row = findDocument(orgId, id);
  if (!row) throw new Error("document insert failed");
  return row;
}

export function markDocumentReady(
  orgId: string,
  documentId: string,
  stats: { chunkCount: number; charCount: number },
): void {
  getDb()
    .prepare(
      `UPDATE documents SET status = 'ready', chunk_count = ?, char_count = ?, error_message = NULL
        WHERE org_id = ? AND id = ?`,
    )
    .run(stats.chunkCount, stats.charCount, orgId, documentId);
}

export function markDocumentFailed(orgId: string, documentId: string, message: string): void {
  getDb()
    .prepare(
      `UPDATE documents SET status = 'failed', error_message = ? WHERE org_id = ? AND id = ?`,
    )
    .run(message.slice(0, 500), orgId, documentId);
}

/** Deletes the document and (via cascade) its chunks. Returns the removed row. */
export function deleteDocument(orgId: string, documentId: string): DocumentRow | undefined {
  return transaction(() => {
    const row = findDocument(orgId, documentId);
    if (!row) return undefined;
    getDb().prepare(`DELETE FROM documents WHERE org_id = ? AND id = ?`).run(orgId, documentId);
    return row;
  });
}

// =============================================================================
// Chunks  (org-scoped)
// =============================================================================

export interface ChunkInsert {
  documentId: string;
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  heading: string;
  text: string;
  tokenCount: number;
  embedding: Float32Array | null;
}

export function insertChunks(orgId: string, chunks: ChunkInsert[]): void {
  const db = getDb();
  const stmt = db.prepare(
    `INSERT INTO chunks
       (id, org_id, document_id, chunk_index, page_start, page_end, heading, text, token_count, embedding, embedding_dim)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  transaction(() => {
    for (const c of chunks) {
      stmt.run(
        newId("chk"),
        orgId,
        c.documentId,
        c.chunkIndex,
        c.pageStart,
        c.pageEnd,
        c.heading,
        c.text,
        c.tokenCount,
        c.embedding ? Buffer.from(c.embedding.buffer, c.embedding.byteOffset, c.embedding.byteLength) : null,
        c.embedding ? c.embedding.length : null,
      );
    }
  });
}

/** All chunks for one tenant, joined to their document for citation metadata. */
export interface ChunkWithDoc extends ChunkRow {
  filename: string;
  document_status: string;
}

export function listChunksForOrg(orgId: string): ChunkWithDoc[] {
  return getDb()
    .prepare<[string], ChunkWithDoc>(
      `SELECT c.*, d.filename AS filename, d.status AS document_status
         FROM chunks c
         JOIN documents d ON d.id = c.document_id AND d.org_id = c.org_id
        WHERE c.org_id = ? AND d.status = 'ready'
        ORDER BY c.document_id, c.chunk_index`,
    )
    .all(orgId);
}

export function countChunks(orgId: string): number {
  const row = getDb()
    .prepare<[string], { n: number }>(`SELECT COUNT(*) AS n FROM chunks WHERE org_id = ?`)
    .get(orgId);
  return row?.n ?? 0;
}

// =============================================================================
// Decision rules  (org-scoped)
// =============================================================================

export function listRules(orgId: string, opts: { enabledOnly?: boolean } = {}): DecisionRuleRow[] {
  const sql = opts.enabledOnly
    ? `SELECT * FROM decision_rules WHERE org_id = ? AND enabled = 1 ORDER BY category, name`
    : `SELECT * FROM decision_rules WHERE org_id = ? ORDER BY category, name`;
  return getDb().prepare<[string], DecisionRuleRow>(sql).all(orgId);
}

export function findRule(orgId: string, ruleId: string): DecisionRuleRow | undefined {
  return getDb()
    .prepare<[string, string], DecisionRuleRow>(
      `SELECT * FROM decision_rules WHERE org_id = ? AND id = ?`,
    )
    .get(orgId, ruleId);
}

export function insertRule(
  orgId: string,
  input: {
    documentId: string | null;
    name: string;
    category: string;
    decisionType: "boolean" | "score" | "choice";
    definition: unknown;
    weight?: number;
    sourcePage?: number | null;
    sourceQuote?: string;
  },
): DecisionRuleRow {
  const id = newId("rul");
  getDb()
    .prepare(
      `INSERT INTO decision_rules
         (id, org_id, document_id, name, category, decision_type, definition, weight, source_page, source_quote)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      orgId,
      input.documentId,
      input.name,
      input.category,
      input.decisionType,
      JSON.stringify(input.definition),
      input.weight ?? 1,
      input.sourcePage ?? null,
      input.sourceQuote ?? "",
    );
  const row = findRule(orgId, id);
  if (!row) throw new Error("rule insert failed");
  return row;
}

export function setRuleEnabled(orgId: string, ruleId: string, enabled: boolean): boolean {
  const res = getDb()
    .prepare(`UPDATE decision_rules SET enabled = ? WHERE org_id = ? AND id = ?`)
    .run(enabled ? 1 : 0, orgId, ruleId);
  return res.changes > 0;
}

export function deleteRule(orgId: string, ruleId: string): boolean {
  const res = getDb()
    .prepare(`DELETE FROM decision_rules WHERE org_id = ? AND id = ?`)
    .run(orgId, ruleId);
  return res.changes > 0;
}

export function deleteRulesForDocument(orgId: string, documentId: string): number {
  return getDb()
    .prepare(`DELETE FROM decision_rules WHERE org_id = ? AND document_id = ?`)
    .run(orgId, documentId).changes;
}

// =============================================================================
// Usage logging  (org-scoped)
// =============================================================================

export function logQuestion(
  orgId: string,
  input: {
    question: string;
    questionType: string;
    outcome: QuestionLogRow["outcome"];
    confidence: number;
    decisionCount: number;
    referenceCount: number;
    latencyMs: number;
    llmCalls: number;
    trace: unknown;
  },
): void {
  getDb()
    .prepare(
      `INSERT INTO question_logs
         (id, org_id, question, question_type, outcome, confidence, decision_count,
          reference_count, latency_ms, llm_calls, trace)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      newId("qlog"),
      orgId,
      input.question.slice(0, 2000),
      input.questionType,
      input.outcome,
      input.confidence,
      input.decisionCount,
      input.referenceCount,
      input.latencyMs,
      input.llmCalls,
      JSON.stringify(input.trace ?? {}),
    );
}

export interface UsageSummary {
  total: number;
  answered: number;
  noKnowledge: number;
  needsHuman: number;
  errors: number;
  avgLatencyMs: number;
  avgConfidence: number;
  totalDecisions: number;
}

export function usageSummary(orgId: string): UsageSummary {
  const row = getDb()
    .prepare<[string], Record<string, number | null>>(
      `SELECT
         COUNT(*)                                                      AS total,
         SUM(CASE WHEN outcome = 'answered'     THEN 1 ELSE 0 END)     AS answered,
         SUM(CASE WHEN outcome = 'no_knowledge' THEN 1 ELSE 0 END)     AS no_knowledge,
         SUM(CASE WHEN outcome = 'needs_human'  THEN 1 ELSE 0 END)     AS needs_human,
         SUM(CASE WHEN outcome = 'error'        THEN 1 ELSE 0 END)     AS errors,
         AVG(latency_ms)                                               AS avg_latency,
         AVG(confidence)                                               AS avg_confidence,
         SUM(decision_count)                                           AS total_decisions
       FROM question_logs WHERE org_id = ?`,
    )
    .get(orgId);

  return {
    total: row?.total ?? 0,
    answered: row?.answered ?? 0,
    noKnowledge: row?.no_knowledge ?? 0,
    needsHuman: row?.needs_human ?? 0,
    errors: row?.errors ?? 0,
    avgLatencyMs: Math.round(row?.avg_latency ?? 0),
    avgConfidence: Number((row?.avg_confidence ?? 0).toFixed(3)),
    totalDecisions: row?.total_decisions ?? 0,
  };
}

export function recentQuestions(orgId: string, limit = 25): QuestionLogRow[] {
  return getDb()
    .prepare<[string, number], QuestionLogRow>(
      `SELECT * FROM question_logs WHERE org_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`,
    )
    .all(orgId, limit);
}

// =============================================================================
// Rate limiting (fixed window, keyed per assistant token)
// =============================================================================

export function checkRateLimit(bucketKey: string): { allowed: boolean; remaining: number } {
  const { windowSeconds, max } = config.security.askRateLimit;
  const now = Math.floor(Date.now() / 1000);
  const windowStart = now - (now % windowSeconds);
  const db = getDb();

  return transaction(() => {
    const row = db
      .prepare<[string], { window_start: number; hits: number }>(
        `SELECT window_start, hits FROM rate_limits WHERE bucket_key = ?`,
      )
      .get(bucketKey);

    if (!row || row.window_start !== windowStart) {
      db.prepare(
        `INSERT INTO rate_limits (bucket_key, window_start, hits) VALUES (?, ?, 1)
         ON CONFLICT (bucket_key) DO UPDATE SET window_start = excluded.window_start, hits = 1`,
      ).run(bucketKey, windowStart);
      return { allowed: true, remaining: max - 1 };
    }

    if (row.hits >= max) return { allowed: false, remaining: 0 };

    db.prepare(`UPDATE rate_limits SET hits = hits + 1 WHERE bucket_key = ?`).run(bucketKey);
    return { allowed: true, remaining: max - row.hits - 1 };
  });
}
