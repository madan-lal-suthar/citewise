'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatDetail, ChatMessageDto, Citation, DocumentSummary } from '@citewise/shared';
import { AnswerText, CitationPanel, SourceList } from '@/components/answer';
import { ConfirmDelete } from '@/components/confirm-delete';
import { useToast } from '@/components/toast';
import { Button, Spinner } from '@/components/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { notifyChatsChanged } from '@/lib/chat-events';
import { cx } from '@/lib/format';
import { takePendingQuestion } from '@/lib/pending';
import { askQuestion } from '@/lib/stream';

interface Draft {
  question: string;
  answer: string;
  standalone?: string;
}

export default function ChatPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const [chat, setChat] = useState<ChatDetail | null>(null);
  const [scopeTitles, setScopeTitles] = useState<string[] | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [input, setInput] = useState('');
  const [active, setActive] = useState<{ messageId: string; n: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const { chat } = await api<{ chat: ChatDetail }>(`/chats/${id}`);
      setChat(chat);
      if (chat.documentIds) {
        const { documents } = await api<{ documents: DocumentSummary[] }>('/documents');
        setScopeTitles(chat.documentIds.map((d) => documents.find((x) => x.id === d)?.title ?? 'Deleted document'));
      }
      return chat;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setNotFound(true);
      else toast(errorMessage(err), 'error');
    }
  }, [id, toast]);

  const send = useCallback(
    async (question: string) => {
      const q = question.trim();
      if (!q || abortRef.current) return;
      const controller = new AbortController();
      abortRef.current = controller;
      setDraft({ question: q, answer: '' });
      setInput('');
      let userMessageId = '';
      try {
        await askQuestion(
          id,
          q,
          (e) => {
            if (e.type === 'start') {
              userMessageId = e.userMessageId;
              setDraft((d) => d && { ...d, standalone: e.standaloneQuestion });
            } else if (e.type === 'token') {
              setDraft((d) => d && { ...d, answer: d.answer + e.text });
            } else if (e.type === 'done') {
              const userMsg: ChatMessageDto = { id: userMessageId, role: 'user', content: q, citations: [], outcome: null, createdAt: new Date().toISOString() };
              setChat((c) => c && { ...c, messages: [...c.messages, userMsg, e.message] });
              setDraft(null);
            } else if (e.type === 'error') {
              toast(e.message, 'error');
            }
          },
          controller.signal,
        );
      } catch (err) {
        if (!controller.signal.aborted) toast(errorMessage(err), 'error');
      } finally {
        abortRef.current = null;
        setDraft(null);
        // Re-sync from the server (stopped answers, title set from the first question).
        void load();
        notifyChatsChanged();
      }
    },
    [id, load, toast],
  );

  useEffect(() => {
    void load().then((c) => {
      const pending = takePendingQuestion(id);
      if (c && pending) void send(pending);
    });
    return () => abortRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [chat?.messages.length, draft?.answer]);

  if (notFound) {
    return (
      <p className="text-slate-700">
        This chat doesn’t exist.{' '}
        <Link href="/chat" className="text-indigo-700 hover:underline">
          Start a new chat
        </Link>
      </p>
    );
  }
  if (!chat) {
    return (
      <div className="flex justify-center py-16 text-slate-400">
        <Spinner />
      </div>
    );
  }

  const activeCitation: Citation | null =
    (active && chat.messages.find((m) => m.id === active.messageId)?.citations.find((c) => c.n === active.n)) || null;

  return (
    <div className="flex gap-6">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-3">
          <div className="min-w-0">
            <h1 className="truncate text-lg font-semibold">{chat.title}</h1>
            <p className="text-xs text-slate-500">
              Searching {chat.documentIds ? `${scopeTitles?.join(', ') ?? '…'}` : 'all your documents'}
            </p>
          </div>
          <ConfirmDelete
            label="Delete chat"
            title="Delete this chat?"
            description={<p>The conversation will be permanently deleted. Your documents are not affected.</p>}
            onConfirm={async () => {
              await api(`/chats/${id}`, { method: 'DELETE' });
              notifyChatsChanged();
              router.replace('/chat');
            }}
          />
        </div>

        <div className="space-y-6 py-6" aria-live="polite" aria-busy={draft !== null}>
          {chat.messages.length === 0 && !draft && <p className="text-sm text-slate-500">Ask your first question below.</p>}
          {chat.messages.map((m) =>
            m.role === 'user' ? (
              <UserBubble key={m.id} text={m.content} />
            ) : (
              <AssistantMessage
                key={m.id}
                message={m}
                active={active?.messageId === m.id ? active.n : null}
                onCite={(n) => setActive({ messageId: m.id, n })}
              />
            ),
          )}
          {draft && (
            <>
              <UserBubble text={draft.question} />
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                {draft.standalone && <p className="mb-2 text-xs text-slate-500">Searching for: “{draft.standalone}”</p>}
                {draft.answer ? (
                  <AnswerText text={draft.answer} citations={[]} />
                ) : (
                  <p className="flex items-center gap-2 text-sm text-slate-500">
                    <Spinner /> Searching your documents…
                  </p>
                )}
              </div>
            </>
          )}
          <div ref={bottomRef} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
          className="sticky bottom-0 border-t border-slate-200 bg-slate-50 py-3"
        >
          <label htmlFor="question" className="sr-only">
            Ask a question
          </label>
          <div className="flex gap-2">
            <textarea
              id="question"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void send(input);
                }
              }}
              rows={1}
              maxLength={2000}
              placeholder="Ask a follow-up question…"
              className="block min-h-10 w-full resize-y rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            />
            {draft ? (
              <Button type="button" variant="secondary" onClick={() => abortRef.current?.abort()}>
                Stop
              </Button>
            ) : (
              <Button type="submit" disabled={!input.trim()}>
                Ask
              </Button>
            )}
          </div>
        </form>
      </div>
      <CitationPanel citation={activeCitation} onClose={() => setActive(null)} />
    </div>
  );
}

function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-indigo-600 px-4 py-2 text-sm text-white">{text}</p>
    </div>
  );
}

function AssistantMessage({ message, active, onCite }: { message: ChatMessageDto; active: number | null; onCite: (n: number) => void }) {
  const o = message.outcome;
  return (
    <div
      className={cx(
        'rounded-xl border p-4 text-sm',
        o === 'refused' && 'border-slate-200 bg-slate-100 text-slate-700',
        o === 'unverified' && 'border-amber-300 bg-amber-50',
        o === 'error' && 'border-red-200 bg-red-50',
        (o === 'answered' || o === 'stopped' || !o) && 'border-slate-200 bg-white',
      )}
    >
      {o === 'unverified' && (
        <p className="mb-2 text-xs font-medium text-amber-800">⚠ No source was cited for this answer — don’t rely on it without checking your documents.</p>
      )}
      <AnswerText text={message.content} citations={message.citations} active={active} onCite={onCite} />
      {o === 'stopped' && <p className="mt-2 text-xs text-slate-500">Stopped before finishing.</p>}
      <SourceList citations={message.citations} active={active} onCite={onCite} />
    </div>
  );
}
