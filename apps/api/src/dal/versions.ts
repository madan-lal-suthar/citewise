import { and, eq, inArray, sql } from 'drizzle-orm';
import { db, type Tx } from '../db/client.js';
import { chunks, documents, documentVersions } from '../db/schema.js';
import { enqueue } from '../jobs/queue.js';
import { notFound } from '../lib/http-error.js';

/**
 * User-scoped writes for documents/versions/chunks, including the version swap.
 * Like the rest of the DAL, every function takes `userId` first and filters on it.
 */

export interface FileMeta {
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  storageKey: string;
}

/** Case-insensitive title match, used to detect "same name as an existing document" on upload. */
export async function findDocumentByTitle(userId: string, title: string) {
  const [row] = await db
    .select({ id: documents.id, title: documents.title })
    .from(documents)
    .where(and(eq(documents.userId, userId), sql`lower(${documents.title}) = lower(${title})`))
    .limit(1);
  return row;
}

/** sha256 of the document's current version and of its newest upload (which may still be processing). */
export async function versionHashes(userId: string, documentId: string) {
  const rows = await db
    .select({ id: documentVersions.id, sha256: documentVersions.sha256, status: documentVersions.status, versionNo: documentVersions.versionNo })
    .from(documentVersions)
    .where(and(eq(documentVersions.userId, userId), eq(documentVersions.documentId, documentId)));
  const [doc] = await db
    .select({ currentVersionId: documents.currentVersionId })
    .from(documents)
    .where(and(eq(documents.userId, userId), eq(documents.id, documentId)));
  if (!doc) throw notFound('Document');
  const current = rows.find((r) => r.id === doc.currentVersionId);
  const inFlight = rows.filter((r) => r.status === 'uploaded' || r.status === 'processing');
  return { current, inFlight };
}

/** Creates a document and its first version, and queues processing — atomically. */
export async function createDocumentWithVersion(userId: string, title: string, file: FileMeta) {
  return db.transaction(async (tx) => {
    const [doc] = await tx.insert(documents).values({ userId, title }).returning({ id: documents.id });
    const versionId = await insertVersion(tx, userId, doc!.id, 1, file);
    return { documentId: doc!.id, versionId };
  });
}

/** Adds version N+1 to an existing (owned) document and queues processing. */
export async function addVersion(userId: string, documentId: string, file: FileMeta) {
  return db.transaction(async (tx) => {
    // Lock the document row so two concurrent uploads can't get the same version number.
    const locked = await tx.execute(
      sql`SELECT id FROM documents WHERE id = ${documentId} AND user_id = ${userId} FOR UPDATE`,
    );
    if (locked.rows.length === 0) throw notFound('Document');
    const [{ max } = { max: 0 }] = await tx
      .select({ max: sql<number>`coalesce(max(${documentVersions.versionNo}), 0)::int` })
      .from(documentVersions)
      .where(eq(documentVersions.documentId, documentId));
    const versionId = await insertVersion(tx, userId, documentId, max + 1, file);
    await tx.update(documents).set({ updatedAt: new Date() }).where(eq(documents.id, documentId));
    return { documentId, versionId };
  });
}

async function insertVersion(tx: Tx, userId: string, documentId: string, versionNo: number, file: FileMeta) {
  const [v] = await tx
    .insert(documentVersions)
    .values({ documentId, userId, versionNo, ...file })
    .returning({ id: documentVersions.id });
  await enqueue(tx, { type: 'process_version', userId, documentId, payload: { versionId: v!.id } });
  return v!.id;
}

export async function getVersionRow(userId: string, versionId: string) {
  const [row] = await db
    .select({ version: documentVersions, title: documents.title })
    .from(documentVersions)
    .innerJoin(documents, eq(documents.id, documentVersions.documentId))
    .where(and(eq(documentVersions.id, versionId), eq(documentVersions.userId, userId)))
    .limit(1);
  return row;
}

export async function getVersionFile(userId: string, documentId: string, versionId: string) {
  const [row] = await db
    .select({
      storageKey: documentVersions.storageKey,
      originalFilename: documentVersions.originalFilename,
      mimeType: documentVersions.mimeType,
    })
    .from(documentVersions)
    .where(
      and(
        eq(documentVersions.id, versionId),
        eq(documentVersions.documentId, documentId),
        eq(documentVersions.userId, userId),
      ),
    )
    .limit(1);
  if (!row?.storageKey) throw notFound('File');
  return { ...row, storageKey: row.storageKey };
}

export async function updateVersion(
  userId: string,
  versionId: string,
  patch: Partial<Pick<typeof documentVersions.$inferInsert, 'status' | 'progress' | 'error' | 'pageCount' | 'scannedPages' | 'summary' | 'suggestedQuestions'>>,
) {
  await db
    .update(documentVersions)
    .set(patch)
    .where(and(eq(documentVersions.id, versionId), eq(documentVersions.userId, userId)));
}

