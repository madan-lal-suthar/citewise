import type { Block } from './types.js';

/**
 * Rebuilds reading order, headings and table rows for one PDF page from positioned text items.
 *
 * PDFs don't contain "lines" or "tables" — just text fragments at (x, y) coordinates. So:
 *  1. Group fragments into lines by y-coordinate (within a tolerance).
 *  2. Within a line, sort by x. A large horizontal gap means a new table cell; a small one is a space.
 *  3. Runs of consecutive lines with 2+ cells are a table: each line becomes a row "cell | cell | cell".
 *  4. Other lines become headings (noticeably larger font than the page's body text) or paragraphs
 *     (consecutive lines merged until a vertical gap or font change).
 * This is a heuristic: it handles typical ruled/unruled tables in reports well; multi-column page layouts
 * and tables without clear column gaps are known weak spots (see README).
 */
export interface TextItem {
  str: string;
  x: number;
  y: number; // PDF space: origin bottom-left, y grows upward
  width: number;
  height: number; // ~ font size
}

export interface Line {
  cells: string[];
  y: number;
  fontSize: number;
}

const median = (xs: number[]) => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

export function groupLines(items: TextItem[]): Line[] {
  const real = items.filter((i) => i.str.trim().length > 0);
  if (real.length === 0) return [];
  const typical = median(real.map((i) => i.height)) || 10;
  const yTolerance = Math.max(2, typical * 0.5);

  // Top of page first; items on (almost) the same baseline belong to one line.
  const sorted = [...real].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: TextItem[][] = [];
  for (const item of sorted) {
    const row = rows.at(-1);
    if (row && Math.abs(row[0]!.y - item.y) <= yTolerance) row.push(item);
    else rows.push([item]);
  }

  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    const fontSize = median(row.map((i) => i.height)) || typical;
    const cells: string[] = [];
    let current = '';
    let prevEnd: number | undefined;
    for (const item of row) {
      const gap = prevEnd === undefined ? 0 : item.x - prevEnd;
      if (prevEnd !== undefined && gap > fontSize * 1.2) {
        // Wide gap → column boundary.
        cells.push(current.trim());
        current = item.str;
      } else if (prevEnd !== undefined && gap > fontSize * 0.1 && !current.endsWith(' ') && !item.str.startsWith(' ')) {
        current += ' ' + item.str;
      } else {
        current += item.str;
      }
      prevEnd = item.x + item.width;
    }
    cells.push(current.trim());
    return { cells: cells.filter((c) => c.length > 0).map((c) => c.replace(/\s+/g, ' ')), y: row[0]!.y, fontSize };
  });
}

const isPageNumber = (line: Line) => line.cells.length === 1 && /^(page\s*)?\d{1,4}(\s*(of|\/)\s*\d{1,4})?$/i.test(line.cells[0]!);

/** Font size covering the most characters on the page = body text size (a plain median over lines would
 *  let a page with one heading and one paragraph line call the heading "body"). */
function bodyFontSize(lines: Line[]): number {
  const weight = new Map<number, number>();
  for (const l of lines) {
    const size = Math.round(l.fontSize * 2) / 2;
    weight.set(size, (weight.get(size) ?? 0) + l.cells.join('').length);
  }
  let best = 10;
  let bestW = -1;
  for (const [size, w] of weight) if (w > bestW) [best, bestW] = [size, w];
  return best;
}

export function linesToBlocks(lines: Line[], page: number): Block[] {
  const content = lines.filter((l) => !isPageNumber(l));
  const bodySize = bodyFontSize(content);
  const blocks: Block[] = [];

  let i = 0;
  while (i < content.length) {
    const line = content[i]!;

    // Table: 2+ consecutive multi-cell lines.
    if (line.cells.length >= 2) {
      let j = i;
      while (j < content.length && content[j]!.cells.length >= 2) j++;
      if (j - i >= 2) {
        const rows = content.slice(i, j).map((l) => ({ text: l.cells.join(' | '), page }));
        blocks.push({ kind: 'table', header: rows[0]!.text, rows, page });
        i = j;
        continue;
      }
    }

    const text = line.cells.join(' ');
    const isHeading = line.fontSize >= bodySize * 1.2 && text.length <= 120 && /[A-Za-z]/.test(text);
    if (isHeading) {
      // Multi-line headings: merge following lines with the same (large) font size.
      let heading = text;
      let j = i + 1;
      while (j < content.length && Math.abs(content[j]!.fontSize - line.fontSize) < 0.5 && content[j]!.cells.length === 1 && heading.length < 120) {
        heading += ' ' + content[j]!.cells.join(' ');
        j++;
      }
      blocks.push({ kind: 'heading', text: heading, page });
      i = j;
      continue;
    }

    // Paragraph: merge lines until a larger-than-usual vertical gap, a font change, or a table/heading.
    let para = text;
    let prev = line;
    let j = i + 1;
    while (j < content.length) {
      const next = content[j]!;
      const gap = prev.y - next.y;
      const sameFont = Math.abs(next.fontSize - prev.fontSize) < 0.5;
      if (next.cells.length >= 2 || !sameFont || gap > prev.fontSize * 1.9) break;
      const nextText = next.cells.join(' ');
      // Re-join words hyphenated across a line break: "docu-" + "ment" → "document".
      para = /[a-z]-$/.test(para) && /^[a-z]/.test(nextText) ? para.slice(0, -1) + nextText : `${para} ${nextText}`;
      prev = next;
      j++;
    }
    blocks.push({ kind: 'paragraph', text: para, page });
    i = j;
  }
  return blocks;
}
