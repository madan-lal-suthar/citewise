/** Tells the chat sidebar to refresh (new chat, title change, delete). */
export const notifyChatsChanged = () => window.dispatchEvent(new Event('citewise:chats-changed'));
export const onChatsChanged = (fn: () => void) => {
  window.addEventListener('citewise:chats-changed', fn);
  return () => window.removeEventListener('citewise:chats-changed', fn);
};
