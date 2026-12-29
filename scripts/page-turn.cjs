/*
 * The page-turn check (dev server running): going to a page you've been to shows a copy of it at once, and the page
 * itself takes its place a moment later (src/components/usePageTurn.ts). On a phone and a computer, for each page kept,
 * a chapter in the builder and a game's review:
 *   - the copy is in the first frame or two, and looks like the page (a share of the screen's pixels may differ:
 *     numbers that came in since)
 *   - Back goes to the place you had scrolled to
 *   - a press on the copy, right as it shows, does on the page what it would have done there
 *   - quick changes of page end on the last one, and leaving the builder leaves its panes the size they were
 *
 *   node scripts/page-turn.cjs [http://localhost:5173] [--shots <dir>]
 */
const { chromium, devices } = require('playwright');
const fs = require('fs');
const base = process.argv[2]?.startsWith('http') ? process.argv[2].replace(/\/$/, '') : 'http://localhost:5173';
const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : undefined;
const PAGES = ['', 'study', 'repertoire', 'linesmap', 'library', 'puzzles', 'games', 'positional', 'endgames', 'watch', 'plan', 'settings'];
/** This share of the screen may look different: a clock, a number that has come in since. */
const MAY_DIFFER = 0.03;
const FRAMES_MS = 50;

const bad = [];
const say = (ok, size, what) => {
  if (!ok) bad.push(`${size}: ${what}`);
  console.log(`${ok ? 'ok ' : 'NO '} ${size}: ${what}`);
};

