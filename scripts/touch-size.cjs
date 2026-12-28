#!/usr/bin/env node
/*
 * The touch check: on a phone, is there 44 by 44 px to press around every button (Apple's size, and what the ui-ux skill
 * asks for)? It measures what a finger gets, not what's drawn: from each control's middle it goes out in every direction
 * until a tap would land on something else, so a small button with room around it (padding, or a see-through ::before)
 * passes. Every screen of the phone check and the one-green check, 390x844.
 *
 *   npm run dev                                        (or any vite server)
 *   node scripts/touch-size.cjs [http://localhost:5173]
 *
 * ONLY=<regex> checks only the views whose name matches (one that goes on from the one before it needs that one too).
 * Exits 1 when a control not in KNOWN is smaller. Three kinds are listed and don't fail: a control that has all the
 * room up to its neighbor, a link inside a sentence, and the ones in KNOWN, each with its reason.
 */
const { chromium, devices } = require('playwright');
const { ROUTES, views, openEnd, playMove } = require('./phone-overflow.cjs');
const { more } = require('./one-green.cjs');
const base = (process.argv[2] || 'http://localhost:5173').replace(/\/$/, '');
const ONLY = process.env.ONLY && new RegExp(process.env.ONLY, 'i');
/** Smaller on purpose: [part of the control's path, why]. */
const KNOWN = [
  ['.engine-top-buttons', 'a switch and a ⚙ side by side at the screen’s edge, beside Stockfish’s lines'],
  ['button.ms-item', 'a move in the wheel, which you swipe; ‹ and › beside it are 44'],
  ['button.engine-line', 'Stockfish’s lines, five close together so the board keeps its size'],
  ['button.board-fold', 'the board’s corner: its squares come first'],
  ['.mg-move', 'a move in a text'],
  ['.move-tree', 'a move in a text'],
  ['table.data a', 'as tall as its row of the table'],
  ['button.eg-fold-head', 'a heading, as wide as the page'],
  ['.qr-steps button.linklike', 'a move in a step’s sentence'],
  ['.same-mistake', 'a move or a date in a sentence'],
  ['.menu-pop button', 'a row of a menu, as wide as the menu'],
  ['.fb-menu button', 'a row of a menu, as wide as the menu'],
  ['.list-actions button', 'as tall as its row of the table'],
  ['.engine-line-moves', 'in Stockfish’s lines'],
  [' select', 'a field, 40 px like the buttons beside it'],
];

