'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useToast } from '@/components/toast';
import { Button, EmptyState, Spinner } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { notifyChatsChanged } from '@/lib/chat-events';
import { startChat } from '@/lib/start-chat';
import { useDocuments } from '@/lib/use-documents';

/** New chat: choose which documents to search (all, or a selection), then ask the first question. */
export default function NewChatPage() {
  const { documents } = useDocuments();
  const router = useRouter();
  const toast = useToast();
  const [scope, setScope] = useState<'all' | 'some'>('all');
  const [selected, setSelected] = useState<string[]>([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);

  const ready = documents?.filter((d) => d.currentVersion) ?? [];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!question.trim()) return;
    if (scope === 'some' && selected.length === 0) {
      toast('Select at least one document, or search all documents.', 'error');
      return;
    }
    setBusy(true);
    try {
      const id = await startChat(scope === 'all' ? null : selected, question.trim());
      notifyChatsChanged();
      router.push(`/chat/${id}`);
    } catch (err) {
      toast(errorMessage(err), 'error');
      setBusy(false);
    }
  }

  if (documents && ready.length === 0) {
    return (
      <EmptyState title="Nothing to search yet">
        {documents.length === 0 ? 'Upload a document first.' : 'Your documents are still processing.'}{' '}
        <Link href="/documents" className="text-indigo-700 hover:underline">
          Go to documents
        </Link>
      </EmptyState>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">New chat</h1>
        <p className="mt-1 text-sm text-slate-600">Answers come only from your documents and cite their sources. If the answer isn’t there, Citewise says so.</p>
      </div>

      <fieldset className="rounded-xl border border-slate-200 bg-white p-4">
        <legend className="px-1 text-sm font-medium">Search in</legend>
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input type="radio" name="scope" checked={scope === 'all'} onChange={() => setScope('all')} /> All my documents
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="scope" checked={scope === 'some'} onChange={() => setScope('some')} /> Selected documents
          </label>
        </div>
        {scope === 'some' && (
          <ul className="mt-3 max-h-60 space-y-1 overflow-y-auto">
            {!documents && <Spinner />}
            {ready.map((d) => (
              <li key={d.id}>
                <label className="flex items-center gap-2 rounded px-1 py-1 text-sm hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={selected.includes(d.id)}
                    onChange={(e) => setSelected((s) => (e.target.checked ? [...s, d.id] : s.filter((x) => x !== d.id)))}
                  />
                  <span className="truncate">{d.title}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      <div>
        <label htmlFor="q" className="text-sm font-medium">
          Your question
        </label>
        <textarea
          id="q"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              (e.currentTarget.form as HTMLFormElement).requestSubmit();
            }
          }}
          rows={3}
          maxLength={2000}
          placeholder="e.g. What is the notice period in the contract?"
          className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
        />
      </div>
      <Button type="submit" disabled={busy || !question.trim()}>
        {busy && <Spinner />} Ask
      </Button>
    </form>
  );
}
