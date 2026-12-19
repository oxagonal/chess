// A production build of the benchmark page (React's production build, minified, as on the site):
//   npx vite build --config scripts/bench/vite.config.mjs --outDir <dir> && npx vite preview --config scripts/bench/vite.config.mjs --outDir <dir> --port 5175
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const root = fileURLToPath(new URL('../..', import.meta.url));
export default defineConfig({
  root,
  base: './',
  plugins: [react()],
  define: { __BUILD_COMMIT__: JSON.stringify('bench'), __BUILD_TIME__: JSON.stringify('') },
  build: { emptyOutDir: true, rollupOptions: { input: fileURLToPath(new URL('./players.html', import.meta.url)) } },
});
