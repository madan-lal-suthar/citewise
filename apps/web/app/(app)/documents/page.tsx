'use client';

import Link from 'next/link';
import type { DocumentSummary } from '@citewise/shared';
import { ConfirmDelete } from '@/components/confirm-delete';
import { useToast } from '@/components/toast';
import { EmptyState, ProgressBar, Spinner, StatusBadge } from '@/components/ui';
import { UploadButton } from '@/components/upload';
import { api, errorMessage } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useDocuments } from '@/lib/use-documents';

export default function DocumentsPage() {
  const { documents, error, reload } = useDocuments();
  const toast = useToast();

  async function remove(doc: DocumentSummary) {
    try {
      await api(`/documents/${doc.id}`, { method: 'DELETE' });
      toast(`"${doc.title}" was permanently deleted.`, 'success');
      await reload();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Documents</h1>
          <p className="mt-1 text-sm text-slate-600">Only you can see your documents. Answers always come from the current version.</p>
        </div>
        {documents && documents.length > 0 && (
          <Link href="/chat" className="rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-700">
            Ask a question
          </Link>
        )}
      </div>

      <div className="mt-6">
        <UploadButton onUploaded={reload} dropzone />
      </div>

      <section className="mt-8" aria-labelledby="doclist">
        <h2 id="doclist" className="sr-only">
          Your documents
        </h2>
        {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        {!documents && !error && (
          <div className="flex justify-center py-12 text-slate-400">
            <Spinner />
          </div>
        )}
        {documents?.length === 0 && (
          <EmptyState title="No documents yet">Upload a PDF, Word, text or Markdown file to start asking questions.</EmptyState>
        )}
        {documents && documents.length > 0 && (
          <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
            {documents.map((d) => (
              <DocumentRow key={d.id} doc={d} onChanged={reload} onDelete={() => remove(d)} />
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

function DocumentRow({ doc, onChanged, onDelete }: { doc: DocumentSummary; onChanged: () => void; onDelete: () => Promise<void> }) {
  const latest = doc.latestVersion;
  const current = doc.currentVersion;
  const pendingNewer = current && latest.id !== current.id;
  const scanned = current?.scannedPages.length ?? 0;

  return (
    <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/documents/${doc.id}`} className="truncate font-medium text-slate-900 hover:underline">
            {doc.title}
          </Link>
          <StatusBadge version={current ?? latest} />
          {pendingNewer && (
            <span className="text-xs text-slate-600">
              v{latest.versionNo}: <StatusBadge version={latest} />
            </span>
          )}
        </div>
        <p className="mt-1 text-xs text-slate-500">
          v{(current ?? latest).versionNo}
          {(current ?? latest).pageCount ? ` · ${(current ?? latest).pageCount} pages` : ''} · uploaded {formatDate(latest.createdAt)}
        </p>
        {(latest.status === 'processing' || latest.status === 'uploaded') && (
          <div className="mt-2 max-w-xs">
            <ProgressBar value={latest.progress} />
          </div>
        )}
        {latest.status === 'failed' && (
          <p className="mt-1 text-sm text-red-700">
            {pendingNewer || current ? `Version ${latest.versionNo} failed: ` : 'Failed: '}
            {latest.error}
            {current && ' Answers still use the previous version.'}
          </p>
        )}
        {scanned > 0 && (
          <p className="mt-1 text-sm text-amber-700">
            ⚠ {scanned} page{scanned > 1 ? 's appear' : ' appears'} to be scanned images and {scanned > 1 ? 'were' : 'was'} not fully indexed.
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <UploadButton documentId={doc.id} onUploaded={onChanged} label="Upload new version" variant="secondary" />
        <ConfirmDelete
          title={`Delete "${doc.title}"?`}
          description={<p>This permanently deletes all {doc.versionCount} version(s), the stored files and everything indexed from them. Past answers that cited it will show “source deleted”. This can’t be undone.</p>}
          onConfirm={onDelete}
        />
      </div>
    </li>
  );
}
