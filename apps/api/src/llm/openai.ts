import OpenAI from 'openai';
import { EMBEDDING_DIMENSIONS } from '../config.js';
import type { ChatMessage, ChatOptions, LlmProvider } from './provider.js';

export class OpenAiProvider implements LlmProvider {
  readonly name = 'openai';
  private client: OpenAI;

  constructor(
    apiKey: string,
    private chatModel: string,
    private embeddingModel: string,
    baseURL?: string,
  ) {
    // The SDK retries 429/5xx with exponential backoff (maxRetries) — enough for transient provider errors.
    this.client = new OpenAI({ apiKey, baseURL, maxRetries: 3, timeout: 120_000 });
  }

  async embed(texts: string[]): Promise<number[][]> {
    const res = await this.client.embeddings.create({
      model: this.embeddingModel,
      input: texts,
      dimensions: EMBEDDING_DIMENSIONS,
    });
    // The API returns items with an index; sort defensively so output order always matches input order.
    return res.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
  }

  async *chatStream(messages: ChatMessage[], opts: ChatOptions = {}): AsyncIterable<string> {
    const stream = await this.client.chat.completions.create(
      {
        model: this.chatModel,
        messages,
        stream: true,
        temperature: opts.temperature ?? 0,
        max_tokens: opts.maxTokens,
      },
      { signal: opts.signal },
    );
    for await (const part of stream) {
      const delta = part.choices[0]?.delta?.content;
      if (delta) yield delta;
    }
  }

  async chatComplete(messages: ChatMessage[], opts: ChatOptions = {}): Promise<string> {
    const res = await this.client.chat.completions.create(
      {
        model: this.chatModel,
        messages,
        temperature: opts.temperature ?? 0,
        max_tokens: opts.maxTokens,
        response_format: opts.json ? { type: 'json_object' } : undefined,
      },
      { signal: opts.signal },
    );
    return res.choices[0]?.message?.content ?? '';
  }
}
