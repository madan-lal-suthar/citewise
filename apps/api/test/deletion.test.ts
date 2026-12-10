import { access } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { config } from '../src/config.js';
import { db } from '../src/db/client.js';
import { chats, chunks, documents, documentVersions, jobs, messages, type StoredCitation } from '../src/db/schema.js';
import { drainJobs, resetDb, signUp, upload } from './helpers.js';

beforeAll(resetDb);

const exists = (key: string) => access(path.resolve(config.UPLOAD_DIR, key)).then(() => true, () => false);

const citation = (documentId: string, n: number): StoredCitation => ({
  n,
  chunkId: randomUUID(),
  documentId,
  versionId: randomUUID(),
  documentTitle: 'x',
  versionNo: 1,
  filename: 'x.txt',
  pageStart: 1,
  pageEnd: 1,
  snippet: `snippet ${n}`,
  deleted: false,
});

const storageKeys = async (documentId: string) =>
  (await db.select({ k: documentVersions.storageKey }).from(documentVersions).where(eq(documentVersions.documentId, documentId)))
    .map((r) => r.k)
    .filter((k): k is string => k !== null);

describe('deleting a document', () => {
  it('hard-deletes every version, chunk, embedding, queued job and file, and scrubs cited snippets', async () => {
    const { agent, userId } = await signUp();
    const keep = await upload(agent, 'keep.txt', 'Keep this one.');
    const v1 = await upload(agent, 'Contract.txt', 'Payment is due in 30 days.');
    await drainJobs();
    const docId = v1.body.documentId;
    // A second version still queued: its job must disappear with the document.
    const v2 = await agent
      .post(`/api/documents/${docId}/versions`)
      .attach('file', Buffer.from('Payment is due in 45 days.'), 'Contract.txt');
    expect(v2.status).toBe(202);
    const queued = await db.select().from(jobs).where(eq(jobs.documentId, docId));
    expect(queued.filter((j) => j.status === 'queued')).toHaveLength(1);

    const keys = await storageKeys(docId);
    expect(keys).toHaveLength(2);
    for (const k of keys) expect(await exists(k)).toBe(true);

    const [chat] = await db.insert(chats).values({ userId, title: 't' }).returning();
    const [msg] = await db
      .insert(messages)
      .values({
        chatId: chat!.id,
        userId,
        role: 'assistant',
        content: 'Due in 30 days [1]. Keep [2].',
        citations: [citation(docId, 1), citation(keep.body.documentId, 2)],
      })
      .returning();

    expect((await agent.delete(`/api/documents/${docId}`)).status).toBe(204);

    expect(await db.select().from(documents).where(eq(documents.id, docId))).toHaveLength(0);
    expect(await db.select().from(documentVersions).where(eq(documentVersions.documentId, docId))).toHaveLength(0);
    expect(await db.select().from(chunks).where(eq(chunks.documentId, docId))).toHaveLength(0);
    expect(await db.select().from(jobs).where(eq(jobs.documentId, docId))).toHaveLength(0);
    for (const k of keys) expect(await exists(k)).toBe(false);

    const [after] = await db.select().from(messages).where(eq(messages.id, msg!.id));
    expect(after!.citations[0]).toMatchObject({ n: 1, documentId: docId, snippet: null, deleted: true });
    expect(after!.citations[1]).toMatchObject({ n: 2, snippet: 'snippet 2', deleted: false });

    expect((await agent.get(`/api/documents/${docId}`)).status).toBe(404);
    expect((await agent.delete(`/api/documents/${docId}`)).status).toBe(404);
    // The queued file-cleanup job runs fine even though the document and files are already gone.
    await drainJobs();
    expect(await db.select().from(jobs).where(eq(jobs.status, 'failed'))).toHaveLength(0);
  });

  it("returns 404 when someone else tries to delete a user's document, and leaves it intact", async () => {
    const a = await signUp();
    const b = await signUp();
    const res = await upload(a.agent, 'mine.txt', 'Private.');
    expect((await b.agent.delete(`/api/documents/${res.body.documentId}`)).status).toBe(404);
    expect((await a.agent.get(`/api/documents/${res.body.documentId}`)).status).toBe(200);
  });
});

describe('deleting an account', () => {
  it('requires the password and removes everything the user owned', async () => {
    const a = await signUp('del');
    const other = await signUp('other');
    const res = await upload(a.agent, 'diary.txt', 'Dear diary.');
    await upload(other.agent, 'other.txt', 'Not affected.');
    await drainJobs();
    const [key] = await storageKeys(res.body.documentId);
    await db.insert(chats).values({ userId: a.userId, title: 'mine' });

    expect((await a.agent.post('/api/account/delete').send({ password: 'wrong password' })).status).toBe(401);
    expect((await a.agent.post('/api/account/delete').send({ password: 'correct horse battery' })).status).toBe(204);

    for (const table of ['users', 'sessions', 'documents', 'document_versions', 'chunks', 'jobs', 'chats', 'messages']) {
      const col = table === 'users' ? 'id' : 'user_id';
      const r = await db.execute(sql.raw(`SELECT count(*)::int AS n FROM ${table} WHERE ${col} = '${a.userId}'`));
      expect({ table, n: r.rows[0]!.n }).toEqual({ table, n: 0 });
    }
    expect(await exists(key!)).toBe(false);
    expect((await a.agent.get('/api/auth/me')).status).toBe(401);
    expect((await other.agent.get('/api/documents')).body.documents).toHaveLength(1);
  });
});
