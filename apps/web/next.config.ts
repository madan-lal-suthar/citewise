import path from 'node:path';
import type { NextConfig } from 'next';

// The browser only ever talks to the web origin. /api/* is proxied to the Express service, so the session
// cookie is first-party (SameSite=Lax works, no CORS needed). Read at build time — set API_INTERNAL_URL then.
const apiUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

const nextConfig: NextConfig = {
  output: 'standalone',
  // Monorepo: trace dependencies from the repo root so the standalone build includes workspace packages.
  outputFileTracingRoot: path.resolve(process.cwd(), '../..'),
  // Compression would buffer Server-Sent Events from the proxied chat endpoint.
  compress: false,
  transpilePackages: ['@citewise/shared'],
  experimental: {
    // Long answers stream for a while; don't let the proxy cut them off.
    proxyTimeout: 180_000,
  },
  webpack: (cfg) => {
    // Use @citewise/shared's TypeScript source directly (see its package.json "exports").
    cfg.resolve.conditionNames = ['source', ...(cfg.resolve.conditionNames ?? ['import', 'require', 'default'])];
    return cfg;
  },
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }];
  },
};

export default nextConfig;
