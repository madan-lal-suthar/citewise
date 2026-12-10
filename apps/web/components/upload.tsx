'use client';

import { useRef, useState } from 'react';
import { api, ApiError, errorMessage } from '@/lib/api';
import { Button, Dialog, Spinner } from './ui';
import { useToast } from './toast';

const ACCEPT = '.pdf,.docx,.txt,.md,.markdown';
const MAX_MB = 25;

interface Conflict {
  file: File;
  existingDocumentId: string;
  message: string;
}

/**
 * Upload button (+ drag-and-drop when `dropzone`). Handles the API's two "ask the user" answers:
 *  - 409 name_conflict → dialog: new version of the existing document, or a separate document
 *  - 409 identical_version → toast: nothing re-processed
 * With `documentId` it always uploads a new version of that document.
 */
export function UploadButton({ documentId, onUploaded, label = 'Upload document', variant = 'primary', dropzone = false }: {
  documentId?: string;
  onUploaded: () => void;
  label?: string;
  variant?: 'primary' | 'secondary';
  dropzone?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const toast = useToast();

  async function send(file: File, extra: Record<string, string> = {}) {
    if (file.size > MAX_MB * 1024 * 1024) {
      toast(`"${file.name}" is larger than ${MAX_MB} MB.`, 'error');
      return;
    }
    const form = new FormData();
    for (const [k, v] of Object.entries(extra)) form.append(k, v);
    form.append('file', file);
    setBusy(true);
    try {
      await api(documentId ? `/documents/${documentId}/versions` : '/documents', { method: 'POST', body: form });
      toast(documentId || extra.onNameConflict === 'new_version' ? `New version of "${file.name}" is processing.` : `"${file.name}" uploaded. Processing…`, 'success');
      onUploaded();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'name_conflict') {
        setConflict({ file, existingDocumentId: String(err.body?.error.existingDocumentId), message: err.message });
      } else if (err instanceof ApiError && err.code === 'identical_version') {
        toast(err.message, 'info');
      } else {
        toast(`${file.name}: ${errorMessage(err)}`, 'error');
      }
    } finally {
      setBusy(false);
    }
  }

  async function sendAll(files: FileList | File[]) {
    // Sequential so each possible name-conflict dialog is answered in turn.
    for (const f of Array.from(files)) await send(f);
  }

  const button = (
    <>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        multiple={!documentId}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          if (e.target.files?.length) void sendAll(e.target.files);
          e.target.value = '';
        }}
      />
      <Button variant={variant} onClick={() => input.current?.click()} disabled={busy}>
        {busy && <Spinner />}
        {busy ? 'Uploading…' : label}
      </Button>
    </>
  );

  const resolveConflict = (choice: 'new_version' | 'separate' | null) => {
    const c = conflict;
    setConflict(null);
    if (c && choice) void send(c.file, { onNameConflict: choice });
  };

  return (
    <>
      {dropzone ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (e.dataTransfer.files.length) void sendAll(e.dataTransfer.files);
          }}
          className={`flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 text-center transition ${dragging ? 'border-indigo-500 bg-indigo-50' : 'border-slate-300 bg-white'}`}
        >
          {button}
          <p className="text-sm text-slate-500">or drop files here · PDF, DOCX, TXT, MD · up to {MAX_MB} MB</p>
        </div>
      ) : (
        button
      )}
      <Dialog open={conflict !== null} onClose={() => resolveConflict(null)} title="A document with this name exists">
        <p>{conflict?.message} Is this file a new version of it, or a separate document?</p>
        <p className="mt-2 text-slate-500">A new version replaces the old one for answers once it has finished processing. Old version details stay in its history.</p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => resolveConflict(null)}>
            Cancel
          </Button>
          <Button variant="secondary" onClick={() => resolveConflict('separate')}>
            Keep as separate document
          </Button>
          <Button onClick={() => resolveConflict('new_version')} autoFocus>
            Upload as new version
          </Button>
        </div>
      </Dialog>
    </>
  );
}
