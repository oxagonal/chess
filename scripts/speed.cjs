/*
 * The speed check: every page and every button, on the app as it's deployed (a production build with the network's
 * stand-ins, scripts/bench/speed.config.mjs) and a profile of two years of use (scripts/bench/speedSeed.ts).
 *
 *   node scripts/speed.cjs build --out <dir>                (the build; then: npx vite preview --outDir <dir> --port 5480)
 *   node scripts/speed.cjs seed   [--base http://localhost:5480] [--dir <profiles>]
 *   node scripts/speed.cjs pages  [--sizes phone,computer] [--runs 5] [--only <regex>]      (each view opened)
 *   node scripts/speed.cjs clicks [--sizes …] [--only <regex of views>] [--part 1/3] [--json <file>] [--shots <dir>] (each button pressed once; shots: of a view that didn't open)
 *   node scripts/speed.cjs rest   --json <file> [--part 1/3] [--out <file>]               (what clicks couldn't press, from a fresh profile)
 *   node scripts/speed.cjs again  --json <file> [--over 100] [--done] [--runs 20] [--why]   (the ones slow to answer, many times; --done: also those slow to finish, hundreds; --why: what changed when)
 *
 * Three times each, in ms from the press: `answers`, to the first frame painted after it (the browser's own Event
 * Timing: what INP measures), `shown`, until nine tenths of the new elements it brings are on the page, and `done`, to
 * the last change of the page it brings (then 250 ms of quiet; clocks and the engine's lines aside). A button that shows up on many screens is pressed once. Views come from the phone and
 * one-green checks. Pressing everything changes the data, so each run starts from a copy of the seeded profile.
 */
const { chromium, devices } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ROUTES: PAGES, views, playMove, phoneOnly } = require('./phone-overflow.cjs');
const { more } = require('./one-green.cjs');
const ROUTES = PAGES.slice(0, PAGES.indexOf('settings') + 1); // (what follows is this script's own arguments)

const [cmd, ...args] = process.argv.slice(2);
const opt = (name, dflt) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : dflt);
const base = opt('base', 'http://localhost:5480');
const dir = opt('dir', path.join(os.tmpdir(), 'tabiya-speed'));
const sizes = opt('sizes', 'phone,computer').split(',');
const only = opt('only') && new RegExp(opt('only'), 'i');
const [part, parts] = opt('part', '1/1').split('/').map(Number);
const over = Number(opt('over', 100));
const SEED = path.join(dir, 'seed.json');
const mid = (xs) => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)];
const slowOf = (xs) => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) * 0.9)];

