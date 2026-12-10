import { Router } from 'express';
import { askSchema, createChatSchema, type ChatStreamEvent } from '@citewise/shared';
import { requireAuth, userIdOf } from '../auth/session.js';
import { createChat, deleteChat, getChat, getChatRow, listChats } from '../dal/chats.js';
import { HttpError } from '../lib/http-error.js';
import { logger } from '../lib/logger.js';
import { uuidParam } from '../lib/validate.js';
import { chatLimiter } from '../middleware/rate-limit.js';
import { answerQuestion } from '../services/answer.js';

export const chatsRouter = Router();
chatsRouter.use('/chats', requireAuth);

const chatId = (raw: unknown) => {
  const id = uuidParam.safeParse(raw);
  if (!id.success) throw new HttpError(404, 'not_found', 'Chat not found');
  return id.data;
};

chatsRouter.get('/chats', async (req, res) => {
  res.json({ chats: await listChats(userIdOf(req)) });
});

chatsRouter.post('/chats', async (req, res) => {
  const { documentIds } = createChatSchema.parse(req.body ?? {});
  res.status(201).json({ chat: await createChat(userIdOf(req), documentIds ?? null) });
});

chatsRouter.get('/chats/:id', async (req, res) => {
  res.json({ chat: await getChat(userIdOf(req), chatId(req.params.id)) });
});

chatsRouter.delete('/chats/:id', async (req, res) => {
  await deleteChat(userIdOf(req), chatId(req.params.id));
  res.status(204).end();
});

/** Ask a question; the answer streams back as Server-Sent Events (see ChatStreamEvent). */
chatsRouter.post('/chats/:id/messages', chatLimiter, async (req, res) => {
  const userId = userIdOf(req);
  const id = chatId(req.params.id);
  const { question } = askSchema.parse(req.body);
  await getChatRow(userId, id); // 404 before we commit to a streaming response

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // disable proxy buffering (nginx et al.)
  res.flushHeaders();

  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort(); // client went away: stop paying for tokens
  });
  const emit = (event: ChatStreamEvent) => {
    if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  try {
    await answerQuestion(userId, id, question, emit, controller.signal);
  } catch (err) {
    logger.error({ userId, chatId: id, errName: (err as Error)?.name, errMessage: (err as Error)?.message }, 'chat stream failed');
    emit({ type: 'error', message: 'Something went wrong while answering. Please try again.' });
  } finally {
    res.end();
  }
});
