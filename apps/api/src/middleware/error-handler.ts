import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import multer from 'multer';
import { config } from '../config.js';
import { HttpError } from '../lib/http-error.js';
import { logger } from '../lib/logger.js';

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, ...err.details } });
    return;
  }
  if (err instanceof ZodError) {
    // Field paths and messages only — never echo the submitted values back.
    res.status(400).json({
      error: {
        code: 'invalid_request',
        message: err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
      },
    });
    return;
  }
  if (err instanceof multer.MulterError) {
    const tooBig = err.code === 'LIMIT_FILE_SIZE';
    res.status(tooBig ? 413 : 400).json({
      error: {
        code: tooBig ? 'file_too_large' : 'bad_upload',
        message: tooBig ? `Files can be at most ${config.MAX_UPLOAD_MB} MB.` : 'Upload one file in the "file" field.',
      },
    });
    return;
  }
  // Body-parser errors (malformed JSON, too large) carry a status.
  const status = typeof err?.status === 'number' ? err.status : 500;
  if (status >= 500) {
    logger.error({ err: { name: err?.name, message: err?.message, stack: err?.stack }, reqId: req.id }, 'unhandled error');
  }
  res.status(status).json({
    error: { code: status >= 500 ? 'internal_error' : 'bad_request', message: status >= 500 ? 'Something went wrong' : 'Bad request' },
  });
};
