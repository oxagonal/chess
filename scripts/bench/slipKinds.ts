/**
 * The benchmark for "Where your points went" (pages/WinBack.tsx PointsCard): the panel's work over 200 analyzed games,
 * before the middlegame was split by kind of slip (each game's points and slips, where they went, par) and after (the
 * same, plus how each middlegame slip went, lib/slipKinds, and the split with the check against your tags). Made-up
 * games (seeded random legal moves) with made-up reviews: an evaluation, a best move, a second-best score and a 12-ply
 * line in every position, about four slips of yours in each game's middlegame. Nothing is cached between runs, as on
 * the panel's first showing (after that each game's result is kept until its review changes).
 *
 *   npx tsx scripts/bench/slipKinds.ts [runs=100] [games=200]
 */
import { legalMoves, startPos, type Color } from '../../src/lib/chess';
import { rng } from '../../src/dev/fixtures';
import type { GameReview, Score } from '../../src/lib/review';
import type { StoredGame } from '../../src/lib/types';
import { gamePoints, parLine, replayOf, whereWent, type GamePoints } from '../../src/lib/winback';
import { kindsOver, tellGameSlips } from '../../src/lib/slipKinds';
import type { Position } from 'chessops/chess';

const RUNS = Number(process.argv[2] ?? 100);
const GAMES = Number(process.argv[3] ?? 200);

/** A random legal line of `n` plies from `pos` (starting with `first` if given). */
function line(pos: Position, n: number, r: () => number, first?: string): string[] {
  const out: string[] = [];
  let p = pos;
  for (let i = 0; i < n; i++) {
    const moves = legalMoves(p);
    if (!moves.length) break;
    const m = (i === 0 && first && moves.find((x) => x.uci === first)) || moves[Math.floor(r() * moves.length)];
    out.push(m.uci);
    p = m.pos;
  }
  return out;
}

function makeGame(i: number): StoredGame {
  const r = rng(1000 + i);
  const you: Color = i % 2 ? 'black' : 'white';
  const sans: string[] = [];
  const positions: Position[] = [startPos()];
  for (let ply = 0; ply < 80; ply++) {
    const moves = legalMoves(positions[ply]).filter((m) => !m.pos.isEnd());
    if (!moves.length) break;
    // Captures more often than at random, so the material moves as in a real game.
    const takes = moves.filter((m) => m.san.includes('x'));
    const m = takes.length && r() < 0.4 ? takes[Math.floor(r() * takes.length)] : moves[Math.floor(r() * moves.length)];
    sans.push(m.san);
    positions.push(m.pos);
  }
  const sign = you === 'white' ? 1 : -1;
  const mine = (ply: number) => (ply % 2 === 0) === (you === 'white');
  const slipAt = new Set([30, 40, 50, 60].map((p) => (mine(p) ? p : p + 1)));
  let level = 30 * sign;
  const evals: Score[] = [];
  const best: (string | null)[] = [];
  const second: (Score | null)[] = [];
  const lines: (string[] | null)[] = [];
  for (let ply = 0; ply < positions.length; ply++) {
    evals.push({ cp: Math.round(level) });
    const moves = legalMoves(positions[ply]);
    const played = ply < sans.length ? moves.find((m) => m.san === sans[ply])?.uci : undefined;
    const b = slipAt.has(ply) ? (moves.find((m) => m.uci !== played)?.uci ?? played) : (played ?? moves[0]?.uci ?? null);
    best.push(b ?? null);
    second.push({ cp: Math.round(level - sign * (r() < 0.5 ? 20 : 150)) });
    lines.push(b ? line(positions[ply], 12, r, b) : null);
    if (slipAt.has(ply)) level -= sign * (180 + r() * 250);
    else level += (r() - 0.5) * 40;
  }
  const review: GameReview = { depth: 12, analyzedAt: 1, evals, best, second, lines, complete: true };
  return {
    id: `lichess:bench${i}`,
    source: 'lichess',
    account: 'bench.player',
    url: '',
    white: 'A',
    black: 'B',
    whiteElo: 1500 + (i % 7) * 100,
    blackElo: 1500 + (i % 5) * 100,
    userColor: you,
    result: '1/2-1/2',
    userScore: 0.5,
    timeClass: 'blitz',
    rated: true,
    playedAt: 1_700_000_000_000 - i * 3_600_000,
    sans,
    review,
  };
}

const games = Array.from({ length: GAMES }, (_, i) => makeGame(i));

/** The panel before: each game's points and slips (from a replay of its moves), where they went, par. */
function before() {
  const recent = games.map((g) => gamePoints(g)).filter((p): p is GamePoints => !!p);
  return [whereWent(recent), parLine([...recent].reverse())];
}

/** The panel after: the same from one replay a game, plus how each middlegame slip went, the split and the tags' check. */
const timing = { replay: 0, points: 0, tell: 0, split: 0 };
function after() {
  const rows = games.flatMap((game) => {
    let t = performance.now();
    const replay = replayOf(game);
    timing.replay += performance.now() - t;
    t = performance.now();
    const points = gamePoints(game, replay);
    timing.points += performance.now() - t;
    if (!points) return [];
    t = performance.now();
    const told = tellGameSlips(replay, points.slips);
    timing.tell += performance.now() - t;
    return [{ game, points, told }];
  });
  const recent = rows.map((r) => r.points);
  const t = performance.now();
  const kinds = kindsOver(rows, () => undefined);
  timing.split += performance.now() - t;
  return [whereWent(recent), parLine([...recent].reverse()), kinds];
}

function bench(name: string, f: () => unknown) {
  for (let i = 0; i < 5; i++) f();
  const times: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const t = performance.now();
    f();
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  const med = times[Math.floor(times.length / 2)];
  console.log(`${name}: median ${med.toFixed(1)} ms, p90 ${times[Math.floor(times.length * 0.9)].toFixed(1)} ms (${RUNS} runs of ${GAMES} games)`);
  return med;
}

const slips = games.map((g) => gamePoints(g)!.slips.filter((s) => s.phase === 'middlegame' && !s.scramble).length).reduce((a, b) => a + b, 0);
const sample = after()[2] as ReturnType<typeof kindsOver>;
console.log(`${slips} middlegame slips told: ${sample.parts.map((p) => `${p.kind} ${p.count}`).join(', ')}`);
bench('before (points, where, par)', before);
for (const k of Object.keys(timing) as (keyof typeof timing)[]) timing[k] = 0;
bench('after (+ how each slip went, the split, the tags)', after);
const per = (x: number) => (x / (RUNS + 5)).toFixed(1);
console.log(`  after, a run: replay ${per(timing.replay)} ms, points ${per(timing.points)} ms, telling the slips ${per(timing.tell)} ms, split and tags ${per(timing.split)} ms`);
