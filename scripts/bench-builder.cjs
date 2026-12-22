/*
 * Builder benchmark: how long the builder takes to show what you asked for, step by step, over many runs in a
 * profile seeded with made-up data (scripts/bench/builderSeed.ts: four chapters with hundreds of lines, 2,000 games).
 * Lichess's explorer is answered by a stub (scripts/bench/explorerStub.mjs: the same answer for a position every
 * time, instantly) and its cloud analysis says it doesn't know the position, so the network isn't what's measured;
 * Stockfish runs as it does on the site. Each time is from the input (the pointer or key going down) to the frame
 * after the change is drawn.
 *
 *   move  a move played on the board (half from the chapter, half new), until (1) the move list shows it, (2) the
 *         explorer shows the new position's rows, (3) Stockfish's first line, (4) the coverage numbers
 *   step  → and ← through a line (the move list, and the explorer's rows)
 *   open  a chapter opened from the Openings page, until the board and the explorer are up
 *   add   + Add line after a new move, and the explorer's + on a move (shown as added; then the coverage run
 *         worked out again, the gaps with it)
 *
 *   npx vite --port 5232 &                                     (the dev server: seeding imports the app's modules)
 *   node scripts/bench-builder.cjs seed [--base http://localhost:5232]
 *   (stop it; a production build on the same port, so the same origin and database:)
 *   npx vite build --outDir /tmp/b && npx vite preview --outDir /tmp/b --port 5232 &
 *   node scripts/bench-builder.cjs run [--base a[,b]] [--runs 100] [--steps move,step,open,add] [--view desktop|phone] [--cpu 1]
 *     --base a,b   two servers (before and after), their runs taken in turn so both see the same machine
 *   node scripts/bench-builder.cjs shot --out dir [--base …]    (the builder at 390x844 and 1280x800)
 *   node scripts/bench-builder.cjs prof --steps add [--runs 5]  (where the main thread's time goes in a step: the
 *         functions with the most time, their own and with what they call; best on a build made with --minify false)
 *
 * Profiles live in $TMPDIR/tabiya-builder-<port>; the seed's chapters and sample lines beside them (…-seed.json).
 */
const { chromium } = require('playwright');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

const [cmd, ...args] = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const bases = opt('base', 'http://localhost:5232').split(',');
const runs = Number(opt('runs', 100));
const cpu = Number(opt('cpu', 1));
const view = opt('view', 'desktop');
const steps = opt('steps', 'move,step,open,add').split(',');
const dirOf = (b) => opt('dir', path.join(os.tmpdir(), `tabiya-builder-${new URL(b).port}`));
const seedFile = (b) => `${dirOf(b)}-seed.json`;
const VIEWPORT = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };

const pct = (xs, p) => {
  const s = [...xs].filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return NaN;
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  return s[lo] + (s[Math.min(s.length - 1, lo + 1)] - s[lo]) * (i - lo);
};
const f = (x) => (Number.isFinite(x) ? x.toFixed(0) : '-');