/** In the page: times a press or a change of page. */
function watch() {
  const S = (window.__speed = { t: 0, first: 0, last: 0, lastEl: '', ev: [], long: 0, trail: [] });
  // (Not what's drawn out of sight either, behind the copy of a page you go back to: components/usePageTurn.)
  // Things that change by themselves: clocks, the engine's lines, bars that fill, pieces on their way (and, below, the
  // panes' own scrollbars and focus).
  const own = '.engine, .engine-lines, .sf-lines, [class*=clock], [class*=timer], .answer-clock, .eval-bar, .evalbar, .ph-lines, .studio-engine, cg-container, .progress, [role=timer], [class*=thinking], .confetti, canvas, [data-engine], [data-turn]';
  new MutationObserver((list) => {
    const now = performance.now();
    const m = list.find((x) => { const el = x.target.nodeType === 1 ? x.target : x.target.parentElement; return el && document.body?.contains(el) && !el.closest(own) && !el.matches('.dv-scrollable, .dv-groupview'); });
    if (!m) return;
    if (!S.first) { S.first = -1; requestAnimationFrame(() => setTimeout(() => (S.first = performance.now()))); }
    S.last = now;
    const el = m.target.nodeType === 1 ? m.target : m.target.parentElement;
    let more = 0;
    for (const x of list) for (const n of x.addedNodes) if (n.nodeType === 1 && n.isConnected && !n.closest(own)) more += 1 + n.getElementsByTagName('*').length;
    S.trail.push([Math.round(now - S.t), 0, list.length, more]);
    S.lastEl = `${el.tagName.toLowerCase()}.${String(el.className?.baseVal ?? el.className).split(' ').slice(0, 2).join('.')}`;
    S.trail[S.trail.length - 1][1] = S.lastEl;
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'open', 'aria-selected', 'aria-expanded', 'aria-pressed', 'aria-checked'] });
  // When most of what it brings is there: nine tenths of the new elements (or the last change, when it brings none).
  S.shown = () => {
    const all = S.trail.reduce((n, x) => n + x[3], 0);
    let n = 0;
    for (const x of S.trail) if ((n += x[3]) >= all * 0.9 && (all || x === S.trail[S.trail.length - 1])) return x[0];
    return 0;
  };
  try {
    new PerformanceObserver((l) => l.getEntries().forEach((e) => S.ev.push([e.name, e.startTime, e.duration, e.processingEnd - e.startTime, e.processingEnd - e.processingStart]))).observe({ type: 'event', durationThreshold: 16, buffered: true });
    new PerformanceObserver((l) => l.getEntries().forEach((e) => e.startTime + e.duration > S.t && (S.long += e.duration))).observe({ type: 'longtask' });
  } catch {}
  window.addEventListener('pointerdown', (e) => { S.downAt = e.timeStamp; }, true);
  window.addEventListener('click', (e) => { if (!S.t) S.t = e.timeStamp; }, true);
  S.arm = () => { S.t = 0; S.first = 0; S.last = 0; S.ev = []; S.long = 0; S.lastEl = ''; S.trail = []; };
}