export interface ChunkInsert {
  ord: number;
  pageStart: number;
  pageEnd: number;
  heading: string | null;
  content: string;
  context: string;
  tokenCount: number;
  embedding: number[];
}

/**
 * The version swap — one transaction, so there's never a moment where a document has no searchable version
 * or two of them:
 *   1. lock the document row (serialises concurrent finalisations of different versions)
 *   2. if this version is newer than the current one: insert its chunks, point current_version_id at it,
 *      delete the previous version's chunks (and queue deletion of its file; metadata stays for history)
 *   3. if a newer version already became current while we were processing, this one is superseded: its
 *      chunks are never inserted.
 * Returns false if the document was deleted meanwhile.
 */
export async function finalizeVersion(
  userId: string,
  versionId: string,
  rows: ChunkInsert[],
  info: { pageCount: number | null; scannedPages: number[] },
): Promise<{ status: 'current' | 'superseded' | 'gone' }> {
  return db.transaction(async (tx) => {
    const [version] = await tx
      .select()
      .from(documentVersions)
      .where(and(eq(documentVersions.id, versionId), eq(documentVersions.userId, userId)));
    if (!version) return { status: 'gone' as const };

    const locked = await tx.execute<{ current_version_id: string | null }>(
      sql`SELECT current_version_id FROM documents WHERE id = ${version.documentId} AND user_id = ${userId} FOR UPDATE`,
    );
    if (locked.rows.length === 0) return { status: 'gone' as const };
    const currentId = locked.rows[0]!.current_version_id;

    let current: typeof version | undefined;
    if (currentId) {
      [current] = await tx.select().from(documentVersions).where(eq(documentVersions.id, currentId));
    }
    const superseded = current !== undefined && current.versionNo > version.versionNo;

    const done = { status: 'ready' as const, progress: 100, error: null, processedAt: new Date(), ...info };
    if (superseded) {
      await tx.update(documentVersions).set({ ...done, storageKey: null }).where(eq(documentVersions.id, versionId));
      if (version.storageKey) {
        await enqueue(tx, { type: 'delete_files', userId: null, payload: { keys: [version.storageKey] }, maxAttempts: 10 });
      }
      return { status: 'superseded' as const };
    }

    // Batches keep each INSERT well under Postgres' 65k bind-parameter limit.
    for (let i = 0; i < rows.length; i += 200) {
      await tx.insert(chunks).values(
        rows.slice(i, i + 200).map((r) => ({ ...r, versionId, documentId: version.documentId, userId })),
      );
    }
    await tx.update(documentVersions).set(done).where(eq(documentVersions.id, versionId));
    await tx
      .update(documents)
      .set({ currentVersionId: versionId, updatedAt: new Date() })
      .where(eq(documents.id, version.documentId));

    if (current) {
      await tx.delete(chunks).where(eq(chunks.versionId, current.id));
      await tx.update(documentVersions).set({ storageKey: null }).where(eq(documentVersions.id, current.id));
      if (current.storageKey) {
        await enqueue(tx, { type: 'delete_files', userId: null, payload: { keys: [current.storageKey] }, maxAttempts: 10 });
      }
    }
    return { status: 'current' as const };
  });
}

/** Chunk counts per version — used by tests and the document page. */
export async function chunkCounts(userId: string, versionIds: string[]) {
  if (versionIds.length === 0) return new Map<string, number>();
  const rows = await db
    .select({ versionId: chunks.versionId, n: sql<number>`count(*)::int` })
    .from(chunks)
    .where(and(eq(chunks.userId, userId), inArray(chunks.versionId, versionIds)))
    .groupBy(chunks.versionId);
  return new Map(rows.map((r) => [r.versionId, r.n]));
}

/**
 * Chunks spread evenly across the version (not just the first pages), within a token budget —
 * so a summary of a long report covers more than its introduction.
 */
export async function sampleChunks(userId: string, versionId: string, tokenBudget: number) {
  const rows = await db
    .select({ ord: chunks.ord, content: chunks.content, heading: chunks.heading, tokenCount: chunks.tokenCount })
    .from(chunks)
    .where(and(eq(chunks.userId, userId), eq(chunks.versionId, versionId)))
    .orderBy(chunks.ord);
  const total = rows.reduce((n, r) => n + r.tokenCount, 0);
  if (total <= tokenBudget) return rows;
  const take = Math.max(1, Math.floor((rows.length * tokenBudget) / total));
  const step = rows.length / take;
  return Array.from({ length: take }, (_, i) => rows[Math.floor(i * step)]!);
}

/** True if this version is still the one answers come from (summaries of superseded versions are skipped). */
export async function isCurrentVersion(userId: string, versionId: string) {
  const [row] = await db
    .select({ id: documents.id })
    .from(documents)
    .where(and(eq(documents.userId, userId), eq(documents.currentVersionId, versionId)));
  return row !== undefined;
}
