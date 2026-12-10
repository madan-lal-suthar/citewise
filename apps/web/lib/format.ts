export const formatDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export const formatBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`;

export const pageRange = (a: number, b: number) => (a === b ? `p. ${a}` : `pp. ${a}–${b}`);

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
