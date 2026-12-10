import { Router } from 'express';
import { z } from 'zod';
import { verifyPassword } from '../auth/password.js';
import { endSession, requireAuth, userIdOf } from '../auth/session.js';
import { getPasswordHash } from '../dal/deletion.js';
import { HttpError } from '../lib/http-error.js';
import { authLimiter } from '../middleware/rate-limit.js';
import { deleteAccount } from '../services/deletion.js';

export const accountRouter = Router();

/** Irreversible, so it requires the password again (a stolen session alone can't wipe an account). */
accountRouter.post('/account/delete', requireAuth, authLimiter, async (req, res) => {
  const { password } = z.object({ password: z.string().min(1).max(200) }).parse(req.body);
  const userId = userIdOf(req);
  const hash = await getPasswordHash(userId);
  if (!hash || !(await verifyPassword(hash, password))) {
    throw new HttpError(401, 'invalid_credentials', 'Password is incorrect');
  }
  await deleteAccount(userId);
  await endSession(req, res);
  res.status(204).end();
});
