import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireAuth, userIdOf } from '../auth/session.js';
import { getDocument, listDocuments } from '../dal/documents.js';
import { getVersionFile } from '../dal/versions.js';
import { HttpError } from '../lib/http-error.js';
import { uuidParam } from '../lib/validate.js';
import { uploadLimiter } from '../middleware/rate-limit.js';
import { handleUpload, MAX_UPLOAD_BYTES } from '../services/ingest.js';
import { deleteDocument } from '../services/deletion.js';
import { loadFile } from '../storage/files.js';

export const documentsRouter = Router();
documentsRouter.use('/documents', requireAuth);

// Held in memory (max 25 MB) so we can sniff and hash it before anything touches disk.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5 } });

const uploadFields = z.object({
  documentId: uuidParam.optional(),
  onNameConflict: z.enum(['new_version', 'separate']).optional(),
});

documentsRouter.get('/documents', async (req, res) => {
  res.json({ documents: await listDocuments(userIdOf(req)) });
});

documentsRouter.get('/documents/:id', async (req, res) => {
  const id = uuidParam.safeParse(req.params.id);
  if (!id.success) throw new HttpError(404, 'not_found', 'Document not found');
  res.json({ document: await getDocument(userIdOf(req), id.data) });
});

/** POST /documents (new document) — or with `documentId` set, a new version of that document. */
documentsRouter.post('/documents', uploadLimiter, upload.single('file'), async (req, res) => {
  if (!req.file) throw new HttpError(400, 'no_file', 'Attach a file in the "file" field.');
  const fields = uploadFields.parse(req.body ?? {});
  const result = await handleUpload(userIdOf(req), req.file, fields);
  res.status(202).json(result); // 202: accepted, processing continues in the background
});

documentsRouter.post('/documents/:id/versions', uploadLimiter, upload.single('file'), async (req, res) => {
  const id = uuidParam.safeParse(req.params.id);
  if (!id.success) throw new HttpError(404, 'not_found', 'Document not found');
  if (!req.file) throw new HttpError(400, 'no_file', 'Attach a file in the "file" field.');
  const result = await handleUpload(userIdOf(req), req.file, { documentId: id.data });
  res.status(202).json(result);
});

documentsRouter.get('/documents/:id/versions/:versionId/file', async (req, res) => {
  const id = uuidParam.safeParse(req.params.id);
  const versionId = uuidParam.safeParse(req.params.versionId);
  if (!id.success || !versionId.success) throw new HttpError(404, 'not_found', 'File not found');
  const file = await getVersionFile(userIdOf(req), id.data, versionId.data);
  const data = await loadFile(file.storageKey).catch(() => {
    throw new HttpError(404, 'not_found', 'File not found');
  });
  res.setHeader('Content-Type', file.mimeType);
  // Always a download (never rendered inline on our origin), with an RFC 5987-encoded filename.
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.originalFilename)}`);
  res.send(data);
});

/** Hard delete: all versions, files, chunks, embeddings and queued jobs. */
documentsRouter.delete('/documents/:id', async (req, res) => {
  const id = uuidParam.safeParse(req.params.id);
  if (!id.success) throw new HttpError(404, 'not_found', 'Document not found');
  await deleteDocument(userIdOf(req), id.data);
  res.status(204).end();
});
