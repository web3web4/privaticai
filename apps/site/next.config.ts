import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Next would otherwise write its own AGENTS.md into this directory.
  agentRules: false,
  // A static export: the build writes `out/` and no server runs afterwards.
  // Anything that needs a request handler (route handlers, server actions,
  // runtime `cookies()` or `headers()`) fails the build, which is the point.
  output: 'export',
  images: {
    // No image optimisation server exists after the build, so the screenshots
    // ship as the files they are.
    unoptimized: true,
  },
  // The site is deployed at the root of its own domain (privaticeye.com), so
  // asset paths stay root-relative and the export is portable between hosts.
  trailingSlash: true,
};

export default nextConfig;
