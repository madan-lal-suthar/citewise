import { config } from './config.js';
import { createApp } from './app.js';
import { logger } from './lib/logger.js';
import { runMigrations } from './db/migrate.js';
import { pool } from './db/client.js';
import { startWorker, stopWorker } from './jobs/worker.js';

async function main() {
  await runMigrations();
  startWorker();
  const app = createApp();
  const server = app.listen(config.PORT, () => logger.info({ port: config.PORT }, 'api listening'));

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'shutting down');
    stopWorker();
    server.close(() => {
      void pool.end().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  logger.fatal({ err: { message: err?.message, stack: err?.stack } }, 'failed to start');
  process.exit(1);
});
