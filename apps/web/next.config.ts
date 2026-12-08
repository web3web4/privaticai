import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Next would otherwise write its own AGENTS.md into this directory.
  agentRules: false,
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
