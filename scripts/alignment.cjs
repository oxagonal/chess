/*
 * Alignment on every screen, at phone and computer size: what's off by a pixel or a few where it should be the same.
 * Needs the dev server:  node scripts/alignment.cjs [baseUrl]
 *   rows     things side by side whose middles differ (these fail the check)
 *   tops     an exercise's board and the first box beside it, not starting level (these fail too)
 *   edges    text in one panel that starts nearly, not exactly, at the same distance from its side
 *   gaps     gaps in one stack that nearly match
 *   corners  a box in a box whose corner isn't concentric (inside radius = outside radius minus the gap)
 * Edges, gaps and corners are hints: some are meant (an indent, an icon's own room). It compares inside one panel, so
 * panels that disagree with each other still need eyes: SHOTS=<folder> saves every screen.
 * ONLY=<regex> checks just the screens whose name matches. About a minute and a quarter for all of them.
 *
 * The page's own font matters to the last pixel, so Google Fonts is let through; everything else is off the network.
 */
const { chromium, devices } = require('playwright');
const { ROUTES, views, openEnd, playMove } = require('./phone-overflow.cjs');
const { more } = require('./one-green.cjs');
const base = process.argv[2]?.startsWith('http') ? process.argv[2] : 'http://localhost:5173';
const { SHOTS } = process.env;
const ONLY = process.env.ONLY && new RegExp(process.env.ONLY, 'i');

