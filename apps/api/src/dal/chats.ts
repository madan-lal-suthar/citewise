import { and, asc, desc, eq } from 'drizzle-orm';
import type { AnswerOutcome, ChatDetail, ChatMessageDto, ChatSummary } from '@citewise/shared';
import { db } from '../db/client.js';
import { chats, messages, type StoredCitation } from '../db/schema.js';
import { notFound } from '../lib/http-error.js';
import { filterOwnedDocumentIds } from './documents.js';

type ChatRow = typeof chats.$inferSelect;
type MessageRow = typeof messages.$inferSelect;

const toSummary = (c: ChatRow): ChatSummary => ({
  id: c.id,
  title: c.title,
  documentIds: c.documentIds,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});

const toMessage = (m: MessageRow): ChatMessageDto => ({
  id: m.id,
  role: m.role,
  content: m.content,
  citations: m.citations,
  outcome: (m.outcome as AnswerOutcome | null) ?? null,
  createdAt: m.createdAt.toISOString(),
});

export async function createChat(userId: string, documentIds: string[] | null): Promise<ChatSummary> {
  if (documentIds) {
    const unique = [...new Set(documentIds)];
    // Never trust client IDs: every scoped document must belong to this user (else 404, like any foreign ID).
    if ((await filterOwnedDocumentIds(userId, unique)).length !== unique.length) throw notFound('Document');
    documentIds = unique;
  }
  const [chat] = await db.insert(chats).values({ userId, title: 'New chat', documentIds }).returning();
  return toSummary(chat!);
}

export async function listChats(userId: string): Promise<ChatSummary[]> {
  const rows = await db.select().from(chats).where(eq(chats.userId, userId)).orderBy(desc(chats.updatedAt)).limit(200);
  return rows.map(toSummary);
}

export async function getChatRow(userId: string, chatId: string): Promise<ChatRow> {
  const [chat] = await db.select().from(chats).where(and(eq(chats.id, chatId), eq(chats.userId, userId))).limit(1);
  if (!chat) throw notFound('Chat');
  return chat;
}

export async function getChat(userId: string, chatId: string): Promise<ChatDetail> {
  const chat = await getChatRow(userId, chatId);
  const rows = await db
    .select()
    .from(messages)
    .where(and(eq(messages.chatId, chatId), eq(messages.userId, userId)))
    .orderBy(asc(messages.createdAt));
  return { ...toSummary(chat), messages: rows.map(toMessage) };
}

export async function deleteChat(userId: string, chatId: string) {
  const deleted = await db.delete(chats).where(and(eq(chats.id, chatId), eq(chats.userId, userId))).returning({ id: chats.id });
  if (deleted.length === 0) throw notFound('Chat');
}

export async function insertMessage(
  userId: string,
  chatId: string,
  msg: { role: 'user' | 'assistant'; content: string; citations?: StoredCitation[]; outcome?: AnswerOutcome },
): Promise<ChatMessageDto> {
  // The chat must be the caller's — checked again here so this function is safe on its own.
  await getChatRow(userId, chatId);
  const [row] = await db
    .insert(messages)
    .values({ chatId, userId, role: msg.role, content: msg.content, citations: msg.citations ?? [], outcome: msg.outcome ?? null })
    .returning();
  await db.update(chats).set({ updatedAt: new Date() }).where(and(eq(chats.id, chatId), eq(chats.userId, userId)));
  return toMessage(row!);
}

/** The user's own earlier questions in this chat (never past answers — those may quote deleted documents). */
export async function previousQuestions(userId: string, chatId: string, limit = 3): Promise<string[]> {
  const rows = await db
    .select({ content: messages.content })
    .from(messages)
    .where(and(eq(messages.chatId, chatId), eq(messages.userId, userId), eq(messages.role, 'user')))
    .orderBy(desc(messages.createdAt))
    .limit(limit);
  return rows.map((r) => r.content).reverse();
}

export async function setChatTitleIfDefault(userId: string, chatId: string, title: string) {
  await db
    .update(chats)
    .set({ title: title.length > 60 ? `${title.slice(0, 57)}…` : title })
    .where(and(eq(chats.id, chatId), eq(chats.userId, userId), eq(chats.title, 'New chat')));
}