/** In the page: what can be pressed on it now, each with a name that stays the same from screen to screen. */
function pressables() {
  const seen = new Map();
  const out = [];
  for (const el of document.querySelectorAll('button, a[href], summary, [role=tab], [role=button], input[type=checkbox], input[type=radio], label.switch')) {
    if (el.disabled || el.closest('[aria-hidden=true], [inert]')) continue;
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    if (r.width < 4 || r.height < 4 || st.visibility === 'hidden' || (st.opacity === '0' && el.tagName !== 'INPUT') || st.pointerEvents === 'none') continue;
    if (el.tagName === 'A' && (el.target === '_blank' || !/^#|^\.?\/?#/.test(el.getAttribute('href')))) continue;
    const text = (el.getAttribute('aria-label') || el.innerText || el.closest('label')?.innerText || el.title || '').replace(/\s+/g, ' ').trim();
    const cls = String(el.className).split(' ').filter((c) => c && !/^(active|on|chosen|current|open|picked|sel|selected)$/.test(c)).slice(0, 2).join('.');
    // (A move, a line or a day of a chart, a number, a name in a list: one stands for all of them.)
    const kind = /^(\d+\.+ ?)?([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8]|O-O)/.test(text) ? '<move>' : /^Line \d/.test(text) ? '<line>' : /^(\w{3}, )?(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\w* \d/.test(text) ? '<day>' : text.replace(/\d[\d.,:%/+−-]*/g, '#').slice(0, 40);
    const inList = el.closest('table, ul, ol, .ml, [role=listbox]');
    const sig = `${el.tagName.toLowerCase()}.${cls}|${inList && cls ? '' : kind}`;
    const n = seen.get(sig) ?? 0;
    seen.set(sig, n + 1);
    if (n) continue;
    el.setAttribute('data-speed', String(out.length));
    out.push({ i: out.length, sig, text: text.slice(0, 60) });
  }
  return out;
}

async function start(size, from) {
  const at = fs.mkdtempSync(path.join(os.tmpdir(), 'speed-'));
  fs.cpSync(path.join(dir, 'profile'), at, { recursive: true });
  const ctx = await chromium.launchPersistentContext(at, { ...(size === 'phone' ? { ...devices['iPhone 13'], defaultBrowserType: undefined, viewport: { width: 390, height: 844 } } : { viewport: { width: 1280, height: 800 } }), serviceWorkers: 'block' });
  // (A page of the app's only: a login that couldn't be opened has no storage, and said so as a page error.)
  await ctx.addInitScript(() => { try { localStorage.setItem('tabiya:fake-network', '1'); } catch { /* not the app */ } });
  await ctx.addInitScript(watch);
  await ctx.route('**/*', (r) => (new URL(r.request().url()).host === new URL(base).host ? r.continue() : r.abort()));
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  ctx.on('page', (p) => p !== page && p.close().catch(() => {}));
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
  page.on('pageerror', (e) => console.log(`${size} · PAGE ERROR (${from()}): ${e.message.slice(0, 160)}`));
  await page.goto(`${base}/#/`);
  await page.waitForTimeout(4000); // (the other pages' chunks come in by themselves two seconds after the start)
  return { page, stop: async () => { await ctx.close(); fs.rmSync(at, { recursive: true, force: true }); } };
}

/** Until the page has been quiet for `quiet` ms since the press (or `max`). */
const settle = (page, quiet = 250, max = 4000) => page.evaluate(([quiet, max]) => new Promise((ok) => { const t0 = performance.now(); const S = window.__speed; const f = () => { const now = performance.now(); if (now - t0 > max || (now - t0 > quiet && now - Math.max(S.last, S.first, t0) > quiet)) ok(); else setTimeout(f, 30); }; f(); }), [quiet, max]);

/** What's remembered on the device (the tab you left a page on), back to how it was: a button that changes it can be pressed many times. */
const asAtStart = (page, kept) => page.evaluate((kept) => { localStorage.clear(); for (const [k, v] of kept) localStorage.setItem(k, v); }, kept);

/** The views of a size: [the steps from one that opens its own page, up to it]. */
function listOf(size, s, every = false) {
  const all = [...ROUTES.map((r) => ({ name: `#/${r}`, go: r })), ...more(s).filter((v) => !v.only || v.only === size), ...views(s).filter((v) => !v.typing && (size === 'phone' || !phoneOnly(v))),
    { name: 'a chapter’s page: Coverage', go: `repertoire?scope=${encodeURIComponent(s.chapters.caro)}&view=coverage`, expect: 'button:text-is("Re-run Coverage")' }];
  const out = [];
  let steps = [];
  for (const v of all) {
    steps = v.go !== undefined || v.end ? [v] : [...steps, v];
    out.push({ name: v.name, steps });
  }
  return out.filter((v) => every || !only || only.test(v.name));
}

async function openView(page, v, timed) {
  let t;
  // (A press that led out of the app, to a login the network's stand-ins don't answer: back in first. Every view after
  // it had no buttons.)
  if (!page.url().startsWith(base)) { await page.goto(`${base}/#/`); await page.waitForTimeout(1200); }
  for (const [k, st] of v.steps.entries()) {
    const last = k === v.steps.length - 1;
    if (st.end) {
      await page.goto(`${base}/scripts/bench/speedSeed.html`);
      await page.waitForFunction(() => window.__end);
      const go = await page.evaluate(([fn, a]) => window.__end(fn, a), [st.end[0], st.end.slice(1)]);
      await page.goto(`${base}/#/${go}`);
      await page.waitForTimeout(1200);
    } else if (st.go !== undefined) {
      // From a quiet page elsewhere, so a view already open is opened again.
      await page.evaluate((away) => (location.hash = away), st.go.startsWith('settings') ? '#/plan' : '#/settings?s=data');
      await settle(page, 150, 2500);
      await page.evaluate((h) => { const S = window.__speed; S.arm(); S.t = performance.now(); location.hash = '#/' + h; }, st.go);
      await settle(page);
      if (last && timed) t = await page.evaluate(() => { const S = window.__speed; return { answers: S.first - S.t, shown: S.shown(), done: S.last - S.t, last: S.lastEl, long: S.long, trail: S.trail }; });
    }
    // (A page that crashed is quick too.)
    if (await page.getByText('This page hit an error').count()) throw new Error('the page hit an error');
    if (st.tab !== undefined) await (typeof st.tab === 'number' ? page.locator('.ps-tabs [role=tab]').nth(st.tab - 1) : page.locator('.ps-tabs [role=tab]', { hasText: st.tab }).first()).click({ timeout: 3000 });
    if (st.play) await playMove(page, st.play);
    for (const c of [st.click ?? []].flat()) await page.locator(c).first().click({ timeout: 3000 });
    if (st.clickIf && (await page.locator(st.clickIf).count())) await page.locator(st.clickIf).first().click({ timeout: 3000 });
    if (st.key) await page.keyboard.press(st.key);
    if (st.expect) await page.locator(st.expect).first().waitFor({ state: 'attached', timeout: 8000 });
  }
  return t;
}

/** One press of the button with that name on the view as it stands: its times, or why not. */
async function press(page, size, sig) {
  // (A game that plays itself up to its question takes a moment to show the buttons.)
  let b;
  for (let i = 0; i < 12 && !b; i++) { if (i) await page.waitForTimeout(250); b = (await page.evaluate(pressables)).find((x) => x.sig === sig); }
  if (!b) return { gone: true };
  const el = page.locator(`[data-speed="${b.i}"]`).first();
  // (In a fold that's closed: opened first.)
  await el.evaluate((e) => { for (let d = e.parentElement?.closest('details:not([open])'); d; d = d.parentElement?.closest('details:not([open])')) if (e !== d.firstElementChild) d.open = true; else break; }).catch(() => {});
  await el.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => {});
  await settle(page, 80, 600);
  const spot = () => el.evaluate((e) => { const r = e.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const hit = document.elementFromPoint(x, y); return { x, y, on: hit ? `${hit.tagName.toLowerCase()}.${String(hit.className?.baseVal ?? hit.className).split(' ').slice(0, 2).join('.')}` : `off the screen at ${Math.round(x)},${Math.round(y)}`, ok: !!hit && (e.contains(hit) || hit.contains(e) || !!hit.closest('label')?.contains(e)) }; }).catch(() => undefined);
  let at = await spot();
  // (Under a bar that stays put: once more from the middle of the screen.)
  if (at && !at.ok) { await el.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'center' })).catch(() => {}); await settle(page, 80, 600); at = await spot(); }
  if (!at) return { gone: true };
  if (!at.ok) return { covered: at.on };
  await page.evaluate(() => window.__speed.arm());
  if (size === 'phone') await page.touchscreen.tap(at.x, at.y);
  else await page.mouse.click(at.x, at.y);
  await settle(page).catch(() => {});
  return page.evaluate(() => {
    const S = window.__speed;
    const evs = S.ev.filter((e) => ['pointerdown', 'pointerup', 'click', 'mousedown', 'mouseup', 'touchstart', 'touchend'].includes(e[0]));
    return { answers: Math.max(0, ...evs.map((e) => e[2])), work: Math.round(Math.max(0, ...evs.map((e) => e[3]))), own: Math.round(evs.reduce((n, e) => n + e[4], 0)), shown: S.shown(), done: S.t && S.last > S.t ? S.last - S.t : 0, last: S.lastEl, long: S.long, trail: S.trail };
  }).catch(() => ({ left: true }));
}

