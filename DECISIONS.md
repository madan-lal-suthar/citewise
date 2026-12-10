# Decisions

A short entry for every meaningful technical decision: what, alternatives considered, why.

---

## D1 — Monorepo with pnpm workspaces
- **What:** `apps/web` (Next.js), `apps/api` (Express), `packages/shared` (zod schemas + types).
- **Alternatives:** two separate repos; Next.js API routes for the backend.
- **Why:** The brief requires an Express backend. One repo keeps request schemas shared between client and server, and lets one `docker compose up --build` start everything. `@citewise/shared` exports TS source under a `source` condition for dev/tests and compiled JS for production, so there's no watch-build step during development.

## D2 — Postgres + pgvector for everything (no separate vector DB, no Redis)
- **What:** Relational data, vectors, full-text search and the job queue all live in one Postgres 16 instance.
- **Alternatives:** Pinecone/Qdrant for vectors, Redis/BullMQ for jobs.
- **Why:** Privacy and versioning rules are enforced with SQL joins (`chunks → document_versions → documents.current_version_id`, `user_id = $1`) in the same query as the vector search. A separate vector store would need its own filtering that can drift out of sync. Fewer moving parts also means fewer failure modes in a 48-hour build. Hybrid search (vector + tsvector) is a single SQL round-trip.

## D3 — Browser talks only to the Next.js origin; `/api/*` is proxied to Express
- **What:** Next.js `rewrites()` forward `/api/*` to the API container.
- **Alternatives:** browser calls `api:4000` directly with CORS + `SameSite=None` cookies.
- **Why:** First-party cookies (`SameSite=Lax`, `httpOnly`) with no CORS configuration to get wrong. Compression is disabled and the proxy timeout raised so SSE streams pass through.

## D4 — Pinned, stable dependency lines
- **What:** pnpm 10, TypeScript 5.9, Next 15, Vitest 3, Zod 3, Express 5.
- **Alternatives:** newest majors (TS 7, Next 16, Zod 4, Vitest 5).
- **Why:** Reliability over novelty: these are versions I can debug quickly under time pressure. pnpm 10 blocks dependency install scripts by default, so native-addon packages are chosen to need none (e.g. `@node-rs/argon2` ships prebuilt binaries).

## D5 — Opaque DB sessions + argon2id, not JWT
- **What:** 32-byte random token in an `httpOnly`, `SameSite=Lax` cookie; only its SHA-256 is stored in `sessions`. Passwords hashed with argon2id (`@node-rs/argon2`).
- **Alternatives:** stateless JWT; bcrypt.
- **Why:** "Delete means gone" and "log out" must take effect immediately, which a JWT can't do without a denylist. Storing only the token hash means a DB leak doesn't leak live sessions. argon2id is the current OWASP recommendation. Login does a dummy hash check for unknown emails so response time doesn't reveal which emails exist. CSRF: `SameSite=Lax` blocks cross-site POSTs carrying the cookie, and every state-changing route is POST/PUT/DELETE.

## D6 — One data-access layer, enforced by lint
- **What:** All user-data queries live in `apps/api/src/dal/*`, each taking `userId` first and filtering `user_id = userId` in SQL. `user_id` is denormalised onto versions, chunks and messages so no query depends on a join to find the owner. An ESLint `no-restricted-imports` rule stops `routes/` from importing the db client.
- **Alternatives:** Postgres row-level security; ownership checks in each route.
- **Why:** RLS is stronger but needs per-request `SET` of the user, which is easy to get wrong with a connection pool and harder to explain/test in 48h. Per-route checks get forgotten. One layer plus a lint rule plus isolation tests is the pragmatic middle. Foreign IDs return 404 (same as nonexistent) so IDs can't be probed.

## D7 — Postgres job queue with an in-process worker
- **What:** `jobs` table claimed with `UPDATE … WHERE id = (SELECT … FOR UPDATE SKIP LOCKED)`; retries with exponential backoff; stale `running` jobs re-queued; 2 concurrent loops inside the API process.
- **Alternatives:** BullMQ + Redis; a separate worker container; processing inline in the upload request.
- **Why:** Durable across restarts with no extra infrastructure. Jobs carry a `document_id` FK with `ON DELETE CASCADE`, so deleting a document cancels its queued work atomically. Inline processing would time out on long PDFs. A separate worker container is a one-line change later (same code, `WORKER_ENABLED`).

## D8 — PDF tables rebuilt from text positions; tables kept whole in chunks
- **What:** pdf.js (via `unpdf`) text items → lines grouped by y → cells split on wide x-gaps → runs of 2+ multi-cell lines become a table block (`cell | cell`). Tables continuing on the next page with the same column count are merged. The chunker keeps a table in one chunk if it fits (≤800 tokens), otherwise splits by rows and repeats the header row.
- **Alternatives:** plain `getTextContent()` text joined with spaces (destroys rows); a layout model / table extraction service; OCR.
- **Why:** Most questions about tables are "what's the value of X for Y", which only works if a row's cells stay together and the header is nearby. A geometric heuristic covers typical report tables with zero extra dependencies. Known weak spots (multi-column layouts, tables without visible column gaps) are listed in the README.
- **Bug caught in testing:** the first version skipped any page with < 20 characters as "scanned", which silently dropped the tail of a table that spilled onto a sparse page. Now sparse pages are still indexed; the threshold only drives the warning.

