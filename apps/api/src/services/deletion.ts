import { deleteDocumentCascade, deleteUserCascade } from '../dal/deletion.js';
import { logger } from '../lib/logger.js';
import { deleteFile } from '../storage/files.js';

/** Best-effort immediate file removal; anything that fails is retried by the queued delete_files job. */
async function removeFiles(keys: string[]) {
  const results = await Promise.allSettled(keys.map(deleteFile));
  const failed = results.filter((r) => r.status === 'rejected').length;
  if (failed) logger.warn({ failed, total: keys.length }, 'file deletion deferred to cleanup job');
}

export async function deleteDocument(userId: string, documentId: string) {
  const keys = await deleteDocumentCascade(userId, documentId);
  await removeFiles(keys);
  logger.info({ userId, documentId, files: keys.length }, 'document deleted');
}

export async function deleteAccount(userId: string) {
  const keys = await deleteUserCascade(userId);
  await removeFiles(keys);
  logger.info({ userId, files: keys.length }, 'account deleted');
}
