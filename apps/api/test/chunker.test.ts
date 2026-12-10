import { describe, expect, it } from 'vitest';
import { chunkBlocks } from '../src/chunking/chunker.js';
import { countTokens } from '../src/chunking/tokens.js';
import type { Block } from '../src/parsing/types.js';

const sentence = (i: number) => `Sentence number ${i} explains an important policy detail in plain words.`;
const para = (from: number, n: number, page = 1): Block => ({
  kind: 'paragraph',
  text: Array.from({ length: n }, (_, k) => sentence(from + k)).join(' '),
  page,
});

describe('chunkBlocks', () => {
  it('prefixes context with document title and section heading, keeps content clean', () => {
    const [c] = chunkBlocks([{ kind: 'heading', text: 'Refunds', page: 2 }, para(0, 2, 2)], 'Handbook');
    expect(c!.heading).toBe('Refunds');
    expect(c!.context.startsWith('Document: Handbook\nSection: Refunds\n\n')).toBe(true);
    expect(c!.content.startsWith('Refunds')).toBe(true);
    expect(c!.pageStart).toBe(2);
  });

  it('keeps chunks within the size limit and overlaps consecutive prose chunks', () => {
    const chunks = chunkBlocks([para(0, 200)], 'Doc');
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) expect(countTokens(c.content)).toBeLessThanOrEqual(800);
    // The start of each chunk repeats the end of the previous one.
    const firstOfNext = chunks[1]!.content.split(/(?<=\.)\s/)[0]!;
    expect(chunks[0]!.content).toContain(firstOfNext);
    expect(chunks[0]!.content.endsWith(chunks[1]!.content.slice(0, 40))).toBe(false); // not a full duplicate
  });

  it('starts a new chunk at a heading once the current chunk has substance', () => {
    const chunks = chunkBlocks(
      [{ kind: 'heading', text: 'A', page: 1 }, para(0, 15), { kind: 'heading', text: 'B', page: 2 }, para(100, 3, 2)],
      'Doc',
    );
    expect(chunks.map((c) => c.heading)).toEqual(['A', 'B']);
    expect(chunks[1]!.pageStart).toBe(2);
  });

  it('never splits a table that fits in one chunk', () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ text: `Row ${i} | value ${i} | note ${i}`, page: 1 }));
    const chunks = chunkBlocks([para(0, 30), { kind: 'table', header: rows[0]!.text, rows, page: 1 }], 'Doc');
    const withTable = chunks.filter((c) => c.content.includes('Row 0 |'));
    expect(withTable).toHaveLength(1);
    expect(withTable[0]!.content).toContain('Row 29 |');
  });

  it('splits a huge table by rows and repeats the header row in each continuation', () => {
    const header = 'Product | Region | Revenue';
    const rows = [{ text: header, page: 4 }, ...Array.from({ length: 400 }, (_, i) => ({ text: `Widget ${i} | EMEA | ${i * 10}`, page: i < 200 ? 4 : 5 }))];
    const chunks = chunkBlocks([{ kind: 'table', header, rows, page: 4 }], 'Sales');
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.content.split('\n')[0]).toBe(header);
      expect(countTokens(c.content)).toBeLessThanOrEqual(800);
    }
    expect(chunks.at(-1)!.pageEnd).toBe(5);
    // Every row appears exactly once.
    const all = chunks.flatMap((c) => c.content.split('\n').slice(1));
    expect(all.filter((r) => r.startsWith('Widget'))).toHaveLength(400);
  });
});

describe('small sections sharing a chunk', () => {
  it('lists every section heading in the context prefix', () => {
    const [c] = chunkBlocks(
      [{ kind: 'heading', text: 'SLA', page: 1 }, para(0, 2), { kind: 'heading', text: 'Discounts', page: 2 }, para(10, 2, 2)],
      'Report',
    );
    expect(c!.context.startsWith('Document: Report\nSection: SLA / Discounts\n\n')).toBe(true);
    expect(c!.heading).toBe('SLA');
  });
});