/** What's off on the page now, as [kind, by how much, where, what] (run in the page). */
function measure() {
  const name = (e) => {
    const c = String(e.className?.baseVal ?? e.className ?? '').split(/\s+/).filter((x) => x && !/^(active|on|open|current)$/.test(x)).slice(0, 2).join('.');
    return e.tagName.toLowerCase() + (c ? '.' + c : '');
  };
  const path = (e) => {
    const p = [];
    for (let x = e; x && x !== document.body && p.length < 3; x = x.parentElement) p.unshift(name(x));
    return p.join(' > ');
  };
  const words = (e, n = 18) => (e.innerText || e.placeholder || '').trim().replace(/\s+/g, ' ').slice(0, n);
  const seen = (e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && e.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  };
  /** The first letter in e: where it starts, and the middle of its line. */
  const letter = (e) => {
    const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const i = n.data.search(/\S/);
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + 1);
      const b = r.getBoundingClientRect();
      if (b.width) return { left: b.left, mid: b.top + b.height / 2, height: b.height };
    }
  };
  // (.ov-icon-btn: the builder's Overview arrow, whose controls stay as they are.)
  const skip = (e) => e.closest('.ov-icon-btn, .cg-wrap, .move-strip, .strip, svg, canvas, table.data, .dv-resize-container');
  const filled = (cs) => cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || parseFloat(cs.borderLeftWidth) > 0;
  const every = [...document.querySelectorAll('body *')].filter((e) => !skip(e) && seen(e));
  const out = [];

  // Rows: things on one line, centered, whose middles differ.
  for (const row of every) {
    const cs = getComputedStyle(row);
    if (!/flex/.test(cs.display) || !/^row/.test(cs.flexDirection) || /baseline|start|end/.test(cs.alignItems)) continue;
    // (An empty one, whose room is only kept, has no middle to see.)
    const drawn = (k) => k.innerText?.trim() || filled(getComputedStyle(k)) || k.matches('svg, img, input, select') || k.querySelector('svg, img, input, select');
    const kids = [...row.children].filter((k) => seen(k) && !k.matches('.ov-icon-btn')).filter((k) => getComputedStyle(k).position !== 'absolute' && drawn(k));
    if (kids.length < 2) continue;
    const at = kids.map((k) => {
      const r = k.getBoundingClientRect();
      const t = letter(k);
      return { k, top: r.top, bottom: r.bottom, mid: t && r.height < t.height * 1.9 ? t.mid : r.top + r.height / 2 };
    });
    const line = at.filter((x) => x.top < at[0].bottom && x.bottom > at[0].top);
    if (line.length < 2) continue;
    const mids = line.map((x) => x.mid);
    const d = Math.max(...mids) - Math.min(...mids);
    if (d < 1.2 || d > 7) continue;
    const low = line[mids.indexOf(Math.max(...mids))].k;
    const high = line[mids.indexOf(Math.min(...mids))].k;
    out.push(['rows', d, path(row), `${name(high)} "${words(high)}" above ${name(low)} "${words(low)}"`]);
  }

  // Tops: beside an exercise's board on a computer, the first box starts where the board does.
  for (const layout of document.querySelectorAll('.ex-layout')) {
    const board = layout.querySelector(':scope > .board-col cg-board')?.getBoundingClientRect();
    const box = [...(layout.querySelector(':scope > .frame-side')?.children ?? [])].find((e) => seen(e) && filled(getComputedStyle(e)));
    const r = box?.getBoundingClientRect();
    if (!board?.width || !r || r.left < board.right) continue; // (Under the board on a tall window.)
    const d = r.top - board.top;
    if (Math.abs(d) >= 1) out.push(['tops', Math.abs(d), path(layout), `${name(box)} starts ${Math.abs(d).toFixed(1)} px ${d < 0 ? 'above' : 'below'} the board`]);
  }

  // Edges: what comes first on its line in a panel, by its distance from the panel's side.
  const panels = [...document.querySelectorAll('.panel, .pane-body, .ps-tab, .today-row, .settings-page > *, .card, .modal, main > div, .ps-popup-body')].filter((p) => !skip(p) && seen(p));
  for (const p of panels) {
    const P = p.getBoundingClientRect();
    const starts = new Map();
    for (const e of p.querySelectorAll('h1,h2,h3,h4,p,label,button,a,div,span,summary,li,input,select,textarea')) {
      if (skip(e) || !seen(e) || panels.some((q) => q !== p && p.contains(q) && q.contains(e))) continue;
      const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
      const box = filled(getComputedStyle(e));
      if (!own && !box && !/INPUT|SELECT|TEXTAREA/.test(e.tagName)) continue;
      const r = e.getBoundingClientRect();
      if (r.width > P.width - 2) continue;
      const t = own ? letter(e) : undefined;
      const x = box || !t ? r.left : t.left;
      if (x - P.left > 60) continue;
      const before = document.elementsFromPoint(Math.max(P.left + 1, x - 6), r.top + Math.min(r.height / 2, 12))[0];
      if (before && before !== e && before !== p && !before.contains(e) && p.contains(before)) continue;
      const k = Math.round((x - P.left) * 2) / 2;
      starts.set(k, [...(starts.get(k) ?? []), `${name(e)}${box ? ' (box)' : ''} "${words(e, 16)}"`]);
    }
    const xs = [...starts.keys()].sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) {
      const d = xs[i] - xs[i - 1];
      const at = (x) => `${x}: ${starts.get(x)[0]} (${starts.get(x).length})`;
      if (d >= 1 && d <= 7) out.push(['edges', d, path(p), `${at(xs[i - 1])} | ${at(xs[i])}`]);
    }
  }

  // Gaps: a stack whose gaps nearly match.
  for (const col of every) {
    const kids = [...col.children].filter(seen).filter((k) => !/absolute|fixed/.test(getComputedStyle(k).position)).map((k) => ({ k, r: k.getBoundingClientRect() }));
    if (kids.length < 3 || kids.some((x, i) => i && x.r.top < kids[i - 1].r.bottom - 1)) continue;
    const gaps = kids.slice(1).map((x, i) => Math.round((x.r.top - kids[i].r.bottom) * 2) / 2);
    const u = [...new Set(gaps)].sort((a, b) => a - b);
    const i = u.findIndex((g, j) => j && g - u[j - 1] >= 1 && g - u[j - 1] <= 3 && u[j - 1] >= 2);
    if (i > 0) out.push(['gaps', u[i] - u[i - 1], path(col), `${gaps.slice(0, 8).join(' ')} (before ${name(kids[gaps.indexOf(u[i]) + 1].k)})`]);
  }

  // Corners: compared as circles (--k stretches a curved corner's radius, src/look.css).
  const k = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--k')) || 1;
  const round = (e) => parseFloat(getComputedStyle(e).borderTopLeftRadius) / k;
  for (const e of every) {
    if (!round(e) || !filled(getComputedStyle(e))) continue;
    let o = e.parentElement;
    while (o && o !== document.body && !(round(o) && filled(getComputedStyle(o)))) o = o.parentElement;
    if (!o || o === document.body) continue;
    const a = e.getBoundingClientRect();
    const b = o.getBoundingClientRect();
    const gap = Math.min(a.left - b.left, a.top - b.top);
    // (A gap as big as the outside corner: the inside one is its own.)
    if (gap < 0 || gap >= round(o) || Math.abs(a.left - b.left - (a.top - b.top)) > 6 || round(o) > 40 || round(e) > 40) continue;
    const d = round(e) - (round(o) - gap);
    if (Math.abs(d) >= 2) out.push(['corners', d, path(e), `${round(e).toFixed(0)} in ${name(o)}'s ${round(o).toFixed(0)}, ${gap.toFixed(0)} px in`]);
  }
  return out;
}

