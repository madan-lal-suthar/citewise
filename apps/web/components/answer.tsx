'use client';

import type { Citation } from '@citewise/shared';
import { cx, pageRange } from '@/lib/format';

/** Renders answer text, turning [n] into buttons that open the cited source. Minimal formatting: **bold**, line breaks. */
export function AnswerText({ text, citations, active, onCite }: {
  text: string;
  citations: Citation[];
  active?: number | null;
  onCite?: (n: number) => void;
}) {
  const parts = text.split(/(\[\d+\]|\*\*[^*]+\*\*)/g);
  return (
    <div className="whitespace-pre-wrap break-words leading-relaxed">
      {parts.map((p, i) => {
        const m = /^\[(\d+)\]$/.exec(p);
        if (m) {
          const n = Number(m[1]);
          const c = citations.find((x) => x.n === n);
          if (!c || !onCite) return <sup key={i} className="text-xs text-slate-400">[{n}]</sup>;
          return (
            <button
              key={i}
              onClick={() => onCite(n)}
              aria-label={`Source ${n}: ${c.documentTitle}, ${pageRange(c.pageStart, c.pageEnd)}${c.deleted ? ' (deleted)' : ''}`}
              className={cx(
                'mx-0.5 inline-flex h-5 min-w-5 -translate-y-0.5 items-center justify-center rounded px-1 align-baseline text-xs font-semibold',
                c.deleted ? 'bg-slate-200 text-slate-500 line-through' : 'bg-indigo-100 text-indigo-800 hover:bg-indigo-200',
                active === n && 'ring-2 ring-indigo-500',
              )}
            >
              {n}
            </button>
          );
        }
        if (p.startsWith('**') && p.endsWith('**') && p.length > 4) return <strong key={i}>{p.slice(2, -2)}</strong>;
        return <span key={i}>{p}</span>;
      })}
    </div>
  );
}

export function SourceList({ citations, active, onCite }: { citations: Citation[]; active?: number | null; onCite: (n: number) => void }) {
  if (citations.length === 0) return null;
  return (
    <ol className="mt-3 flex flex-wrap gap-2" aria-label="Sources">
      {citations.map((c) => (
        <li key={c.n}>
          <button
            onClick={() => onCite(c.n)}
            className={cx(
              'max-w-64 truncate rounded-md border px-2 py-1 text-left text-xs',
              c.deleted ? 'border-slate-200 bg-slate-50 text-slate-500' : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300',
              active === c.n && 'border-indigo-500',
            )}
          >
            <span className="font-semibold">[{c.n}]</span> {c.deleted ? 'Source deleted' : `${c.documentTitle} · v${c.versionNo} · ${pageRange(c.pageStart, c.pageEnd)}`}
          </button>
        </li>
      ))}
    </ol>
  );
}

/** Side panel (drawer on small screens) showing the exact snippet an answer was grounded in. */
export function CitationPanel({ citation, onClose }: { citation: Citation | null; onClose: () => void }) {
  if (!citation) return null;
  return (
    <>
      <div className="fixed inset-0 z-30 bg-slate-900/30 lg:hidden" onClick={onClose} aria-hidden />
      <aside
        aria-label={`Source ${citation.n}`}
        className="fixed inset-x-0 bottom-0 z-40 max-h-[75vh] overflow-y-auto rounded-t-2xl border-t border-slate-200 bg-white p-5 shadow-2xl lg:sticky lg:top-20 lg:z-auto lg:max-h-[calc(100vh-6rem)] lg:w-96 lg:shrink-0 lg:rounded-xl lg:border lg:shadow-none"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-semibold">Source [{citation.n}]</h2>
          <button onClick={onClose} className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label="Close source panel">
            ✕
          </button>
        </div>
        {citation.deleted ? (
          <p className="mt-3 rounded-md bg-slate-100 p-3 text-sm text-slate-600">
            Source deleted. The document this answer cited has been deleted, so its text is no longer stored.
          </p>
        ) : (
          <>
            <dl className="mt-3 space-y-1 text-sm">
              <div>
                <dt className="sr-only">Document</dt>
                <dd>
                  <a href={`/documents/${citation.documentId}`} className="font-medium text-indigo-700 hover:underline">
                    {citation.documentTitle}
                  </a>
                </dd>
              </div>
              <div className="text-slate-600">
                <dt className="sr-only">Location</dt>
                <dd>
                  Version {citation.versionNo} · {pageRange(citation.pageStart, citation.pageEnd)} · {citation.filename}
                </dd>
              </div>
            </dl>
            <blockquote className="mt-4 whitespace-pre-wrap break-words rounded-lg border-l-4 border-indigo-300 bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-800">
              {citation.snippet}
            </blockquote>
            <p className="mt-2 text-xs text-slate-500">Exact text retrieved from your document. Tables are shown as “cell | cell”.</p>
          </>
        )}
      </aside>
    </>
  );
}
