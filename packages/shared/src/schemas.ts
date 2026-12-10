import { z } from 'zod';

/** Shared request schemas — the API validates with these, the web uses them for form validation. */

export const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  // 10+ chars: a length floor is the most effective password rule; 200 cap avoids hashing huge inputs.
  password: z.string().min(10, 'Password must be at least 10 characters').max(200),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export const createChatSchema = z.object({
  /** Omit or null = all of the user's documents. */
  documentIds: z.array(z.string().uuid()).min(1).max(100).nullish(),
});

export const askSchema = z.object({
  question: z.string().trim().min(1, 'Ask a question').max(2000, 'Questions can be at most 2000 characters'),
});
