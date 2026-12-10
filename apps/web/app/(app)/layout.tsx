'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { PublicUser } from '@citewise/shared';
import { AuthContext } from '@/components/auth-context';
import { Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { cx } from '@/lib/format';

const NAV = [
  { href: '/documents', label: 'Documents' },
  { href: '/chat', label: 'Chat' },
  { href: '/account', label: 'Account' },
];

/** Authenticated shell: confirms the session (redirects to /login on 401) and renders the top navigation. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    api<{ user: PublicUser }>('/auth/me').then((r) => setUser(r.user)).catch(() => {});
  }, []);

  async function logout() {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    router.replace('/login');
  }

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center text-slate-500">
        <Spinner />
        <span className="sr-only">Loading</span>
      </div>
    );
  }

  return (
    <AuthContext.Provider value={user}>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4">
          <Link href="/documents" className="font-semibold text-slate-900">
            Citewise
          </Link>
          <nav aria-label="Main" className="flex gap-1">
            {NAV.map((n) => (
              <Link
                key={n.href}
                href={n.href}
                aria-current={pathname.startsWith(n.href) ? 'page' : undefined}
                className={cx(
                  'rounded-md px-3 py-1.5 text-sm',
                  pathname.startsWith(n.href) ? 'bg-slate-100 font-medium text-slate-900' : 'text-slate-600 hover:text-slate-900',
                )}
              >
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <span className="hidden text-slate-500 sm:inline">{user.email}</span>
            <button onClick={logout} className="rounded-md px-2 py-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900">
              Log out
            </button>
          </div>
        </div>
      </header>
      <div id="main">{children}</div>
    </AuthContext.Provider>
  );
}
