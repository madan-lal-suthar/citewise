'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useUser } from '@/components/auth-context';
import { useToast } from '@/components/toast';
import { Button, Dialog, Field, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { formatDate } from '@/lib/format';

export default function AccountPage() {
  const user = useUser();
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function deleteAccount(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/account/delete', { method: 'POST', json: { password }, allow401: true });
      toast('Your account and all its data were permanently deleted.', 'success');
      router.replace('/signup');
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-8">
      <h1 className="text-2xl font-semibold">Account</h1>
      <dl className="mt-4 rounded-xl border border-slate-200 bg-white p-4 text-sm">
        <div className="flex gap-2">
          <dt className="text-slate-500">Email</dt>
          <dd>{user?.email}</dd>
        </div>
        <div className="mt-1 flex gap-2">
          <dt className="text-slate-500">Member since</dt>
          <dd>{user && formatDate(user.createdAt)}</dd>
        </div>
      </dl>

      <section className="mt-8 rounded-xl border border-red-200 bg-white p-4">
        <h2 className="font-semibold text-red-800">Delete account</h2>
        <p className="mt-1 text-sm text-slate-700">
          Permanently deletes your account, every document and version, all stored files, all indexed content, and your chat history. This can’t be undone.
        </p>
        <Button variant="danger" className="mt-3" onClick={() => setOpen(true)}>
          Delete my account
        </Button>
      </section>

      <Dialog open={open} onClose={() => setOpen(false)} title="Delete your account?">
        <form onSubmit={deleteAccount} className="space-y-3">
          <p>Enter your password to confirm. Everything will be permanently deleted.</p>
          <Field label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          {error && <p role="alert" className="text-red-700">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={busy || !password}>
              {busy && <Spinner />} Delete everything
            </Button>
          </div>
        </form>
      </Dialog>
    </main>
  );
}
