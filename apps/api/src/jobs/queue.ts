import { sql } from 'drizzle-orm';
import { db, type DbOrTx } from '../db/client.js';
import { jobs } from '../db/schema.js';

/**
 * A minimal durable job queue on Postgres (no Redis).
 * Workers claim jobs with `FOR UPDATE SKIP LOCKED`, so several workers (or API replicas) never take the same
 * job. Failed jobs are retried with exponential backoff up to max_attempts. Jobs referencing a document are
 * deleted with it via FK cascade, so deleting a document also cancels its pending work.
 */
export type JobType = (typeof jobs.$inferSelect)['type'];
export type Job = typeof jobs.$inferSelect;

export async function enqueue(
  tx: DbOrTx,
  job: { type: JobType; userId: string | null; documentId?: string | null; payload: Record<string, unknown>; maxAttempts?: number },
) {
  // run_after defaults to the database's now(). All scheduling uses the DB clock only: mixing in the app
  // server's clock (new Date()) made fresh jobs look "not due yet" whenever the two clocks drifted apart.
  await tx.insert(jobs).values({
    type: job.type,
    userId: job.userId,
    documentId: job.documentId ?? null,
    payload: job.payload,
    maxAttempts: job.maxAttempts ?? 3,
  });
}

export async function claimNext(): Promise<Job | undefined> {
  const res = await db.execute<Record<string, unknown>>(sql`
    UPDATE jobs SET status = 'running', locked_at = now(), attempts = attempts + 1
    WHERE id = (
      SELECT id FROM jobs
      WHERE status = 'queued' AND run_after <= now()
      ORDER BY run_after
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING id`);
  const id = res.rows[0]?.id as string | undefined;
  if (!id) return undefined;
  const [job] = await db.select().from(jobs).where(sql`id = ${id}`);
  return job;
}

export async function markDone(id: string) {
  await db.update(jobs).set({ status: 'done', lockedAt: null }).where(sql`id = ${id}`);
}

/** Returns true if the job will be retried. */
export async function markFailed(job: Job, error: string, retryable: boolean): Promise<boolean> {
  const retry = retryable && job.attempts < job.maxAttempts;
  const backoffMs = 2 ** job.attempts * 5_000; // 10s, 20s, 40s…
  await db
    .update(jobs)
    .set({
      status: retry ? 'queued' : 'failed',
      lockedAt: null,
      lastError: error.slice(0, 500),
      runAfter: retry ? sql`now() + make_interval(secs => ${backoffMs / 1000})` : undefined,
    })
    .where(sql`id = ${job.id}`);
  return retry;
}

/** Crash recovery: jobs stuck in "running" (process died mid-job) go back to the queue. */
export async function requeueStale(olderThanMinutes = 15) {
  await db.execute(sql`
    UPDATE jobs SET status = 'queued', locked_at = NULL
    WHERE status = 'running' AND locked_at < now() - make_interval(mins => ${olderThanMinutes})`);
}

/** Housekeeping: finished jobs are kept a day for debugging, then removed. */
export async function pruneDoneJobs() {
  await db.execute(sql`DELETE FROM jobs WHERE status = 'done' AND created_at < now() - interval '1 day'`);
}
