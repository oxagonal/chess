/*
 * One green button per screen (the owner's rule, docs/architecture.md "Color and buttons"): visits every page and
 * the views the phone check knows, at phone and computer size, and lists each screen with more than one filled
 * green button. Needs the dev server:  node scripts/one-green.cjs [baseUrl]
 * ALL=1 lists every screen with its green. SHOTS=<folder> saves a screenshot of each screen that fails.
 * ONLY=<regex> checks just the screens whose name matches.
 *
 * A button counts when it's filled with the button green and can be seen somewhere on the page (scrolling down
 * counts, the page behind an open dialog doesn't). A choice that's switched on (a toggle, a tab, the move you're
 * at) keeps its green: it isn't a button for the next step.
 */
const { chromium, devices } = require('playwright');
const { ROUTES, views, openEnd, playMove } = require('./phone-overflow.cjs');
const base = process.argv[2]?.startsWith('http') ? process.argv[2] : 'http://localhost:5173';
const { ALL, SHOTS } = process.env;
const ONLY = process.env.ONLY && new RegExp(process.env.ONLY, 'i');
const enc = encodeURIComponent;

/** The green buttons on the page now (run in the page). */
function greens() {
  const probe = document.createElement('i');
  probe.style.background = 'var(--accent-strong)';
  document.body.append(probe);
  const green = getComputedStyle(probe).backgroundColor;
  probe.remove();
  const over = [...document.querySelectorAll('dialog[open], [role="dialog"], .modal, .modal-backdrop')].filter((d) => d.getBoundingClientRect().height > 0).pop();
  const out = [];
  for (const el of document.querySelectorAll('button, a, [role="button"]')) {
    if (getComputedStyle(el).backgroundColor !== green || (over && !over.contains(el))) continue;
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || !el.getBoundingClientRect().width) continue;
    if (!el.classList.contains('primary')) continue;
    const r = el.getBoundingClientRect();
    out.push(`${(el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 40)} [${String(el.className)}] at ${Math.round(r.left)},${Math.round(r.top + scrollY)}`);
  }
  return out;
}

/** Screens the phone check doesn't visit. */
function more(s) {
  return [
    { name: 'the builder', go: `repertoire/${enc(s.chapters.qgd)}`, expect: '.cg-wrap' },
    { name: 'the builder: a move that isn’t in the chapter', go: `repertoire/${enc(s.chapters.caro)}?line=${enc('e4 c6 a4')}`, expect: '.cg-wrap' },
    { name: 'Openings', go: 'repertoire?scope=all', expect: 'main' },
    { name: 'Openings: a new chapter', click: 'button:text-is("+ New chapter")', expect: '.pop-box .primary', only: 'computer' },
    { name: 'a chapter’s page, that form still open', go: `repertoire?scope=${enc(s.chapters.caro)}`, expect: 'main', only: 'computer' },
    { name: 'a chapter’s page', click: 'main h2', expect: 'main', only: 'computer' },
    { name: 'a chapter’s page, on a phone', only: 'phone', go: `repertoire?scope=${enc(s.chapters.caro)}`, expect: 'main' },
    { name: 'Review openings', go: 'train?rep=all&mode=review', expect: 'main' },
    { name: 'Learn openings', go: 'train?rep=all&mode=learn', expect: '.cg-wrap' },
    { name: 'a game not reviewed yet', go: `games/${enc(s.review.unreviewed)}`, expect: '.cg-wrap' },
    { name: 'review, on a computer', go: `games/${enc(s.review.middlegame.id)}?ply=36`, expect: '.cg-wrap' },
    { name: 'review: a moment’s questions, on a phone', only: 'phone', go: `games/${enc(s.review.middlegame.id)}?ply=30`, tab: 'Review', clickIf: '.find-first button:text-is("Show it")', expect: '.whys-foot .next-step' },
    { name: 'review: a moment’s questions, on a computer', only: 'computer', go: `games/${enc(s.review.middlegame.id)}?ply=30`, clickIf: '.find-first button:text-is("Show it")', expect: '.whys-field' },
    { name: 'Tactics: all, a block', go: 'puzzles?go=all&as=block', expect: '.cg-wrap' },
    { name: 'Tactics: all, a run', go: 'puzzles?go=all&as=run', expect: '.cg-wrap' },
    { name: 'Positional test', go: 'positional/test', expect: 'main' },
    { name: 'Positional: add a position', go: 'positional/add', expect: 'main' },
    { name: "a model game's notes", go: `model/${enc(s.modelGames.chapter)}/notes`, expect: 'main' },
    { name: 'Enter a game', go: 'games/new', expect: 'main' },
    { name: 'a review: they left your prep, the five to answer, on a computer', end: ['leftPrep'], expect: '.prep-step .factor-read', only: 'computer' },
    { name: 'a review: they left your prep, all five answered, on a computer', click: ['Material', 'King safety', 'Piece activity', 'Center', 'Pawn structure'].map((f) => `.prep-step .factor-row:has-text("${f}") button:text-is("Even")`), expect: '.prep-step:not(:has(.factor-read)) .prep-move button', only: 'computer' },
    { name: 'a review: they left your prep, your move picked, on a computer', click: '.prep-step .prep-move button', expect: '.prep-step .prep-go .primary', only: 'computer' },
    { name: 'the builder: Maia on, on a computer', go: `repertoire/${enc(s.chapters.qgd)}`, click: '.engine button:text-is("Maia")', expect: '.engine-line-share', only: 'computer' },
  ];
}

