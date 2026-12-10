import { EMBEDDING_DIMENSIONS } from '../config.js';
import type { ChatMessage, ChatOptions, LlmProvider } from './provider.js';

/**
 * Deterministic, offline provider for tests (LLM_PROVIDER=fake). Not a model — just enough behaviour
 * to exercise the real pipeline end to end:
 *  - embed(): hashed bag-of-words vectors, so texts sharing words have high cosine similarity and
 *    unrelated texts ~0 (which makes the refusal threshold testable).
 *  - chat: quotes the first sentence of the source that best overlaps the question and cites it.
 * Tests can override the chat output with `fakeChat.override` (e.g. to emit an invalid citation).
 */
const STOP = new Set(['the', 'and', 'for', 'are', 'was', 'what', 'who', 'how', 'does', 'did', 'with', 'this', 'that', 'from', 'into', 'about', 'which', 'when', 'where', 'there', 'their', 'have', 'has', 'is', 'of', 'to', 'in', 'on', 'a', 'an', 'it', 'be', 'by', 'as', 'or', 'at', 'document', 'section']);

export function words(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w));
}

function hash(word: string): number {
  let h = 2166136261; // FNV-1a
  for (let i = 0; i < word.length; i++) h = Math.imul(h ^ word.charCodeAt(i), 16777619);
  return (h >>> 0) % EMBEDDING_DIMENSIONS;
}

export function fakeEmbed(text: string): number[] {
  const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  for (const w of words(text)) v[hash(w)]! += 1;
  const norm = Math.hypot(...v) || 1;
  // pgvector can't compute cosine distance for an all-zero vector, so give empty text a tiny constant.
  return norm === 1 && v.every((x) => x === 0) ? v.map(() => 1e-6) : v.map((x) => x / norm);
}

export const fakeChat: { override?: (messages: ChatMessage[]) => string; calls: number } = { calls: 0 };

function defaultAnswer(messages: ChatMessage[]): string {
  const user = messages.filter((m) => m.role === 'user').at(-1)?.content ?? '';
  // Prompt format is defined in services/prompt.ts: <source id="n" ...>text</source> ... Question: ...
  const question = user.split(/QUESTION:/i).at(-1) ?? '';
  const qWords = new Set(words(question));
  let best: { n: string; text: string; score: number } | undefined;
  for (const m of user.matchAll(/<source id="(\d+)"[^>]*>([\s\S]*?)<\/source>/g)) {
    const score = words(m[2]!).filter((w) => qWords.has(w)).length;
    if (!best || score > best.score) best = { n: m[1]!, text: m[2]!, score };
  }
  if (!best || best.score === 0) return "I couldn't find this in your documents.";
  const sentence = best.text.replace(/^Document:.*\n(Section:.*\n)?/m, '').trim().split(/(?<=[.!?])\s/)[0];
  return `According to your documents: ${sentence} [${best.n}]`;
}

export class FakeProvider implements LlmProvider {
  readonly name = 'fake';

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map(fakeEmbed);
  }

  async *chatStream(messages: ChatMessage[], _opts?: ChatOptions): AsyncIterable<string> {
    fakeChat.calls++;
    const out = fakeChat.override ? fakeChat.override(messages) : defaultAnswer(messages);
    // FAKE_STREAM_DELAY_MS slows the stream down, to check SSE isn't buffered by a proxy and to try "Stop".
    const delay = Number(process.env.FAKE_STREAM_DELAY_MS ?? 0);
    for (const piece of out.match(/\S+\s*/g) ?? []) {
      if (delay) await new Promise((r) => setTimeout(r, delay));
      yield piece;
    }
  }

  async chatComplete(messages: ChatMessage[], opts?: ChatOptions): Promise<string> {
    fakeChat.calls++;
    if (fakeChat.override) return fakeChat.override(messages);
    if (messages[0]?.content.includes('standalone question')) {
      // Follow-up rewrite: naive "last previous question + follow-up".
      const user = messages.at(-1)?.content ?? '';
      const prev = [...user.matchAll(/^- (.*)$/gm)].at(-1)?.[1] ?? '';
      const follow = user.split('Follow-up:').at(-1)?.trim() ?? '';
      return `${prev} ${follow}`.trim();
    }
    if (opts?.json) {
      return JSON.stringify({
        summary: 'A test document.',
        questions: ['What is this document about?', 'What are the key points?', 'Who is it for?'],
      });
    }
    return defaultAnswer(messages);
  }
}
