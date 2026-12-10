import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { documents, documentVersions, users } from '../db/schema.js';
import { enqueue } from '../jobs/queue.js';
import { notFound } from '../lib/http-error.js';

/**
 * Hard deletion. Everything happens in one transaction:
 *   - collect the storage keys of every version's file
 *   - scrub cited snippets from past chat messages ("source deleted")
 *   - delete the document row → FK cascades remove versions, chunks + embeddings, and queued jobs
 *   - queue a `delete_files` job for the files (it survives the user being deleted: user_id is NULL)
 * Files can't be part of a DB transaction, so they're removed right after commit by the caller, and the
 * queued job retries any that failed (deleting a missing file counts as success).
 */

/** Replaces every citation of `documentId` in the user's messages with a "source deleted" marker. */
const scrubCitations = (userId: string, documentId: string) => sql`
  UPDATE messages SET citations = (
    SELECT jsonb_agg(
      CASE WHEN c->>'documentId' = ${documentId}
        THEN c || '{"snippet": null, "deleted": true}'::jsonb
        ELSE c END
      ORDER BY ord)
    FROM jsonb_array_elements(citations) WITH ORDINALITY AS t(c, ord)
  )
  WHERE user_id = ${userId}
    AND citations @> ${JSON.stringify([{ documentId }])}::jsonb`;

export async function deleteDocumentCascade(userId: string, documentId: string): Promise<string[]> {
  return db.transaction(async (tx) => {
    const [doc] = await tx
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.id, documentId), eq(documents.userId, userId)))
      .for('update');
    if (!doc) throw notFound('Document');

    const keys = (
      await tx
        .select({ key: documentVersions.storageKey })
        .from(documentVersions)
        .where(and(eq(documentVersions.documentId, documentId), isNotNull(documentVersions.storageKey)))
    ).map((r) => r.key!);

    await tx.execute(scrubCitations(userId, documentId));
    await tx.delete(documents).where(and(eq(documents.id, documentId), eq(documents.userId, userId)));
    if (keys.length) await enqueue(tx, { type: 'delete_files', userId: null, payload: { keys }, maxAttempts: 10 });
    return keys;
  });
}

/** Deletes the user and, by cascade, every session, document, version, chunk, job, chat and message. */
export async function deleteUserCascade(userId: string): Promise<string[]> {
  return db.transaction(async (tx) => {
    const keys = (
      await tx
        .select({ key: documentVersions.storageKey })
        .from(documentVersions)
        .where(and(eq(documentVersions.userId, userId), isNotNull(documentVersions.storageKey)))
    ).map((r) => r.key!);
    const deleted = await tx.delete(users).where(eq(users.id, userId)).returning({ id: users.id });
    if (deleted.length === 0) throw notFound('Account');
    if (keys.length) await enqueue(tx, { type: 'delete_files', userId: null, payload: { keys }, maxAttempts: 10 });
    return keys;
  });
}

export async function getPasswordHash(userId: string) {
  const [row] = await db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, userId));
  return row?.hash;
}