async function run(br, size, part) {
  const ctx = await br.newContext(size === 'phone' ? { ...devices['iPhone 13'], viewport: { width: 390, height: 844 } } : { viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => localStorage.setItem('tabiya:fake-network', '1'));
  await ctx.route('**/*', (r) => (new URL(r.request().url()).hostname === new URL(base).hostname ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  await page.goto(base + '/');
  await page.waitForTimeout(1500);
  const s = await page.evaluate(async () => {
    const r = await (await import('/src/dev/seed.ts')).seedSample();
    await (await import('/src/db/settings.ts')).updateSettings({ boardLayoutPicked: true });
    return r;
  });
  const phoneOnly = (v) => v.typing || v.tab !== undefined || /\.ps-tab|\.ps-popup|\.phone-studio|\.frame-bar|\.fb-|\.engine-top|\.pv-/.test([v.click ?? [], v.expect ?? ''].flat().join(' '));
  const all = part === 'pages' ? [...ROUTES.map((r) => ({ name: `#/${r}`, go: r, wait: 1200 })), ...more(s).filter((v) => !v.only || v.only === size)] : views(s).filter((v) => size === 'phone' || !phoneOnly(v));
  const list = all.filter((v) => !ONLY || ONLY.test(v.name));
  const lines = [];
  let bad = 0;
  for (const v of list) {
    try {
      if (v.end) await openEnd(page, base, v.end);
      if (v.go !== undefined) {
        await page.evaluate((h) => (window.location.hash = '#/' + h), v.go);
        await page.waitForTimeout(v.wait ?? 900);
      }
      if (v.tab !== undefined) await (typeof v.tab === 'number' ? page.locator('.ps-tabs [role=tab]').nth(v.tab - 1) : page.locator('.ps-tabs [role=tab]', { hasText: v.tab }).first()).click({ timeout: 4000 });
      if (v.play) await playMove(page, v.play);
      for (const c of [v.click ?? []].flat()) await page.locator(c).first().click({ timeout: 4000 });
      if (v.clickIf && (await page.locator(v.clickIf).count())) await page.locator(v.clickIf).first().click({ timeout: 4000 });
      if (v.key) await page.keyboard.press(v.key);
      if (v.expect) await page.locator(v.expect).first().waitFor({ state: 'attached', timeout: 12000 });
      await page.waitForTimeout(600);
    } catch (e) {
      bad++;
      lines.push(`${size} · ${v.name}: NOT CHECKED: ${e.message.split('\n')[0]}`);
      continue;
    }
    const found = await page.evaluate(greens);
    if (found.length > 1) {
      bad++;
      if (SHOTS) await page.screenshot({ fullPage: true, path: `${SHOTS}/${size}-${v.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home'}.png` });
    }
    if (found.length > 1 || ALL) lines.push(`${size} · ${v.name}: ${found.length} green${found.map((f) => `\n    ${f}`).join('')}`);
  }
  await ctx.close();
  return { bad, lines, n: list.length };
}

module.exports = { more };

if (require.main === module) (async () => {
  const br = await chromium.launch();
  const res = await Promise.all(['phone', 'computer'].flatMap((size) => ['pages', 'views'].map((part) => run(br, size, part))));
  for (const r of res) for (const l of r.lines) console.log(l);
  const bad = res.reduce((n, r) => n + r.bad, 0);
  const n = res.reduce((n, r) => n + r.n, 0);
  console.log(`${n} screens, ${!n ? `none matching ${ONLY}` : bad ? `${bad} to look at` : 'one green at most on each'}`);
  await br.close();
  process.exitCode = bad || !n ? 1 : 0;
})();
