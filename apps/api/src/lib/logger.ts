import { pino } from 'pino';
import { config } from '../config.js';

/**
 * Rule: never log document text, chunks, prompts, questions or answers. Log IDs, counts and timings only.
 * The redact list is a safety net in case a content-bearing field is ever passed by mistake.
 */
export const logger = pino({
  level: config.LOG_LEVEL,
  redact: {
    paths: [
      'password', '*.password', 'content', '*.content', 'text', '*.text', 'question', '*.question',
      'answer', '*.answer', 'prompt', '*.prompt', 'snippet', '*.snippet', 'req.headers.cookie',
      'res.headers["set-cookie"]',
    ],
    censor: '[redacted]',
  },
});
