/// <reference types="vitest/config" />
import { execSync } from 'node:child_process';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Commit being built, shown in Settings to tell which version is live. */
function buildCommit(): string {
  // Cloudflare's builds set WORKERS_CI_COMMIT_SHA, but it isn't always a hash (a manual deploy gave "main").
  const fromCi = process.env.WORKERS_CI_COMMIT_SHA ?? '';
  if (/^[0-9a-f]{7,40}$/i.test(fromCi)) return fromCi.slice(0, 7);
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return fromCi || 'dev';
  }
}

/**
 * The dev server's stand-ins for the network data local testing can't reach (src/dev/fakeNetwork.ts: off
 * until switched on with ?fake, or by the phone check). Only the dev server's page gets the script: a build
 * never runs this plugin, so nothing under src/dev is in dist/.
 */
function devStandIns(): Plugin {
  return {
    name: 'tabiya-dev-stand-ins',
    apply: 'serve',
    transformIndexHtml: () => [{ tag: 'script', attrs: { type: 'module', src: '/src/dev/fakeNetwork.ts' }, injectTo: 'head' }],
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), devStandIns()],
  // VITE_CACHE_DIR: a dependency cache of this dev server's own, so several can run at once (each needs its own,
  // or two servers sharing one load two copies of React). Unset, Vite uses node_modules/.vite as usual.
  cacheDir: process.env.VITE_CACHE_DIR || undefined,
  define: {
    __BUILD_COMMIT__: JSON.stringify(buildCommit()),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  build: { chunkSizeWarningLimit: 900 },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
