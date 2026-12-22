/*
 * Home benchmark: how long Home takes to show Today (its rows and its button), to put the three positions on
 * their boards, and to stop changing, with the main thread's long tasks, over many loads of #/ in a profile
 * seeded with made-up data (scripts/bench/homeSeed.ts: `heavy`, a couple of years of use, or `light`, a new
 * player's first week). Each load is a new tab in the same browser profile (a returning user: the database
 * and the browser's cache are there; no service worker). Outside network is blocked.
 *
 *   npx vite --port 5192 &
 *   node scripts/bench-home.cjs seed  --profile heavy [--base http://localhost:5192]   (seeds the profile; needs the dev server)
 *   node scripts/bench-home.cjs loads --profile heavy [--runs 100] [--cpu 1] [--base …]  (dev, or a production build: npx vite preview)
 *     --base a,b   two servers (before and after), their loads taken in turn so both see the same machine
 *   node scripts/bench-home.cjs tick  --profile heavy [--runs 3]   (the main thread's work in a minute of Home left open: the clock ticks)
 *   node scripts/bench-home.cjs write --profile heavy [--runs 20]  (its work after a write, a puzzle done; needs the dev server)
 *   node scripts/bench-home.cjs stages --profile heavy [--runs 100] (each read Home makes, alone: scripts/bench/homeStages.ts)
 *   node scripts/bench-home.cjs shot  --profile heavy --out dir    (screenshots at 390x844 and 1280x800)
 *
 * A production build is on another port, so another origin with a database of its own: seed it by running
 * the dev server on that port first (seed --base http://localhost:5193), then stop it and start the preview
 * there. Profiles live in $TMPDIR/tabiya-home-<profile>-<port>.
 */
const { chromium } = require('playwright');
const os = require('os');
const path = require('path');
const fs = require('fs');

const [cmd, ...args] = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const bases = opt('base', 'http://localhost:5192').split(',');
const base = bases[0];
const which = opt('profile', 'heavy');
const runs = Number(opt('runs', cmd === 'tick' ? 3 : cmd === 'write' ? 20 : 100));
const cpu = Number(opt('cpu', 1));
const quietMs = Number(opt('quiet', 1500));
const dirOf = (b) => path.join(os.tmpdir(), `tabiya-home-${which}-${new URL(b).port}`);
const dir = opt('dir', dirOf(base));

const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return NaN;
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  return s[lo] + (s[Math.min(s.length - 1, lo + 1)] - s[lo]) * (i - lo);
};
const f = (x) => (Number.isFinite(x) ? x.toFixed(0) : '-');

/** Watches the page from its start: Today shown, the boards filled, the last change, the long tasks. */
function watch() {
  const w = window;
  w.__m = { today: null, todayPaint: null, boards: [], last: 0, lt: [] };
  const check = (list) => {
    const now = performance.now();
    // (The page's own changes: not the tab's title, nor the styles of other pages fetched in the background.)
    if (list.some((m) => document.body && document.body.contains(m.target))) w.__m.last = now;
    if (w.__m.today == null) {
      const rows = document.querySelectorAll('.today-card .today-row').length;
      const go = document.querySelector('.today-card .today-go, .today-card .today-done');
      if (rows && go) {
        w.__m.today = now;
        // After the frame it's in has painted.
        requestAnimationFrame(() => setTimeout(() => (w.__m.todayPaint = performance.now()), 0));
      }
    }
    const n = [...document.querySelectorAll('.today-card .today-row')].filter((r) => r.querySelector('.today-board piece')).length;
    const b = w.__m.boards;
    if (!b.length || b[b.length - 1].n !== n) b.push({ n, t: now });
  };
  new MutationObserver(check).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) w.__m.lt.push({ s: e.startTime, d: e.duration });
    }).observe({ type: 'longtask', buffered: true });
  } catch {
    /* no long tasks here */
  }
}