async function run(br, size, part) {
  const ctx = await br.newContext(size === 'phone' ? { ...devices['iPhone 13'], viewport: { width: 390, height: 844 } } : { viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => localStorage.setItem('tabiya:fake-network', '1'));
  await ctx.route('**/*', (r) => ([new URL(base).hostname, 'fonts.googleapis.com', 'fonts.gstatic.com'].includes(new URL(r.request().url()).hostname) ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  await page.goto(base + '/');
  await page.waitForTimeout(1500);
  const s = await page.evaluate(async () => {
    const r = await (await import('/src/dev/seed.ts')).seedSample();
    await (await import('/src/db/settings.ts')).updateSettings({ boardLayoutPicked: true });
    return r;
  });
  const phoneOnly = (v) => v.typing || v.tab !== undefined || /\.ps-tab|\.frame-bar|\.fb-|\.engine-top|\.pv-/.test([v.click ?? [], v.expect ?? ''].flat().join(' '));
  const data = views(s).filter((v) => size === 'phone' || !phoneOnly(v));
  const cut = data.findIndex((v) => v.name === 'Positional'); // (the views before it go on from each other)
  const parts = [ROUTES.map((r) => ({ name: `#/${r}`, go: r, wait: 1200 })), more(s).filter((v) => !v.only || v.only === (size === 'phone' ? 'phone' : 'computer')), data.slice(0, cut), data.slice(cut)];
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
      res.push({ size, view: v.name, failed: e.message.split('\n')[0] });
      continue;
    }
    res.push({ size, view: v.name, found: await page.evaluate(measure) });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${size}-${v.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home'}.png` });
  }
  await ctx.close();
  return res;
}

if (require.main === module) (async () => {
  if (SHOTS) require('fs').mkdirSync(SHOTS, { recursive: true });
  const br = await chromium.launch();
  const all = (await Promise.all(['phone', 'computer'].flatMap((size) => [0, 1, 2, 3].map((part) => run(br, size, part))))).flat();
  await br.close();
  for (const x of all.filter((x) => x.failed)) console.log(`${x.size} · ${x.view}: NOT CHECKED: ${x.failed}`);
  // One line per place, however many screens show it.
  const places = new Map();
  for (const x of all) for (const [kind, d, where, what] of x.found ?? []) {
    const key = `${x.size} ${kind} ${where}`;
    const p = places.get(key) ?? { kind, size: x.size, d, where, what, on: new Set() };
    p.on.add(x.view);
    places.set(key, p);
  }
  for (const kind of ['rows', 'tops', 'edges', 'gaps', 'corners']) {
    const list = [...places.values()].filter((p) => p.kind === kind).sort((a, b) => b.on.size - a.on.size);
    console.log(`\n${kind}: ${list.length}`);
    for (const p of list) console.log(`  ${p.size} · ${p.where} · by ${p.d.toFixed(1)}: ${p.what} · ${p.on.size} screen${p.on.size === 1 ? '' : 's'}, e.g. ${[...p.on][0]}`);
  }
  const count = (kind) => [...places.values()].filter((p) => p.kind === kind).length;
  const [rows, tops] = [count('rows'), count('tops')];
  console.log(`\n${all.length} screens, ${rows ? `${rows} rows out of line` : 'every row in line'}, ${tops ? `${tops} boards not level with the box beside them` : 'every board level with the box beside it'}`);
  process.exitCode = rows || tops || !all.length ? 1 : 0;
})();
