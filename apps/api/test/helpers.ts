import request from 'supertest';
import { sql } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { db } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';

export const app = createApp();

let migrated = false;
/** Migrate once per test process and wipe every table, so each test file starts from an empty database. */
export async function resetDb() {
  if (!migrated) {
    await runMigrations();
    migrated = true;
  }
  await db.execute(
    sql`TRUNCATE users, sessions, documents, document_versions, chunks, jobs, chats, messages RESTART IDENTITY CASCADE`,
  );
}

let counter = 0;
/** Signs up a fresh user and returns a cookie-carrying agent for them. */
export async function signUp(label = 'user') {
  const agent = request.agent(app);
  const email = `${label}-${Date.now()}-${counter++}@example.test`;
  const res = await agent.post('/api/auth/signup').send({ email, password: 'correct horse battery' });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { agent, email, userId: res.body.user.id as string };
}

export { drainJobs } from '../src/jobs/worker.js';

type Agent = Awaited<ReturnType<typeof signUp>>['agent'];

/** Uploads a file through the real HTTP endpoint. */
export function upload(agent: Agent, name: string, data: Buffer | string, fields: Record<string, string> = {}) {
  let req = agent.post('/api/documents');
  for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
  return req.attach('file', Buffer.isBuffer(data) ? data : Buffer.from(data), name);
}
