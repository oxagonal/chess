/**
 * The speed check's build (scripts/speed.cjs): the app as it's deployed (React's production build, minified), with the
 * dev server's stand-ins for the network (src/dev/fakeNetwork.ts) and a page to seed the profile. Never deployed.
 */
import { fileURLToPath } from 'node:url';
import { mergeConfig } from 'vite';
import base from '../../vite.config.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
export default mergeConfig(base, {
  root,
  plugins: [{ name: 'speed-stand-ins', transformIndexHtml: { order: 'pre', handler: (html, ctx) => (ctx.path.endsWith('/index.html') ? [{ tag: 'script', attrs: { type: 'module', src: '/src/dev/fakeNetwork.ts' }, injectTo: 'head-prepend' }] : []) } }],
  build: { rollupOptions: { input: { index: `${root}index.html`, seed: `${root}scripts/bench/speedSeed.html` } } },
});
