import { beforeAll, describe, expect, it } from 'vitest';
import { ask, drainJobs, newChat, resetDb, signUp, upload } from './helpers.js';

/**
 * Privacy: user B must not be able to list, read, download, retrieve, cite, modify or delete anything
 * of user A's — through any endpoint, including chat. Foreign IDs behave exactly like nonexistent ones (404).
 */
beforeAll(resetDb);

describe("user B cannot reach user A's data", () => {
  it('across every documents and chat endpoint', async () => {
    const a = await signUp('alice');
    const b = await signUp('bob');
    const up = await upload(a.agent, 'Salaries.txt', 'The CEO salary is 950000 dollars per year.');
    await drainJobs();
    const { documentId, versionId } = up.body;
    const aChat = await newChat(a.agent);
    await ask(a.agent, aChat, 'What is the CEO salary?');

    // list
    expect((await b.agent.get('/api/documents')).body.documents).toEqual([]);
    expect((await b.agent.get('/api/chats')).body.chats).toEqual([]);
    // read
    expect((await b.agent.get(`/api/documents/${documentId}`)).status).toBe(404);
    expect((await b.agent.get(`/api/chats/${aChat}`)).status).toBe(404);
    // download
    expect((await b.agent.get(`/api/documents/${documentId}/versions/${versionId}/file`)).status).toBe(404);
    // modify: upload a version onto A's document, either route
    expect((await b.agent.post(`/api/documents/${documentId}/versions`).attach('file', Buffer.from('pwned'), 'x.txt')).status).toBe(404);
    expect((await upload(b.agent, 'x.txt', 'pwned', { documentId })).status).toBe(404);
    // scope a chat to A's document
    expect((await b.agent.post('/api/chats').send({ documentIds: [documentId] })).status).toBe(404);
    // post into / delete A's chat
    expect((await ask(b.agent, aChat, 'What is the CEO salary?')).status).toBe(404);
    expect((await b.agent.delete(`/api/chats/${aChat}`)).status).toBe(404);
    // delete A's document
    expect((await b.agent.delete(`/api/documents/${documentId}`)).status).toBe(404);

    // retrieve / cite through B's own chat: even with B having a document, A's content never appears.
    await upload(b.agent, 'Bob notes.txt', 'Bob likes salary negotiations and dollars.');
    await drainJobs();
    const bChat = await newChat(b.agent);
    const r = await ask(b.agent, bChat, 'What is the CEO salary in dollars per year?');
    expect(JSON.stringify(r.events)).not.toContain('950000');
    for (const c of r.done.citations) expect(c.documentId).not.toBe(documentId);

    // A's data is intact
    expect((await a.agent.get(`/api/documents/${documentId}`)).status).toBe(200);
    expect((await a.agent.get(`/api/chats/${aChat}`)).body.chat.messages).toHaveLength(2);
  });

  it('treats malformed IDs as not found', async () => {
    const a = await signUp();
    expect((await a.agent.get('/api/documents/not-a-uuid')).status).toBe(404);
    expect((await a.agent.get("/api/chats/1' OR '1'='1")).status).toBe(404);
  });

  it('requires authentication everywhere', async () => {
    const { default: request } = await import('supertest');
    const { app } = await import('./helpers.js');
    for (const [method, url] of [['get', '/api/documents'], ['post', '/api/documents'], ['get', '/api/chats'], ['post', '/api/chats'], ['post', '/api/account/delete']] as const) {
      expect((await request(app)[method](url)).status).toBe(401);
    }
  });
});
