#!/usr/bin/env node
/*
 * Show a change on the real app: Tabiya's dev server with the network stand-ins and the sample profile,
 * optionally a stylesheet (and a page script) injected, and the standard screens taken at phone and computer size.
 * How to use it is in SKILL.md, next to this file. In short:
 *
 *   node .claude/skills/show-on-real-app/harness.cjs --port 5450 --out <folder outside the repo> \
 *     [--css change.css] [--js change.js] [--pairs] [--labels "Today,After"] \
 *     [--devices phone,desk] [--screens home,puzzle,puzzle-solved,games] [--fresh]
 *
 * --pairs (with --css or --js) takes each screen twice, as the app is and with the change, from the same saved
 * state, and puts them side by side, labeled. It writes PNGs (and JPEG pairs) plus measure.json: per shot the
 * board's top and width, whether the page scrolls sideways, and any page errors.
 */
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) continue;
  const next = process.argv[i + 1];
  args[a.slice(2)] = next && !next.startsWith('--') ? (i++, next) : true;
}
const PORT = Number(args.port || 5450);
const BASE = `http://localhost:${PORT}/`;
if (!args.out) {
  console.error('Give --out <folder> (outside the repo, e.g. your scratchpad).');
  process.exit(1);
}
const OUT = path.resolve(args.out);
fs.mkdirSync(OUT, { recursive: true });
const CSS = args.css ? fs.readFileSync(args.css, 'utf8') : '';
const JS = args.js ? fs.readFileSync(args.js, 'utf8') : '';
const PAIRS = !!args.pairs && !!(CSS || JS);
const [LABEL_BEFORE, LABEL_AFTER] = String(args.labels || 'Today,After').split(',');
const FRESH = !!args.fresh;

/** Viewports: the phone is an iPhone 13 at 390x844 (2x unless --scale), the computers are 1x. */
const DEVICES = {
  phone: { ...devices['iPhone 13'], viewport: { width: 390, height: 844 }, deviceScaleFactor: Number(args.scale || 2), isMobile: true, hasTouch: true },
  desk: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
  desk1440: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  desk1024: { viewport: { width: 1024, height: 768 }, deviceScaleFactor: 1 },
};

/** The first stand-in puzzle is mate in one (Qh5 takes on f7): write that line, then optionally check it. */
async function writeLine(page) {
  const box = await page.evaluate(() => {
    const r = document.querySelector('cg-board')?.getBoundingClientRect();
    return r && { x: r.x, y: r.y, w: r.width, black: !!document.querySelector('.cg-wrap.orientation-black') };
  });
  if (!box) return;
  const sq = (f, r) => (box.black ? [box.x + (7 - f + 0.5) * box.w / 8, box.y + (r - 1 + 0.5) * box.w / 8] : [box.x + (f + 0.5) * box.w / 8, box.y + (8 - r + 0.5) * box.w / 8]);
  await page.mouse.click(...sq(7, 5));
  await page.waitForTimeout(300);
  await page.mouse.click(...sq(5, 7));
  await page.waitForTimeout(700);
}
async function solveLine(page) {
  await writeLine(page);
  const check = page.getByRole('button', { name: /check my line/i });
  if (await check.count()) await check.first().click();
  await page.waitForTimeout(1800);
}

/** The standard screens. A route can depend on the sample profile's ids. */
const SCREENS = {
  home: { route: '' },
  study: { route: 'study' },
  tactics: { route: 'puzzles' },
  puzzle: { route: 'puzzles?go=new', act: writeLine },
  'puzzle-solved': { route: 'puzzles?go=new', act: solveLine },
  winback: { route: 'solve' },
  games: { route: 'games' },
  review: { route: (ids) => `games/${encodeURIComponent(ids.game)}` },
  builder: { route: (ids) => `repertoire/${ids.chapter}` },
  endgames: { route: 'endgames' },
  positional: { route: 'positional' },
  plan: { route: 'plan' },
  settings: { route: 'settings' },
};
const screens = String(args.screens || 'home,puzzle,games,builder').split(',');
const devs = String(args.devices || 'phone,desk').split(',');
for (const s of screens) if (!SCREENS[s] && !s.startsWith('#/')) throw new Error(`Unknown screen "${s}". Known: ${Object.keys(SCREENS).join(', ')}, or a hash route like "#/linesmap"`);

/** Keep the injected stylesheet last in <head>, so it wins over the app's own (which Vite adds as it loads). */
function injectCss(css) {
  const st = document.createElement('style');
  st.id = 'show-on-real-app';
  st.textContent = css;
  const keepLast = () => document.head && document.head.lastElementChild !== st && document.head.appendChild(st);
  const start = () => { keepLast(); new MutationObserver(keepLast).observe(document.head, { childList: true }); };
  if (document.head) start(); else document.addEventListener('DOMContentLoaded', start);
}

async function open(dev, profileDir, change) {
  const ctx = await chromium.launchPersistentContext(profileDir, DEVICES[dev]);
  // Only the dev server (and Google Fonts, for Inter) is reachable; the stand-ins answer the other sites in the page.
  await ctx.route('**/*', (r) => {
    let host = '';
    try { host = new URL(r.request().url()).hostname; } catch { return r.continue(); }
    return host === 'localhost' || host === 'fonts.googleapis.com' || host === 'fonts.gstatic.com' || r.request().url().startsWith('data:') ? r.continue() : r.abort();
  });
  await ctx.addInitScript(() => { try { localStorage.setItem('tabiya:fake-network', '1'); } catch { /* storage off */ } });
  if (change && CSS) await ctx.addInitScript(injectCss, CSS);
  if (change && JS) await ctx.addInitScript(JS);
  const page = ctx.pages()[0] || (await ctx.newPage());
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message.split('\n')[0]));
  return { ctx, page, errors };
}

