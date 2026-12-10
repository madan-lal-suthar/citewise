import { createHash } from 'node:crypto';
import { chunkBlocks } from '../chunking/chunker.js';
import { config } from '../config.js';
import { getDocumentRow } from '../dal/documents.js';
import {
  addVersion,
  createDocumentWithVersion,
  finalizeVersion,
  findDocumentByTitle,
  getVersionRow,
  updateVersion,
  versionHashes,
} from '../dal/versions.js';
import { enqueue } from '../jobs/queue.js';
import { db } from '../db/client.js';
import { HttpError } from '../lib/http-error.js';
import { logger } from '../lib/logger.js';
import { llm } from '../llm/index.js';
import { parseDocument, ParseError } from '../parsing/index.js';
import { deleteFile, loadFile, saveFile } from '../storage/files.js';
import { cleanFilename, detectMimeType, titleFromFilename } from './file-type.js';

export interface UploadInput {
  buffer: Buffer;
  originalname: string;
}

export interface UploadOptions {
  /** Upload as a new version of this (owned) document. */
  documentId?: string;
  /** Answer to "a document with this name exists": make it a new version, or keep both. */
  onNameConflict?: 'new_version' | 'separate';
}

/**
 * Upload flow: validate type by content → hash → duplicate checks → store under a random key →
 * create version row + processing job (one transaction). Processing happens in the background worker.
 */
export async function handleUpload(userId: string, file: UploadInput, opts: UploadOptions) {
  const filename = cleanFilename(file.originalname);
  if (file.buffer.length === 0) throw new HttpError(400, 'empty_file', 'The file is empty.');
  const mimeType = await detectMimeType(file.buffer, filename);
  const sha256 = createHash('sha256').update(file.buffer).digest('hex');

  let documentId = opts.documentId;
  if (documentId) {
    await getDocumentRow(userId, documentId); // 404 unless owned
  } else {
    const sameName = await findDocumentByTitle(userId, titleFromFilename(filename));
    if (sameName && !opts.onNameConflict) {
      // Let the user decide: new version of that document, or a separate document.
      throw new HttpError(409, 'name_conflict', `You already have a document named "${sameName.title}".`, {
        existingDocumentId: sameName.id,
      });
    }
    if (sameName && opts.onNameConflict === 'new_version') documentId = sameName.id;
  }

  if (documentId) {
    const { current, inFlight } = await versionHashes(userId, documentId);
    if (current?.sha256 === sha256 || inFlight.some((v) => v.sha256 === sha256)) {
      throw new HttpError(409, 'identical_version', 'This file is identical to the current version, so nothing was re-processed.', {
        documentId,
      });
    }
  }

  const storageKey = await saveFile(file.buffer);
  const meta = { originalFilename: filename, mimeType, sizeBytes: file.buffer.length, sha256, storageKey };
  try {
    const result = documentId
      ? await addVersion(userId, documentId, meta)
      : await createDocumentWithVersion(userId, titleFromFilename(filename), meta);
    logger.info({ userId, documentId: result.documentId, versionId: result.versionId, bytes: meta.sizeBytes }, 'upload accepted');
    return result;
  } catch (err) {
    await deleteFile(storageKey); // don't leave an orphaned file if the DB write failed
    throw err;
  }
}

const EMBED_BATCH = 64;

/** Background job: parse → chunk → embed (batched, with progress) → atomic version swap. */
export async function processVersion(userId: string, versionId: string) {
  const started = Date.now();
  const row = await getVersionRow(userId, versionId);
  if (!row || !row.version.storageKey) return; // deleted meanwhile
  const { version, title } = row;

  await updateVersion(userId, versionId, { status: 'processing', progress: 5, error: null });
  const parsed = await parseDocument(await loadFile(row.version.storageKey), version.mimeType);
  await updateVersion(userId, versionId, { progress: 15, pageCount: parsed.pageCount, scannedPages: parsed.scannedPages });

  const drafts = chunkBlocks(parsed.blocks, title);
  const embeddings: number[][] = [];
  for (let i = 0; i < drafts.length; i += EMBED_BATCH) {
    const batch = drafts.slice(i, i + EMBED_BATCH);
    embeddings.push(...(await llm().embed(batch.map((c) => c.context))));
    const progress = 15 + Math.round((80 * Math.min(i + EMBED_BATCH, drafts.length)) / drafts.length);
    await updateVersion(userId, versionId, { progress: Math.min(progress, 95) });
  }

  const result = await finalizeVersion(
    userId,
    versionId,
    drafts.map((d, ord) => ({ ...d, ord, embedding: embeddings[ord]! })),
    { pageCount: parsed.pageCount, scannedPages: parsed.scannedPages },
  );
  if (result.status === 'current') {
    await enqueue(db, { type: 'summarize_version', userId, documentId: version.documentId, payload: { versionId } });
  }
  logger.info(
    { userId, versionId, chunks: drafts.length, pages: parsed.pageCount, scanned: parsed.scannedPages.length, outcome: result.status, ms: Date.now() - started },
    'version processed',
  );
}

/** Called by the worker when processing fails for good (or with a retry pending). */
export async function recordProcessingFailure(userId: string, versionId: string, err: unknown, willRetry: boolean) {
  if (willRetry) return; // stays "processing"; the worker will try again
  const message =
    err instanceof ParseError ? err.message : 'Processing failed because of a temporary problem. Please upload the file again.';
  await updateVersion(userId, versionId, { status: 'failed', error: message });
}

export const isRetryable = (err: unknown) => !(err instanceof ParseError);

export const MAX_UPLOAD_BYTES = config.MAX_UPLOAD_MB * 1024 * 1024;
