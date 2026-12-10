'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import type { ChatSummary } from '@citewise/shared';
import { api } from '@/lib/api';
import { onChatsChanged } from '@/lib/chat-events';
import { cx } from '@/lib/format';

export default function ChatLayout({ children }: { children: React.ReactNode }) {
  const params = useParams<{ id?: string }>();
  const [chats, setChats] = useState<ChatSummary[] | null>(null);
  const load = useCallback(() => {
    api<{ chats: ChatSummary[] }>('/chats').then((r) => setChats(r.chats)).catch(() => setChats([]));
  }, []);
  useEffect(() => {
    load();
    return onChatsChanged(load);
  }, [load]);

  return (
    <div className="mx-auto flex max-w-6xl gap-6 px-4 py-6">
      <nav aria-label="Chat history" className="hidden w-60 shrink-0 md:block">
        <Link href="/chat" className="block rounded-md bg-indigo-600 px-3 py-2 text-center text-sm font-medium text-white hover:bg-indigo-700">
          New chat
        </Link>
        <h2 className="mt-5 px-1 text-xs font-semibold uppercase text-slate-500">History</h2>
        <ul className="mt-2 space-y-0.5">
          {chats?.length === 0 && <li className="px-1 text-sm text-slate-500">No chats yet</li>}
          {chats?.map((c) => (
            <li key={c.id}>
              <Link
                href={`/chat/${c.id}`}
                aria-current={params.id === c.id ? 'page' : undefined}
                className={cx('block truncate rounded-md px-2 py-1.5 text-sm', params.id === c.id ? 'bg-slate-200 font-medium' : 'text-slate-700 hover:bg-slate-100')}
                title={c.title}
              >
                {c.title}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
