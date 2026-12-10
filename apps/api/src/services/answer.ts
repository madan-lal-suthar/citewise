import type { AnswerOutcome, ChatStreamEvent } from '@citewise/shared';
import { getChatRow, insertMessage, previousQuestions, setChatTitleIfDefault } from '../dal/chats.js';
import { hasReadyDocuments } from '../dal/retrieval.js';
import type { StoredCitation } from '../db/schema.js';
import { logger } from '../lib/logger.js';
import { llm } from '../llm/index.js';
import { CitationFilter } from './citations.js';
import { buildAnswerPrompt, buildRewritePrompt, REFUSAL } from './prompt.js';
import { retrieve } from './retrieval.js';

export type Emit = (event: ChatStreamEvent) => void;

const NO_DOCUMENTS =
  "You don't have any processed documents to search yet. Upload a document and wait until it shows as Ready.";

/**
 * The question pipeline:
 *   save question → (follow-up? rewrite to standalone) → hybrid retrieval → relevance gate
 *   → [refuse without calling the LLM] or [stream answer through the citation filter] → save answer.
 */
export async function answerQuestion(userId: string, chatId: string, question: string, emit: Emit, signal: AbortSignal) {
  const started = Date.now();
  const chat = await getChatRow(userId, chatId); // 404 for anyone else's chat
  const earlier = await previousQuestions(userId, chatId);
  const userMessage = await insertMessage(userId, chatId, { role: 'user', content: question });
  await setChatTitleIfDefault(userId, chatId, question);

  let query = question;
  if (earlier.length > 0) {
    try {
      const rewritten = (await llm().chatComplete(buildRewritePrompt(earlier, question), { maxTokens: 200, signal })).trim();
      if (rewritten && rewritten.length < 1000) query = rewritten;
    } catch (err) {
      if (signal.aborted) throw err;
      // Rewriting is an optimisation; fall back to the literal question.
    }
  }
  emit({ type: 'start', userMessageId: userMessage.id, ...(query !== question ? { standaloneQuestion: query } : {}) });

  const finish = async (content: string, outcome: AnswerOutcome, citations: StoredCitation[] = []) => {
    const message = await insertMessage(userId, chatId, { role: 'assistant', content, citations, outcome });
    emit({ type: 'done', message });
    return message;
  };

  if (!(await hasReadyDocuments(userId, chat.documentIds))) {
    emit({ type: 'token', text: NO_DOCUMENTS });
    return finish(NO_DOCUMENTS, 'refused');
  }

  const retrieval = await retrieve(userId, query, chat.documentIds);
  const log = { userId, chatId, chunks: retrieval.chunks.length, topSimilarity: Number(retrieval.topSimilarity.toFixed(3)), exactKeywordHit: retrieval.exactKeywordHit };

  if (!retrieval.relevant) {
    // The core reliability rule: nothing relevant → don't ask the model to guess.
    emit({ type: 'token', text: REFUSAL });
    logger.info({ ...log, outcome: 'refused', llmCalled: false, ms: Date.now() - started }, 'question answered');
    return finish(REFUSAL, 'refused');
  }

  const filter = new CitationFilter(retrieval.chunks.length);
  let outcome: AnswerOutcome = 'answered';
  try {
    for await (const piece of llm().chatStream(buildAnswerPrompt(query, retrieval.chunks), { signal, temperature: 0, maxTokens: 1200 })) {
      // Don't rely on every provider honouring the signal: stop consuming (and paying for) tokens ourselves.
      if (signal.aborted) throw new Error('aborted');
      const safe = filter.push(piece);
      if (safe) emit({ type: 'token', text: safe });
    }
    const tail = filter.flush();
    if (tail) emit({ type: 'token', text: tail });
  } catch (err) {
    filter.flush();
    outcome = signal.aborted ? 'stopped' : 'error';
    logger.warn({ ...log, outcome, errName: (err as Error)?.name }, 'answer generation interrupted');
  }

  const text = filter.finalText;
  const citations: StoredCitation[] = filter.used.map(({ n, sourceIndex }) => {
    const c = retrieval.chunks[sourceIndex]!;
    return {
      n,
      chunkId: c.chunkId,
      documentId: c.documentId,
      versionId: c.versionId,
      documentTitle: c.documentTitle,
      versionNo: c.versionNo,
      filename: c.filename,
      pageStart: c.pageStart,
      pageEnd: c.pageEnd,
      snippet: c.content,
      deleted: false,
    };
  });

  if (outcome === 'answered') {
    if (text.startsWith(REFUSAL.slice(0, 20)) && citations.length === 0) outcome = 'refused';
    // Grounding check: an answer with no valid citation is shown with a warning instead of as fact.
    else if (citations.length === 0) outcome = 'unverified';
  }
  const content = text || (outcome === 'stopped' ? '(stopped)' : 'Something went wrong while generating the answer. Please try again.');
  logger.info({ ...log, outcome, citations: citations.length, llmCalled: true, ms: Date.now() - started }, 'question answered');
  return finish(content, outcome, citations);
}
