'use client';

import { useCallback, useEffect, useState } from 'react';
import type { DocumentSummary } from '@citewise/shared';
import { api } from './api';

const busy = (d: DocumentSummary) => d.latestVersion.status === 'uploaded' || d.latestVersion.status === 'processing';

/** Loads the user's documents and polls every 2s while any of them is still processing. */
export function useDocuments() {
  const [documents, setDocuments] = useState<DocumentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const r = await api<{ documents: DocumentSummary[] }>('/documents');
      setDocuments(r.documents);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load documents');
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const processing = documents?.some(busy) ?? false;
  useEffect(() => {
    if (!processing) return;
    const t = setInterval(() => void reload(), 2000);
    return () => clearInterval(t);
  }, [processing, reload]);

  return { documents, error, reload };
}
