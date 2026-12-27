/**
 * What lib/puzzleExtend adds to real Lichess puzzles (the open database, CC0: https://database.lichess.org/#puzzles), for a
 * player at 2100: how often there's a reply worth asking that Lichess's line leaves out, how long it takes to find, and
 * whether the answers hold up at depth 20. Every search is kept in `dir`, so the numbers come out again in seconds.
 *
 *   npx tsx scripts/bench/puzzleExtend.ts run <puzzles.csv> <dir> <count> <i> <n> <secs>   piece i of n
 *   npx tsx scripts/bench/puzzleExtend.ts show <dir> [examples]
 */
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compactLine, keyOf, playUci, posFromFen } from '../../src/lib/chess';
import { ONLY_MOVE } from '../../src/lib/lineGain';
import { addedLines } from '../../src/lib/puzzleExtend';
import { winFor, type Score } from '../../src/lib/review';
import { STILL_WINNING } from '../../src/lib/solutionTree';
import { nodeMaia } from './nodeMaia';
import { NodeStockfish } from './nodeStockfish';

interface Row {
  id: string;
  fen: string;
  rating: number;
  themes: string;
  solution: string[];
  added: string[][];
  /** Every answer added, looked at to depth 20: does it still stand alone? */
  holds: boolean[];
  searches: number;
  ms: number;
}
const [mode, ...args] = process.argv.slice(2);
const cp = (s: Score): Score => (s.mate ? { cp: s.mate > 0 ? 1000 : -1000 } : s);

if (mode === 'run') {
  const [csv, dir, count, i, n, secs] = args;
  const end = Date.now() + Number(secs) * 1000;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const all = readFileSync(csv, 'utf8')
    .split('\n')
    .slice(1, -1)
    .map((l) => l.split(','))
    .filter((c) => Number(c[3]) >= 1600 && Number(c[3]) <= 2600 && Number(c[5]) >= 80 && Number(c[6]) >= 500);
  const picked = Array.from({ length: Number(count) }, () => all[Math.floor(rnd() * all.length)]);
  const file = join(dir, `rows-${i}.jsonl`);
  const had = new Set(readdirSync(dir).filter((f) => f.startsWith('rows-')).flatMap((f) => readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => (JSON.parse(l) as Row).id)));
  const maia = await nodeMaia();
  const sf = new NodeStockfish(join(dir, `searches-${i}.jsonl`));
  for (const [k, c] of picked.entries()) {
    if (k % Number(n) !== Number(i) || had.has(c[0]) || Date.now() > end) continue;
    const moves = c[2].split(' ');
    const start = playUci(posFromFen(c[1])!, moves[0])!.pos;
    const solution = moves.slice(1);
    sf.asked = [];
    const added = await addedLines(start, solution, (pos, lines, depth) => sf.search(keyOf(pos), depth, lines), async (pos, uci) => maia(pos, 2100).get(uci));
    const [searches, ms] = [sf.asked.length, sf.asked.reduce((a, x) => a + x.ms, 0)];
    const holds: boolean[] = [];
    for (const line of added) {
      let pos = start;
      let ok = true;
      for (const [j, uci] of line.entries()) {
        // (The answers of ours: from where the line leaves Lichess's.)
        if (j % 2 === 0 && line.slice(0, j).some((u, x) => u !== solution[x]) && ok) {
          const [a, b] = await sf.search(keyOf(pos), 20, 2);
          if (b) ok = a.moves[0] === uci && winFor(cp(b.eval), start.turn) < STILL_WINNING + 5 && winFor(cp(a.eval), start.turn) - winFor(cp(b.eval), start.turn) >= ONLY_MOVE * 0.7;
        } else if (j % 2 === 0 && j >= solution.length && ok) {
          const [a, b] = await sf.search(keyOf(pos), 20, 2);
          if (b) ok = a.moves[0] === uci && winFor(cp(b.eval), start.turn) < STILL_WINNING + 5;
        }
        pos = playUci(pos, uci)!.pos;
      }
      holds.push(ok);
    }
    appendFileSync(file, `${JSON.stringify({ id: c[0], fen: keyOf(start), rating: Number(c[3]), themes: c[7], solution, added, holds, searches, ms } satisfies Row)}\n`);
  }
  sf.stop?.();
  process.exit(0);
}

const [dir, many] = args;
const rows = readdirSync(dir).filter((f) => f.startsWith('rows-')).flatMap((f) => readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Row));
const pct = (a: number, b: number) => `${a} of ${b} (${Math.round((100 * a) / Math.max(1, b))}%)`;
const withAny = rows.filter((r) => r.added.length);
const lines = rows.flatMap((r) => r.added.map((l, i) => ({ r, l, ok: r.holds[i], beyond: r.solution.every((u, k) => l[k] === u) })));
console.log('puzzles', rows.length, 'with something added', pct(withAny.length, rows.length));
console.log('lines added', lines.length, '| other replies on the way', lines.filter((x) => !x.beyond).length, '| past the end', lines.filter((x) => x.beyond).length);
console.log('hold up at depth 20', pct(lines.filter((x) => x.ok).length, lines.length), '| on the way', pct(lines.filter((x) => x.ok && !x.beyond).length, lines.filter((x) => !x.beyond).length), '| past the end', pct(lines.filter((x) => x.ok && x.beyond).length, lines.filter((x) => x.beyond).length));
const yours = (l: string[], s: string[]) => l.filter((u, k) => k % 2 === 0 && (k >= s.length || l.slice(0, k + 1).some((x, j) => x !== s[j]))).length;
console.log('moves of yours added, a puzzle that gets any', (withAny.reduce((a, r) => a + r.added.reduce((b, l) => b + yours(l, r.solution), 0), 0) / Math.max(1, withAny.length)).toFixed(1), 'next to Lichess’s', (withAny.reduce((a, r) => a + Math.ceil(r.solution.length / 2), 0) / Math.max(1, withAny.length)).toFixed(1));
const ms = rows.map((r) => r.ms).sort((a, b) => a - b);
console.log('Stockfish time: middle', ms[ms.length >> 1], 'ms, slowest tenth', ms[Math.floor(ms.length * 0.9)], 'ms; searches', (rows.reduce((a, r) => a + r.searches, 0) / rows.length).toFixed(1));
for (const [lo, hi] of [[1600, 1900], [1900, 2200], [2200, 2600]]) {
  const b = rows.filter((r) => r.rating >= lo && r.rating < hi);
  console.log(`rated ${lo}-${hi}`, pct(b.filter((r) => r.added.length).length, b.length));
}
for (const t of ['mate', 'crushing', 'advantage', 'equality', 'endgame', 'sacrifice', 'defensiveMove', 'quietMove']) {
  const b = rows.filter((r) => r.themes.split(' ').includes(t));
  console.log(t, pct(b.filter((r) => r.added.length).length, b.length));
}
const san = (r: Row, l: string[]) => {
  let pos = posFromFen(r.fen)!;
  const out: string[] = [];
  for (const u of l) {
    const m = playUci(pos, u)!;
    out.push(m.san);
    pos = m.pos as typeof pos;
  }
  return compactLine(out, r.fen.split(' ')[1] === 'w' ? 0 : 1);
};
for (const r of withAny.slice(0, Number(many ?? 0))) console.log(`\n${r.id} ${r.rating} ${r.fen}\n  Lichess: ${san(r, r.solution)}\n${r.added.map((l, i) => `  added${r.holds[i] ? '' : ' (doubtful)'}: ${san(r, l)}`).join('\n')}`);
