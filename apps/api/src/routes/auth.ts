import { Router } from 'express';
import { credentialsSchema, type PublicUser } from '@citewise/shared';
import { burnPasswordCheck, hashPassword, verifyPassword } from '../auth/password.js';
import { endSession, requireAuth, startSession, userIdOf } from '../auth/session.js';
import { findUserByEmail, getUser, insertUser } from '../dal/users.js';
import { HttpError } from '../lib/http-error.js';
import { authLimiter } from '../middleware/rate-limit.js';

export const authRouter = Router();

const toPublic = (u: { id: string; email: string; createdAt: Date }): PublicUser => ({
  id: u.id,
  email: u.email,
  createdAt: u.createdAt.toISOString(),
});

authRouter.post('/auth/signup', authLimiter, async (req, res) => {
  const { email, password } = credentialsSchema.parse(req.body);
  const user = await insertUser(email, await hashPassword(password));
  if (!user) throw new HttpError(409, 'email_taken', 'An account with this email already exists');
  await startSession(res, user.id);
  res.status(201).json({ user: toPublic(user) });
});

authRouter.post('/auth/login', authLimiter, async (req, res) => {
  const { email, password } = credentialsSchema.parse(req.body);
  const user = await findUserByEmail(email);
  if (!user) {
    await burnPasswordCheck(password);
    throw new HttpError(401, 'invalid_credentials', 'Email or password is incorrect');
  }
  if (!(await verifyPassword(user.passwordHash, password))) {
    throw new HttpError(401, 'invalid_credentials', 'Email or password is incorrect');
  }
  await startSession(res, user.id);
  res.json({ user: toPublic(user) });
});

authRouter.post('/auth/logout', async (req, res) => {
  await endSession(req, res);
  res.status(204).end();
});

authRouter.get('/auth/me', requireAuth, async (req, res) => {
  const user = await getUser(userIdOf(req));
  if (!user) throw new HttpError(401, 'unauthenticated', 'Please log in');
  res.json({ user: toPublic(user) });
});
