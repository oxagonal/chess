/**
 * How game cards' solutions come out on real mistakes: before (one engine line, cut where material is won or where your
 * move stops being the only good one) and now (lib/solutionTree: that line and the critical replies). Mistakes are
 * taken from a PGN with [%eval] comments (Lichess's open database), rapid or slower, by players rated 1200-2000, both
 * colors, chosen by the app's own rules (lib/tacticCards gameMistakes); no names are read. Every search is kept in
 * `dir`, so a change to the rules is measured again in seconds, and a run can be cut into pieces:
 *
 *   npx tsx scripts/bench/cardVariations.ts sample <games.pgn> <dir>            the mistakes, shuffled, into dir
 *   npx tsx scripts/bench/cardVariations.ts run <dir> <from> <to> [i n secs]    both ways on them (piece i of n)
 *   npx tsx scripts/bench/cardVariations.ts check <dir> <from> <to> [i n secs]  each answer asked for, looked at deeper
 *   npx tsx scripts/bench/cardVariations.ts show <dir> <from> <to> [long|sums]  the numbers, and each card's lines (long:
 *                                                                               only those of more than one move)
 */
import { createReadStream, readdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import type { Position } from 'chessops/chess';
import { compactLine, keyOf, moveNumberPrefix, playSan, playUci, startPos, type Color } from '../../src/lib/chess';
import { onlyMovesLine, solutionLine } from '../../src/lib/lineGain';
import { formatEvalShort, winFor, type Score } from '../../src/lib/review';
import { solutionTree, type Ask, type SolutionTree } from '../../src/lib/solutionTree';
import { gameMistakes } from '../../src/lib/tacticCards';
import type { StoredGame } from '../../src/lib/types';
import { NodeStockfish } from './nodeStockfish';

interface Mistake {
  you: Color;
  elo: number;
  /** The game's moves up to and with the mistake. */
  sans: string;
  before: Score;
  after: Score;
}
interface Cost {
  searches: number;
  ms: number;
}
interface Result {
  i: number;
  first: string;
  best: Score;
  second?: Score;
  was: string[];
  wasCost: Cost;
  now: SolutionTree;
  nowCost: Cost;
}

const [mode, ...args] = process.argv.slice(2);

/** The position before the mistake. */
function positionOf(m: Mistake): Position {
  let pos: Position = startPos();
  for (const san of m.sans.split(' ').slice(0, -1)) pos = playSan(pos, san)!.pos;
  return pos;
}
const plyOf = (m: Mistake) => m.sans.split(' ').length - 1;

async function sample(pgn: string, dir: string) {
  const out: Mistake[] = [];
  let tags: Record<string, string> = {};
  let games = 0;
  for await (const l of createInterface({ input: createReadStream(pgn) })) {
    const t = /^\[(Event|TimeControl|WhiteElo|BlackElo|WhiteTitle|BlackTitle) "(.*)"\]$/.exec(l);
    if (t) {
      if (t[1] === 'Event') tags = {};
      tags[t[1]] = t[2];
      continue;
    }
    if (!l.startsWith('1. ') || !l.includes('%eval')) continue;
    const [base, inc] = (tags.TimeControl ?? '').split('+').map(Number);
    // (Lichess's rapid: 8 minutes or more, the increment counted 40 times. No bots or titled players.)
    if (!(base + 40 * inc >= 480) || tags.WhiteTitle || tags.BlackTitle) continue;
    const sans: string[] = [];
    const evals: (Score | null)[] = [{ cp: 20 }];
    for (const m of l.replace(/\s(1-0|0-1|1\/2-1\/2|\*)$/, '').matchAll(/(?:\d+\.+\s+)?([A-Za-z][^\s{]*)\s*(?:\{([^}]*)\})?/g)) {
      sans.push(m[1].replace(/[?!]+$/, ''));
      const e = /%eval (#?)(-?[\d.]+)/.exec(m[2] ?? '');
      evals.push(!e ? null : e[1] ? { mate: Number(e[2]) } : { cp: Math.round(Number(e[2]) * 100) });
    }
    if (sans.length < 20) continue;
    games++;
    for (const you of ['white', 'black'] as const) {
      const elo = Number(you === 'white' ? tags.WhiteElo : tags.BlackElo);
      if (!(elo >= 1200 && elo <= 2000)) continue;
      const review = { depth: 18, analyzedAt: 0, evals, best: evals.map(() => null), complete: true };
      const game = { id: '', source: 'lichess', account: '', url: '', white: '', black: '', userColor: you, result: '*', timeClass: 'rapid', rated: true, playedAt: 0, sans, review } as unknown as StoredGame;
      for (const m of gameMistakes(game)) out.push({ you, elo, sans: sans.slice(0, m.ply + 1).join(' '), before: m.before!, after: m.after! });
    }
  }
  let s = 7;
  const rand = () => (s = (s * 48271) % 2147483647) / 2147483647;
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  writeFileSync(join(dir, 'mistakes.json'), JSON.stringify(out));
  console.log(`${games} games, ${out.length} mistakes`);
}

/** The solution as it was worked out before: the engine's line, cut where it wins something, then to only moves. */
async function lineBefore(start: Position, first: string, sf: NodeStockfish): Promise<string[]> {
  const played = playUci(start, first)!;
  const after = played.pos.isEnd() ? [] : (await sf.search(played.key, 16, 1))[0].moves;
  const line = solutionLine(start, [played.uci, ...after]);
  return onlyMovesLine(start, line, async (pos) => {
    const [a, b] = await sf.search(keyOf(pos), 16, 2);
    return a && { best: { uci: a.moves[0], ...a.eval }, ...(b ? { second: b.eval } : {}) };
  });
}

/** The mistakes of `dir` from `from` to `to`, this piece's share, until its time is up; says ALL when none are left. */
async function each(sf: NodeStockfish, [dir, from, to, piece = '0', of = '1', secs = '1e9']: string[], f: (m: Mistake, i: number) => Promise<void>) {
  const t = Date.now();
  const all = JSON.parse(readFileSync(join(dir, 'mistakes.json'), 'utf8')) as Mistake[];
  let done = 0;
  let cut = false;
  for (let i = Number(from); i < Math.min(Number(to), all.length); i++) {
    if (i % Number(of) !== Number(piece)) continue;
    if (Date.now() - t > Number(secs) * 1000) {
      cut = true;
      break;
    }
    await f(all[i], i);
    done++;
  }
  sf.stop();
  console.log(`piece ${piece}: ${done} done, ${sf.asked.filter((a) => !a.cached).length} searches, ${Math.round((Date.now() - t) / 1000)} s${cut ? '' : ', ALL'}`);
}

async function run(a: string[]) {
  const [dir, , , piece = '0'] = a;
  const sf = new NodeStockfish(join(dir, `cache-${piece}.jsonl`));
  const cost = (from: number): Cost => ({ searches: sf.asked.length - from, ms: sf.asked.slice(from).reduce((s, x) => s + x.ms, 0) });
  const ask: Ask = (pos, lines, depth) => sf.search(keyOf(pos), depth, lines);
  const file = join(dir, `results-${piece}.jsonl`);
  writeFileSync(file, '');
  await each(sf, a, async (m, i) => {
    const start = positionOf(m);
    const [best, second] = await sf.search(keyOf(start), 16, 2);
    const first = best?.moves[0];
    // (As lib/tacticCards worthACard has it once the engine has looked.)
    if (!first || winFor(best.eval, m.you) < 30 || playSan(start, m.sans.split(' ').pop()!)?.uci === playUci(start, first)?.uci) return;
    let n = sf.asked.length;
    const was = await lineBefore(start, first, sf);
    const wasCost = cost(n);
    n = sf.asked.length;
    const now = await solutionTree(start, first, ask);
    const r: Result = { i, first, best: best.eval, second: second?.eval, was, wasCost, now, nowCost: cost(n) };
    appendFileSync(file, `${JSON.stringify(r)}\n`);
  });
}

function resultsOf(dir: string, from: number, to: number): Result[] {
  const out = new Map<number, Result>();
  for (const f of readdirSync(dir).filter((x) => /^results-\d+\.jsonl$/.test(x)))
    for (const l of readFileSync(join(dir, f), 'utf8').split('\n')) {
      if (!l) continue;
      const r = JSON.parse(l) as Result;
      if (r.i >= from && r.i < to) out.set(r.i, r);
    }
  return [...out.values()].sort((a, b) => a.i - b.i);
}

/** Every position a tree asks for a move in, after the first: the position, the answer, what the reply was. */
function asks(start: Position, tree: SolutionTree): { pos: Position; answer: string; line: string[] }[] {
  const out = new Map<string, { pos: Position; answer: string; line: string[] }>();
  for (const line of [tree.solution, ...tree.variations]) {
    let pos = start;
    line.forEach((u, k) => {
      if (k && k % 2 === 0) out.set(line.slice(0, k).join(' '), { pos, answer: u, line: line.slice(0, k) });
      pos = playUci(pos, u)!.pos;
    });
  }
  return [...out.values()];
}

const CHECK_DEPTH = 20;
/** A glance at the position: the stand-in for a player who hadn't seen the reply coming. */
const GLANCE_DEPTH = 1;
/** Each answer the tree asks for, looked at deeper: does another move hold after all, or the answer itself not? */
async function check(a: string[]) {
  const [dir, from, to, piece = '0'] = a;
  const sf = new NodeStockfish(join(dir, `deep-${piece}.jsonl`));
  const results = new Map(resultsOf(dir, Number(from), Number(to)).map((r) => [r.i, r]));
  await each(sf, a, async (m, i) => {
    const r = results.get(i);
    if (!r) return;
    const start = positionOf(m);
    for (const x of asks(start, r.now)) {
      await sf.search(keyOf(x.pos), GLANCE_DEPTH, 1);
      await sf.search(keyOf(x.pos), CHECK_DEPTH, 2);
    }
  });
}

const line = (start: Position, ucis: readonly string[], ply: number) => {
  const sans: string[] = [];
  let pos = start;
  for (const u of ucis) {
    const p = playUci(pos, u)!;
    sans.push(p.san);
    pos = p.pos;
  }
  return compactLine(sans, ply);
};
const pct = (n: number, of: number) => `${n} (${of ? Math.round((100 * n) / of) : 0}%)`;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);

function show([dir, from, to, quiet]: string[]) {
  const all = JSON.parse(readFileSync(join(dir, 'mistakes.json'), 'utf8')) as Mistake[];
  const rs = resultsOf(dir, Number(from), Number(to));
  const deep = new Map<string, { eval: Score; moves: string[] }[]>();
  for (const f of readdirSync(dir).filter((x) => /^deep-\d+\.jsonl$/.test(x)))
    for (const l of readFileSync(join(dir, f), 'utf8').split('\n')) if (l) deep.set((JSON.parse(l) as [string])[0], (JSON.parse(l) as [string, { eval: Score; moves: string[] }[]])[1]);
  let checked = 0;
  const glance = { all: 0, wrong: 0, newReplies: 0, newWrong: 0 };
  const soft: string[] = [];
  for (const r of rs) {
    const m = all[r.i];
    const start = positionOf(m);
    const notes: string[] = [];
    for (const x of asks(start, r.now)) {
      const d = deep.get(`${keyOf(x.pos)}|${CHECK_DEPTH}|2|`);
      if (!d) continue;
      checked++;
      const g = deep.get(`${keyOf(x.pos)}|${GLANCE_DEPTH}|1|`)?.[0]?.moves[0];
      if (g) {
        // (Not on the line before: the old solution never got to this reply.)
        const isNew = x.line[1] !== r.was[1];
        glance.all++;
        if (isNew) glance.newReplies++;
        if (g !== x.answer) {
          glance.wrong++;
          if (isNew) glance.newWrong++;
        }
      }
      const other = d.find((l) => l.moves[0] !== x.answer);
      const mine = d.find((l) => l.moves[0] === x.answer);
      // (What the answer keeps, at that depth: not among the two best, or another within a mistake of it.)
      if (!mine) notes.push(`the answer to ${line(start, x.line, plyOf(m))} isn't among the best two: ${d.map((l) => `${playUci(x.pos, l.moves[0])?.san} ${formatEvalShort(l.eval)}`).join(', ')}`);
      else if (other && winFor(mine.eval, m.you) - winFor(other.eval, m.you) < 10) notes.push(`${playUci(x.pos, other.moves[0])?.san} ${formatEvalShort(other.eval)} holds too after ${line(start, x.line, plyOf(m))} (${formatEvalShort(mine.eval)})`);
    }
    soft.push(...notes);
    if (quiet === 'sums' || (quiet === 'long' && r.now.solution.length < 2)) continue;
    console.log(`\n#${r.i} ${keyOf(start)}\n  played ${moveNumberPrefix(plyOf(m), true)}${m.sans.split(' ').pop()} (${formatEvalShort(m.before)} → ${formatEvalShort(m.after)}); best ${formatEvalShort(r.best)}, next ${r.second ? formatEvalShort(r.second) : '-'}`);
    console.log(`  before: ${line(start, r.was, plyOf(m))}`);
    console.log(`  now:    ${line(start, r.now.solution, plyOf(m))}`);
    for (const v of r.now.variations) console.log(`          ${line(start, v, plyOf(m))}`);
    for (const n of notes) console.log(`  !! ${n}`);
  }
  const n = rs.length;
  const count = (f: (r: Result) => boolean) => pct(rs.filter(f).length, n);
  const yours = (l: string[]) => Math.ceil(l.length / 2);
  console.log(`\n${n} cards`);
  console.log(`one move long: before ${count((r) => r.was.length <= 1)}, now ${count((r) => r.now.solution.length <= 1)}`);
  console.log(`lines besides the main one: none ${count((r) => !r.now.variations.length)}, one ${count((r) => r.now.variations.length === 1)}, two ${count((r) => r.now.variations.length === 2)}`);
  console.log(`your moves in a line: before ${[1, 2, 3, 4, 5, 6].map((k) => rs.filter((r) => yours(r.was) === k).length).join(' ')}, now (every line) ${[1, 2, 3, 4, 5, 6].map((k) => rs.flatMap((r) => [r.now.solution, ...r.now.variations]).filter((l) => yours(l) === k).length).join(' ')}`);
  // A reply the tree asks about that the line before didn't: what the old solution passed without a look.
  const newReply = (r: Result) => [r.now.solution, ...r.now.variations].filter((l) => l.length > 1 && !(r.was[1] === l[1])).length;
  console.log(`asks about a reply the old solution let pass: ${count((r) => newReply(r) > 0)}`);
  console.log(`searches per card (after the first move is known): before ${mean(rs.map((r) => r.wasCost.searches)).toFixed(1)}, now ${mean(rs.map((r) => r.nowCost.searches)).toFixed(1)} (most ${Math.max(...rs.map((r) => r.nowCost.searches))})`);
  console.log(`time per card: before ${(median(rs.map((r) => r.wasCost.ms)) / 1000).toFixed(1)} s median, ${(mean(rs.map((r) => r.wasCost.ms)) / 1000).toFixed(1)} mean; now ${(median(rs.map((r) => r.nowCost.ms)) / 1000).toFixed(1)} median, ${(mean(rs.map((r) => r.nowCost.ms)) / 1000).toFixed(1)} mean`);
  if (checked) console.log(`answers checked at depth ${CHECK_DEPTH}: ${checked}, doubtful ${pct(soft.length, checked)}`);
  if (glance.all) console.log(`at a glance (depth ${GLANCE_DEPTH}) another move is played: ${pct(glance.wrong, glance.all)}; after a reply the old solution let pass: ${pct(glance.newWrong, glance.newReplies)}`);
}

if (mode === 'sample') await sample(args[0], args[1]);
else if (mode === 'run') await run(args);
else if (mode === 'check') await check(args);
else if (mode === 'show') show(args);
else console.log('sample | run | check | show: see the top of the file');
