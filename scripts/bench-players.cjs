/*
 * Players tab benchmark: how long the explorer takes to show a scouted player's moves in a position.
 * Seeds N synthetic games (src/test/fixtures/synthGames.ts, no real player's data) into a browser
 * profile of its own, counts them into the position index once (timed), then, each run on a fresh
 * page: the stages one at a time (the old way, reading and counting every game; and the index's),
 * and the real ExplorerPanel from mounting to showing the moves (cold) and from one position to the
 * next (warm), with the memory it holds.
 *
 *   npx vite --port 5174 &      (or a production build: see scripts/bench/vite.config.mjs)
 *   node scripts/bench-players.cjs [baseUrl] [--n 30000] [--runs 3] [--profile dir] [--stages both|held|index|none] [--rebuild]
 *     [--count-runs 100]   (count the games into the index this many times, each on a fresh page; then only that)
 *
 * Needs Playwright's Chromium (preinstalled in Claude's cloud sessions). The profile keeps the seeded
 * games between runs (seeding 150,000 takes a minute or two).
 */
const { chromium } = require('playwright');
const os = require('os');
const path = require('path');

const args = process.argv.slice(2);
const base = args[0]?.startsWith('http') ? args[0] : 'http://localhost:5174';
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const n = Number(opt('n', 30000));
const runs = Number(opt('runs', 3));
const stages = opt('stages', 'both');
const profile = opt('profile', path.join(os.tmpdir(), `tabiya-bench-${n}`));
const rebuild = args.includes('--rebuild');
const countRuns = Number(opt('count-runs', 0));

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const fmt = (x) => (Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 1 ? x.toFixed(1) : x.toFixed(3));

(async () => {
  const ctx = await chromium.launchPersistentContext(profile, { viewport: { width: 1200, height: 900 } });
  await ctx.route('**/*', (r) => (new URL(r.request().url()).hostname === new URL(base).hostname ? r.continue() : r.abort()));
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  page.on('pageerror', (e) => console.error('page error:', e.message));
  page.on('console', (m) => m.type() === 'warning' && console.error('page warning:', m.text().slice(0, 300)));
  const cdp = await ctx.newCDPSession(page);
  /** Live JS memory after a full collection, ArrayBuffers included (MB). */
  const memory = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    const h = await cdp.send('Runtime.getHeapUsage');
    return (h.usedSize + (h.embedderHeapUsedSize ?? 0) + (h.backingStorageSize ?? 0)) / 1e6;
  };
  const open = async () => {
    await page.goto(`${base}/scripts/bench/players.html`);
    await page.waitForFunction(() => document.title === 'bench ready', null, { timeout: 120_000 });
  };
  await open();
  let meta = await page.evaluate(() => window.bench.meta());
  if (!meta || meta.n !== n) {
    console.log(`Seeding ${n.toLocaleString()} games…`);
    const t = Date.now();
    meta = await page.evaluate((n) => window.bench.seed(n), n);
    console.log(`  seeded in ${((Date.now() - t) / 1000).toFixed(0)} s (${meta.positions?.toLocaleString()} positions as White)`);
  }
  console.log(`N = ${n.toLocaleString()} games; positions measured (player as White):`);
  for (const s of meta.spots) console.log(`  ${s.name}: ${s.total.toLocaleString()} games (${s.alt.toLocaleString()} from the other account), ${s.moves} moves`);
  const hasIndex = await page.evaluate(() => !!window.bench.buildIndex);
  if (hasIndex) {
    const built = await page.evaluate(() => window.bench.indexBuilt());
    if (!built || rebuild) {
      const b = await page.evaluate(() => window.bench.buildIndex());
      console.log(`Counted into the position index (once per player): ${(b.ms / 1000).toFixed(1)} s; ${b.rows.toLocaleString()} rows, ${b.indexMB.toFixed(1)} MB (the games themselves: about ${b.gamesMB.toFixed(0)} MB)`);
    }
  }

  const results = {};
  const add = (k, v) => (results[k] ??= []).push(v);
  const report = () => {
    console.log(`\nMedian of ${countRuns || runs} run(s), ms unless noted (${os.cpus()[0].model}, ${os.cpus().length} cores):`);
    for (const [k, v] of Object.entries(results)) console.log(`  ${k.padEnd(78)} ${fmt(median(v)).padStart(10)}   [${v.length > 12 ? `min ${fmt(Math.min(...v))}, max ${fmt(Math.max(...v))}, n ${v.length}` : v.map(fmt).join(', ')}]`);
  };
  if (countRuns) {
    // The first count of a player's games (what "Counting …'s games" shows), each on a fresh page.
    for (let r = 0; r < countRuns; r++) {
      await open();
      const b = await page.evaluate(() => window.bench.buildIndex());
      add(`count: all ${n.toLocaleString()} games into the index`, b.ms);
      add('count: games per second', (n / b.ms) * 1000);
    }
    report();
    await ctx.close();
    return;
  }
  const kinds = (stages === 'both' ? ['held', 'index'] : stages === 'none' ? [] : [stages]).filter((k) => k === 'held' || hasIndex);
  const label = (kind) => (kind === 'held' ? 'old way' : 'index');
  // The explorer first, on fresh pages: the stages' heavy work (and collecting garbage to measure
  // memory, which drops compiled code) would slow the pages after them.
  for (let r = 0; r < runs; r++) {
    // Cold: a fresh page (nothing read, the database not open yet), the explorer mounted on the Players tab.
    await open();
    add('explorer | cold: mount → moves shown (start position)', await page.evaluate(() => window.bench.mount(0)));
    add('explorer | rows shown', await page.evaluate(() => window.bench.tableRows()));
    // Warm: from there to the next position, as when you play or click a move.
    for (const i of [1, 2, 3, 0]) {
      await page.waitForTimeout(100);
      add(`explorer | warm: → ${meta.spots[i].name}`, await page.evaluate((i) => window.bench.go(i), i));
    }
  }
  // The floor: the same panel mounted on My games, with 40 games of your own (needs nothing big read).
  const hasFloor = await page.evaluate(() => !!window.bench.mountMine);
  for (let r = 0; hasFloor && r < runs; r++) {
    await open();
    add('explorer | floor: mount → moves shown, My games tab (40 games)', await page.evaluate(() => window.bench.mountMine()));
  }
  for (let r = 0; r < runs; r++) {
    for (const kind of kinds) {
      await open();
      const out = await page.evaluate((fn) => window.bench[fn](), kind === 'held' ? 'stagesHeld' : 'stagesIndex');
      for (const [k, v] of Object.entries(out)) add(`${label(kind)} | ${k}`, v);
    }
  }
  // Memory: what's held once a position is shown (live JS objects and ArrayBuffers, after collecting garbage).
  for (const kind of kinds) {
    await open();
    const before = await memory();
    await page.evaluate((fn) => window.bench[fn](), kind === 'held' ? 'stagesHeld' : 'stagesIndex');
    add(`${label(kind)} | memory held after (MB)`, (await memory()) - before);
  }
  await open();
  const mem0 = await memory();
  await page.evaluate(() => window.bench.mount(0));
  for (const i of [1, 2, 3, 0]) await page.evaluate((i) => window.bench.go(i), i);
  add('explorer | memory it holds after (MB)', (await memory()) - mem0);
  report();
  await ctx.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
