import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/client.js';
import { chunks } from '../src/db/schema.js';
import { drainJobs, resetDb, signUp, upload } from './helpers.js';
import { makePdf } from './fixtures/make-pdf.js';

beforeAll(resetDb);

describe('upload → background processing', () => {
  it('processes a PDF into page-tagged chunks and reports status, pages and scanned pages', async () => {
    const { agent } = await signUp();
    const pdf = await makePdf([
      [{ heading: 'Pricing' }, { para: 'Plans are billed monthly.' }, { table: [['Plan', 'Price'], ['Basic', '$10'], ['Team', '$45']] }],
      'blank',
    ]);
    const res = await upload(agent, 'Price List.pdf', pdf);
    expect(res.status).toBe(202);
    const { documentId, versionId } = res.body;

    const before = await agent.get(`/api/documents/${documentId}`);
    expect(before.body.document.latestVersion.status).toBe('uploaded');
    expect(before.body.document.currentVersion).toBeNull();

    await drainJobs();

    const after = await agent.get(`/api/documents/${documentId}`);
    const doc = after.body.document;
    expect(doc.title).toBe('Price List');
    expect(doc.currentVersion).toMatchObject({ id: versionId, status: 'ready', progress: 100, pageCount: 2, scannedPages: [2] });

    const rows = await db.select().from(chunks).where(eq(chunks.versionId, versionId));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]!.pageStart).toBe(1);
    expect(rows.map((r) => r.content).join('\n')).toContain('Team | $45');
    expect(rows[0]!.context).toMatch(/^Document: Price List\nSection: Pricing/);
  });

  it('accepts .txt and .md, and lists documents', async () => {
    const { agent } = await signUp();
    expect((await upload(agent, 'notes.txt', 'Plain notes about the garden.')).status).toBe(202);
    expect((await upload(agent, 'readme.md', '# Setup\n\nRun the installer.')).status).toBe(202);
    await drainJobs();
    const list = await agent.get('/api/documents');
    expect(list.body.documents.map((d: { title: string }) => d.title).sort()).toEqual(['notes', 'readme']);
    expect(list.body.documents.every((d: { currentVersion: { status: string } }) => d.currentVersion.status === 'ready')).toBe(true);
  });

  it('validates type by content, not extension', async () => {
    const { agent } = await signUp();
    // A PNG renamed to .pdf
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6300010000050001', 'hex');
    expect((await upload(agent, 'fake.pdf', png)).status).toBe(415);
    // Binary renamed to .txt
    expect((await upload(agent, 'bin.txt', Buffer.from([0x41, 0x00, 0x42]))).status).toBe(415);
    // Unknown extension with text content
    expect((await upload(agent, 'script.sh', 'echo hi')).status).toBe(415);
    expect((await upload(agent, 'empty.txt', '')).status).toBe(400);
  });

  it('rejects files over the size limit with 413', async () => {
    const { agent } = await signUp();
    const big = Buffer.alloc(26 * 1024 * 1024, 'a');
    expect((await upload(agent, 'big.txt', big)).status).toBe(413);
  });

  it('marks a document failed with a readable reason when parsing fails', async () => {
    const { agent } = await signUp();
    const res = await upload(agent, 'scan.pdf', await makePdf(['blank', 'blank', 'blank']));
    await drainJobs();
    const doc = (await agent.get(`/api/documents/${res.body.documentId}`)).body.document;
    expect(doc.latestVersion.status).toBe('failed');
    expect(doc.latestVersion.error).toMatch(/3 pages appear to be scanned/);
    expect(doc.currentVersion).toBeNull();
  });

  it('asks before reusing a name, and skips identical re-uploads', async () => {
    const { agent } = await signUp();
    const first = await upload(agent, 'Policy.txt', 'Version one of the policy.');
    await drainJobs();

    const conflict = await upload(agent, 'policy.txt', 'Version two of the policy.');
    expect(conflict.status).toBe(409);
    expect(conflict.body.error).toMatchObject({ code: 'name_conflict', existingDocumentId: first.body.documentId });

    const separate = await upload(agent, 'policy.txt', 'Version two of the policy.', { onNameConflict: 'separate' });
    expect(separate.status).toBe(202);
    expect(separate.body.documentId).not.toBe(first.body.documentId);

    const same = await upload(agent, 'Policy.txt', 'Version one of the policy.', { documentId: first.body.documentId });
    expect(same.status).toBe(409);
    expect(same.body.error.code).toBe('identical_version');
  });

  it('downloads the original file only for its owner', async () => {
    const a = await signUp();
    const b = await signUp();
    const res = await upload(a.agent, 'secret.txt', 'top secret');
    const url = `/api/documents/${res.body.documentId}/versions/${res.body.versionId}/file`;
    const own = await a.agent.get(url);
    expect(own.status).toBe(200);
    expect(own.headers['content-disposition']).toMatch(/attachment/);
    expect((await b.agent.get(url)).status).toBe(404);
  });
});
