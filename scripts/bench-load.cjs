/*
 * First-load benchmark: how long a page of the production build takes to show its content when the app
 * is opened, with the CPU slowed down to stand in for a phone. As a returning user: the database is there
 * already (made by a first, untimed load) but nothing is cached (no HTTP cache, no service worker), so
 * every script is fetched, parsed and run again; --fresh for a new profile each time (the database made
 * from scratch as well). Reports the medians of: first contentful paint, the page's content shown (the first
 * element in <main>), the JavaScript the page loaded before that, and the main thread's script time.
 *
 *   npm run build && npx vite preview --port 4173 &
 *   node scripts/bench-load.cjs [baseUrl] [--runs 100] [--cpu 4] [--route '#/'] [--fresh]
 *
 * Needs Playwright's Chromium (preinstalled in Claude's cloud sessions).
 */
const { chromium } = require('playwright');
const os = require('os');

const args = process.argv.slice(2);
const base = args[0]?.startsWith('http') ? args[0] : 'http://localhost:4173';
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const runs = Number(opt('runs', 100));
const cpu = Number(opt('cpu', 4));
const route = opt('route', '#/');
const fresh = args.includes('--fresh');

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

(async () => {
  const browser = await chromium.launch();
  const out = { fcp: [], shown: [], js: [], script: [] };
  const newContext = async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await ctx.route('**/*', (rt) => (new URL(rt.request().url()).hostname === new URL(base).hostname ? rt.continue() : rt.abort()));
    // When <main> first has something in it (the page's own content), from the navigation's start.
    await ctx.addInitScript(() => {
      const obs = new MutationObserver(() => {
        const m = document.querySelector('main.main');
        if (m && m.firstElementChild && !window.__shown) {
          window.__shown = performance.now();
          obs.disconnect();
        }
      });
      obs.observe(document, { childList: true, subtree: true });
    });
    return ctx;
  };
  let shared;
  if (!fresh) {
    shared = await newContext();
    const first = await shared.newPage();
    await first.goto(`${base}/${route}`);
    await first.waitForTimeout(3000);
    await first.close();
  }
  for (let r = 0; r < runs; r++) {
    const ctx = shared ?? (await newContext());
    const page = await ctx.newPage();
    let js = 0;
    page.on('response', async (res) => {
      if (!res.url().endsWith('.js')) return;
      const len = Number(res.headers()['content-length'] || 0) || (await res.body().catch(() => Buffer.alloc(0))).length;
      js += len;
    });
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
    await cdp.send('Performance.enable');
    await page.goto(`${base}/${route}`);
    await page.waitForFunction(() => window.__shown !== undefined, null, { timeout: 60_000 });
    const t = await page.evaluate(() => ({ shown: window.__shown, fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? NaN }));
    const { metrics } = await cdp.send('Performance.getMetrics');
    const script = (metrics.find((m) => m.name === 'ScriptDuration')?.value ?? 0) * 1000;
    out.fcp.push(t.fcp);
    out.shown.push(t.shown);
    out.js.push(js / 1024);
    out.script.push(script);
    if (shared) await page.close();
    else await ctx.close();
  }
  await browser.close();
  const f = (x) => x.toFixed(0);
  console.log(`${route}: median of ${runs} loads (${fresh ? 'a new profile each' : 'returning: the database there, nothing cached'}), CPU slowed ${cpu}x (${os.cpus()[0].model}, ${os.cpus().length} cores)`);
  console.log(`  first contentful paint      ${f(median(out.fcp)).padStart(6)} ms   [min ${f(Math.min(...out.fcp))}, max ${f(Math.max(...out.fcp))}]`);
  console.log(`  page's content shown        ${f(median(out.shown)).padStart(6)} ms   [min ${f(Math.min(...out.shown))}, max ${f(Math.max(...out.shown))}]`);
  console.log(`  script time (main thread)   ${f(median(out.script)).padStart(6)} ms`);
  console.log(`  JavaScript loaded           ${f(median(out.js)).padStart(6)} KB (uncompressed; the site sends it compressed)`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