/**
 * Where a press's time goes, from the browser's own trace, in ms up to the first frame after it: `script` (the app's own
 * code), `style` (matching the stylesheet's rules), `layout`, `paint`, `gc`; and `wait`, before the press reached the page.
 */
async function traced(page, run) {
  const cdp = await page.context().newCDPSession(page);
  const evs = [];
  cdp.on('Tracing.dataCollected', (d) => evs.push(...d.value));
  await cdp.send('Tracing.start', { transferMode: 'ReportEvents', categories: 'devtools.timeline,v8' });
  const r = await run();
  const over = new Promise((ok) => cdp.once('Tracing.tracingComplete', ok));
  await cdp.send('Tracing.end');
  await over;
  await cdp.detach();
  if (opt('raw')) fs.writeFileSync(path.join(opt('raw'), `${Date.now()}.json`), JSON.stringify({ r, evs }));
  const click = evs.filter((e) => e.name === 'EventDispatch' && e.args?.data?.type === 'click').sort((a, b) => b.dur - a.dur)[0];
  if (!click) return r;
  const mine = evs.filter((e) => e.pid === click.pid && e.tid === click.tid && e.ph === 'X' && e.dur >= 0 && e.ts >= click.ts).sort((a, b) => a.ts - b.ts || b.dur - a.dur);
  const end = mine.find((e) => e.name === 'Commit' && e.ts > click.ts + click.dur);
  const to = end ? end.ts + end.dur : click.ts + click.dur;
  const KIND = { UpdateLayoutTree: 'style', RecalcStyle: 'style', Layout: 'layout', PrePaint: 'paint', Paint: 'paint', Layerize: 'paint', Commit: 'paint', UpdateLayer: 'paint', MinorGC: 'gc', MajorGC: 'gc', 'V8.GCScavenger': 'gc', EventDispatch: 'script', FunctionCall: 'script', FireAnimationFrame: 'script', TimerFire: 'script', RunMicrotasks: 'script', 'v8.callFunction': 'script' };
  // (Each one's own time: what's inside it is counted as itself.)
  const own = { script: 0, style: 0, layout: 0, paint: 0, gc: 0 };
  const open = [];
  const styled = [];
  for (const e of mine) {
    if (e.ts >= to || !KIND[e.name]) continue;
    while (open.length && open[open.length - 1].till <= e.ts) open.pop();
    own[KIND[e.name]] += e.dur;
    if (open.length) own[open[open.length - 1].kind] -= e.dur;
    open.push({ till: e.ts + e.dur, kind: KIND[e.name] });
    if (e.name === 'UpdateLayoutTree') styled.push(e.args?.elementCount);
  }
  for (const k of Object.keys(own)) own[k] = Math.round(own[k] / 100) / 10;
  return { ...r, parts: { frame: Math.round((to - click.ts) / 100) / 10, ...own, restyled: styled } };
}

