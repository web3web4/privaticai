import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Next would otherwise write its own AGENTS.md into this directory.
  agentRules: false,
  experimental: {
    // Turbopack's persisted dev cache (.next/dev/cache). After a dev-server restart the
    // restored cache answers a page session's first HMR subscribe with a `restart`, and
    // the client implements `restart` as window.location.reload(): every tab then
    // reloads itself forever, dozens of times a second, until apps/web/.next is deleted
    // (vercel/next.js#100251 and #100267, both open against 16.4.x — their payload names
    // the same chunk-list id this project captured). The cache buys nothing here — the
    // first request after "Ready" measured 0.8–1.0 s with it off and the same with it on.
    // The build cache is a separate flag and stays on.
    turbopackFileSystemCacheForDev: false,
  },
  // The engine is a plain Node library (ffmpeg child processes, sharp, Ollama
  // over fetch). It is imported from route handlers only, never from the
  // browser bundle, so it must stay out of the client build entirely. The
  // history package loads `node:sqlite` at runtime and is kept external too.
  serverExternalPackages: [
    '@web3web4/privatic-core',
    '@web3web4/privatic-history',
    'sharp',
    // The optional Arabic voweller is an ONNX model with a native runtime; it
    // must be required from disk, never bundled.
    'ichkil',
    'onnxruntime-node',
  ],
};

export default nextConfig;
