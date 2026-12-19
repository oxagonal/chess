/**
 * Synthetic scouted-player games for benchmarks and tests: no real player's data. Openings come from
 * the named lines in src/data/openings.json, picked with a long-tailed (Zipf) popularity, cut at a
 * random depth, then a few "house" moves that repeat between games (so lines branch and transpose
 * like a real player's), then random legal moves to the end. Deterministic for a seed.
 */
import { Chess } from 'chessops/chess';
import { makeSan, parseSan } from 'chessops/san';
import type { NormalMove } from 'chessops/types';
import openings from '../../data/openings.json';
import type { PlayerGame } from '../../lib/types';

export interface SynthOptions {
  playerId: string;
  n: number;
  seed?: number;
  /** Stored plies per game (the app keeps 60). */
  plies?: number;
  /** Main account, other account (counted apart), and the share of games from the other one. */
  main?: string;
  alt?: string;
  altShare?: number;
  /** Share of games from the over-the-board database (source 'otb'). */
  otbShare?: number;
  /** Newest game's date; the games spread back over `years` from there. */
  newest?: number;
  years?: number;
}

const TIME_CLASSES = ['bullet', 'blitz', 'blitz', 'blitz', 'rapid', 'classical'];

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    // xorshift32
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0x100000000;
  };
}

function hashStr(h: number, s: string): number {
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

interface Line {
  name: string;
  eco: string;
  sans: string[];
}

/** The named lines, the commonest first moves first (e4, d4, then the rest), shuffled within. */
function rankedLines(rnd: () => number): Line[] {
  const first: Record<string, number> = { e4: 1, d4: 1.6, c4: 4, Nf3: 4 };
  return (openings as [string, string, string][])
    .map(([name, moves, eco]) => ({ line: { name, eco, sans: moves.split(' ') }, k: rnd() * (first[moves.split(' ')[0]] ?? 25) }))
    .sort((a, b) => a.k - b.k)
    .map((x) => x.line);
}

/** Picks an index 0..n-1 with weight 1/(i+1)^s. */
function zipf(n: number, s: number, rnd: () => number): () => number {
  const cum = new Float64Array(n);
  let t = 0;
  for (let i = 0; i < n; i++) cum[i] = t += 1 / Math.pow(i + 1, s);
  return () => {
    const x = rnd() * t;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
}

function legal(pos: Chess): NormalMove[] {
  const out: NormalMove[] = [];
  for (const [from, dests] of pos.allDests()) {
    const pawn = pos.board.pawn.has(from);
    for (const to of dests) {
      const last = to >> 3 === 0 || to >> 3 === 7;
      out.push(pawn && last ? { from, to, promotion: 'queen' } : { from, to });
    }
  }
  return out;
}

export function synthGames(o: SynthOptions): PlayerGame[] {
  const rnd = rng(o.seed ?? 12345);
  const plies = o.plies ?? 60;
  const main = o.main ?? 'benchmain';
  const alt = o.alt ?? 'benchalt';
  const altShare = o.altShare ?? 0.15;
  const otbShare = o.otbShare ?? 0.02;
  const newest = o.newest ?? Date.UTC(2026, 10, 30);
  const gap = ((o.years ?? 6) * 365 * 86_400_000) / Math.max(1, o.n);
  const lines = rankedLines(rnd);
  const pickLine = zipf(lines.length, 1.05, rnd);
  const out: PlayerGame[] = [];
  let at = newest;
  for (let gi = 0; gi < o.n; gi++) {
    const line = lines[pickLine()];
    const pos = Chess.default();
    const sans: string[] = [];
    // The named line, sometimes cut short (its earlier moves are positions of their own).
    const keep = rnd() < 0.35 ? Math.max(1, Math.floor(line.sans.length * (0.4 + 0.6 * rnd()))) : line.sans.length;
    for (let i = 0; i < keep; i++) {
      const m = parseSan(pos, line.sans[i]);
      if (!m) break;
      sans.push(makeSan(pos, m));
      pos.play(m);
    }
    // House moves: the same choice in the same line most of the time.
    let h = hashStr(0x811c9dc5, sans.join(' '));
    const house = 4 + Math.floor(rnd() * 8);
    const length = rnd() < 0.15 ? 20 + Math.floor(rnd() * (plies - 20)) : plies;
    for (let i = 0; sans.length < length; i++) {
      const moves = legal(pos);
      if (!moves.length) break;
      let pick: NormalMove;
      if (i < house) {
        const r = rnd();
        const rank = r < 0.6 ? 0 : r < 0.85 ? 1 : r < 0.95 ? 2 : Math.floor(rnd() * moves.length);
        // Order the moves by a hash of the line so far: each line has its own favourites.
        const scored = moves.map((m) => ({ m, k: Math.imul(h ^ (m.from * 64 + m.to), 0x9e3779b1) >>> 0 })).sort((a, b) => a.k - b.k);
        pick = scored[Math.min(rank, scored.length - 1)].m;
      } else pick = moves[Math.floor(rnd() * moves.length)];
      const san = makeSan(pos, pick);
      sans.push(san);
      h = hashStr(h, san);
      pos.play(pick);
      if (pos.isEnd()) break;
    }
    const otb = rnd() < otbShare;
    const fromAlt = !otb && rnd() < altShare;
    const source = otb ? 'otb' : 'lichess';
    const account = otb ? 'lgb:2025' : fromAlt ? alt : main;
    const userColor = rnd() < 0.5 ? 'white' : 'black';
    const r = rnd();
    const score = r < 0.47 ? 1 : r < 0.57 ? 0.5 : 0;
    const result = score === 0.5 ? '1/2-1/2' : (score === 1) === (userColor === 'white') ? '1-0' : '0-1';
    at -= Math.round(gap * (0.2 + 1.6 * rnd()));
    const nativeId = (gi + 1).toString(36).padStart(8, '0');
    const gameId = `${source}:${nativeId}`;
    const me = otb ? 'Bench, Player' : fromAlt ? alt : main;
    const them = `opponent${Math.floor(rnd() * 5000)}`;
    out.push({
      id: `${o.playerId}|${gameId}`,
      gameId,
      playerId: o.playerId,
      source,
      account,
      url: otb ? '' : `https://lichess.org/${nativeId}`,
      white: userColor === 'white' ? me : them,
      black: userColor === 'white' ? them : me,
      whiteElo: 2000 + Math.floor(rnd() * 900),
      blackElo: 2000 + Math.floor(rnd() * 900),
      userColor,
      result,
      userScore: score,
      timeClass: otb ? 'classical' : TIME_CLASSES[Math.floor(rnd() * TIME_CLASSES.length)],
      rated: true,
      playedAt: at,
      eco: line.eco,
      opening: line.name,
      termination: 'Normal',
      ...(otb ? { event: 'Bench Open' } : {}),
      sans,
    });
  }
  return out;
}