/** In the page: every control smaller than `min` to the finger, as [path, width, height, drawn, label, inline]. */
async function small(min) {
  const name = (el) => el.tagName.toLowerCase() + [...el.classList].filter((c) => !/^(on|active|sel|open|done|today|cur|primary|ghost|small)$/.test(c)).slice(0, 2).map((c) => '.' + c).join('');
  const path = (el) => {
    const out = [name(el)];
    for (let p = el.parentElement; p && out.length < 3 && p.id !== 'root'; p = p.parentElement) if (p.classList.length) out.unshift(name(p));
    return out.join(' ');
  };
  const over = [...document.querySelectorAll('dialog[open], [role="dialog"], .modal, .fs-sheet')].filter((d) => d.getBoundingClientRect().height > 0).pop();
  const inside = (e, x, y) => { const a = e.getBoundingClientRect(); return x >= a.left && x <= a.right && y >= a.top && y <= a.bottom; };
  const found = [];
  const over2 = [];
  const done = new Set();
  // The board's own edge is the board's: no button's room lies over it.
  for (const b of document.querySelectorAll('.cg-wrap cg-board')) {
    const r = b.getBoundingClientRect();
    if (!r.width || (over && !over.contains(b))) continue;
    for (const [x, y] of [0.1, 0.3, 0.5, 0.7, 0.9].flatMap((k) => [[r.left + r.width * k, r.top + 3], [r.left + r.width * k, r.bottom - 3], [r.left + 3, r.top + r.height * k], [r.right - 3, r.top + r.height * k]])) {
      const at = document.elementFromPoint(x, y)?.closest('button, a');
      if (at && !at.closest('.cg-wrap, .board-fold') && at.getBoundingClientRect().top > r.bottom - 1) over2.push([path(at), 'the board']);
    }
  }
  for (const el of document.querySelectorAll('button, a[href], select, summary, input, [role="button"], [role="tab"], [role="switch"]')) {
    if (el.disabled || (el.tagName === 'INPUT' && !['checkbox', 'radio'].includes(el.type)) || el.closest('.cg-wrap, [inert]')) continue;
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
    let r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    // (One of a kind on a screen says it for the others the same size.)
    const kind = `${path(el)}|${Math.round(r.width / 4)}|${Math.round(r.height)}`;
    if (done.has(kind)) continue;
    if (r.top < 60 || r.bottom > innerHeight - 100 || r.left < 0 || r.right > innerWidth) {
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      r = el.getBoundingClientRect();
    }
    const label = el.closest('label');
    const mine = (x, y) => {
      const at = document.elementFromPoint(x, y);
      return !!at && (el.contains(at) || (!!label && label.contains(at) && !at.closest('button, a')) || (!!el.href && at.closest('a')?.href === el.href));
    };
    const line = [...el.getClientRects()][0] ?? r;
    const [x, y] = [line.left + line.width / 2, line.top + line.height / 2];
    if (!mine(x, y)) continue; // (behind something: a sheet, a bar)
    if (over && !over.contains(el)) continue;
    done.add(kind);
    // What's drawn is its own to the edge: no neighbor's room lies over it. (Partly behind a sheet or a bar: not measured.)
    for (const [px, py] of [[line.left + 3, y], [line.right - 3, y], [x, line.top + 2], [x, line.bottom - 2]]) {
      const at = document.elementFromPoint(px, py)?.closest('button, a, summary, label');
      if (!at || at === el || el.contains(at) || at.contains(el) || (label && label.contains(at))) continue;
      const a = at.getBoundingClientRect();
      if (px < a.left || px > a.right || py < a.top || py > a.bottom) over2.push([path(at), path(el)]);
    }
    if ([[line.left + 3, y], [line.right - 3, y], [x, line.top + 2], [x, line.bottom - 2]].some(([px, py]) => { const at = document.elementFromPoint(px, py); return at && !mine(px, py) && !at.contains(el) && inside(at.closest('button, a') ?? at, px, py); })) continue;
    const out = (dx, dy) => {
      let n = 0;
      while (n < min && mine(x + dx * (n + 1), y + dy * (n + 1))) n++;
      return n;
    };
    // Where it stops: at another control, at the screen's edge (a finger there still lands on it), or at nothing much.
    const stop = (dx, dy) => {
      const n = out(dx, dy) + 1;
      const [px, py] = [x + dx * n, y + dy * n];
      if (px < 1 || px > innerWidth - 1) return 'edge';
      return document.elementFromPoint(px, py)?.closest('button, a, summary, label, input, select, textarea, .cg-wrap') ? 'next' : '';
    };
    const [l, rt, u, d] = [stop(-1, 0), stop(1, 0), stop(0, -1), stop(0, 1)];
    const w = l === 'edge' || rt === 'edge' ? Math.max(line.width, 2 * Math.max(out(-1, 0), out(1, 0)) + 1) : Math.max(line.width, out(-1, 0) + out(1, 0) + 1);
    const h = Math.max(0, out(0, -1) + out(0, 1) + 1);
    if (w >= min - 1 && h >= min - 1) continue; // (whole pixels: 43 is 44)
    // Close to its neighbors, it has all of the room up to them: said apart, not failed, down to 30 px across and 36 down.
    const shares = (w >= min - 1 || (w >= 30 && (l === 'next' || rt === 'next'))) && (h >= min - 1 || (h >= 36 && (u === 'next' || d === 'next')));
    const inline = getComputedStyle(el).display === 'inline' && [...(el.parentElement?.childNodes ?? [])].some((n) => n.nodeType === 3 && n.textContent.trim().length > 2);
    found.push([path(el), Math.round(w), Math.round(h), `${Math.round(r.width)}x${Math.round(r.height)}`, (el.innerText || el.getAttribute('aria-label') || el.title || '').replace(/\s+/g, ' ').trim().slice(0, 30), inline, shares]);
  }
  return { found, over: over2 };
}

