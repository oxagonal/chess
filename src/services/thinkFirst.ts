/**
 * Think first: comparing what you wrote at one of your mistakes with Stockfish — how each of your
 * candidates scores next to its move (one search over just those moves, so they compare fairly), its
 * line, and what it plays after each of your candidates (to find where your line parts from it).
 */
import type { Position } from 'chessops/chess';
import { playSan, playUci, posFromFen } from '../lib/chess';
import type { Score } from '../lib/review';
import type { MomentThought } from '../lib/thinkFirst';
import { analyseOnce, cloudLines } from './engine';
import { engineLine } from './tactics';

/** How deep, for your candidates side by side. */
const DEPTH = 18;
/** How much of a line is kept. */
const LINE_PLIES = 10;

function toSan(pos: Position, ucis: readonly string[]): string[] {
  const out: string[] = [];
  let p = pos;
  for (const u of ucis.slice(0, LINE_PLIES)) {
    const r = playUci(p, u);
    if (!r) break;
    out.push(r.san);
    p = r.pos;
  }
  return out;
}

export interface Compared {
  candidates: NonNullable<MomentThought['candidates']>;
  best: NonNullable<MomentThought['best']>;
}

/** Your candidate lines (SAN, from the position `key`) next to Stockfish's move `bestUci` there. */
export async function compareMoment(key: string, lines: string[][], bestUci: string | undefined): Promise<Compared | undefined> {
  const pos = posFromFen(key);
  if (!pos) return undefined;
  const firsts = lines.map((l) => (l[0] ? playSan(pos, l[0])?.uci : undefined));
  // Stockfish's move: the review's, else the best of a quick look.
  let best = bestUci && playUci(pos, bestUci) ? bestUci : undefined;
  const cloud = await cloudLines(key).catch(() => undefined);
  best ??= cloud?.[0]?.moves[0] ?? (await analyseOnce(key, DEPTH, 1))[0]?.moves[0];
  if (!best) return undefined;
  const moves = [...new Set([best, ...firsts.filter((u): u is string => !!u)])];
  // Their evaluations, side by side: the cloud's when it has them all, else Stockfish on just these.
  const evals = new Map<string, Score>();
  for (const u of moves) {
    const hit = cloud?.find((l) => l.moves[0] === u);
    if (hit) evals.set(u, hit.eval);
  }
  if (evals.size < moves.length) {
    evals.clear();
    const local = await analyseOnce(key, DEPTH, moves.length, moves);
    for (const l of local) if (l.moves[0]) evals.set(l.moves[0], l.eval);
  }
  const bestLine = toSan(pos, await engineLine(key, best).catch(() => [best!]));
  // What Stockfish plays after your first moves — only where you calculated further than one move.
  const after: string[][] = [];
  for (let i = 0; i < lines.length; i++) {
    const u = firsts[i];
    after.push(u && lines[i].length > 1 ? toSan(pos, await engineLine(key, u).catch(() => [u])) : []);
  }
  const score = (u: string | undefined) => {
    const e = u ? evals.get(u) : undefined;
    return e ? { cp: e.cp, mate: e.mate } : undefined;
  };
  return {
    candidates: lines.map((line, i) => ({ line, ...(score(firsts[i]) ? { eval: score(firsts[i]) } : {}), ...(after[i].length ? { engine: after[i] } : {}) })),
    best: { line: bestLine, ...(score(best) ? { eval: score(best) } : {}) },
  };
}
