import type { Block, ParsedDocument } from './types.js';

/**
 * Plain text and Markdown. Markdown headings (#) become headings and pipe tables become table blocks
 * (the |---| separator row is dropped). Paragraphs are separated by blank lines. Reported as page 1.
 */
export function parseText(text: string, markdown: boolean): ParsedDocument {
  const blocks: Block[] = [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let para: string[] = [];
  const flush = () => {
    const t = para.join(' ').replace(/\s+/g, ' ').trim();
    if (t) blocks.push({ kind: 'paragraph', text: t, page: 1 });
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const heading = markdown ? /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line) : null;
    if (heading) {
      flush();
      blocks.push({ kind: 'heading', text: heading[2]!, page: 1 });
      continue;
    }
    if (markdown && /^\s*\|.*\|\s*$/.test(line)) {
      flush();
      const rows: string[] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]!)) {
        const cells = lines[i]!.trim().slice(1, -1).split('|').map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells.join(' | '));
        i++;
      }
      i--;
      if (rows.length) blocks.push({ kind: 'table', header: rows[0]!, rows: rows.map((r) => ({ text: r, page: 1 })), page: 1 });
      continue;
    }
    if (line.trim() === '') flush();
    else para.push(markdown ? line.replace(/^\s*([-*+]|\d+\.)\s+/, '• ') : line);
  }
  flush();
  return { blocks, pageCount: null, scannedPages: [] };
}
