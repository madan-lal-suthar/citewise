import { getDocumentProxy } from 'unpdf';
import { groupLines, linesToBlocks, type TextItem } from './layout.js';
import { ParseError, type Block, type ParsedDocument } from './types.js';

/** A page with fewer than this many non-whitespace characters is treated as having no text layer (scanned). */
const MIN_CHARS_PER_PAGE = 20;

export async function parsePdf(buffer: Buffer): Promise<ParsedDocument> {
  let pdf;
  try {
    pdf = await getDocumentProxy(new Uint8Array(buffer));
  } catch (err) {
    if ((err as { name?: string })?.name === 'PasswordException') {
      throw new ParseError('This PDF is password-protected. Remove the password and upload it again.');
    }
    throw new ParseError('This PDF could not be read. It may be corrupted.');
  }

  const blocks: Block[] = [];
  const scannedPages: number[] = [];
  try {
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const items: TextItem[] = [];
      for (const it of content.items) {
        if (!('str' in it)) continue; // marked-content entries carry no text
        const [a, b, c, d, e, f] = it.transform as number[];
        items.push({
          str: it.str,
          x: e!,
          y: f!,
          width: it.width,
          // Font size from the text matrix (handles scaled text); fall back to the item's height.
          height: Math.hypot(c!, d!) || Math.hypot(a!, b!) || it.height,
        });
      }
      const chars = items.reduce((n, i) => n + i.str.replace(/\s/g, '').length, 0);
      // Flag near-empty pages as likely scans, but still index whatever text they do have —
      // a sparse page (e.g. the tail of a table) must not lose its content.
      if (chars < MIN_CHARS_PER_PAGE) scannedPages.push(p);
      if (chars > 0) blocks.push(...linesToBlocks(groupLines(items), p));
      page.cleanup();
    }
  } finally {
    await pdf.loadingTask.destroy(); // frees the parser's memory and worker
  }

  return { blocks: mergeTablesAcrossPages(blocks), pageCount: pdf.numPages, scannedPages };
}

/**
 * A table that runs over a page break arrives as two table blocks. If the next page starts with a table of
 * the same column count, treat it as a continuation (dropping a repeated header row if the PDF has one).
 */
export function mergeTablesAcrossPages(blocks: Block[]): Block[] {
  const out: Block[] = [];
  const cols = (row: string) => row.split(' | ').length;
  for (const block of blocks) {
    const prev = out.at(-1);
    if (
      prev?.kind === 'table' &&
      block.kind === 'table' &&
      block.page === prev.rows.at(-1)!.page + 1 &&
      cols(block.header) === cols(prev.header)
    ) {
      const rows = block.rows[0]!.text === prev.header ? block.rows.slice(1) : block.rows;
      prev.rows.push(...rows);
      continue;
    }
    out.push(block);
  }
  return out;
}
