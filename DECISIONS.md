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
