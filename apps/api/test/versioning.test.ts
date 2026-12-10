import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/client.js';
import { chunks, documentVersions, jobs } from '../src/db/schema.js';
import { processVersion } from '../src/services/ingest.js';
import { drainJobs, resetDb, signUp, upload } from './helpers.js';
import { makePdf } from './fixtures/make-pdf.js';

beforeAll(resetDb);

const chunkRows = (documentId: string) =>
  db.select({ content: chunks.content, versionId: chunks.versionId }).from(chunks).where(eq(chunks.documentId, documentId));

describe('document versions', () => {
  it('keeps answering from v1 until v2 is fully processed, then swaps and drops v1 chunks + file', async () => {
    const { agent } = await signUp();
    const v1 = await upload(agent, 'Handbook.txt', 'The office opens at 8am.');
    await drainJobs();
    const docId = v1.body.documentId;

    const v2 = await agent
      .post(`/api/documents/${docId}/versions`)
      .attach('file', Buffer.from('The office opens at 10am.'), 'Handbook-2025.txt');
    expect(v2.status).toBe(202);

    // While v2 is queued, v1 is still current and still the only searchable content.
    let doc = (await agent.get(`/api/documents/${docId}`)).body.document;
    expect(doc.currentVersion.id).toBe(v1.body.versionId);
    expect(doc.latestVersion).toMatchObject({ id: v2.body.versionId, versionNo: 2, status: 'uploaded' });
    expect((await chunkRows(docId)).every((c) => c.versionId === v1.body.versionId)).toBe(true);

    await drainJobs();

    doc = (await agent.get(`/api/documents/${docId}`)).body.document;
    expect(doc.currentVersion).toMatchObject({ id: v2.body.versionId, versionNo: 2, status: 'ready' });
    const rows = await chunkRows(docId);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((c) => c.versionId === v2.body.versionId)).toBe(true);
    expect(rows.map((r) => r.content).join(' ')).not.toContain('8am');

    // Old version metadata is kept for history; its file is gone.
    expect(doc.versions).toHaveLength(2);
    const old = doc.versions.find((v: { versionNo: number }) => v.versionNo === 1);
    expect(old).toMatchObject({ originalFilename: 'Handbook.txt', hasFile: false });
    expect((await agent.get(`/api/documents/${docId}/versions/${v1.body.versionId}/file`)).status).toBe(404);
  });

  it('keeps the previous version current when a new version fails to process', async () => {
    const { agent } = await signUp();
    const v1 = await upload(agent, 'Report.txt', 'Revenue grew 12 percent.');
    await drainJobs();
    const docId = v1.body.documentId;
    await agent.post(`/api/documents/${docId}/versions`).attach('file', await makePdf(['blank']), 'Report.pdf');
    await drainJobs();
    const doc = (await agent.get(`/api/documents/${docId}`)).body.document;
    expect(doc.currentVersion.id).toBe(v1.body.versionId);
    expect(doc.latestVersion.status).toBe('failed');
    expect((await chunkRows(docId)).map((c) => c.content).join(' ')).toContain('Revenue grew');
  });

  it('never lets an older version overwrite a newer one that finished first', async () => {
    const { agent, userId } = await signUp();
    const v1 = await upload(agent, 'Menu.txt', 'Soup costs 5 dollars.');
    await drainJobs();
    const docId = v1.body.documentId;
    const v2 = await agent.post(`/api/documents/${docId}/versions`).attach('file', Buffer.from('Soup costs 6 dollars.'), 'Menu.txt');
    const v3 = await agent.post(`/api/documents/${docId}/versions`).attach('file', Buffer.from('Soup costs 7 dollars.'), 'Menu.txt');
    // Process out of order: v3 first, then v2.
    await processVersion(userId, v3.body.versionId);
    await processVersion(userId, v2.body.versionId);
    await db.delete(jobs).where(eq(jobs.documentId, docId));

    const doc = (await agent.get(`/api/documents/${docId}`)).body.document;
    expect(doc.currentVersion.versionNo).toBe(3);
    const text = (await chunkRows(docId)).map((c) => c.content).join(' ');
    expect(text).toContain('7 dollars');
    expect(text).not.toMatch(/[56] dollars/);
    const [v2row] = await db.select().from(documentVersions).where(eq(documentVersions.id, v2.body.versionId));
    expect(v2row!.storageKey).toBeNull();
  });
});
