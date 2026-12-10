import { and, asc, eq, inArray, desc } from 'drizzle-orm';
import type { DocumentDetail, DocumentSummary, VersionInfo } from '@citewise/shared';
import { db } from '../db/client.js';
import { documents, documentVersions } from '../db/schema.js';
import { notFound } from '../lib/http-error.js';

/**
 * User-scoped access to documents and their versions.
 * Every function takes `userId` first and includes `user_id = userId` in its WHERE clause.
 * A document that exists but belongs to someone else is indistinguishable from one that doesn't (404).
 */

type VersionRow = typeof documentVersions.$inferSelect;
type DocumentRow = typeof documents.$inferSelect;

export function toVersionInfo(v: VersionRow): VersionInfo {
  return {
    id: v.id,
    versionNo: v.versionNo,
    originalFilename: v.originalFilename,
    mimeType: v.mimeType,
    sizeBytes: v.sizeBytes,
    sha256: v.sha256,
    status: v.status,
    error: v.error,
    progress: v.progress,
    pageCount: v.pageCount,
    scannedPages: v.scannedPages ?? [],
    hasFile: v.storageKey !== null,
    createdAt: v.createdAt.toISOString(),
    processedAt: v.processedAt?.toISOString() ?? null,
  };
}

function toSummary(doc: DocumentRow, versions: VersionRow[]): DocumentSummary {
  // versions are sorted ascending by versionNo; a document always has at least one.
  const latest = versions[versions.length - 1]!;
  const current = versions.find((v) => v.id === doc.currentVersionId) ?? null;
  return {
    id: doc.id,
    title: doc.title,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    currentVersion: current && toVersionInfo(current),
    latestVersion: toVersionInfo(latest),
    versionCount: versions.length,
  };
}

async function versionsFor(userId: string, documentIds: string[]) {
  if (documentIds.length === 0) return new Map<string, VersionRow[]>();
  const rows = await db
    .select()
    .from(documentVersions)
    .where(and(eq(documentVersions.userId, userId), inArray(documentVersions.documentId, documentIds)))
    .orderBy(asc(documentVersions.versionNo));
  const byDoc = new Map<string, VersionRow[]>();
  for (const r of rows) byDoc.set(r.documentId, [...(byDoc.get(r.documentId) ?? []), r]);
  return byDoc;
}

export async function listDocuments(userId: string): Promise<DocumentSummary[]> {
  const docs = await db.select().from(documents).where(eq(documents.userId, userId)).orderBy(desc(documents.updatedAt));
  const byDoc = await versionsFor(userId, docs.map((d) => d.id));
  return docs.filter((d) => byDoc.has(d.id)).map((d) => toSummary(d, byDoc.get(d.id)!));
}

/** Throws 404 unless the document exists AND belongs to userId. */
export async function getDocumentRow(userId: string, documentId: string): Promise<DocumentRow> {
  const [doc] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, documentId), eq(documents.userId, userId)))
    .limit(1);
  if (!doc) throw notFound('Document');
  return doc;
}

export async function getDocument(userId: string, documentId: string): Promise<DocumentDetail> {
  const doc = await getDocumentRow(userId, documentId);
  const versions = (await versionsFor(userId, [doc.id])).get(doc.id);
  if (!versions) throw notFound('Document');
  const current = versions.find((v) => v.id === doc.currentVersionId);
  return {
    ...toSummary(doc, versions),
    versions: versions.map(toVersionInfo).reverse(), // newest first for display
    summary: current?.summary ?? null,
    suggestedQuestions: current?.suggestedQuestions ?? [],
    summaryStatus: current?.summary ? 'ready' : current?.suggestedQuestions ? 'unavailable' : 'pending',
  };
}

/** Of the given IDs, returns only those that belong to userId (used to validate chat scopes). */
export async function filterOwnedDocumentIds(userId: string, documentIds: string[]): Promise<string[]> {
  if (documentIds.length === 0) return [];
  const rows = await db
    .select({ id: documents.id })
    .from(documents)
    .where(and(eq(documents.userId, userId), inArray(documents.id, documentIds)));
  return rows.map((r) => r.id);
}