/** In the page from its start: the time of the input, and of each thing asked for showing (then the frame after). */
function recorder() {
  const b = (window.__b = { spec: null, t0: null, hit: {}, paint: {}, seen: {} });
  const onInput = (e) => {
    if (b.spec && b.want && b.t0 == null) {
      b.t0 = e.timeStamp;
      b.want = false;
      check();
    }
  };
  for (const t of ['pointerdown', 'mousedown', 'keydown']) window.addEventListener(t, onInput, true);
  const text = (el) => (el ? el.textContent.trim() : '');
  const sanIs = (t, san) => t === san || (t.startsWith(san) && /^[!?]+$/.test(t.slice(san.length)));
  const shown = (name) => {
    if (b.hit[name] != null) return;
    b.hit[name] = performance.now();
    requestAnimationFrame(() => setTimeout(() => (b.paint[name] = performance.now()), 0));
  };
  function check() {
    if (!b.sawMap && document.querySelector('.map-page')) b.sawMap = `${location.hash} @ ${performance.now().toFixed(0)}`;
    const s = b.spec;
    if (!s || b.t0 == null) return;
    const current = [...document.querySelectorAll('.ml-move.current, .ms-move.current .ms-san')].map(text);
    const moves = s.san === undefined || current.some((t) => sanIs(t, s.san));
    if (s.want.includes('moves') && moves) shown('moves');
    if (s.want.includes('explorer') && moves) {
      const want = `${s.total.toLocaleString()} games`;
      if ([...document.querySelectorAll('.ex-total td[title]')].some((td) => td.title.startsWith(want))) shown('explorer');
    }
    if (s.want.includes('engine') && moves && document.querySelector('.engine-line:not(.empty)')) shown('engine');
    if (s.want.includes('coverage') && moves) {
      // The figure's position, where the box says it (data-at); else (an older build) once it's been "…" since the input.
      const box = document.querySelector('.coverage-box');
      if (box?.hasAttribute('data-at')) b.tagged = true;
      const t = text(box?.querySelector('.cov-stat b'));
      if (b.seen.last !== t) (b.seen.texts ??= []).push((b.seen.last = t));
      if (b.tagged) {
        if (t && t !== '…' && s.place && box?.getAttribute('data-at')?.startsWith(`${s.place} `)) shown('coverage');
      } else if (t === '…') b.seen.dots = true;
      else if (t && (b.seen.dots || s.settle)) shown('coverage');
    }
    if (s.want.includes('board') && document.querySelector('cg-board piece') && document.querySelector('.ex-total')) shown('board');
    if (s.want.includes('msg') && [...document.querySelectorAll('.badge.good')].some((e) => text(e).startsWith('Added'))) shown('msg');
    if (s.want.includes('added')) {
      const msg = [...document.querySelectorAll('.badge.good')].some((e) => text(e).startsWith('Added'));
      const cur = document.querySelector('.ml-move.current');
      if (msg && cur && !cur.classList.contains('out')) shown('added');
    }
    if (s.want.includes('saved')) {
      const cur = document.querySelector('.ml-move.current');
      if (cur && sanIs(text(cur), s.san) && !cur.classList.contains('out')) shown('saved');
    }
    if (s.want.includes('gaps')) {
      const updating = [...document.querySelectorAll('.coverage-box .muted.small')].some((e) => text(e) === 'updating…') || !!document.querySelector('.gap-btn[disabled]');
      if (updating) b.seen.updating = true;
      else if (b.seen.updating || s.settle) shown('gaps');
    }
  }
  b.arm = (spec, now) => {
    b.spec = spec;
    b.hit = {};
    b.paint = {};
    b.seen = {};
    b.t0 = now ? performance.now() : null;
    b.want = !now;
    check();
  };
  b.state = () => ({ t0: b.t0, hit: b.hit, paint: b.paint, texts: b.seen.texts });
  new MutationObserver(check).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
  const loop = () => {
    check();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

let stub;
async function open(b) {
  stub ??= await import(pathToFileURL(path.join(__dirname, 'bench', 'explorerStub.mjs')).href);
  const ctx = await chromium.launchPersistentContext(dirOf(b), { viewport: VIEWPORT[view], serviceWorkers: 'block', ...(view === 'phone' ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  await ctx.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.host === new URL(b).host) return r.continue();
    if (u.hostname === 'explorer.lichess.org') {
      const fen = u.searchParams.get('fen') ?? '';
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stub.stubAnswer(fen)) });
    }
    // Lichess's cloud analysis doesn't know the position: Stockfish here works it out.
    if (u.hostname === 'lichess.org' && u.pathname === '/api/cloud-eval') return r.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"Not found"}' });
    return r.abort();
  });
  await ctx.addInitScript(recorder);
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  page.on('pageerror', (e) => console.error('page error:', e.message));
  if (cpu > 1) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: cpu });
  const seed = JSON.parse(fs.readFileSync(seedFile(b), 'utf8'));
  return { b, ctx, page, seed };
}

/** Wait until everything asked for has been drawn (or `max` ms): the times from the input, ms. */
async function waitFor(page, want, max = 20_000) {
  const t = Date.now();
  for (;;) {
    const s = await page.evaluate(() => window.__b.state());
    if (s.t0 != null && want.every((w) => s.paint[w] != null)) return Object.fromEntries(want.map((w) => [w, s.paint[w] - s.t0]));
    if (Date.now() - t > max) {
      if (args.includes('--debug')) console.error('timed out:', want.filter((w) => s.paint[w] == null), 'coverage texts:', s.texts);
      return Object.fromEntries(want.map((w) => [w, s.t0 != null && s.paint[w] != null ? s.paint[w] - s.t0 : NaN]));
    }
    await page.waitForTimeout(30);
  }
}