async function open(b = base) {
  const ctx = await chromium.launchPersistentContext(b === base ? dir : dirOf(b), { viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await ctx.route('**/*', (r) => (new URL(r.request().url()).host === new URL(b).host ? r.continue() : r.abort()));
  await ctx.addInitScript(watch);
  const first = ctx.pages()[0] ?? (await ctx.newPage());
  first.on('pageerror', (e) => console.error('page error:', e.message));
  // A first, untimed load (the dev server's modules, the browser's cache; a new database version).
  await first.goto(`${b}/#/`);
  await settle(first);
  return ctx;
}

/** Until nothing has changed for `quietMs` (and Today is up), at most `max` ms. */
async function settle(page, max = 30_000) {
  const t0 = Date.now();
  for (;;) {
    const done = await page.evaluate((q) => window.__m && window.__m.today != null && window.__m.todayPaint != null && performance.now() - window.__m.last > q, quietMs);
    if (done || Date.now() - t0 > max) return;
    await page.waitForTimeout(100);
  }
}

async function measure(page) {
  return page.evaluate(() => {
    const m = window.__m;
    const last = m.boards[m.boards.length - 1];
    const lt = m.lt.filter((x) => x.s <= m.last);
    return {
      today: m.today,
      todayPaint: m.todayPaint,
      boards: last ? last.t : NaN,
      boardCount: last ? last.n : 0,
      settled: m.last,
      longCount: lt.length,
      longSum: lt.reduce((a, x) => a + x.d, 0),
      longMax: lt.reduce((a, x) => Math.max(a, x.d), 0),
    };
  });
}

(async () => {
  if (cmd === 'seed') {
    fs.rmSync(dir, { recursive: true, force: true });
    const ctx = await chromium.launchPersistentContext(dir, { serviceWorkers: 'block' });
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    page.on('pageerror', (e) => console.error('page error:', e.message));
    // A page of the origin that isn't the app (nothing else has the database open).
    await page.goto(`${base}/package.json`);
    const t = Date.now();
    const counts = await page.evaluate(async (w) => (await import('/scripts/bench/homeSeed.ts')).seed(w), which);
    console.log(`Seeded ${which} in ${((Date.now() - t) / 1000).toFixed(1)} s:`, counts);
    await ctx.close();
    return;
  }
  if (cmd === 'stages') {
    const ctx = await chromium.launchPersistentContext(dir, { serviceWorkers: 'block' });
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    page.on('pageerror', (e) => console.error('page error:', e.message));
    await page.goto(`${base}/package.json`);
    const rows = await page.evaluate(async (n) => (await import('/scripts/bench/homeStages.ts')).stages(n), runs);
    console.log(`Home's stages alone (${which}), ${runs} runs each, ms:`);
    console.log('   median     p90  stage');
    for (const r of rows) console.log(`  ${r.med.toFixed(1).padStart(7)} ${r.p90.toFixed(1).padStart(7)}  ${r.name}`);
    await ctx.close();
    return;
  }

  if (cmd === 'loads') {
    const all = [];
    for (const b of bases) all.push({ b, ctx: await open(b), out: { today: [], todayPaint: [], boards: [], settled: [], longCount: [], longSum: [], longMax: [] }, boardCounts: new Map() });
    for (let r = 0; r < runs; r++) {
      for (const x of r % 2 ? [...all].reverse() : all) {
        const page = await x.ctx.newPage();
        page.on('pageerror', (e) => console.error('page error:', e.message));
        if (cpu > 1) {
          const cdp = await x.ctx.newCDPSession(page);
          await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
        }
        await page.goto(`${x.b}/#/`);
        await settle(page);
        const m = await measure(page);
        for (const k of Object.keys(x.out)) x.out[k].push(m[k]);
        x.boardCounts.set(m.boardCount, (x.boardCounts.get(m.boardCount) ?? 0) + 1);
        await page.close();
      }
    }
    for (const x of all) {
      console.log(`${x.b} #/ (${which}): ${runs} loads${bases.length > 1 ? ` (in turn with ${bases.filter((y) => y !== x.b).join(', ')})` : ''}, CPU ${cpu}x (${os.cpus()[0].model}, ${os.cpus().length} cores); boards filled: ${[...x.boardCounts].map(([n, c]) => `${n}×${c}`).join(', ')}`);
      console.log('                         median    p90    max');
      const row = (label, xs) => console.log(`  ${label.padEnd(22)} ${f(pct(xs, 0.5)).padStart(6)} ${f(pct(xs, 0.9)).padStart(6)} ${f(Math.max(...xs)).padStart(6)}`);
      row('Today shown (DOM)', x.out.today);
      row('Today painted', x.out.todayPaint);
      row('boards filled', x.out.boards);
      row('stops changing', x.out.settled);
      row('long tasks (count)', x.out.longCount);
      row('long tasks (total ms)', x.out.longSum);
      row('longest task', x.out.longMax);
      await x.ctx.close();
    }
    return;
  }

  const ctx = await open();

  if (cmd === 'shot') {
    const out = opt('out', '.');
    fs.mkdirSync(out, { recursive: true });
    for (const [w, h] of [
      [390, 844],
      [1280, 800],
    ]) {
      const page = await ctx.newPage();
      await page.setViewportSize({ width: w, height: h });
      await page.goto(`${base}/#/`);
      await settle(page);
      await page.screenshot({ path: path.join(out, `home-${which}-${w}.png`), fullPage: true });
      await page.close();
    }
    await ctx.close();
    return;
  }

  if (cmd === 'tick' || cmd === 'write') {
    const lt = [];
    const script = [];
    const task = [];
    let mutations = 0;
    for (let r = 0; r < runs; r++) {
      const page = await ctx.newPage();
      page.on('pageerror', (e) => console.error('page error:', e.message));
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('Performance.enable');
      const metric = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
      await page.goto(`${base}/#/`);
      await settle(page);
      // (After the other pages are fetched in the background, 2 s in.)
      await page.waitForTimeout(3000);
      const before = await metric();
      const mark = await page.evaluate(() => {
        window.__mut = 0;
        new MutationObserver((l) => (window.__mut += l.length)).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
        return performance.now();
      });
      if (cmd === 'tick') await page.waitForTimeout(62_000);
      else {
        await page.evaluate(async () => (await import('/scripts/bench/homeSeed.ts')).write());
        await page.waitForTimeout(3000);
      }
      const m = await page.evaluate((t) => ({ lt: window.__m.lt.filter((x) => x.s > t), mut: window.__mut }), mark);
      const after = await metric();
      script.push((after.ScriptDuration - before.ScriptDuration) * 1000);
      task.push((after.TaskDuration - before.TaskDuration) * 1000);
      lt.push(...m.lt);
      mutations += m.mut;
      await page.close();
    }
    console.log(`${cmd === 'tick' ? 'The minute' : 'A write (a puzzle done)'} (${which}), per run of ${runs}: main thread busy ${f(pct(task, 0.5))} ms (script ${f(pct(script, 0.5))} ms) [median]; ${(lt.length / runs).toFixed(1)} long tasks, ${f(lt.reduce((a, x) => a + x.d, 0) / runs)} ms in them; ${(mutations / runs).toFixed(0)} DOM changes`);
    await ctx.close();
    return;
  }
  console.error('Unknown command', cmd);
  await ctx.close();
  process.exit(1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
