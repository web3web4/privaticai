import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Next would otherwise write its own AGENTS.md into this directory.
  agentRules: false,
  // No other page may frame the approval buttons.
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
        { key: 'X-Frame-Options', value: 'DENY' },
      ],
    },
  ],
  experimental: {
    // See apps/web/next.config.ts: the restored dev cache can reload forever.
    turbopackFileSystemCacheForDev: false,
  },
  // Server-only Node libraries behind the engine.
  serverExternalPackages: [
    '@web3web4/privatic-core',
    'sharp',
    'ichkil',
    'onnxruntime-node',
  ],
};

export default nextConfig;
