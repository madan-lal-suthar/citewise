/**
 * Hands a question from the "new chat" screen to the chat page across a client-side navigation,
 * so the question text never has to go into the URL.
 */
const pending = new Map<string, string>();
export const setPendingQuestion = (chatId: string, q: string) => pending.set(chatId, q);
export const takePendingQuestion = (chatId: string) => {
  const q = pending.get(chatId);
  pending.delete(chatId);
  return q;
};
