/** Types shared between the API responses and the web client. */

export interface PublicUser {
  id: string;
  email: string;
  createdAt: string;
}

export interface ApiErrorBody {
  error: { code: string; message: string; [k: string]: unknown };
}

export type VersionStatus = 'uploaded' | 'processing' | 'ready' | 'failed';

export interface VersionInfo {
  id: string;
  versionNo: number;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  status: VersionStatus;
  error: string | null;
  progress: number;
  pageCount: number | null;
  /** 1-based page numbers that had no extractable text (likely scanned images) and were not indexed. */
  scannedPages: number[];
  /** False once an old version's file and chunks were removed after a newer version replaced it. */
  hasFile: boolean;
  createdAt: string;
  processedAt: string | null;
}

export interface DocumentSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  /** The version answers come from (null until the first version finishes processing). */
  currentVersion: VersionInfo | null;
  /** Newest upload — may still be processing or failed while `currentVersion` keeps serving answers. */
  latestVersion: VersionInfo;
  versionCount: number;
}

export interface DocumentDetail extends DocumentSummary {
  versions: VersionInfo[];
  summary: string | null;
  suggestedQuestions: string[];
  /** pending: still being generated · ready · unavailable: generation failed (the document still works). */
  summaryStatus: 'pending' | 'ready' | 'unavailable';
}

export interface Citation {
  /** Number shown in the answer text, e.g. 1 for "[1]". */
  n: number;
  chunkId: string;
  documentId: string;
  versionId: string;
  documentTitle: string;
  versionNo: number;
  filename: string;
  pageStart: number;
  pageEnd: number;
  /** The exact chunk text the answer was grounded in; null once the source document was deleted. */
  snippet: string | null;
  deleted: boolean;
}

/** answered: cited answer · refused: nothing relevant found · unverified: model answered without citations · stopped/error */
export type AnswerOutcome = 'answered' | 'refused' | 'unverified' | 'stopped' | 'error';

export interface ChatMessageDto {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: Citation[];
  outcome: AnswerOutcome | null;
  createdAt: string;
}

export interface ChatSummary {
  id: string;
  title: string;
  documentIds: string[] | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChatDetail extends ChatSummary {
  messages: ChatMessageDto[];
}

/** Server-Sent Events emitted by POST /api/chats/:id/messages */
export type ChatStreamEvent =
  | { type: 'start'; userMessageId: string; standaloneQuestion?: string }
  | { type: 'token'; text: string }
  | { type: 'done'; message: ChatMessageDto }
  | { type: 'error'; message: string };
