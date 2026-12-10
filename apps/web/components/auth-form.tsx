'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { credentialsSchema } from '@citewise/shared';
import { api, errorMessage } from '@/lib/api';
import { Button, Field, Spinner } from './ui';

export function AuthForm({ mode }: { mode: 'login' | 'signup' }) {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const parsed = credentialsSchema.safeParse({ email: form.get('email'), password: form.get('password') });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid input');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api(`/auth/${mode}`, { method: 'POST', json: parsed.data, allow401: true });
      const next = params.get('next');
      // Only allow same-site relative redirects (no open redirect via ?next=https://evil).
      router.replace(next && next.startsWith('/') && !next.startsWith('//') ? next : '/documents');
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <h1 className="text-2xl font-semibold">Citewise</h1>
        <p className="mt-1 text-sm text-slate-600">Answers from your documents, with sources.</p>
        <form onSubmit={onSubmit} className="mt-6 space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm" noValidate>
          <h2 className="text-lg font-medium">{mode === 'login' ? 'Log in' : 'Create an account'}</h2>
          <Field label="Email" name="email" type="email" autoComplete="email" required />
          <Field
            label="Password"
            name="password"
            type="password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            minLength={mode === 'signup' ? 10 : undefined}
            required
          />
          {mode === 'signup' && <p className="text-xs text-slate-500">At least 10 characters.</p>}
          {error && (
            <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={busy}>
            {busy && <Spinner />}
            {mode === 'login' ? 'Log in' : 'Sign up'}
          </Button>
        </form>
        <p className="mt-4 text-center text-sm text-slate-600">
          {mode === 'login' ? (
            <>
              New here? <Link href="/signup" className="font-medium text-indigo-700 hover:underline">Create an account</Link>
            </>
          ) : (
            <>
              Already have an account? <Link href="/login" className="font-medium text-indigo-700 hover:underline">Log in</Link>
            </>
          )}
        </p>
      </div>
    </main>
  );
}