/** (Pressed last: what they take away the other views need.) */
const LAST = /delete|remove|reset|erase|clear|sign out|drop|start over|disconnect|forget|import|restore|wipe|\bdisable\b|all my data|discard/i;

(async () => {
  if (cmd === 'build') return void execFileSync('npx', ['vite', 'build', '-c', 'scripts/bench/speed.config.mjs', '--outDir', opt('out'), '--emptyOutDir'], { stdio: 'inherit' });
  if (cmd === 'seed') {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const ctx = await chromium.launchPersistentContext(path.join(dir, 'profile'), { serviceWorkers: 'block' });
    const page = ctx.pages()[0];
    page.on('pageerror', (e) => console.log('page error:', e.message));
    await page.goto(`${base}/scripts/bench/speedSeed.html`);
    await page.waitForFunction(() => window.__seed);
    const r = await page.evaluate(() => window.__seed());
    fs.writeFileSync(SEED, JSON.stringify(r.s));
    // (Opened once, so what's only worked out the first time is.)
    await page.evaluate(() => localStorage.setItem('tabiya:fake-network', '1'));
    await page.goto(`${base}/#/`);
    await page.waitForTimeout(8000);
    console.log('seeded', JSON.stringify(r.counts));
    return ctx.close();
  }
  const s = JSON.parse(fs.readFileSync(SEED, 'utf8'));
  const out = [];
  if (cmd === 'pages') {
    const runs = Number(opt('runs', 5));
    await Promise.all(sizes.map(async (size) => {
      let on = '';
      const { page, stop } = await start(size, () => on);
      for (const v of listOf(size, s).filter((v) => v.steps[v.steps.length - 1].go !== undefined)) {
        on = v.name;
        const ts = [];
        for (let i = 0; i < runs; i++) { try { ts.push(await openView(page, v, true)); } catch (e) { console.log(`${size} · ${v.name}: NOT OPENED: ${e.message.split('\n')[0]}`); break; } }
        if (ts.length) out.push({ size, view: v.name, answers: mid(ts.map((t) => t.answers)), shown: mid(ts.map((t) => t.shown)), trail: ts[ts.length - 1].trail, done: mid(ts.map((t) => t.done)), long: mid(ts.map((t) => t.long)), last: ts[0].last, slow: slowOf(ts.map((t) => t.done)) });
      }
      await stop();
    }));
    out.sort((a, b) => b.answers - a.answers);
    console.log('answers shown done');
    for (const r of out) console.log(`${r.answers.toFixed(0).padStart(5)} ${r.shown.toFixed(0).padStart(5)} ${r.done.toFixed(0).padStart(5)}  ${r.size} · ${r.view}  (${r.last})${args.includes('--why') ? why(r.trail) : ''}`);
  }
  if (cmd === 'clicks') {
    await Promise.all(sizes.map(async (size) => {
      let on = '';
      let { page, stop } = await start(size, () => on);
      const seen = new Set();
      const later = [];
      const one = async (v, b, fresh) => {
        on = `${v.name}: ${b.text}`;
        try {
          if (!fresh) await openView(page, v);
          const r = await press(page, size, b.sig);
          out.push({ size, view: v.name, sig: b.sig, text: b.text, ...r });
        } catch (e) { out.push({ size, view: v.name, sig: b.sig, text: b.text, failed: e.message.split('\n')[0] }); await page.goto(`${base}/#/`).catch(() => {}); await page.waitForTimeout(800); }
      };
      const list = listOf(size, s).filter((_, i) => i % parts === part - 1);
      for (const v of list) {
        let found;
        const look = async () => { await openView(page, v); await settle(page); return (await page.evaluate(pressables)).filter((b) => !seen.has(b.sig)); };
        try { found = await look().catch(async () => { await stop(); ({ page, stop } = await start(size, () => on)); return look(); }); } catch (e) { console.log(`${size} · ${v.name}: NOT OPENED: ${e.message.split('\n')[0]}`); if (opt('shots')) await page.screenshot({ path: path.join(opt('shots'), `${size}-${v.name.replace(/\W+/g, '-')}.png`) }); continue; }
        if (!found.length && !(await page.evaluate(() => document.querySelectorAll('button, a[href]').length))) console.log(`${size} · ${v.name}: NOTHING ON THE PAGE`);
        for (const b of found) seen.add(b.sig);
        let fresh = true;
        for (const b of found) { if (LAST.test(b.text)) { later.push([v, b]); continue; } await one(v, b, fresh); fresh = false; }
        console.log(`${size} · ${v.name}: ${found.length}`);
      }
      for (const [v, b] of later) await one(v, b);
      await stop();
    }));
    if (opt('json')) fs.writeFileSync(opt('json'), JSON.stringify(out.map((r) => ({ ...r, trail: undefined }))));
    report(out);
  }
  // What an earlier run couldn't press (a screen that's different the second time: a question asked once, a session's
  // end), each from a fresh copy of the profile when the running one doesn't have it.
  if (cmd === 'rest') {
    const left = opt('json').split(',').flatMap((f) => JSON.parse(fs.readFileSync(f, 'utf8'))).filter((r) => r.answers === undefined && !r.left && (!only || only.test(r.view)));
    await Promise.all(sizes.map(async (size) => {
      let on = '';
      const all = new Map(listOf(size, s, true).map((v) => [v.name, v]));
      let at = await start(size, () => on);
      for (const b of left.filter((r) => r.size === size).filter((_, i) => i % parts === part - 1)) {
        on = `${b.view}: ${b.text}`;
        let r;
        for (const fresh of [false, true]) {
          if (fresh) { await at.stop(); at = await start(size, () => on); }
          try { await openView(at.page, all.get(b.view)); r = await press(at.page, size, b.sig); } catch (e) { r = { failed: e.message.split('\n')[0] }; }
          if (r.answers !== undefined || r.left) break;
        }
        out.push({ size, view: b.view, sig: b.sig, text: b.text, ...r });
        if (r.answers === undefined) console.log(`${size} · ${b.view} · ${b.text}: ${JSON.stringify(r).slice(0, 120)}`);
      }
      await at.stop();
    }));
    if (opt('out')) fs.writeFileSync(opt('out'), JSON.stringify(out.map((r) => ({ ...r, trail: undefined }))));
    report(out);
  }
  if (cmd === 'again') {
    const runs = Number(opt('runs', 20));
    const slow = opt('json').split(',').flatMap((f) => JSON.parse(fs.readFileSync(f, 'utf8'))).filter((r) => Math.max(r.answers ?? 0, args.includes('--done') ? (r.done ?? 0) : 0) > over && sizes.includes(r.size) && (!only || only.test(`${r.view}: ${r.text}`)));
    await Promise.all(sizes.map(async (size) => {
      let on = '';
      const { page, stop } = await start(size, () => on);
      const all = new Map(listOf(size, s, true).map((v) => [v.name, v]));
      const kept = await page.evaluate(() => Object.entries(localStorage));
      for (const r of slow.filter((r) => r.size === size)) {
        on = `${r.view}: ${r.text}`;
        const ts = [];
        let no = '';
        for (let i = 0; i < runs; i++) { try { await asAtStart(page, kept); await openView(page, all.get(r.view)); const go = () => press(page, size, r.sig); const t = args.includes('--parts') ? await traced(page, go) : await go(); if (t.answers !== undefined) ts.push(t); else no = t.covered ? `covered by ${t.covered}` : Object.keys(t).join(); } catch (e) { no = e.message.split('\n')[0]; } if (i > 2 && !ts.length) break; }
        if (ts.length) out.push({ ...r, answers: mid(ts.map((t) => t.answers)), shown: mid(ts.map((t) => t.shown)), done: mid(ts.map((t) => t.done)), work: mid(ts.map((t) => t.work)), own: mid(ts.map((t) => t.own)), n: ts.length, trail: ts[0].trail, parts: ts[0].parts && Object.fromEntries(Object.keys(ts[0].parts).map((k) => [k, k === 'restyled' ? ts[0].parts[k] : mid(ts.filter((t) => t.parts).map((t) => t.parts[k]))])) });
        if (ts.length && no) console.log(`${size} · ${r.view} · ${r.text}: pressed ${ts.length} of ${runs} times (${no})`);
        if (!ts.length) console.log(`${size} · ${r.view} · ${r.text}: not pressed again (${no})`);
      }
      await stop();
    }));
    if (opt('out')) fs.writeFileSync(opt('out'), JSON.stringify(out));
    report(out);
  }
})();

