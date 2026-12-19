/*
 * Phone check (a standing rule, see CLAUDE.md): at 390x844 no page may scroll sideways, and nothing may spill
 * out of its box. Seeds a deep repertoire and some games, visits every page (and any extra hash routes given),
 * and lists offenders. Needs the dev server (npm run dev) and Playwright's Chromium (preinstalled in Claude's
 * cloud sessions):  node scripts/phone-overflow.cjs [baseUrl] [route ...]
 * Safari can be stricter than Chromium: anything spilling past its box here can drag the page sideways there.
 */
const { chromium, devices } = require('playwright');
const base = process.argv[2]?.startsWith('http') ? process.argv[2] : 'http://localhost:5173';
const extra = process.argv.slice(process.argv[2]?.startsWith('http') ? 3 : 2);
const ROUTES = ['', 'study', 'repertoire', 'linesmap', 'outofbook', 'positional', 'endgames', 'puzzles', 'games', 'mistakes', 'plan', 'settings', ...extra];
const LINES = [
  'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3 O-O Bd3 Nbd7 Qc2 Re8 Nge2 Nf8 O-O c6 f3 Ne6 Bh4 Nh5 Bxe7 Qxe7',
  'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 c6 Qc2 Be7 e3 Nbd7 Bd3 O-O Nge2 Re8 O-O Nf8 f3 Be6 Rad1 Rc8',
  'd4 d5 c4 e6 Nf3 Nf6 Nc3 c5 cxd5 Nxd5 e3 Nc6 Bd3 cxd4 exd4 Be7 O-O O-O Re1 Nf6 Bg5 b6 Rc1 Bb7',
  'd4 Nf6 c4 e6 Nc3 Bb4 Qc2 O-O a3 Bxc3+ Qxc3 b6 Bg5 Bb7 f3 h6 Bh4 d5 e3 Nbd7 cxd5 Nxd5 Bxd8 Nxc3',
  'e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 Be3 cxd4 Nxd4 Ne7 c4 Nbc6 Qa4 Be4 O-O Nc8 Nc3 Bg6 Rad1 a6',
  'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3 Qxd3 e6 Bd2 Ngf6 O-O-O Be7',
];
(async () => {
  const br = await chromium.launch();
  const ctx = await br.newContext({ ...devices['iPhone 13'], viewport: { width: 390, height: 844 } });
  await ctx.route('**/*', (r) => (new URL(r.request().url()).hostname === new URL(base).hostname ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  await page.goto(base + '/');
  await page.waitForTimeout(1500);
  await page.evaluate(async (lines) => {
    const m = await import('/src/db/repertoire.ts');
    const { db } = await import('/src/db/db.ts');
    const w = await m.createRepertoire("Queen's Gambit Declined with a long chapter name", 'white');
    const b = await m.createRepertoire('Caro-Kann', 'black');
    let i = 0;
    for (const l of [...lines, ...lines]) {
      const white = !l.startsWith('e4');
      await m.addLine(white ? w.id : b.id, l.split(' '));
      await db.games.add({ id: 'otb:chk' + i, source: 'otb', account: 'otb', url: '', white: white ? 'Me' : 'A. Very-Long-Opponent-Name', black: white ? 'A. Very-Long-Opponent-Name' : 'Me', userColor: white ? 'white' : 'black', result: '1/2-1/2', timeClass: 'classical', rated: true, playedAt: Date.now() - i * 86400000, sans: l.split(' ') });
      i++;
    }
  }, LINES);
  let bad = 0;
  for (const r of ROUTES) {
    await page.evaluate((r) => (window.location.hash = '#/' + r), r);
    await page.waitForTimeout(2500);
    const res = await page.evaluate(() => {
      const W = document.documentElement.clientWidth;
      const sw = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
      const out = [];
      const name = (el) => el.tagName.toLowerCase() + '.' + String(el.className.baseVal ?? el.className).trim().split(/\s+/).slice(0, 2).join('.');
      for (const el of document.querySelectorAll('body *')) {
        const rc = el.getBoundingClientRect();
        if (!rc.width || !rc.height || el.closest('svg') || getComputedStyle(el).visibility === 'hidden') continue;
        // Inside a box that scrolls sideways on purpose, or one that cuts it off (a line ending in …) and is itself
        // on screen: fine.
        let scroller = false;
        for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
          const ox = getComputedStyle(a).overflowX;
          if (ox === 'auto' || ox === 'scroll') { scroller = true; break; }
          if (ox === 'hidden' || ox === 'clip') {
            const box = a.getBoundingClientRect();
            if (box.right <= document.documentElement.clientWidth + 1 && box.left >= -1) { scroller = true; break; }
          }
        }
        if (scroller) continue;
        const cs = getComputedStyle(el);
        // Sticking out of the screen, or its content spilling out of its own box.
        if (rc.right > W + 1 || rc.left < -1) out.push(`off screen: ${name(el)} ${Math.round(rc.left)}..${Math.round(rc.right)}`);
        else if (cs.overflowX === 'visible' && el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0 && cs.display !== 'inline') {
          // (and which child sticks out)
          const right = rc.left + el.clientLeft + el.clientWidth;
          const kid = [...el.children].map((k) => [k, k.getBoundingClientRect().right]).sort((a, b) => b[1] - a[1])[0];
          // (A child pulled out to the screen's edge on purpose, a negative margin, still on screen: fine.)
          if (kid && kid[1] > right + 1 && kid[1] <= W + 1) continue;
          // (…or a grandchild's few pixels of such a bleed.)
          if (el.scrollWidth - el.clientWidth <= 6 && rc.left + el.scrollWidth <= W + 1) continue;
          out.push(`spills: ${name(el)} ${el.clientWidth} < ${el.scrollWidth}${kid && kid[1] > right + 1 ? ` (${name(kid[0])} ends ${Math.round(kid[1] - right)}px past it)` : ' (its text runs past it)'}`);
        }
      }
      return { W, sw, out };
    });
    const sideways = res.sw > res.W;
    if (sideways || res.out.length) bad++;
    console.log(`#/${r}: ${sideways ? `SCROLLS SIDEWAYS (${res.sw}px)` : 'no sideways scroll'}${res.out.length ? `, ${res.out.length} spilling` : ''}`);
    for (const o of res.out.slice(0, 8)) console.log('    ' + o);
  }
  await br.close();
  process.exitCode = bad ? 1 : 0;
})();
