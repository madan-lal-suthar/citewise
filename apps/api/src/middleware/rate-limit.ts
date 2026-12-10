import { rateLimit } from 'express-rate-limit';
import type { RequestHandler } from 'express';
import { config } from '../config.js';

const passthrough: RequestHandler = (_req, _res, next) => next();

const limited = (windowMs: number, limit: number, keyByUser: boolean): RequestHandler =>
  config.RATE_LIMIT_DISABLED
    ? passthrough
    : rateLimit({
        windowMs,
        limit,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        // Authenticated endpoints are limited per user (so a shared office IP isn't punished); auth per IP.
        ...(keyByUser ? { keyGenerator: (req) => req.user?.id ?? req.ip ?? 'anon' } : {}),
        handler: (_req, res) =>
          res.status(429).json({ error: { code: 'rate_limited', message: 'Too many requests, slow down and try again shortly.' } }),
      });

/** Brute-force protection on login/signup: 20 attempts per 15 minutes per IP. */
export const authLimiter = limited(15 * 60_000, 20, false);
/** Chat costs money per request: 20 questions per minute per user. */
export const chatLimiter = limited(60_000, 20, true);
/** Uploads are expensive to process: 30 per 10 minutes per user. */
export const uploadLimiter = limited(10 * 60_000, 30, true);
