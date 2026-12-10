import { z } from 'zod';

/** Route params are client input too. A malformed UUID is just "not found", never a DB error. */
export const uuidParam = z.string().uuid();