## D9 — Embed title + section heading with each chunk; show only the chunk text
- **What:** each chunk stores `content` (the snippet shown to the user) and `context` = `Document: <title>\nSection: <heading>\n\n<content>`, which is what's embedded and full-text indexed.
- **Why:** Chunks out of context are ambiguous ("the fee is 2%" — which fee, which document?). Prefixing makes them retrievable by document/section name, while citations still show clean text.

## D10 — Content-based file type validation
- **What:** `file-type` magic-number sniffing for PDF/DOCX; TXT/MD accepted only with a matching extension *and* valid UTF-8 with no NUL bytes. Files are held in memory (≤ 25 MB), sniffed and hashed before being written to disk under a random UUID.
- **Why:** Extension and Content-Type are client-controlled. Hashing first lets identical re-uploads be rejected before anything is stored.

## D11 — Version swap in one locked transaction; newest version always wins
- **What:** `finalizeVersion` locks the document row, inserts the new chunks, points `current_version_id` at the new version, deletes the previous version's chunks and nulls its `storage_key` (file removal is queued). If a *newer* version already became current while this one was processing, this one is marked superseded and its chunks are never inserted.
- **Alternatives:** delete old chunks first, then embed the new ones (gap with no answers); keep all versions' chunks and filter at query time.
- **Why:** There is never a moment with zero or two searchable versions, a failed new version leaves the old one serving, and out-of-order processing can't roll a document back. Old version rows stay (filename, date, hash) for the history view.

## D12 — Hard delete via FK cascades; files after commit with a retry job
- **What:** one transaction collects storage keys, rewrites citations of the document in past messages to `{snippet: null, deleted: true}`, deletes the document (cascading to versions, chunks, embeddings and queued jobs) and enqueues a `delete_files` job. Files are unlinked right after commit; the job retries anything that failed (unlinking a missing file is a success). Account deletion does the same for the user row and requires the password again.
- **Alternatives:** soft delete with a `deleted_at` flag; deleting files inside the transaction.
- **Why:** "Delete means gone" rules out soft delete. Filesystem operations can't roll back, so they happen after commit, never before. Trade-off: the *text* of past assistant answers that cited the document is kept (only the snippets are removed and marked "source deleted"); see README risks.

## D13 — Hybrid retrieval (pgvector + Postgres FTS) fused with RRF; relevance gate before the LLM
- **What:** top-40 by cosine similarity and top-40 by `ts_rank_cd` (OR-query of the question's terms), both joined to `documents.current_version_id` and filtered by `user_id` in SQL, fused with Reciprocal Rank Fusion (k=60), top-k (`RETRIEVAL_TOP_K`, default 8). If the best cosine similarity is below `RETRIEVAL_MIN_SIMILARITY` (default 0.3) **and** no chunk contains every query term, the fixed refusal is returned and the LLM is never called.
- **Alternatives:** vector-only; weighted score blending; an LLM/cross-encoder re-ranker.
- **Why:** Vectors catch paraphrases; keywords catch exact numbers, codes and names that embeddings blur. RRF needs no score calibration between the two. The gate makes "I couldn't find this" a deterministic decision instead of hoping the model declines. The threshold is per embedding model (the test suite's fake embeddings use 0.15). Filtered HNSW search uses pgvector iterative scans so a user with few chunks still gets a full candidate list.

## D14 — Citation validation while streaming; renumbered; uncited answers flagged
- **What:** the model's stream passes through `CitationFilter`, which holds back only text that might be a citation (`[`…`]`), drops numbers that don't map to a retrieved chunk, and renumbers valid ones by first appearance. The stored message keeps only cited chunks (with snippet, document, version, pages). An answer with zero valid citations is saved with outcome `unverified` and shown with a warning.
- **Alternatives:** validate after the stream completes (the user would briefly see invalid citations); JSON-structured output (no token streaming).
- **Why:** A hallucinated citation is worse than none: it lends false authority. Validating in-stream means an invalid citation never reaches the screen.

## D15 — Prompt-injection defence by construction
- **What:** document text appears only inside `<source>` blocks in the user turn, never the system prompt; `<source`/`</source` sequences inside document text are neutralised so a document can't close its block and pose as instructions; the system prompt says source content is untrusted data and lists typical injection patterns. Follow-up rewriting uses only the user's earlier *questions*, never earlier answers.
- **Why:** You can't make an LLM immune to injection, but you can make sure the document has no structural way to escape its data role, and that the worst outcome is a wrong answer about that document (no tools, no actions, no access to other users' data — retrieval is scoped in SQL before the model sees anything).

## D16 — All job scheduling uses the database clock
- **What:** `jobs.run_after` defaults to Postgres `now()`, and retry backoff is computed in SQL.
- **Why (bug caught):** the first version stamped `run_after` with the API's clock and compared it with Postgres `now()`. When the Docker VM clock lagged the host by a few milliseconds, freshly queued jobs weren't "due" yet, which made about 1 in 6 test runs fail. Using one clock removes the race.
