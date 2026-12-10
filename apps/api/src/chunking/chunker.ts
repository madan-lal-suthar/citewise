import type { Block } from '../parsing/types.js';
import { countTokens } from './tokens.js';

/**
 * Structure-aware chunking.
 *
 * - Chunks aim for ~TARGET tokens and never exceed MAX (except a single huge table row, which is kept whole).
 * - A heading starts a new chunk (if the current one already has some substance), so chunks follow sections.
 * - Tables are kept whole when they fit in one chunk. A table too big for one chunk is split by rows and its
 *   header row is repeated at the top of each part, so every part is still readable on its own.
 * - When a chunk is cut mid-text, the next one starts with the last ~OVERLAP tokens of sentences so a fact
 *   spanning the cut is still retrievable.
 * - `context` = "Document: <title>\nSection: <heading>\n\n<content>". That's what gets embedded and indexed
 *   (so "the pricing section of the 2024 report" matches); `content` alone is what users see as the snippet.
 */
export interface ChunkDraft {
  content: string;
  context: string;
  heading: string | null;
  pageStart: number;
  pageEnd: number;
  tokenCount: number;
}

export interface ChunkOptions {
  target: number;
  max: number;
  overlap: number;
  /** A heading only forces a new chunk if the current one has at least this many tokens. */
  minBeforeHeadingBreak: number;
}

export const DEFAULT_CHUNK_OPTIONS: ChunkOptions = { target: 650, max: 800, overlap: 80, minBeforeHeadingBreak: 120 };

interface Part {
  text: string;
  pages: number[];
  tokens: number;
  overlap?: boolean;
}

export function splitSentences(text: string): string[] {
  return text.split(/(?<=[.!?;:])\s+(?=["'([]?[A-Z0-9•])/).filter((s) => s.trim().length > 0);
}

/** Splits text into pieces of at most `max` tokens, on sentence boundaries where possible. */
function splitLongText(text: string, target: number, max: number): string[] {
  if (countTokens(text) <= max) return [text];
  const pieces: string[] = [];
  let cur = '';
  const push = () => {
    if (cur.trim()) pieces.push(cur.trim());
    cur = '';
  };
  for (const sentence of splitSentences(text)) {
    if (countTokens(sentence) > max) {
      // A "sentence" longer than a chunk (e.g. no punctuation): fall back to word windows.
      push();
      const words = sentence.split(/\s+/);
      let w = '';
      for (const word of words) {
        if (countTokens(w + ' ' + word) > target) {
          pieces.push(w.trim());
          w = '';
        }
        w += ' ' + word;
      }
      if (w.trim()) pieces.push(w.trim());
      continue;
    }
    if (cur && countTokens(cur + ' ' + sentence) > target) push();
    cur += (cur ? ' ' : '') + sentence;
  }
  push();
  return pieces;
}

function tailForOverlap(text: string, overlapTokens: number): string {
  const sentences = splitSentences(text);
  let tail = '';
  for (let i = sentences.length - 1; i >= 0; i--) {
    const candidate = sentences[i] + (tail ? ' ' + tail : '');
    if (countTokens(candidate) > overlapTokens) break;
    tail = candidate;
  }
  return tail;
}

export function chunkBlocks(blocks: Block[], title: string, opts: ChunkOptions = DEFAULT_CHUNK_OPTIONS): ChunkDraft[] {
  const chunks: ChunkDraft[] = [];
  let parts: Part[] = [];
  let tokens = 0;
  let heading: string | null = null; // latest heading seen
  let chunkHeading: string | null = null; // heading the current chunk belongs to
  let extraHeadings: string[] = []; // further headings that start inside the current chunk

  const hasContent = () => parts.some((p) => !p.overlap);

  const flush = (withOverlap: boolean) => {
    if (hasContent()) {
      const content = parts.map((p) => p.text).join('\n\n');
      const pages = parts.flatMap((p) => p.pages);
      // Small sections share a chunk, so name every section it covers (helps retrieval of the later ones).
      const sections = [chunkHeading, ...extraHeadings].filter((h): h is string => !!h);
      const prefix = `Document: ${title}${sections.length ? `\nSection: ${sections.join(' / ')}` : ''}\n\n`;
      chunks.push({
        content,
        context: prefix + content,
        heading: chunkHeading,
        pageStart: Math.min(...pages),
        pageEnd: Math.max(...pages),
        tokenCount: countTokens(prefix + content),
      });
    }
    const last = parts.at(-1);
    parts = [];
    tokens = 0;
    chunkHeading = heading;
    extraHeadings = [];
    if (withOverlap && last && !last.text.includes('\n')) {
      // Only carry prose over (not table rows), and only whole sentences.
      const tail = tailForOverlap(last.text, opts.overlap);
      if (tail) add({ text: tail, pages: [last.pages.at(-1)!], tokens: countTokens(tail), overlap: true });
    }
  };

  const add = (part: Part) => {
    if (parts.length === 0) chunkHeading = heading;
    parts.push(part);
    tokens += part.tokens;
  };

  for (const block of blocks) {
    if (block.kind === 'heading') {
      if (tokens >= opts.minBeforeHeadingBreak) flush(false);
      heading = block.text;
      if (!hasContent()) chunkHeading = heading;
      else extraHeadings.push(block.text);
      add({ text: block.text, pages: [block.page], tokens: countTokens(block.text) });
      continue;
    }

    if (block.kind === 'paragraph') {
      for (const piece of splitLongText(block.text, opts.target, opts.max)) {
        const t = countTokens(piece);
        if (tokens > 0 && tokens + t > opts.target) flush(true);
        add({ text: piece, pages: [block.page], tokens: t });
      }
      continue;
    }

    // Table
    const tableText = block.rows.map((r) => r.text).join('\n');
    const tableTokens = countTokens(tableText);
    if (tokens + tableTokens <= opts.target) {
      add({ text: tableText, pages: block.rows.map((r) => r.page), tokens: tableTokens });
      continue;
    }
    flush(false);
    if (tableTokens <= opts.max) {
      add({ text: tableText, pages: block.rows.map((r) => r.page), tokens: tableTokens });
      continue;
    }
    // Too big for one chunk: split by rows, repeating the header row at the top of each part.
    const headerTokens = countTokens(block.header);
    let rows: typeof block.rows = [];
    let rowTokens = 0;
    const emitRows = (continued: boolean) => {
      if (rows.length === 0) return;
      const lines = continued ? [block.header, ...rows.map((r) => r.text)] : rows.map((r) => r.text);
      add({ text: lines.join('\n'), pages: rows.map((r) => r.page), tokens: rowTokens + (continued ? headerTokens : 0) });
      flush(false);
      rows = [];
      rowTokens = 0;
    };
    let first = true;
    for (const row of block.rows) {
      const t = countTokens(row.text);
      if (rows.length > 0 && rowTokens + t + headerTokens > opts.target) {
        emitRows(!first);
        first = false;
      }
      rows.push(row);
      rowTokens += t;
    }
    emitRows(!first);
  }
  flush(false);
  return chunks;
}
