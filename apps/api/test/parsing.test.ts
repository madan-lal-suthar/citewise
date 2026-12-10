import { describe, expect, it } from 'vitest';
import { groupLines, linesToBlocks } from '../src/parsing/layout.js';
import { parsePdf } from '../src/parsing/pdf.js';
import { parseText } from '../src/parsing/text.js';
import { htmlToBlocks } from '../src/parsing/docx.js';
import { parseDocument, MIME } from '../src/parsing/index.js';
import { makePdf } from './fixtures/make-pdf.js';

describe('PDF layout heuristics', () => {
  it('rebuilds table rows from x/y positions and joins cells with " | "', () => {
    const items = [
      { str: 'Plan', x: 50, y: 700, width: 25, height: 11 },
      { str: 'Price', x: 200, y: 700, width: 30, height: 11 },
      { str: 'Basic', x: 50, y: 684, width: 30, height: 11 },
      { str: '$10', x: 200, y: 684.5, width: 20, height: 11 }, // slightly off baseline: same line
      { str: 'Pro', x: 50, y: 668, width: 20, height: 11 },
      { str: '$25', x: 200, y: 668, width: 20, height: 11 },
    ];
    const blocks = linesToBlocks(groupLines(items), 3);
    expect(blocks).toEqual([
      {
        kind: 'table',
        header: 'Plan | Price',
        page: 3,
        rows: [
          { text: 'Plan | Price', page: 3 },
          { text: 'Basic | $10', page: 3 },
          { text: 'Pro | $25', page: 3 },
        ],
      },
    ]);
  });

  it('keeps small gaps as spaces, detects headings by font size, drops page numbers', () => {
    const items = [
      { str: 'Refund Policy', x: 50, y: 740, width: 120, height: 18 },
      { str: 'Customers may', x: 50, y: 700, width: 80, height: 11 },
      { str: 'request a refund.', x: 133, y: 700, width: 90, height: 11 },
      { str: '7', x: 300, y: 30, width: 6, height: 11 },
    ];
    const blocks = linesToBlocks(groupLines(items), 1);
    expect(blocks).toEqual([
      { kind: 'heading', text: 'Refund Policy', page: 1 },
      { kind: 'paragraph', text: 'Customers may request a refund.', page: 1 },
    ]);
  });
});

describe('parsePdf (real PDF)', () => {
  it('extracts headings, paragraphs and tables with page numbers, and flags scanned pages', async () => {
    const pdf = await makePdf([
      [{ heading: 'Pricing' }, { para: 'Our plans are billed monthly.' }, { table: [['Plan', 'Price', 'Seats'], ['Basic', '$10', '1'], ['Team', '$45', '5']] }],
      'blank',
      [{ heading: 'Support' }, { para: 'Support is available on weekdays from 9am to 5pm.' }],
    ]);
    const parsed = await parsePdf(pdf);
    expect(parsed.pageCount).toBe(3);
    expect(parsed.scannedPages).toEqual([2]);
    const table = parsed.blocks.find((b) => b.kind === 'table');
    expect(table).toMatchObject({ header: 'Plan | Price | Seats', page: 1 });
    expect(table && table.kind === 'table' && table.rows.map((r) => r.text)).toContain('Team | $45 | 5');
    expect(parsed.blocks).toContainEqual({ kind: 'heading', text: 'Support', page: 3 });
  });

  it('merges a table that continues onto the next page, dropping the repeated header', async () => {
    const pdf = await makePdf([
      [{ table: [['Item', 'Qty'], ['Apples', '3'], ['Pears', '4']] }],
      [{ table: [['Item', 'Qty'], ['Plums', '9'], ['Figs', '2']] }],
    ]);
    const { blocks } = await parsePdf(pdf);
    expect(blocks).toHaveLength(1);
    const t = blocks[0]!;
    expect(t.kind === 'table' && t.rows.map((r) => `${r.text}@${r.page}`)).toEqual([
      'Item | Qty@1', 'Apples | 3@1', 'Pears | 4@1', 'Plums | 9@2', 'Figs | 2@2',
    ]);
  });

  it('fails clearly when every page is a scanned image', async () => {
    const pdf = await makePdf(['blank', 'blank']);
    await expect(parseDocument(pdf, MIME.pdf)).rejects.toThrow(/2 pages appear to be scanned/);
  });

  it('rejects corrupted PDFs with a readable error', async () => {
    await expect(parseDocument(Buffer.from('%PDF-1.7 garbage'), MIME.pdf)).rejects.toThrow(/could not be read/);
  });
});

describe('text, markdown and docx', () => {
  it('parses markdown headings, paragraphs and pipe tables', () => {
    const md = '# Title\n\nFirst para\ncontinues.\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n## Next\nMore.';
    expect(parseText(md, true).blocks).toEqual([
      { kind: 'heading', text: 'Title', page: 1 },
      { kind: 'paragraph', text: 'First para continues.', page: 1 },
      { kind: 'table', header: 'A | B', rows: [{ text: 'A | B', page: 1 }, { text: '1 | 2', page: 1 }], page: 1 },
      { kind: 'heading', text: 'Next', page: 1 },
      { kind: 'paragraph', text: 'More.', page: 1 },
    ]);
  });

  it('treats # in plain text as text', () => {
    expect(parseText('# not a heading', false).blocks).toEqual([{ kind: 'paragraph', text: '# not a heading', page: 1 }]);
  });

  it('turns mammoth HTML into blocks including tables', () => {
    const html = '<h1>Policy</h1><p>Intro &amp; scope.</p><table><tr><td><p>Tier</p></td><td><p>Days</p></td></tr><tr><td><p>Gold</p></td><td><p>30</p></td></tr></table>';
    expect(htmlToBlocks(html)).toEqual([
      { kind: 'heading', text: 'Policy', page: 1 },
      { kind: 'paragraph', text: 'Intro & scope.', page: 1 },
      { kind: 'table', header: 'Tier | Days', rows: [{ text: 'Tier | Days', page: 1 }, { text: 'Gold | 30', page: 1 }], page: 1 },
    ]);
  });
});
