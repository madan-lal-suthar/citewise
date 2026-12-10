/**
 * Server-side citation validation, applied to the model's output *while it streams*.
 *
 * - Recognises [1], [1, 2], [1][2], [Source 1].
 * - Drops any number that doesn't map to a retrieved chunk (1..sourceCount) — a hallucinated citation never
 *   reaches the user or the database.
 * - Renumbers valid citations in order of first appearance, so the user sees [1], [2], [3]… and the citation
 *   list contains only sources that were actually cited.
 * Text is held back only while it might be a citation (from "[" up to "]"), so streaming stays smooth.
 */
const MAX_PENDING = 32;
const CANDIDATE = /^\[(?:\s*(?:source\s*)?\d*\s*,?)*\]?$/i;
const COMPLETE = /^\[\s*(?:source\s*)?\d+(?:\s*,\s*(?:source\s*)?\d+)*\s*\]$/i;

export class CitationFilter {
  private pending = '';
  /** original source number (1-based) → displayed number */
  private readonly renumber = new Map<number, number>();
  private text = '';

  constructor(private readonly sourceCount: number) {}

  /** Feed a streamed piece; returns the text that is safe to emit now. */
  push(piece: string): string {
    let out = '';
    for (const ch of piece) {
      if (this.pending) {
        this.pending += ch;
        if (COMPLETE.test(this.pending)) {
          out += this.resolve(this.pending);
          this.pending = '';
        } else if (!CANDIDATE.test(this.pending) || this.pending.length > MAX_PENDING) {
          // Not a citation after all (e.g. "[see note]"): release it as plain text.
          const released = this.pending;
          this.pending = '';
          out += released.slice(0, -1);
          out += this.push(released.slice(-1));
        }
      } else if (ch === '[') {
        this.pending = ch;
      } else {
        out += ch;
      }
    }
    this.text += out;
    return out;
  }

  /** End of stream: release anything held back. */
  flush(): string {
    const out = this.pending;
    this.pending = '';
    this.text += out;
    return out;
  }

  private resolve(citation: string): string {
    const nums = (citation.match(/\d+/g) ?? []).map(Number);
    const valid = nums.filter((n) => n >= 1 && n <= this.sourceCount);
    const shown = [...new Set(valid)].map((n) => {
      if (!this.renumber.has(n)) this.renumber.set(n, this.renumber.size + 1);
      return `[${this.renumber.get(n)}]`;
    });
    return shown.join('');
  }

  /** The cleaned answer, tidied of spaces left where invalid citations were removed. */
  get finalText(): string {
    return this.text.replace(/[ \t]+([.,;:!?])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim();
  }

  /** [displayedNumber, originalSourceIndex(0-based)] in display order. */
  get used(): { n: number; sourceIndex: number }[] {
    return [...this.renumber].map(([orig, shown]) => ({ n: shown, sourceIndex: orig - 1 }));
  }
}

/** Convenience for non-streamed text (and tests). */
export function validateCitations(text: string, sourceCount: number) {
  const f = new CitationFilter(sourceCount);
  f.push(text);
  f.flush();
  return { text: f.finalText, used: f.used };
}
