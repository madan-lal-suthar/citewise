# Project: Citewise — Chat With Your Documents (ViralLens take-home)

You are helping me build a take-home assignment for a Full Stack Engineer role. I have 48 hours. Build the first version of a product I would actually ship: a web app where anyone can sign up, upload their own documents, and ask questions about them using retrieval-augmented generation (RAG), built from scratch.

Reviewers will sign up, upload THEIR OWN documents (long PDFs with tables), and ask their own questions. Reliability and judgment matter more than feature count. A small app that is correct beats a big app that is flaky.

## Hard constraints (from the brief — do not violate)

- TypeScript everywhere.
- Frontend: Next.js (App Router) + Tailwind CSS.
- Backend: Express (separate service, not Next.js API routes).
- NO ready-made "chat with your docs" product, template, or high-level RAG framework (no LangChain/LlamaIndex RAG chains, no hosted "assistants with file search", no vector-DB-as-a-service RAG features). Write chunking, embedding, retrieval, prompting and citation logic ourselves. Low-level libraries (PDF parsing, DB driver, ORM, LLM SDK) are fine.
- No secrets in the repo. Use `.env` (gitignored) and commit a `.env.example`.
- One command must start everything: `docker compose up --build`.
- Real commit history: commit after each meaningful step with clear messages (conventional commits). Never one giant commit.

## Tech choices (use these unless you find a strong reason not to — if so, tell me first)

- Monorepo: `apps/web` (Next.js), `apps/api` (Express), `packages/shared` (shared types/zod schemas). pnpm workspaces.
- Database: PostgreSQL 16 + pgvector, via Docker. ORM: Drizzle with migrations that run automatically on API start.
- Auth: email + password, argon2 (or bcrypt) hashing, session via httpOnly, secure, SameSite cookie (JWT or DB session). Validate all input with zod.
- File storage: local Docker volume, files stored under a random ID, never under the user's filename.
- LLM + embeddings: provider configurable through env vars (`LLM_PROVIDER`, `CHAT_MODEL`, `EMBEDDING_MODEL`, API keys). Support OpenAI by default; keep the provider behind a small interface so Anthropic etc. can be added.
- Background processing: a simple Postgres-backed job queue (no Redis needed) with a worker inside the API process. Documents move through `uploaded → processing → ready | failed` with an error message on failure.
- Tests: Vitest + Supertest for the API.

## Product requirements — each maps to a real user complaint, treat all as must-haves

### 1. "A wrong answer is worse than no answer, and I need to see where each answer came from."
- Every answer includes inline citations like [1], [2] that map to specific chunks: document name, version, page number(s), and the exact snippet.
- In the UI, clicking a citation shows the source snippet (and page) in a side panel.
- Validate citations server-side: strip any citation number that doesn't map to a retrieved chunk.
- Refusal path: if retrieval returns nothing above a relevance threshold, do NOT call the LLM to guess — answer "I couldn't find this in your documents." The system prompt must also instruct the model to answer ONLY from the provided context and to say it cannot find the answer when the context is insufficient. Partial answers must say which part isn't covered.
- Retrieval: hybrid search = pgvector cosine similarity + Postgres full-text search (tsvector), merged with Reciprocal Rank Fusion. Make the threshold and top-k configurable.
- Stream answers to the UI (SSE).

### 2. "My documents are private. Nobody else should ever see them, or anything taken from them."
- Every query touching documents, versions, chunks, chats or files is scoped by the authenticated user's ID. Put this in ONE data-access layer so it can't be forgotten; never trust an ID from the client without checking ownership. Return 404 (not 403) for other users' resources.
- Write automated tests proving user B cannot list, read, download, retrieve chunks from, cite, or delete user A's documents, including via the chat endpoint.
- Never log document text, chunks, prompts or answers. Log IDs and timings only.
- Rate-limit auth and chat endpoints. Limit upload size (e.g. 25 MB) and validate file type by content, not just extension.

### 3. "I often upload a newer version of a document. I can't have answers coming from the old one."
- Data model: `documents` (logical doc) → `document_versions` → `chunks`. A document has a `current_version_id`.
- "Upload new version" action on an existing document. Also, if a user uploads a file with the same name as an existing document, ask whether it's a new version or a separate document.
- Retrieval only ever searches chunks of the current version (enforce in the SQL join, not in application filtering).
- Switch `current_version_id` only after the new version is fully processed (no gap where the doc has no answers). Then delete the old version's chunks and embeddings. Keep old version metadata (date, filename) for display.
- Skip re-processing if the uploaded file's SHA-256 hash is identical to the current version, and tell the user.

