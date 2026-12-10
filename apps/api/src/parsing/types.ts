/**
 * Every parser (PDF, DOCX, TXT, MD) produces the same structure: an ordered list of blocks, each tagged
 * with the 1-based page it came from. The chunker only ever sees blocks, never file formats.
 */
export type Block =
  | { kind: 'heading'; text: string; page: number }
  | { kind: 'paragraph'; text: string; page: number }
  | {
      kind: 'table';
      /** First row, repeated at the top of every chunk if the table has to be split. */
      header: string;
      rows: { text: string; page: number }[];
      page: number;
    };

export interface ParsedDocument {
  blocks: Block[];
  /** Number of pages for PDFs; null for formats without pages (DOCX/TXT/MD are reported as page 1). */
  pageCount: number | null;
  /** 1-based pages with no extractable text — likely scanned images. Not indexed (no OCR). */
  scannedPages: number[];
}

/** An error whose message is safe and useful to show the user (no document content in it). */
export class ParseError extends Error {}
