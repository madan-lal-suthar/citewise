/**
 * The only surface the rest of the app uses to talk to a model provider.
 * Adding Anthropic (chat) + Voyage/OpenAI (embeddings) means one new class implementing this interface.
 */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  /** Ask the model for a JSON object response. */
  json?: boolean;
}

export interface LlmProvider {
  readonly name: string;
  /** Returns one vector per input, in order. Callers batch; implementations may assume <= 128 inputs. */
  embed(texts: string[]): Promise<number[][]>;
  chatStream(messages: ChatMessage[], opts?: ChatOptions): AsyncIterable<string>;
  chatComplete(messages: ChatMessage[], opts?: ChatOptions): Promise<string>;
}
