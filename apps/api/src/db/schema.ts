import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';

/**
 * Data model
 *
 *   users ─┬─ sessions
 *          ├─ documents ── document_versions ── chunks (embedding + tsvector)
 *          ├─ jobs
 *          └─ chats ── messages (citations jsonb)
 *
 * Every user-owned table carries `user_id` (denormalised on versions/chunks/messages) so each query can
 * filter by owner directly, and every FK cascades so deleting a user or document removes everything below it.
 */

const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });
const citext = customType<{ data: string }>({ dataType: () => 'citext' });

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: citext('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: createdAt(),
});

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    // SHA-256 of the cookie token: a DB leak doesn't hand out live sessions.
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const documents = pgTable(
  'documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    // Points at the version that answers come from. Only switched once a new version is fully processed.
    // ON DELETE SET NULL + no cascade loop: versions cascade from documents, not the other way round.
    currentVersionId: uuid('current_version_id').references((): AnyPgColumn => documentVersions.id, {
      onDelete: 'set null',
    }),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('documents_user_idx').on(t.userId)],
);

export const versionStatus = pgEnum('version_status', ['uploaded', 'processing', 'ready', 'failed']);

export const documentVersions = pgTable(
  'document_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    documentId: uuid('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    versionNo: integer('version_no').notNull(),
    originalFilename: text('original_filename').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    // Random UUID file name on disk — never the user's filename. NULL once the file has been deleted
    // (old versions keep their metadata for history, but not their file or chunks).
    storageKey: text('storage_key'),
    status: versionStatus('status').notNull().default('uploaded'),
    error: text('error'),
    progress: integer('progress').notNull().default(0), // 0..100
    pageCount: integer('page_count'),
    scannedPages: integer('scanned_pages').array(),
    summary: text('summary'),
    suggestedQuestions: jsonb('suggested_questions').$type<string[]>(),
    createdAt: createdAt(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (t) => [
    index('versions_user_idx').on(t.userId),
    uniqueIndex('versions_doc_no_idx').on(t.documentId, t.versionNo),
  ],
);

export const chunks = pgTable(
  'chunks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    versionId: uuid('version_id').notNull().references(() => documentVersions.id, { onDelete: 'cascade' }),
    documentId: uuid('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    ord: integer('ord').notNull(),
    pageStart: integer('page_start').notNull(),
    pageEnd: integer('page_end').notNull(),
    heading: text('heading'),
    // `content` is the text shown as the citation snippet; `context` (title + heading prefix + content) is
    // what gets embedded and keyword-indexed, so a chunk is findable by its document/section names too.
    content: text('content').notNull(),
    context: text('context').notNull(),
    tokenCount: integer('token_count').notNull(),
    embedding: vector('embedding', { dimensions: 1536 }).notNull(),
    tsv: tsvector('tsv')
      .notNull()
      .generatedAlwaysAs(sql`to_tsvector('english', context)`),
  },
  (t) => [
    index('chunks_user_idx').on(t.userId),
    index('chunks_version_idx').on(t.versionId),
    index('chunks_embedding_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
    index('chunks_tsv_idx').using('gin', t.tsv),
  ],
);

export const jobType = pgEnum('job_type', ['process_version', 'summarize_version', 'delete_files']);
export const jobStatus = pgEnum('job_status', ['queued', 'running', 'done', 'failed']);

export const jobs = pgTable(
  'jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Nullable: file-cleanup jobs must survive the user being deleted.
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    // Jobs for a document disappear with it (no orphaned "process this" work after a delete).
    documentId: uuid('document_id').references(() => documents.id, { onDelete: 'cascade' }),
    type: jobType('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    status: jobStatus('status').notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    runAfter: timestamp('run_after', { withTimezone: true }).notNull().defaultNow(),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdAt: createdAt(),
  },
  (t) => [index('jobs_pickup_idx').on(t.status, t.runAfter)],
);

export const chats = pgTable(
  'chats',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    // NULL = search all of the user's documents; otherwise only these document IDs.
    documentIds: uuid('document_ids').array(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('chats_user_idx').on(t.userId)],
);

export interface StoredCitation {
  n: number;
  chunkId: string;
  documentId: string;
  versionId: string;
  documentTitle: string;
  versionNo: number;
  filename: string;
  pageStart: number;
  pageEnd: number;
  /** null once the source document was deleted. */
  snippet: string | null;
  deleted: boolean;
}

export const messageRole = pgEnum('message_role', ['user', 'assistant']);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    chatId: uuid('chat_id').notNull().references(() => chats.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    role: messageRole('role').notNull(),
    content: text('content').notNull(),
    citations: jsonb('citations').$type<StoredCitation[]>().notNull().default([]),
    // 'answered' | 'refused' | 'error' — lets the UI style refusals and lets the eval check them.
    outcome: text('outcome'),
    createdAt: createdAt(),
  },
  (t) => [index('messages_chat_idx').on(t.chatId, t.createdAt), index('messages_user_idx').on(t.userId)],
);
