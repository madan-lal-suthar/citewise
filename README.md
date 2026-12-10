# Citewise

Chat with your own documents and see exactly where every answer came from.

Sign up, upload PDFs (including long ones full of tables), Word files, text or Markdown, and ask questions in plain language. Every answer cites the document, version, page and exact passage it came from. If the answer isn't in your documents, Citewise says so instead of guessing.

RAG built from scratch: TypeScript, Next.js + Tailwind, Express, Postgres + pgvector. No RAG framework. Chunking, retrieval, prompting and citation checks are all in this repo.

- [How to run](#how-to-run)
- [How it works](#how-it-works)
- [Decisions and trade-offs](#decisions-and-trade-offs)
- [What I chose not to build, and why](#what-i-chose-not-to-build-and-why)
- [Biggest risks in this product](#biggest-risks-in-this-product)
- [Testing](#testing)
- [AI setup](#ai-setup)

---

## How to run

Requirements: Docker with Compose v2.24+ and an OpenAI API key.

```bash
cp .env.example .env        # then set OPENAI_API_KEY=sk-...
docker compose up --build
```

Open **http://localhost:3000**, create an account and upload a document. Postgres runs on `localhost:55432` (only needed for tests and local development).

| Variable | Default | Purpose |
|---|---|---|
| `OPENAI_API_KEY` | required | Chat and embeddings |
| `LLM_PROVIDER` | `openai` | `fake` = offline, deterministic stand-in used by the tests (not a real model) |
| `CHAT_MODEL` / `EMBEDDING_MODEL` | `gpt-4.1-mini` / `text-embedding-3-small` | The embedding model must output 1536 dimensions |
| `RETRIEVAL_TOP_K` | `8` | Chunks given to the model |
| `RETRIEVAL_MIN_SIMILARITY` | `0.3` | Below this (and with no exact keyword match) the app refuses without calling the LLM |
| `MAX_UPLOAD_MB` | `25` | Upload size limit |
| `COOKIE_SECURE` | `false` | Set `true` behind HTTPS |

To try it, the [`samples/`](samples/) folder has a table-heavy PDF, a handbook in two versions, and a document with a planted prompt injection.

**Local development** (hot reload): `corepack enable && pnpm install`, `docker compose up -d db`, put `DATABASE_URL=postgres://citewise:citewise@localhost:55432/citewise` in `.env`, then `pnpm dev`.

---

## How it works

```mermaid
flowchart LR
    B[Browser] -->|"/api/* (same origin)"| W["web: Next.js 15<br/>App Router + Tailwind"]
    W -->|rewrite proxy, SSE passthrough| A["api: Express 5"]
    subgraph api process
      A --> R[routes] --> S[services] --> D["DAL<br/>(every query takes userId)"]
      Q["job worker<br/>(SKIP LOCKED)"] --> S
    end
    D --> P[("Postgres 16 + pgvector<br/>users · sessions · documents → versions → chunks<br/>jobs · chats · messages")]
    Q --> P
    S --> F[("uploads volume<br/>files named by UUID")]
    S --> L["LLM provider interface<br/>OpenAI · fake"]
```

**Data model:** `documents` (logical document, `current_version_id`) → `document_versions` (file, hash, status, progress, pages, scanned pages, summary) → `chunks` (text, page range, embedding `vector(1536)` with an HNSW index, generated `tsvector` with a GIN index). Every user-owned table carries `user_id`, and every foreign key cascades.

### Upload pipeline

```mermaid
flowchart TD
    U[POST /api/documents] --> T{"type by content<br/>(magic bytes / UTF-8 check)"}
    T -->|not PDF/DOCX/TXT/MD| X[415]
    T --> H[sha256]
    H --> N{same name as an<br/>existing document?}
    N -->|yes, no answer yet| C["409 → UI asks:<br/>new version or separate?"]
    N --> I{identical to current<br/>or in-flight version?}
    I -->|yes| SK["409 'identical, skipped'"]
    I --> ST["store file as &lt;uuid&gt;;<br/>version row 'uploaded' + job (1 tx)"]
    ST --> WK[worker: status 'processing']
    WK --> PA["parse page by page<br/>PDF: rebuild lines/table rows from x/y positions<br/>flag pages without text as scanned"]
    PA --> CH["structure-aware chunks ~650 tokens<br/>tables kept whole or split with header repeated<br/>prefix: Document + Section"]
    CH --> EM["embed in batches of 64<br/>(progress % shown in UI)"]
    EM --> SW["1 transaction: insert chunks, mark ready,<br/>switch current_version_id, delete old chunks,<br/>queue old file deletion"]
    SW --> SU[job: summary + suggested questions]
```

### Question pipeline

```mermaid
flowchart TD
    Q["POST /api/chats/:id/messages"] --> RW{earlier questions<br/>in this chat?}
    RW -->|yes| RQ[rewrite follow-up into a standalone question<br/>using earlier QUESTIONS only]
    RW --> E
    RQ --> E[embed question]
    E --> V["vector top-40<br/>JOIN documents ON current_version_id<br/>WHERE user_id = me (+ chat scope)"]
    E --> K["full-text top-40<br/>same joins and filters"]
    V --> RRF[Reciprocal Rank Fusion → top-k]
    K --> RRF
    RRF --> G{"best similarity ≥ threshold<br/>or exact keyword match?"}
    G -->|no| REF["'I couldn't find this in your documents.'<br/>LLM is never called"]
    G -->|yes| P["prompt: rules in system message;<br/>chunks in delimited, neutralised &lt;source id=n&gt; blocks"]
    P --> LLM[stream from LLM]
    LLM --> CF["citation filter (in-stream):<br/>drop [n] not in retrieved set, renumber"]
    CF -->|SSE tokens| UI[browser]
    CF --> SV["save message + cited chunks<br/>(no citation at all → 'unverified' warning)"]
```

---

## Decisions and trade-offs

Each decision, with the alternatives considered, is logged in [DECISIONS.md](DECISIONS.md). The ones that matter most:

1. **Refuse rather than guess, decided in code.** A relevance gate runs before the LLM. If retrieval finds nothing above the threshold, the user gets a fixed refusal and no model call is made. The prompt also requires the model to answer only from sources, cite everything, and say which part of a question isn't covered. *Trade-off:* some answerable but oddly phrased questions get refused. I'd rather the user rephrase than act on a fabricated answer.
2. **Citations are validated on the server, while streaming.** The model's `[n]` markers go through a filter that removes any number not matching a chunk we actually retrieved, then renumbers the rest. A made-up citation never reaches the screen or the database. An answer with no valid citation is shown with a warning (`unverified`). The citation panel shows the stored chunk text, so the user reads exactly what the model saw.
3. **One Postgres for everything** (relations, vectors, full-text search, job queue). Privacy and "current version only" are SQL joins in the *same query* as the vector search, not filters applied afterwards in a separate vector store. Fewer moving parts. *Trade-off:* the vector store won't scale to billions of chunks; it's fine for per-user corpora.
4. **Hybrid retrieval with RRF.** Embeddings handle paraphrase. Full-text search handles exact numbers, codes and names, which come up a lot in table questions. RRF merges the two by rank, so no score calibration is needed.
5. **Table-aware PDF parsing without ML.** Rows are rebuilt from text positions (`cell | cell | cell`), tables spanning a page break are merged, and big tables are split by rows with the header repeated in each chunk. Each chunk embeds its document title and section headings. *Trade-off:* a geometric heuristic, so it struggles with multi-column layouts and tables without clear column gaps (see risks).
6. **Version swap in one locked transaction.** The new version becomes searchable and the old one stops being searchable in the same commit. No gap, no overlap, and if processing a new version fails, the old one keeps serving. If versions finish out of order, an older one can never overwrite a newer one.
7. **Hard delete, not soft delete.** FK cascades remove versions, chunks, embeddings and queued jobs in one transaction. Files are removed after commit, with a retry job as a safety net. Snippets in past messages that cited the document are replaced by "source deleted".
8. **A user-scoped data-access layer, enforced by lint.** Every query that touches user data lives in `apps/api/src/dal`, takes `userId` first, and filters on it in SQL. An ESLint rule blocks routes from importing the DB client. Other users' IDs return 404, the same as nonexistent ones. *Alternative not taken:* Postgres row-level security (stronger, but riskier to get right with a pooled connection under deadline).
9. **Opaque DB sessions instead of JWT** (httpOnly + SameSite=Lax cookie; only the token hash is stored), so logout and account deletion take effect immediately. argon2id for passwords.
10. **Same-origin API through a Next.js rewrite.** First-party cookies and no CORS. Compression is off and the proxy timeout raised, so SSE streams through; this was checked with timed events.

---

## What I chose not to build, and why

| Not built | Why / what instead |
|---|---|
| **OCR for scanned PDFs** | A real OCR pipeline (Tesseract or a vision model) doubles the processing surface and has its own accuracy problems. Pages without extractable text are detected, listed, and shown to the user as "N pages appear to be scanned images and were not indexed". If *every* page is scanned, the upload fails with that reason instead of silently producing an empty document. |
| **Re-ranking model** (cross-encoder or LLM re-rank) | More latency and cost per question. Hybrid search + RRF + the relevance gate scored well on the sample eval. It's the first thing I'd add if eval scores drop on real users' documents. |
| **Email verification, password reset, OAuth** | Standard and well understood, but none of it addresses the six user complaints in the brief. Sessions, rate limits and password-confirmed account deletion are in. |
| **Other LLM providers** | A `LlmProvider` interface exists (`embed`, `chatStream`, `chatComplete`). OpenAI is implemented, plus a fake for tests. Anthropic doesn't offer embeddings, so adding it means pairing it with another embedding provider. |
| **Deleting individual old versions; restoring old versions** | Old versions keep their metadata for history, but their chunks and files are deleted when they're replaced, so "answers never come from the old version" holds by construction. |
| **Sharing documents between users / teams** | Privacy is the core promise. Sharing would change the access model everywhere and needs its own design. |
| **Per-user storage quotas, virus scanning** | Upload size and rate limits plus content-type sniffing cover the basics. Quotas and AV scanning are needed before a public launch. |
| **Removing answer *text* that drew on a deleted document** | Deleting a document removes its snippets from past chats, but the answer text written earlier is kept, because it's the user's own conversation history. See risks. |

---

## Biggest risks in this product

1. **A confident wrong answer that has a valid citation.** The model can cite a real chunk and still misread it (wrong table row, wrong column, an exception missed in the next paragraph). The citation panel makes this checkable, but users may not check. *Next steps:* an automatic entailment check per sentence, highlighting the exact cited span, and tracking `unverified` and refusal rates.
2. **Table and layout extraction on unseen PDFs.** The geometric table heuristic was tested on typical report tables. Multi-column pages, rotated tables, merged cells and tables with no gaps between columns will produce scrambled rows, and the answer is only as good as the extraction. *Mitigation now:* page-level citations let users verify. *Next step:* a layout model for hard pages, and a "view extracted text" debug view.
3. **The refusal threshold is a single global number.** A threshold calibrated on a few documents can over-refuse on terse documents and under-refuse on large ones. It's configurable and covered by the eval script, but needs monitoring on real traffic (refusal rate, user re-asks).
4. **Prompt injection can't be fully prevented.** Document text is delimited, can't break out of its block, and the model is told to treat it as data. A clever injection could still skew an answer *about that document*. It can't reach other users' data (retrieval is scoped in SQL before the model sees anything) and there are no tools or actions to hijack.
5. **"Delete means gone" has edges.** Database rows, embeddings and files are deleted, and cited snippets are scrubbed. But (a) earlier answer *text* in chat history may paraphrase the deleted document, (b) Postgres keeps dead tuples until vacuum and the WAL until rotation, (c) backups (none configured here) would keep data, and (d) the LLM provider's own retention policy applies to text sent to it.
6. **Cost and abuse.** Every question is an LLM call. Chat and upload are rate-limited per user and the relevance gate skips the model for off-topic questions, but there's no per-account spend cap yet.
7. **Single-process worker.** Long documents are processed by an in-process worker (2 concurrent jobs). It's durable across restarts, but a burst of large uploads queues up. It scales by running more API replicas (`SKIP LOCKED`), or by moving the worker to its own container (`WORKER_ENABLED`).

---

## Testing

```bash
docker compose up -d db          # tests use a separate citewise_test database
pnpm test                        # Vitest + Supertest, ~50 tests, offline (LLM_PROVIDER=fake)
pnpm typecheck && pnpm lint
pnpm eval                        # end-to-end eval against the running app with a real model
```

The automated tests run the real HTTP API against real Postgres. Only the LLM is faked: a deterministic bag-of-words embedder and a "model" that quotes and cites the best source, which tests can override to misbehave.

| Area | What's proven |
|---|---|
| **Privacy** ([isolation.test.ts](apps/api/test/isolation.test.ts), [dal-isolation.test.ts](apps/api/test/dal-isolation.test.ts)) | User B cannot list, read, download, upload a version to, scope a chat to, retrieve from, cite, or delete user A's documents or chats. Every attempt returns 404, and A's content never appears in B's answers. |
| **Grounding** ([chat.test.ts](apps/api/test/chat.test.ts), [citations.test.ts](apps/api/test/citations.test.ts)) | Citations map to the exact chunk, document, version and page. Invented citations are stripped (even mid-stream). No LLM call happens when nothing relevant is found. Uncited answers are flagged. |
| **Versions** ([versioning.test.ts](apps/api/test/versioning.test.ts)) | The old version serves until the new one is ready, then is never retrieved again. A failed new version keeps the old one. Out-of-order processing can't roll back. Identical files are skipped. |
| **Deletion** ([deletion.test.ts](apps/api/test/deletion.test.ts)) | Versions, chunks, embeddings, queued jobs and files are all gone. Old citations show "source deleted". Later questions can't surface the content. Account deletion leaves zero rows across all tables. |
| **Injection** | Planted instructions only ever reach the model as delimited, neutralised data, and can't close their `<source>` block. |
| **Parsing** ([parsing.test.ts](apps/api/test/parsing.test.ts), [chunker.test.ts](apps/api/test/chunker.test.ts)) | Real generated PDFs: table rows rebuilt from positions, tables merged across a page break, scanned pages detected. Tables aren't split when they fit; when they must be split, the header is repeated. |

**Eval** ([scripts/eval.ts](scripts/eval.ts)): a black-box run against the live app over HTTP using [`samples/`](samples/). It checks expected facts plus the cited document and page (including a row on the far side of a page break), questions that must be refused, a partially answerable question, two injection attempts, scanned-page detection, the v1 → v2 swap, and deletion. It prints a pass/fail table and exits non-zero on failure. The offline fake provider isn't a language model, so the eval is meant to run with a real `OPENAI_API_KEY`.

---

## AI setup

Built with **Claude Code**.

- [CLAUDE.md](CLAUDE.md): project context and the non-negotiable rules the assistant had to follow (user scoping in one DAL, never log content, validated citations, refuse rather than guess, document text is data, current version only, hard delete, no RAG frameworks).
- [docs/prompts/01-master-prompt.md](docs/prompts/01-master-prompt.md): the master prompt that drove the build (requirements, phases, and how to work).
- [docs/reference/](docs/reference/): the original brief ([PDF](docs/reference/ViralLens_Take-Home_Brief.pdf) and [text](docs/reference/BRIEF.md)), so the assistant and reviewers work from the same source.
- [DECISIONS.md](DECISIONS.md): decision log kept during the build.
- [docs/AI_LOG.md](docs/AI_LOG.md): **where the AI was wrong and how it was caught.**
- The runtime prompts are in code, versioned and reviewed like code: the answer system prompt in [prompt.ts](apps/api/src/services/prompt.ts) and the summary prompt in [summary.ts](apps/api/src/services/summary.ts).