/** The builder at a line, with everything about the position shown and the coverage run up to date. */
async function at(h, chapter, sans) {
  const { page } = h;
  const hash = `#/repertoire/${chapter}${sans.length ? `?line=${encodeURIComponent(sans.join(' '))}` : ''}`;
  await page.evaluate((x) => (window.location.hash = x), hash);
  await page.waitForTimeout(80);
  await page.evaluate((spec) => window.__b.arm(spec, true), { san: sans[sans.length - 1], total: h.seed.totals[sans.join(' ')] ?? 0, place: h.seed.places[sans.join(' ')], want: ['moves', 'explorer', 'coverage', 'gaps'], settle: true });
  await waitFor(page, ['moves', 'explorer', 'coverage', 'gaps'], 30_000);
  await page.waitForTimeout(250);
}

/** The middle of a square, on the screen. */
async function square(page, sq, orientation) {
  const r = await page.evaluate(() => {
    const el = document.querySelector('cg-board');
    const x = el.getBoundingClientRect();
    return { left: x.left, top: x.top, width: x.width, height: x.height };
  });
  const file = sq.charCodeAt(0) - 97;
  const rank = Number(sq[1]) - 1;
  const col = orientation === 'white' ? file : 7 - file;
  const row = orientation === 'white' ? 7 - rank : rank;
  return { x: r.left + ((col + 0.5) * r.width) / 8, y: r.top + ((row + 0.5) * r.height) / 8 };
}

async function playOnBoard(h, uci, orientation, arm) {
  const { page } = h;
  const a = await square(page, uci.slice(0, 2), orientation);
  const z = await square(page, uci.slice(2, 4), orientation);
  await page.mouse.click(a.x, a.y);
  await page.waitForTimeout(60);
  await page.evaluate((spec) => window.__b.arm(spec), arm);
  await page.mouse.click(z.x, z.y);
}

const STEPS = {
  async move(h, i) {
    const s = h.seed.samples[i % h.seed.samples.length];
    const ch = h.seed.chapters.find((c) => c.id === s.chapter);
    // Half from the chapter, half a move it doesn't have.
    const m = i % 2 === 0 ? s.next : s.fresh;
    await at(h, s.chapter, s.line);
    const want = ['moves', 'explorer', 'engine', 'coverage'];
    await playOnBoard(h, m.uci, ch.color, { san: m.san, total: m.total, place: m.place, want });
    const t = await waitFor(h.page, want);
    return { [`move: moves`]: t.moves, [`move: explorer`]: t.explorer, [`move: Stockfish`]: t.engine, [`move: coverage`]: t.coverage };
  },
  async step(h, i) {
    const s = h.seed.samples[i % h.seed.samples.length];
    await at(h, s.chapter, s.line);
    const { page } = h;
    const back = s.line[s.line.length - 2];
    await page.evaluate((spec) => window.__b.arm(spec), { san: back, total: h.seed.totals[s.line.slice(0, -1).join(' ')], want: ['moves', 'explorer'] });
    await page.keyboard.press('ArrowLeft');
    const t1 = await waitFor(page, ['moves', 'explorer']);
    await page.waitForTimeout(400);
    await page.evaluate((spec) => window.__b.arm(spec), { san: s.line[s.line.length - 1], total: h.seed.totals[s.line.join(' ')], want: ['moves', 'explorer'] });
    await page.keyboard.press('ArrowRight');
    const t2 = await waitFor(page, ['moves', 'explorer']);
    return { '←: moves': t1.moves, '←: explorer': t1.explorer, '→: moves': t2.moves, '→: explorer': t2.explorer };
  },
  async open(h, i) {
    // A chapter's builder from its overview (Openings, the chapter picked: Open in builder), and every other run
    // all of a color's chapters from the color's overview (Open all White / Black).
    const ch = h.seed.chapters[Math.floor(i / 2) % h.seed.chapters.length];
    const whole = i % 2 === 1;
    const { page } = h;
    await page.evaluate((x) => (window.location.hash = x), `#/repertoire?scope=${whole ? ch.color : ch.id}`);
    await page.waitForTimeout(1500);
    const link = page.locator(whole ? `a[href^="#/repertoire/${ch.color}"]` : `a[href^="#/repertoire/${ch.id}"]`).first();
    if (!(await link.count())) throw new Error(`No link to the builder on ${whole ? ch.color : ch.name}'s overview`);
    await link.scrollIntoViewIfNeeded();
    await page.evaluate((spec) => window.__b.arm(spec), { want: ['board'] });
    await link.click();
    const t = await waitFor(page, ['board']);
    return { [whole ? 'open all of a color: board and explorer' : 'open a chapter: board and explorer']: t.board };
  },
  async add(h, i) {
    const { page } = h;
    // (--offset: other lines than last time, in a profile not seeded again since: a move added stays added.)
    const s = h.seed.samples[(i * 7 + 3 + Number(opt('offset', 0))) % h.seed.samples.length];
    const ch = h.seed.chapters.find((c) => c.id === s.chapter);
    await at(h, s.chapter, s.line);
    const out = {};
    if (i % 2 === 0) {
      // + Add line, after a move the chapter doesn't have.
      await playOnBoard(h, s.fresh.uci, ch.color, { san: s.fresh.san, total: s.fresh.total, want: ['moves', 'explorer'] });
      await waitFor(page, ['moves', 'explorer']);
      await page.waitForTimeout(300);
      const btn = page.locator('.moves-head button.primary', { hasText: 'Add line' }).first();
      if (!(await btn.count())) return {}; // (added in an earlier run)
      const want = args.includes('--shown') ? ['msg', 'added'] : ['msg', 'added', 'gaps'];
      await page.evaluate((spec) => window.__b.arm(spec), { san: s.fresh.san, want });
      await btn.click();
      const t = await waitFor(page, want, 60_000);
      out['Add line: shown'] = t.added;
      if (args.includes('--shown')) out['Add line: its message'] = t.msg;
      out['Add line: gaps updated'] = t.gaps;
    } else {
      // The explorer's + on a move the chapter doesn't have.
      const row = page.locator('.explorer table.data tbody tr', { has: page.locator('b.san', { hasText: new RegExp(`^${s.fresh.san.replace(/[+]/g, '\\+')}$`) }) }).first();
      const plus = row.locator('button[title="Add this move to the repertoire"]');
      if (!(await plus.count())) return {};
      const want = args.includes('--shown') ? ['saved'] : ['saved', 'gaps'];
      await page.evaluate((spec) => window.__b.arm(spec), { san: s.fresh.san, want });
      await plus.click();
      const t = await waitFor(page, want, 60_000);
      out['explorer +: shown'] = t.saved;
      out['explorer +: gaps updated'] = t.gaps;
    }
    return out;
  },
};

