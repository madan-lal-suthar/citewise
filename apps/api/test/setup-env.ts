// Deterministic, offline test configuration: fake LLM, local test database, temp upload dir.
process.env.NODE_ENV = 'test';
process.env.LLM_PROVIDER = 'fake';
process.env.DATABASE_URL ??= 'postgres://citewise:citewise@localhost:55432/citewise_test';
process.env.UPLOAD_DIR ??= './.test-uploads';
process.env.LOG_LEVEL = 'silent';
process.env.RATE_LIMIT_DISABLED = 'true';
