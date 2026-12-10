// Deterministic, offline test configuration: fake LLM, local test database, temp upload dir.
process.env.NODE_ENV = 'test';
process.env.LLM_PROVIDER = 'fake';
process.env.DATABASE_URL ??= 'postgres://citewise:citewise@localhost:55432/citewise_test';
process.env.UPLOAD_DIR ??= './.test-uploads';
process.env.LOG_LEVEL = 'silent';
process.env.RATE_LIMIT_DISABLED = 'true';
// The similarity threshold is calibrated per embedding model. 0.3 suits OpenAI text-embedding-3-small; the fake
// bag-of-words embeddings score related short texts ~0.2–0.7 and unrelated ones ~0, so tests use 0.15.
process.env.RETRIEVAL_MIN_SIMILARITY = '0.15';