async function run(br, part) {
  const ctx = await br.newContext({ ...devices['iPhone 13'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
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
  const data = views(s).filter((v) => !v.typing);
  // (Views go on from the one before them: a part starts only where one opens its own page.)
  const at = (name) => data.findIndex((v) => v.name === name);
  const parts = [[...ROUTES.map((r) => ({ name: `#/${r}`, go: r, wait: 1200 })), ...more(s).filter((v) => v.only !== 'computer')], data.slice(0, at('Solve again')), data.slice(at('Solve again'), at("a run's end: a fact, and an idea to fix")), data.slice(at("a run's end: a fact, and an idea to fix"))];
  const res = [];
  for (const v of parts[part].filter((v) => !ONLY || ONLY.test(v.name))) {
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
      await page.waitForTimeout(500);
    } catch (e) {
      res.push({ view: v.name, failed: e.message.split('\n')[0] });
      continue;
    }
    res.push({ view: v.name, ...(await page.evaluate(small, 44)) });
  }
  await ctx.close();
  return res;
}

if (require.main === module) (async () => {
  const br = await chromium.launch();
  const all = (await Promise.all([0, 1, 2, 3].map((part) => run(br, part)))).flat();
  await br.close();
  for (const x of all.filter((x) => x.failed)) console.log(`${x.view}: NOT CHECKED: ${x.failed}`);
  // One line per kind of control, however many screens show it: the smallest it gets.
  const places = new Map();
  for (const x of all)
    for (const [path, w, h, drawn, label, inline, shares] of x.found ?? []) {
      const p = places.get(path) ?? { path, w, h, drawn, label, inline, shares, at: x.view, on: new Set() };
      if (w * h < p.w * p.h) Object.assign(p, { w, h, drawn, label, at: x.view });
      p.inline &&= inline;
      p.shares &&= shares;
      p.on.add(x.view);
      places.set(path, p);
    }
  const known = (p) => KNOWN.find(([part]) => p.path.includes(part))?.[1];
  const list = [...places.values()].sort((a, b) => b.on.size - a.on.size || a.h - b.h);
  const show = (p, why = '') => console.log(`  ${p.w}x${p.h} (drawn ${p.drawn}) ${p.path} "${p.label}" · ${p.on.size} screen${p.on.size === 1 ? '' : 's'}, e.g. ${p.at}${why && ` · ${why}`}`);
  const bad = list.filter((p) => !p.inline && !p.shares && !known(p));
  console.log(`\ntoo small: ${bad.length}`);
  bad.forEach((p) => show(p));
  const close = list.filter((p) => !p.inline && p.shares && !known(p));
  console.log(`\nclose to a neighbor, with all the room up to it: ${close.length}`);
  close.forEach((p) => show(p));
  console.log(`\nin a sentence: ${list.filter((p) => p.inline && !known(p)).length}`);
  list.filter((p) => p.inline && !known(p)).forEach((p) => show(p));
  console.log(`\non purpose: ${list.filter(known).length}`);
  list.filter(known).forEach((p) => show(p, known(p)));
  const lies = new Map();
  // (‹ and › answer over the wheel's ends on purpose: the moves there are faded out.)
  for (const x of all) for (const [a, b] of (x.over ?? []).filter(([a]) => !a.includes('.ms-chev'))) lies.set(`${a} over ${b}`, (lies.get(`${a} over ${b}`) ?? new Set()).add(x.view));
  console.log(`\nroom that lies over a neighbor: ${lies.size}`);
  for (const [k, on] of lies) console.log(`  ${k} · ${on.size} screen${on.size === 1 ? '' : 's'}, e.g. ${[...on][0]}`);
  console.log(`\n${all.length} screens, ${bad.length ? `${bad.length} kinds of button smaller than 44 px to the finger` : 'every button 44 px to the finger'}`);
  process.exitCode = bad.length || lies.size || !all.length ? 1 : 0;
})();