function report(out) {
  const done = out.filter((r) => r.answers !== undefined);
  console.log(`\n${done.length} pressed; ${out.length - done.length} not (gone, covered or left the page)`);
  console.log(`answers over ${over} ms: ${done.filter((r) => r.answers > over).length} · done over ${over} ms: ${done.filter((r) => r.done > over).length}\n answers shown  done  work`);
  for (const r of done.filter((r) => r.answers > over || r.done > over).sort((a, b) => b.answers - a.answers || b.done - a.done)) console.log(`${String(Math.round(r.answers)).padStart(6)} ${String(Math.round(r.shown ?? 0)).padStart(5)} ${String(Math.round(r.done)).padStart(5)} ${String(r.work ?? '').padStart(5)}  ${r.size} · ${r.view} · “${r.text}”${r.n ? ` ×${r.n}` : ''}  (${r.last})${args.includes('--why') ? why(r.trail) : ''}`);
}

/** What changed on the page after a press, when: "12 div.panel ×40", a line per 25 ms (for finding what a slow one waits for). */
function why(trail = []) {
  const by = new Map();
  for (const [t, el, n, more] of trail) { const k = `${Math.floor(t / 25) * 25} ${el}`; const [a, b] = by.get(k) ?? [0, 0]; by.set(k, [a + n, b + (more ?? 0)]); }
  return [...by].map(([k, [n, more]]) => `\n          ${k} ×${n}${more ? ` +${more}` : ''}`).join('');
}
