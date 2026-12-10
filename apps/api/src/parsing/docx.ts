import mammoth from 'mammoth';
import { ParseError, type Block, type ParsedDocument } from './types.js';

/**
 * DOCX → mammoth's semantic HTML → blocks. mammoth emits a small, predictable set of tags
 * (h1–h6, p, li, table/tr/td), so a scan over those tags is enough; no HTML parser dependency needed.
 * Word files have no fixed pages, so every block is reported as page 1.
 */
const decode = (s: string) =>
  s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

export function htmlToBlocks(html: string): Block[] {
  const blocks: Block[] = [];
  const re = /<table[^>]*>([\s\S]*?)<\/table>|<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>|<(?:p|li)[^>]*>([\s\S]*?)<\/(?:p|li)>/g;
  for (const m of html.matchAll(re)) {
    if (m[1] !== undefined) {
      const rows = [...m[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)]
        .map((r) => [...r[1]!.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => decode(c[1]!)))
        .filter((cells) => cells.some((c) => c.length > 0))
        .map((cells) => ({ text: cells.join(' | '), page: 1 }));
      if (rows.length > 0) blocks.push({ kind: 'table', header: rows[0]!.text, rows, page: 1 });
    } else if (m[2] !== undefined) {
      const text = decode(m[2]);
      if (text) blocks.push({ kind: 'heading', text, page: 1 });
    } else if (m[3] !== undefined) {
      const text = decode(m[3]);
      if (text) blocks.push({ kind: 'paragraph', text, page: 1 });
    }
  }
  return blocks;
}

export async function parseDocx(buffer: Buffer): Promise<ParsedDocument> {
  let html: string;
  try {
    ({ value: html } = await mammoth.convertToHtml({ buffer }));
  } catch {
    throw new ParseError('This Word document could not be read. It may be corrupted.');
  }
  return { blocks: htmlToBlocks(html), pageCount: null, scannedPages: [] };
}
