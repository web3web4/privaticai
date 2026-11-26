import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The engine is a plain Node library (ffmpeg child processes, sharp, Ollama
  // over fetch). It is imported from route handlers only, never from the
  // browser bundle, so it must stay out of the client build entirely.
  serverExternalPackages: ['@web3web4/privatic-core', 'sharp'],
};

export default nextConfig;