async function check(browser, size) {
  const phone = size === 'phone';
  const ctx = await browser.newContext(phone ? { ...devices['iPhone 13'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 } : { viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => localStorage.setItem('tabiya:fake-network', '1'));
  await ctx.route('**/*', (r) => (/^(localhost|127\.0\.0\.1|fonts\.(googleapis|gstatic)\.com)$/.test(new URL(r.request().url()).hostname) ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => say(false, size, `page error: ${e.message.split('\n')[0]}`));
  await page.goto(`${base}/`);
  await page.waitForTimeout(1200);
  await page.evaluate(async () => {
    await (await import('/src/dev/seed.ts')).seedSample();
    await (await import('/src/db/settings.ts')).updateSettings({ boardLayoutPicked: true });
  });
  const go = async (h, ms) => {
    await page.evaluate((h) => (location.hash = `#/${h}`), h);
    await page.waitForTimeout(ms);
  };
  const [chapter, game] = await page.evaluate(async () => {
    const { db } = await import('/src/db/db.ts');
    return [(await db.repertoires.toArray())[0].id, (await db.games.toArray()).find((g) => g.review)?.id];
  });
  const names = [...PAGES, `repertoire/${chapter}`, `games/${encodeURIComponent(game)}`];
  const label = (h) => (h.startsWith('repertoire/') ? 'a chapter in the builder' : h.startsWith('games/') ? 'a game’s review' : h || 'home');
  // (The builder, the lessons and the games first: what they work out and check changes what the pages say.)
  for (const h of [...names.slice(-2), 'watch', 'games']) await go(h, h.includes('/') ? 3000 : 900);
  for (const h of names) await go(h, h.includes('/') ? 2600 : 900);

  for (const h of names) {
    await go(h === 'plan' ? 'settings' : 'plan', 700);
    // The copy stays up until it's let go: the frame that goes on from it is held back.
    const at = await page.evaluate(async (h) => {
      const raf = window.requestAnimationFrame;
      window.requestAnimationFrame = (f) => (String(f).includes('dataset.turn') ? ((window.__on = f), 0) : raf.call(window, f));
      window.__free = () => ((window.requestAnimationFrame = raf), window.__on?.(0), (window.__on = undefined));
      const copy = document.querySelector('.page-copy');
      const t = performance.now();
      location.hash = `#/${h}`;
      while (copy.hidden && performance.now() - t < 400) await new Promise((ok) => raf.call(window, ok));
      return copy.hidden ? undefined : performance.now() - t;
    }, h);
    await page.waitForTimeout(150);
    const a = await page.screenshot({ animations: 'disabled' });
    await page.evaluate(() => window.__free());
    await page.waitForTimeout(1000);
    const b = await page.screenshot({ animations: 'disabled' });
    const differs = await page.evaluate(
      async ([a, b]) => {
        const data = async (s) => {
          const i = new Image();
          i.src = `data:image/png;base64,${s}`;
          await i.decode();
          const c = new OffscreenCanvas(i.width, i.height).getContext('2d');
          c.drawImage(i, 0, 0);
          return c.getImageData(0, 0, i.width, i.height).data;
        };
        const [x, y] = [await data(a), await data(b)];
        let n = 0;
        for (let i = 0; i < x.length; i += 4) if (Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]) > 30) n++;
        return n / (x.length / 4);
      },
      [a.toString('base64'), b.toString('base64')],
    );
    if (shots) {
      fs.mkdirSync(shots, { recursive: true });
      const f = `${shots}/${size}-${label(h).replace(/\W+/g, '-')}`;
      fs.writeFileSync(`${f}-copy.png`, a);
      fs.writeFileSync(`${f}-page.png`, b);
    }
    say(at !== undefined && at <= FRAMES_MS && differs <= MAY_DIFFER, size, `${label(h)}: ${at === undefined ? 'no copy of it' : `its copy after ${Math.round(at)} ms, ${(100 * differs).toFixed(1)}% of the screen differs from the page`}`);
  }

  // Back to where you had scrolled to.
  for (const h of ['games', 'positional', 'endgames']) {
    await go(h, 900);
    await page.evaluate(() => window.scrollTo(0, 500));
    await page.waitForTimeout(500);
    const was = await page.evaluate(() => Math.round(window.scrollY));
    await go('settings', 700);
    await page.evaluate(() => history.back());
    await page.waitForTimeout(1300);
    const y = await page.evaluate(() => Math.round(window.scrollY));
    say(was > 100 && Math.abs(y - was) < 5, size, `Back to ${h}: at ${y}, left at ${was}`);
  }

  // Pressed on the copy as it shows.
  await go('games', 900);
  await go('plan', 900);
  const opened = await page.evaluate(async () => {
    location.hash = '#/games';
    const copy = document.querySelector('.page-copy');
    while (copy.hidden) await new Promise((ok) => requestAnimationFrame(ok));
    const row = [...copy.querySelectorAll('tbody tr, .game-row, .game-card')].find((x) => {
      const q = x.getBoundingClientRect();
      return q.height > 20 && q.top > 60 && q.bottom < innerHeight - 80;
    });
    if (!row) return 'no game in sight';
    const q = row.getBoundingClientRect();
    document.elementFromPoint(q.left + q.width * 0.3, q.top + q.height / 2).click();
    await new Promise((ok) => setTimeout(ok, 1200));
    return location.hash;
  });
  say(/^#\/games\/./.test(opened), size, `a game pressed on the copy of Games: ${opened}`);

  // Quick changes of page.
  await page.evaluate(async () => {
    for (const h of ['games', 'plan', 'puzzles', '', 'games', 'settings', 'puzzles', 'plan']) {
      location.hash = `#/${h}`;
      await new Promise((ok) => setTimeout(ok, 45));
    }
  });
  await page.waitForTimeout(1000);
  const end = await page.evaluate(() => [document.querySelector('.page-copy').hidden, document.querySelector('main.main').dataset.turn ?? '', document.querySelector('main.main h1')?.textContent ?? '']);
  say(end[0] && !end[1] && /plan/i.test(end[2]), size, `eight quick changes end on Plan (${end[2]})`);

  if (!phone) {
    const panes = () => page.evaluate(() => [...document.querySelectorAll('main.main .dv-groupview')].map((g) => Math.round(g.getBoundingClientRect().height)).join());
    await go(`repertoire/${chapter}`, 2600);
    const was = await panes();
    await go('plan', 700);
    await go(`repertoire/${chapter}`, 700);
    const is = await panes();
    say(!!was && was === is, size, `the builder's panes: ${is}, left at ${was}`);
  }
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  await Promise.all(['phone', 'computer'].map((size) => check(browser, size)));
  await browser.close();
  console.log(bad.length ? `\n${bad.length} to look at:\n${bad.join('\n')}` : '\nAll as it should be.');
  process.exit(bad.length ? 1 : 0);
})();
