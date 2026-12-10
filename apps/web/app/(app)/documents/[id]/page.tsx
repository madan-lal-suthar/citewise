'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import type { DocumentDetail } from '@citewise/shared';
import { ConfirmDelete } from '@/components/confirm-delete';
import { useToast } from '@/components/toast';
import { Button, ProgressBar, Spinner, StatusBadge } from '@/components/ui';
import { UploadButton } from '@/components/upload';
import { api, ApiError, errorMessage } from '@/lib/api';
import { formatBytes, formatDate } from '@/lib/format';
import { startChat } from '@/lib/start-chat';

export default function DocumentPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [notFound, setNotFound] = useState(false);

  const load = useCallback(async () => {
    try {
      setDoc((await api<{ document: DocumentDetail }>(`/documents/${id}`)).document);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setNotFound(true);
      else toast(errorMessage(err), 'error');
    }
  }, [id, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll while processing, and briefly after, until the summary has been generated.
  const waiting = doc && (['uploaded', 'processing'].includes(doc.latestVersion.status) || (doc.currentVersion && doc.summaryStatus === 'pending'));
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void load(), 2500);
    return () => clearInterval(t);
  }, [waiting, load]);

  async function ask(question?: string) {
    try {
      router.push(`/chat/${await startChat([id], question)}`);
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  if (notFound) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-8">
        <p className="text-slate-700">This document doesn’t exist or was deleted.</p>
        <Link href="/documents" className="mt-2 inline-block text-indigo-700 hover:underline">
          Back to documents
        </Link>
      </main>
    );
  }
  if (!doc) {
    return (
      <div className="flex justify-center py-16 text-slate-400">
        <Spinner />
      </div>
    );
  }

  const current = doc.currentVersion;
  const latest = doc.latestVersion;
  const scanned = current?.scannedPages ?? [];

  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <Link href="/documents" className="text-sm text-slate-600 hover:underline">
        ← Documents
      </Link>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-semibold">{doc.title}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-600">
            {current ? (
              <>
                Answers use version {current.versionNo}
                {current.pageCount ? ` · ${current.pageCount} pages` : ''} <StatusBadge version={current} />
              </>
            ) : (
              <StatusBadge version={latest} />
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => ask()} disabled={!current}>
            Ask about this document
          </Button>
          <UploadButton documentId={doc.id} onUploaded={load} label="Upload new version" variant="secondary" />
          <ConfirmDelete
            title={`Delete "${doc.title}"?`}
            description={<p>This permanently deletes all versions, files and indexed content. Past answers that cited it will show “source deleted”.</p>}
            onConfirm={async () => {
              await api(`/documents/${doc.id}`, { method: 'DELETE' });
              toast(`"${doc.title}" was permanently deleted.`, 'success');
              router.replace('/documents');
            }}
          />
        </div>
      </div>

      {(latest.status === 'uploaded' || latest.status === 'processing') && (
        <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p>
            Processing version {latest.versionNo}… {latest.progress}%{current && ` — answers keep using version ${current.versionNo} until it’s ready.`}
          </p>
          <div className="mt-2">
            <ProgressBar value={latest.progress} />
          </div>
        </div>
      )}
      {latest.status === 'failed' && (
        <div role="alert" className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          Version {latest.versionNo} could not be processed: {latest.error}
          {current && ` Answers still use version ${current.versionNo}.`}
        </div>
      )}
      {scanned.length > 0 && (
        <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          ⚠ {scanned.length} page{scanned.length > 1 ? 's appear' : ' appears'} to be scanned images with little or no text (page{scanned.length > 1 ? 's' : ''}{' '}
          {scanned.slice(0, 20).join(', ')}
          {scanned.length > 20 ? '…' : ''}). Their content was not indexed — text recognition (OCR) isn’t supported yet.
        </div>
      )}

      {current && (
        <section className="mt-8" aria-labelledby="summary">
          <h2 id="summary" className="text-lg font-semibold">
            What’s inside
          </h2>
          {doc.summary ? (
            <>
              <p className="mt-2 whitespace-pre-line text-slate-700">{doc.summary}</p>
              <p className="mt-1 text-xs text-slate-500">AI-generated overview — check the answers’ sources for anything important.</p>
            </>
          ) : doc.summaryStatus === 'unavailable' ? (
            <p className="mt-2 text-sm text-slate-500">A summary couldn’t be generated for this document. You can still ask questions about it.</p>
          ) : (
            <p className="mt-2 flex items-center gap-2 text-sm text-slate-500">
              <Spinner /> Generating summary…
            </p>
          )}
          {doc.suggestedQuestions.length > 0 && (
            <>
              <h3 className="mt-6 font-medium">Suggested questions</h3>
              <ul className="mt-2 flex flex-col gap-2">
                {doc.suggestedQuestions.map((q) => (
                  <li key={q}>
                    <button onClick={() => ask(q)} className="w-full rounded-lg border border-slate-200 bg-white px-4 py-2 text-left text-sm text-slate-800 hover:border-indigo-300 hover:bg-indigo-50">
                      {q}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      <section className="mt-10" aria-labelledby="history">
        <h2 id="history" className="text-lg font-semibold">
          Version history
        </h2>
        <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2">Version</th>
                <th className="px-4 py-2">File</th>
                <th className="px-4 py-2">Uploaded</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">
                  <span className="sr-only">Download</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {doc.versions.map((v) => (
                <tr key={v.id}>
                  <td className="px-4 py-2 font-medium">
                    v{v.versionNo}
                    {v.id === current?.id && <span className="ml-2 rounded bg-indigo-100 px-1.5 py-0.5 text-xs text-indigo-800">current</span>}
                  </td>
                  <td className="max-w-56 truncate px-4 py-2" title={v.originalFilename}>
                    {v.originalFilename} <span className="text-slate-400">· {formatBytes(v.sizeBytes)}</span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-slate-600">{formatDate(v.createdAt)}</td>
                  <td className="px-4 py-2">
                    {v.id !== current?.id && v.status === 'ready' ? <span className="text-xs text-slate-500">Replaced</span> : <StatusBadge version={v} />}
                  </td>
                  <td className="px-4 py-2 text-right">
                    {v.hasFile ? (
                      <a href={`/api/documents/${doc.id}/versions/${v.id}/file`} className="text-indigo-700 hover:underline">
                        Download
                      </a>
                    ) : (
                      <span className="text-xs text-slate-400" title="Files of replaced versions are deleted">
                        File removed
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
