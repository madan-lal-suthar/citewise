import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';

/**
 * Uploaded files live on a Docker volume under a random UUID — never the user's filename, so a crafted
 * name can't cause path traversal or collisions, and filenames on disk reveal nothing.
 */
const root = path.resolve(config.UPLOAD_DIR);
const KEY_RE = /^[0-9a-f-]{36}$/;

function pathFor(key: string): string {
  if (!KEY_RE.test(key)) throw new Error('invalid storage key');
  return path.join(root, key);
}

export async function saveFile(data: Buffer): Promise<string> {
  await mkdir(root, { recursive: true });
  const key = randomUUID();
  await writeFile(pathFor(key), data, { flag: 'wx', mode: 0o600 });
  return key;
}

export const loadFile = (key: string) => readFile(pathFor(key));

/** Idempotent: deleting an already-missing file is a success. */
export async function deleteFile(key: string): Promise<void> {
  await rm(pathFor(key), { force: true });
}