(async () => {
  if (cmd === 'seed') {
    for (const b of bases) {
      fs.rmSync(dirOf(b), { recursive: true, force: true });
      const ctx = await chromium.launchPersistentContext(dirOf(b), { serviceWorkers: 'block' });
      const page = ctx.pages()[0] ?? (await ctx.newPage());
      page.on('pageerror', (e) => console.error('page error:', e.message));
      // A page of the origin that isn't the app (nothing else has the database open).
      await page.goto(`${b}/package.json`);
      const t = Date.now();
      const out = await page.evaluate(async () => {
        const m = await import('/scripts/bench/builderSeed.ts');
        const counts = await m.seed();
        return { counts, sample: await m.samples() };
      });
      fs.writeFileSync(seedFile(b), JSON.stringify(out.sample));
      console.log(`Seeded ${b} in ${((Date.now() - t) / 1000).toFixed(1)} s:`, out.counts, `${out.sample.samples.length} sample lines`);
      await ctx.close();
    }
    return;
  }

  if (cmd === 'shot') {
    const out = opt('out', path.join(os.tmpdir(), 'builder-shots'));
    fs.mkdirSync(out, { recursive: true });
    const h = await open(bases[0]);
    const s = h.seed.samples[0];
    await h.page.goto(`${bases[0]}/#/repertoire/${s.chapter}`);
    await h.page.waitForTimeout(2000);
    await at(h, s.chapter, s.line);
    await h.page.screenshot({ path: path.join(out, `builder-${view}.png`) });
    await h.ctx.close();
    return;
  }

  if (cmd === 'prof') {
    const h = await open(bases[0]);
    await h.page.goto(`${bases[0]}/#/repertoire/${h.seed.chapters[0].id}`);
    await h.page.waitForTimeout(3000);
    const cdp = await h.ctx.newCDPSession(h.page);
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    for (const step of steps) {
      const self = new Map();
      const total = new Map();
      let all = 0;
      // Profiled from the input to the end of the run (the waiting before it isn't counted: armed runs only).
      const orig = h.page.evaluate.bind(h.page);
      for (let r = 0; r < runs; r++) {
        let on = false;
        h.page.evaluate = async (fn, arg) => {
          const out = await orig(fn, arg);
          if (!on && typeof arg === 'object' && arg && arg.want && !arg.settle && (step !== 'add' || arg.want.includes('added') || arg.want.includes('saved'))) {
            on = true;
            await cdp.send('Profiler.start');
          }
          return out;
        };
        await STEPS[step](h, r).catch((e) => console.error(e.message));
        h.page.evaluate = orig;
        if (args.includes('--debug')) console.log('map-page seen:', await orig(() => window.__b.sawMap));
        if (!on) continue;
        const { profile } = await cdp.send('Profiler.stop');
        if (opt('save')) fs.writeFileSync(`${opt('save')}-${step}-${r}.cpuprofile`, JSON.stringify(profile));
        const parent = new Map();
        const byId = new Map(profile.nodes.map((n) => [n.id, n]));
        for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
        const keyOf = (n) => `${n.callFrame.functionName || '(anonymous)'}  ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber + 1}`;
        profile.samples.forEach((id, i) => {
          const dt = (profile.timeDeltas[i] ?? 0) / 1000;
          const n = byId.get(id);
          if (n.callFrame.functionName === '(idle)' || n.callFrame.functionName === '(program)') return;
          all += dt;
          self.set(keyOf(n), (self.get(keyOf(n)) ?? 0) + dt);
          const seen = new Set();
          for (let x = id; x !== undefined; x = parent.get(x)) {
            const k = keyOf(byId.get(x));
            if (seen.has(k)) continue;
            seen.add(k);
            total.set(k, (total.get(k) ?? 0) + dt);
          }
        });
      }
      const top = (m) => [...m].sort((a, b) => b[1] - a[1]).slice(0, Number(opt('top', 25))).map(([k, v]) => `  ${(v / runs).toFixed(1).padStart(8)}  ${k}`).join('\n');
      console.log(`\n${step}: ${(all / runs).toFixed(0)} ms of the main thread per run (busy, not idle)\n\nOwn time, ms per run:\n${top(self)}\n\nWith what it calls, ms per run:\n${top(total)}`);
    }
    await h.ctx.close();
    return;
  }

  if (cmd === 'run') {
    const all = [];
    for (const b of bases) {
      const h = await open(b);
      await h.page.goto(`${b}/#/repertoire/${h.seed.chapters[0].id}`);
      await h.page.waitForTimeout(3000);
      all.push({ h, out: {} });
    }
    for (const step of steps) {
      // One untimed run first (the page's code, the engine starting).
      for (const a of all) await STEPS[step](a.h, runs).catch((e) => console.error(`${step} (untimed):`, e.message));
      for (let r = 0; r < runs; r++) {
        for (const a of all) {
          try {
            const t = await STEPS[step](a.h, r);
            for (const [k, v] of Object.entries(t)) (a.out[k] ??= []).push(v);
          } catch (e) {
            console.error(`${step} run ${r} on ${a.h.b}:`, e.message.split('\n')[0]);
            await a.h.page.screenshot({ path: path.join(os.tmpdir(), `bench-builder-error-${step}-${r}.png`) }).catch(() => {});
          }
        }
        if ((r + 1) % 10 === 0) process.stderr.write(`${step}: ${r + 1}/${runs}\n`);
      }
    }
    console.log(`\nBuilder, ${view} ${VIEWPORT[view].width}x${VIEWPORT[view].height}, CPU ×${cpu}, ${runs} runs per step; ms from the input to the frame after it shows`);
    for (const a of all) {
      console.log(`\n${a.h.b}`);
      console.log('   median     p90     max   (n)  step');
      for (const [k, xs] of Object.entries(a.out)) {
        const ok = xs.filter(Number.isFinite);
        console.log(`  ${f(pct(ok, 0.5)).padStart(7)} ${f(pct(ok, 0.9)).padStart(7)} ${f(Math.max(...ok)).padStart(7)} ${`(${ok.length})`.padStart(5)}  ${k}${ok.length < xs.length ? `  [${xs.length - ok.length} timed out]` : ''}`);
      }
    }
    const json = opt('json');
    if (json) fs.writeFileSync(json, JSON.stringify(all.map((a) => ({ base: a.h.b, view, cpu, runs, out: a.out }))));
    for (const a of all) await a.h.ctx.close();
    return;
  }
  console.error('Usage: node scripts/bench-builder.cjs seed | run | shot  [--base …] (see the top of this file)');
  process.exit(1);
})();
