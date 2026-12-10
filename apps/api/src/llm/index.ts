import { config } from '../config.js';
import { FakeProvider } from './fake.js';
import { OpenAiProvider } from './openai.js';
import type { LlmProvider } from './provider.js';

export type { LlmProvider, ChatMessage } from './provider.js';

let provider: LlmProvider | undefined;

/** The configured provider (LLM_PROVIDER), created once. */
export function llm(): LlmProvider {
  if (!provider) {
    provider =
      config.LLM_PROVIDER === 'fake'
        ? new FakeProvider()
        : new OpenAiProvider(config.OPENAI_API_KEY!, config.CHAT_MODEL, config.EMBEDDING_MODEL, config.OPENAI_BASE_URL);
  }
  return provider;
}