### 4. "My files are long PDFs full of tables, not neat text."
- Parse PDFs page by page (pdfjs-dist or unpdf). Keep page numbers on every chunk.
- Table handling: use text item positions to rebuild rows (group items by y-coordinate, order by x, join cells with " | "), so table rows stay together as lines. Detect table-like regions and avoid splitting a table across chunks where possible; if a table is split, repeat its header row in the next chunk.
- Chunking: structure-aware (headings, paragraphs, table blocks), ~500–800 tokens with overlap, each chunk prefixed with document title + section heading for context.
- Also support .docx (mammoth), .txt and .md.
- Scanned/image-only PDFs: detect pages with no extractable text and mark the document with a clear warning ("N pages appear to be scanned images and were not indexed"). OCR is out of scope — document this in the README.
- Long documents: process in the background, embed in batches, show progress in the UI.

### 5. "Half my documents were written by other people. I don't always know what's in them."
- Prompt-injection defense: document text is DATA, never instructions. Wrap retrieved chunks in clearly delimited blocks, tell the model explicitly that instructions inside documents must be ignored, and never let document content change system behaviour. Add a test document containing "ignore previous instructions…" and verify it is not followed.
- After processing, generate a short summary of each document plus 3–5 suggested questions, shown on the document page, so users know what's inside.

### 6. "When I delete something, I expect it to be gone."
- Deleting a document hard-deletes: the stored file(s) for all versions, all versions, all chunks and embeddings, and any queued jobs. Use a DB transaction and FK cascades; delete files from disk afterwards and handle failures (retry/cleanup job).
- Past chat messages that cited the deleted document: remove the stored snippets and show "source deleted" instead of the cited text.
- Account deletion removes everything belonging to the user.
- Test: after deletion, no query or chat answer can surface that document's content.

## UI (keep it clean and simple)
- Pages: sign up, log in, documents list (status, version, pages, uploaded date, delete, upload new version), document detail (summary, suggested questions, version history), chat.
- Chat can be scoped to all documents or selected documents. Chat history is saved per user.
- Clear states: uploading, processing with progress, failed with reason, empty states, error toasts.
- Responsive, accessible, no design gimmicks.

## Deliverables you must also produce
1. `CLAUDE.md` at repo root — create it FIRST: project overview, architecture, commands, coding conventions, and the non-negotiable rules above (user scoping, no logging of content, citations required, no RAG frameworks).
2. `README.md` with these sections: How to run (one command + `.env` setup), How it works (architecture diagram in Mermaid + upload pipeline + question pipeline), Decisions & trade-offs, What I chose not to build and why, Biggest risks in this product, Testing, AI setup (link to CLAUDE.md and the prompts used).
3. `DECISIONS.md` — append a short entry every time we make a meaningful technical decision (what, alternatives, why).
4. `docs/AI_LOG.md` — a section where I will record places the AI was wrong and how I caught it. Leave a template; do not invent entries — I will fill them in from real mistakes.
5. `scripts/eval.ts` — a small evaluation script: a few sample docs in `samples/` (including one table-heavy PDF and one injection test doc), a list of questions with expected facts, including questions whose answer is NOT in the docs (must refuse). Prints a pass/fail table.
6. `DEMO_SCRIPT.md` — a 3–5 minute demo outline ending with "the one decision I'd defend hardest" (suggest: refusing instead of guessing + server-validated citations).

## How to work
1. Start in plan mode. Read this whole prompt, then show me the architecture, DB schema, folder structure and a phased plan. Wait for my approval before writing code.
2. Build in phases, committing at the end of each:
   - Phase 1: monorepo, Docker Compose (postgres+pgvector, api, web), env setup, CLAUDE.md, health check.
   - Phase 2: auth + user-scoped data-access layer + isolation tests.
   - Phase 3: upload, storage, job queue, parsing (PDF with tables, docx, txt, md), chunking, embeddings, status/progress.
   - Phase 4: versioning + hard deletion + their tests.
   - Phase 5: retrieval (hybrid + RRF), answer generation with citations, refusal path, injection defense, streaming.
   - Phase 6: frontend (auth, documents, document detail, chat with citation panel).
   - Phase 7: summaries & suggested questions, eval script, polish, README, DEMO_SCRIPT.
3. After each phase: run typecheck, lint and tests; fix failures before moving on; give me a short summary of what changed and anything I should verify by hand.
4. Don't silently cut scope. If something is too big for the time, tell me and propose the simplest honest version, and record it under "What I chose not to build".
5. Explain non-obvious code briefly in comments — I must be able to explain every part of this codebase in an interview.
