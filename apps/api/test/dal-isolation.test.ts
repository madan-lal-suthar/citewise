import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/client.js';
import { documents, documentVersions } from '../src/db/schema.js';
import { filterOwnedDocumentIds, getDocument, listDocuments } from '../src/dal/documents.js';
import { resetDb, signUp } from './helpers.js';

/**
 * DAL-level isolation: the data-access layer itself refuses to return another user's rows,
 * independent of any route. (HTTP-level isolation tests live in isolation.test.ts.)
 */
beforeAll(resetDb);

async function seedDocument(userId: string, title: string) {
  const [doc] = await db.insert(documents).values({ userId, title }).returning();
  await db.insert(documentVersions).values({
    documentId: doc!.id,
    userId,
    versionNo: 1,
    originalFilename: `${title}.txt`,
    mimeType: 'text/plain',
    sizeBytes: 10,
    sha256: 'x',
    storageKey: 'k',
  });
  return doc!.id;
}

describe('documents DAL is scoped by user', () => {
  it("never returns another user's documents", async () => {
    const a = await signUp('a');
    const b = await signUp('b');
    const docA = await seedDocument(a.userId, 'secret-a');
    await seedDocument(b.userId, 'doc-b');

    expect((await listDocuments(a.userId)).map((d) => d.title)).toEqual(['secret-a']);
    expect((await listDocuments(b.userId)).map((d) => d.title)).toEqual(['doc-b']);

    await expect(getDocument(b.userId, docA)).rejects.toMatchObject({ status: 404 });
    await expect(getDocument(a.userId, docA)).resolves.toMatchObject({ title: 'secret-a' });

    expect(await filterOwnedDocumentIds(b.userId, [docA])).toEqual([]);
  });
});
