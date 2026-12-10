import { config } from '../config.js';
import { keywordSearch, loadChunks, vectorSearch, type RetrievedChunk } from '../dal/retrieval.js';
import { llm } from '../llm/index.js';

/**
 * Hybrid retrieval: vector similarity (meaning) + Postgres full-text search (exact words, numbers, codes),
 * fused with Reciprocal Rank Fusion. RRF uses only rank positions, so we never have to calibrate cosine
 * similarities against ts_rank scores.
 */
const CANDIDATES = 40;
const RRF_K = 60; // standard constant from the RRF paper; dampens the gap between rank 1 and rank 2

export function reciprocalRankFusion(lists: string[][], k = RRF_K): { id: string; score: number }[] {
  const scores = new Map<string, number>();
  for (const list of lists) {
    list.forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1)));
  }
  return [...scores].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score);
}

export interface RetrievalResult {
  chunks: RetrievedChunk[];
  /** Best cosine similarity among vector hits (0 if none). */
  topSimilarity: number;
  /** Some chunk contains every term of the question. */
  exactKeywordHit: boolean;
  /** Relevance gate: false means "refuse without calling the LLM". */
  relevant: boolean;
}

export async function retrieve(userId: string, query: string, documentIds: string[] | null): Promise<RetrievalResult> {
  const [embedding] = await llm().embed([query]);
  const [vector, keyword] = await Promise.all([
    vectorSearch(userId, embedding!, documentIds, CANDIDATES),
    keywordSearch(userId, query, documentIds, CANDIDATES),
  ]);

  const topSimilarity = vector[0]?.similarity ?? 0;
  const exactKeywordHit = keyword.some((k) => k.allTerms);
  const relevant = topSimilarity >= config.RETRIEVAL_MIN_SIMILARITY || exactKeywordHit;

  // Only vector hits that clear a softer floor take part, so the context isn't padded with noise.
  const vectorIds = vector.filter((v) => v.similarity >= config.RETRIEVAL_MIN_SIMILARITY * 0.75).map((v) => v.chunkId);
  const fused = reciprocalRankFusion([vectorIds, keyword.map((k) => k.chunkId)]).slice(0, config.RETRIEVAL_TOP_K);
  const byId = await loadChunks(userId, fused.map((f) => f.id));
  const chunks = fused.map((f) => byId.get(f.id)).filter((c): c is RetrievedChunk => c !== undefined);

  return { chunks, topSimilarity, exactKeywordHit, relevant: relevant && chunks.length > 0 };
}
