'use client';

import type { ChatSummary } from '@citewise/shared';
import { api } from './api';
import { setPendingQuestion } from './pending';

/** Creates a chat (optionally scoped to documents) and queues the first question for the chat page. */
export async function startChat(documentIds: string[] | null, question?: string): Promise<string> {
  const { chat } = await api<{ chat: ChatSummary }>('/chats', { method: 'POST', json: documentIds ? { documentIds } : {} });
  if (question) setPendingQuestion(chat.id, question);
  return chat.id;
}
