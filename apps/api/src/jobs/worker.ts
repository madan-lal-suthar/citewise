import { config } from '../config.js';
import { logger } from '../lib/logger.js';
import { isRetryable, processVersion, recordProcessingFailure } from '../services/ingest.js';
import { summarizeVersion } from '../services/summary.js';
import { deleteFile } from '../storage/files.js';
import { updateVersion } from '../dal/versions.js';
import { claimNext, markDone, markFailed, pruneDoneJobs, requeueStale, type Job } from './queue.js';

/**
 * In-process worker: a few concurrent loops polling the jobs table. Simple, durable (jobs survive restarts),
 * and scales out by running more API replicas — SKIP LOCKED keeps them from colliding.
 */
const CONCURRENCY = 2;

async function run(job: Job) {
  const p = job.payload as { versionId?: string; keys?: string[] };
  switch (job.type) {
    case 'process_version':
      return processVersion(job.userId!, p.versionId!);
    case 'summarize_version':
      return summarizeVersion(job.userId!, p.versionId!);
    case 'delete_files':
      for (const key of p.keys ?? []) await deleteFile(key);
      return;
  }
}

async function handle(job: Job) {
  const started = Date.now();
  try {
    await run(job);
    await markDone(job.id);
    logger.info({ jobId: job.id, type: job.type, ms: Date.now() - started }, 'job done');
  } catch (err) {
    const retryable = isRetryable(err);
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    const willRetry = await markFailed(job, msg, retryable);
    logger.warn({ jobId: job.id, type: job.type, attempt: job.attempts, willRetry, errName: (err as Error)?.name }, 'job failed');
    if (job.type === 'process_version') {
      await recordProcessingFailure(job.userId!, (job.payload as { versionId: string }).versionId, err, willRetry).catch(() => {});
    }
    if (job.type === 'summarize_version' && !willRetry) {
      // Empty question list + no summary = "summary unavailable" (the document itself is fine to query).
      await updateVersion(job.userId!, (job.payload as { versionId: string }).versionId, { suggestedQuestions: [] }).catch(() => {});
    }
  }
}

let stopping = false;

/** Processes queued jobs until none are left. Exported for tests (deterministic, no timers). */
export async function drainJobs() {
  for (let job = await claimNext(); job; job = await claimNext()) await handle(job);
}

export function startWorker() {
  if (!config.WORKER_ENABLED) return;
  void requeueStale();
  const loop = async () => {
    while (!stopping) {
      try {
        const job = await claimNext();
        if (job) await handle(job);
        else await new Promise((r) => setTimeout(r, config.WORKER_POLL_MS));
      } catch (err) {
        logger.error({ errName: (err as Error)?.name, errMessage: (err as Error)?.message }, 'worker loop error');
        await new Promise((r) => setTimeout(r, 5_000));
      }
    }
  };
  for (let i = 0; i < CONCURRENCY; i++) void loop();
  setInterval(() => void pruneDoneJobs().catch(() => {}), 60 * 60_000).unref();
  setInterval(() => void requeueStale().catch(() => {}), 5 * 60_000).unref();
  logger.info({ concurrency: CONCURRENCY }, 'worker started');
}

export function stopWorker() {
  stopping = true;
}
