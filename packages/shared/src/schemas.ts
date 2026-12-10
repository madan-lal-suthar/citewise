import { z } from 'zod';

/** Shared request schemas — the API validates with these, the web uses them for form validation. */

export const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  // 10+ chars: a length floor is the most effective password rule; 200 cap avoids hashing huge inputs.
  password: z.string().min(10, 'Password must be at least 10 characters').max(200),
});
export type Credentials = z.infer<typeof credentialsSchema>;