/** A seeded profile per device and port (IndexedDB belongs to its origin), made once and copied for each shot. */
async function profileFor(dev) {
  const dir = path.join(OUT, '.profiles', `${dev}-${PORT}${FRESH ? '-new' : ''}`);
  if (FRESH) { fs.rmSync(dir, { recursive: true, force: true }); return dir; }
  if (fs.existsSync(path.join(dir, '.seeded'))) return dir;
  const { ctx, page } = await open(dev, dir, false);
  await page.goto(BASE + '#/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  await page.evaluate(async () => (await import('/src/dev/seed.ts')).seedSample());
  await page.evaluate(async () => (await import('/src/db/settings.ts')).updateSettings({ hideGettingStarted: true, boardLayoutPicked: true }));
  const ids = await page.evaluate(async () => {
    const { db } = await import('/src/db/db.ts');
    const reps = await db.repertoires.toArray();
    const games = await db.games.toArray();
    return { chapter: (reps.find((r) => r.name.startsWith('Queen')) || reps[0])?.id, game: games[0]?.id };
  });
  fs.writeFileSync(path.join(dir, '.ids.json'), JSON.stringify(ids));
  await ctx.close();
  fs.writeFileSync(path.join(dir, '.seeded'), '1');
  return dir;
}

async function shoot(dev, screen, change, file) {
  const src = await profileFor(dev);
  // Each shot starts from a copy, so solving a puzzle in one doesn't change the next.
  const tmp = `${src}-shot`;
  fs.rmSync(tmp, { recursive: true, force: true });
  if (fs.existsSync(src)) fs.cpSync(src, tmp, { recursive: true });
  const ids = FRESH ? {} : JSON.parse(fs.readFileSync(path.join(src, '.ids.json'), 'utf8'));
  const { ctx, page, errors } = await open(dev, tmp, change);
  const def = SCREENS[screen] || { route: screen.replace(/^#\//, '') };
  const route = typeof def.route === 'function' ? def.route(ids) : def.route;
  await page.goto(BASE + '#/' + route, { waitUntil: 'networkidle' }).catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(2500);
  if (def.act) await def.act(page);
  await page.mouse.move(2, 2).catch(() => {});
  await page.waitForTimeout(400);
  const m = await page.evaluate(() => {
    const b = document.querySelector('cg-board')?.getBoundingClientRect();
    return {
      board: b ? { top: Math.round(b.top), width: Math.round(b.width) } : null,
      scrollsSideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
  await page.screenshot({ path: file });
  await ctx.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  return { file: path.basename(file), ...m, errors };
}

/** Two shots side by side with a label over each, drawn by the browser (no image library needed). */
async function pair(beforeFile, afterFile, out, title) {
  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 400, height: 300 } });
  const src = (f) => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
  await page.setContent(`<html><body style="margin:0;background:#222;color:#eee;font:600 22px system-ui;padding:16px">
    <div style="font-size:26px;margin-bottom:10px">${title}</div>
    <div style="display:flex;gap:16px;align-items:flex-start">
      <figure style="margin:0"><figcaption style="margin-bottom:8px">${LABEL_BEFORE}</figcaption><img src="${src(beforeFile)}" style="display:block;max-width:900px;height:auto"></figure>
      <figure style="margin:0"><figcaption style="margin-bottom:8px">${LABEL_AFTER}</figcaption><img src="${src(afterFile)}" style="display:block;max-width:900px;height:auto"></figure>
    </div></body></html>`);
  await page.waitForTimeout(300);
  const size = await page.evaluate(() => ({ w: document.body.scrollWidth, h: document.body.scrollHeight }));
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.screenshot({ path: out, type: 'jpeg', quality: 86, fullPage: true });
  await b.close();
}

(async () => {
  const results = [];
  for (const dev of devs) {
    if (!DEVICES[dev]) throw new Error(`Unknown device "${dev}". Known: ${Object.keys(DEVICES).join(', ')}`);
    for (const screen of screens) {
      const slug = screen.replace(/[^a-z0-9-]/gi, '');
      if (PAIRS) {
        const before = await shoot(dev, screen, false, path.join(OUT, `before-${dev}-${slug}.png`));
        const after = await shoot(dev, screen, true, path.join(OUT, `after-${dev}-${slug}.png`));
        await pair(path.join(OUT, before.file), path.join(OUT, after.file), path.join(OUT, `pair-${dev}-${slug}.jpg`), `${dev} · ${screen}`);
        results.push({ dev, screen, before, after });
      } else {
        results.push({ dev, screen, shot: await shoot(dev, screen, !!(CSS || JS), path.join(OUT, `${dev}-${slug}.png`)) });
      }
      console.log(`${dev} ${screen}: done`);
    }
  }
  fs.writeFileSync(path.join(OUT, 'measure.json'), JSON.stringify(results, null, 1));
  const errs = results.flatMap((r) => [r.shot, r.before, r.after].filter(Boolean).flatMap((s) => s.errors.map((e) => `${r.dev} ${r.screen}: ${e}`)));
  if (errs.length) console.log('Page errors:\n  ' + errs.join('\n  '));
  console.log(`Wrote ${OUT}`);
})().catch((e) => { console.error(e); process.exit(1); });
