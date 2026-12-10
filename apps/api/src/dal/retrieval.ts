import { sql } from 'drizzle-orm';
import { db } from '../db/client.js';

/**
 * The two retrieval queries (vector + keyword). Both enforce, in SQL:
 *   - ownership: chunks.user_id = $user AND documents.user_id = $user
 *   - current version only: JOIN documents ON documents.current_version_id = chunks.version_id
 *     (an old or still-processing version's chunks can never match, whatever the application does)
 *   - optional chat scope: documents.id = ANY($documentIds)
 */
export interface VectorHit {
  chunkId: string;
  similarity: number;
}
export interface KeywordHit {
  chunkId: string;
  rank: number;
  /** Every query term appears in the chunk (a strong signal even when the embedding match is weak, e.g. codes/IDs). */
  allTerms: boolean;
}

const scopeFilter = (documentIds: string[] | null) =>
  documentIds ? sql`AND d.id = ANY(${`{${documentIds.join(',')}}`}::uuid[])` : sql``;

export async function vectorSearch(userId: string, embedding: number[], documentIds: string[] | null, limit: number): Promise<VectorHit[]> {
  const vec = `[${embedding.join(',')}]`;
  return db.transaction(async (tx) => {
    // With a WHERE filter, a plain HNSW scan can return fewer than `limit` rows (it filters after the
    // approximate search). Iterative scans keep searching until enough rows pass the filter.
    await tx.execute(sql`SET LOCAL hnsw.iterative_scan = strict_order`);
    await tx.execute(sql`SET LOCAL hnsw.ef_search = 100`);
    const res = await tx.execute<{ chunk_id: string; similarity: number }>(sql`
      SELECT c.id AS chunk_id, 1 - (c.embedding <=> ${vec}::vector) AS similarity
      FROM chunks c
      JOIN documents d ON d.current_version_id = c.version_id AND d.user_id = ${userId}
      WHERE c.user_id = ${userId} ${scopeFilter(documentIds)}
      ORDER BY c.embedding <=> ${vec}::vector
      LIMIT ${limit}`);
    return res.rows.map((r) => ({ chunkId: r.chunk_id, similarity: Number(r.similarity) }));
  });
}

/** Query terms → an OR tsquery (any term may match; ts_rank_cd rewards chunks matching more of them). */
export function toOrQuery(question: string): string | null {
  const terms = [...new Set(question.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].filter((t) => t.length > 1).slice(0, 30);
  return terms.length ? terms.join(' | ') : null;
}

export async function keywordSearch(userId: string, question: string, documentIds: string[] | null, limit: number): Promise<KeywordHit[]> {
  const orQuery = toOrQuery(question);
  if (!orQuery) return [];
  // to_tsquery stems terms and drops stop words; terms are pre-sanitised to letters/digits so it can't fail to parse.
  const res = await db.execute<{ chunk_id: string; rank: number; all_terms: boolean }>(sql`
    WITH q AS (SELECT to_tsquery('english', ${orQuery}) AS anyq, plainto_tsquery('english', ${question}) AS allq)
    SELECT c.id AS chunk_id, ts_rank_cd(c.tsv, q.anyq) AS rank,
           (numnode(q.allq) > 0 AND c.tsv @@ q.allq) AS all_terms
    FROM q, chunks c
    JOIN documents d ON d.current_version_id = c.version_id AND d.user_id = ${userId}
    WHERE c.user_id = ${userId} ${scopeFilter(documentIds)}
      AND numnode(q.anyq) > 0 AND c.tsv @@ q.anyq
    ORDER BY rank DESC
    LIMIT ${limit}`);
  return res.rows.map((r) => ({ chunkId: r.chunk_id, rank: Number(r.rank), allTerms: r.all_terms }));
}

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  versionId: string;
  documentTitle: string;
  versionNo: number;
  filename: string;
  heading: string | null;
  pageStart: number;
  pageEnd: number;
  content: string;
}

export async function loadChunks(userId: string, chunkIds: string[]): Promise<Map<string, RetrievedChunk>> {
  if (chunkIds.length === 0) return new Map();
  const res = await db.execute<Record<string, unknown>>(sql`
    SELECT c.id, c.document_id, c.version_id, d.title, v.version_no, v.original_filename, c.heading,
           c.page_start, c.page_end, c.content
    FROM chunks c
    JOIN documents d ON d.current_version_id = c.version_id AND d.user_id = ${userId}
    JOIN document_versions v ON v.id = c.version_id
    WHERE c.user_id = ${userId} AND c.id = ANY(${`{${chunkIds.join(',')}}`}::uuid[])`);
  return new Map(
    res.rows.map((r) => [
      r.id as string,
      {
        chunkId: r.id as string,
        documentId: r.document_id as string,
        versionId: r.version_id as string,
        documentTitle: r.title as string,
        versionNo: r.version_no as number,
        filename: r.original_filename as string,
        heading: r.heading as string | null,
        pageStart: r.page_start as number,
        pageEnd: r.page_end as number,
        content: r.content as string,
      },
    ]),
  );
}

/** Whether the user has at least one searchable document in scope (to give a better refusal message). */
export async function hasReadyDocuments(userId: string, documentIds: string[] | null): Promise<boolean> {
  const res = await db.execute(sql`
    SELECT 1 FROM documents d WHERE d.user_id = ${userId} AND d.current_version_id IS NOT NULL ${scopeFilter(documentIds)} LIMIT 1`);
  return res.rows.length > 0;
}
