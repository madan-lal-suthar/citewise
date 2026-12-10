import { hash, verify } from '@node-rs/argon2';

// argon2id with the library defaults (19 MiB memory, 2 iterations) — the OWASP-recommended baseline.
export const hashPassword = (password: string) => hash(password);

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

// Verified against when the email doesn't exist, so "unknown email" and "wrong password" take the same time.
let dummyHash: string | undefined;
export async function burnPasswordCheck(password: string) {
  dummyHash ??= await hash('not-a-real-password-just-timing');
  await verifyPassword(dummyHash, password);
}
