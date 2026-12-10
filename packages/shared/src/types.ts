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
}
