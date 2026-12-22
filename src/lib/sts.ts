/**
 * The Strategic Test Suite (STS, by Dann Corbit and Swaminathan Natarajan) as a pool for Positional's tests, with
 * Ferdinand Mosca's scores from STS-Rating (Stockfish 15, ten moves a position scored 1–100, the best 100). Shipped
 * as a data file (public/sts/sts-v6.json) read only when a test needs it, never in the app's code. Used after your
 * own positions and the ones picked for your project, when those run short. Its theme is a give-away (Undermine,
 * Knight outposts…), so it's shown only at the reveal. Pure.
 */
import type { Position } from 'chessops/chess';
import { posFromFen } from './chess';
import { structureDistance, structureKey } from './structureKey';

export const STS_CREDIT = 'Positions from the Strategic Test Suite by Dann Corbit and Swaminathan Natarajan; scores by Ferdinand Mosca’s STS-Rating';
export const STS_LINKS = { suite: 'https://www.chessprogramming.org/Strategic_Test_Suite', scores: 'https://github.com/fsmosca/STS-Rating' };
export const STS_FILE = 'sts/sts-v6.json';

/** The file: each position as [FEN (4 fields), theme index, number in its theme, moves (UCI, best first), their points]. */
export interface StsFile {
  themes: string[];
  positions: [string, number, number, string, string][];
}

export interface StsPosition {
  /** "STS Undermine.001": the suite's own id. */
  id: string;
  fen: string;
  theme: string;
  moves: string[];
  points: number[];
}

/** The suite's short theme names, in words. */
const THEME_WORDS: Record<string, string> = { AKPC: 'Advancement of f/g/h pawns', AT: 'Avoid pointless exchange', '7th Rank': 'Queens and rooks to the 7th rank' };

/**
 * A position is used when its best move stands out: the second best scores at most this many points (25 or more
 * behind). In the suite's file, 684 of the 1,188 positions pass (each was kept there for a best move at least 10
 * centipawns ahead of the second).
 */
export const STS_MAX_SECOND = 75;

export function readSts(file: StsFile): StsPosition[] {
  return file.positions.map(([fen, t, n, moves, points]) => {
    const theme = file.themes[t] ?? '';
    return { id: `STS ${theme}.${String(n).padStart(3, '0')}`, fen: `${fen} 0 1`, theme: THEME_WORDS[theme] ?? theme, moves: moves.split(' '), points: points.split(' ').map(Number) };
  });
}

/** The ones whose best move stands out (STS_MAX_SECOND). */
export const standsOut = (p: Pick<StsPosition, 'points'>) => (p.points[1] ?? 0) <= STS_MAX_SECOND;

/** Points for a move (UCI): its score among the suite's ten, else 0 (worse than all ten). */
export function stsPoints(p: Pick<StsPosition, 'moves' | 'points'>, uci: string): number {
  const i = p.moves.indexOf(uci);
  return i < 0 ? 0 : (p.points[i] ?? 0);
}

/** An answer counts as good from this many points (most of the credit). */
export const STS_GOOD = 70;

/**
 * How hard a position is, 1–5: the fewer of its moves score half the points or more, the harder (one such move: 4,
 * two: 3, more: 2).
 */
export function stsLevel(p: Pick<StsPosition, 'points'>): number {
  const n = p.points.filter((x) => x >= 50).length;
  return n <= 1 ? 4 : n === 2 ? 3 : 2;
}

/**
 * STS positions to fill a session, best first: those whose best move stands out, with your side to move when given,
 * the nearest your pawns (lib/structureKey's distance to your project's structure) first, then nearest your level;
 * never one you've answered.
 */
export function pickSts(all: readonly StsPosition[], count: number, opts: { side?: 'white' | 'black'; structure?: string; level: number; answered: ReadonlySet<string> }): (StsPosition & { pos: Position; key: string })[] {
  if (count <= 0) return [];
  const cands = all.flatMap((p) => {
    if (!standsOut(p)) return [];
    const pos = posFromFen(p.fen);
    if (!pos) return [];
    const key = p.fen.split(' ').slice(0, 4).join(' ');
    if (opts.answered.has(key) || (opts.side && pos.turn !== opts.side)) return [];
    const d = opts.structure ? structureDistance(structureKey(pos), opts.structure) : Infinity;
    return [{ ...p, pos, key, d: Number.isFinite(d) ? d : 99 }];
  });
  // (Ties broken by a hash of the id: the themes come mixed, not one theme after another.)
  cands.sort((a, b) => a.d - b.d || Math.abs(stsLevel(a) - opts.level) - Math.abs(stsLevel(b) - opts.level) || hash(a.id) - hash(b.id));
  return cands.slice(0, count).map(({ d: _d, ...rest }) => rest);
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
