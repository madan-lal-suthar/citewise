import { createHash, randomBytes } from 'node:crypto';
import type { CookieOptions, RequestHandler, Request, Response } from 'express';
import { config } from '../config.js';
import { deleteSession, findSessionUser, insertSession } from '../dal/sessions.js';
import { HttpError } from '../lib/http-error.js';

/**
 * Sessions are opaque random tokens stored (hashed) in Postgres rather than JWTs:
 * logout and account deletion revoke them immediately, and there's no signing key to manage.
 */
export const SESSION_COOKIE = 'cw_session';

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

function cookieOptions(): CookieOptions {
  return {
    httpOnly: true, // not readable from JS → an XSS can't steal it
    secure: config.COOKIE_SECURE,
    sameSite: 'lax', // not sent on cross-site POSTs → basic CSRF protection
    path: '/',
    maxAge: config.SESSION_TTL_DAYS * 24 * 60 * 60 * 1000,
  };
}

export async function startSession(res: Response, userId: string) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + config.SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
  await insertSession(userId, hashToken(token), expiresAt);
  res.cookie(SESSION_COOKIE, token, cookieOptions());
}

export async function endSession(req: Request, res: Response) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (typeof token === 'string') await deleteSession(hashToken(token));
  res.clearCookie(SESSION_COOKIE, { ...cookieOptions(), maxAge: undefined });
}

export const requireAuth: RequestHandler = async (req, _res, next) => {
  const token = req.cookies?.[SESSION_COOKIE];
  if (typeof token !== 'string' || token.length > 100) return next(new HttpError(401, 'unauthenticated', 'Please log in'));
  const user = await findSessionUser(hashToken(token));
  if (!user) return next(new HttpError(401, 'unauthenticated', 'Please log in'));
  req.user = user;
  next();
};

/** The authenticated user's ID. The only source of truth for "who owns this" — never a client-supplied ID. */
export function userIdOf(req: Request): string {
  if (!req.user) throw new HttpError(401, 'unauthenticated', 'Please log in');
  return req.user.id;
}
