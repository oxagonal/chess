/**
 * A made-up Lichess explorer answer for any position, the same every time (scripts/bench-builder.cjs serves it in
 * place of explorer.lichess.org, and scripts/bench/builderSeed.ts caches it for the seeded chapters' positions).
 * Its total number of games is worked out from the position (its pieces and the side to move), so a benchmark
 * can tell the new position's rows from the last one's: `stubTotal(fen)`.
 */
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import { makeUci } from 'chessops/util';

/** FNV-1a of a string. */
function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** The position's pieces and side to move: what decides the stub's answer (not castling, en passant or clocks). */
const placeOf = (fen) => fen.split(' ').slice(0, 2).join(' ');

/** The explorer's total for a position: 1,000,000 to 9,999,999 games. */
export function stubTotal(fen) {
  return 1_000_000 + (hash(placeOf(fen)) % 8_999_999);
}

/**
 * The raw answer (as explorer.lichess.org sends it). `prefer`: moves (SAN) to list first, in that order (a seeded
 * chapter's moves, so they're the commonest); the rest are the position's legal moves in an order of its own.
 */
export function stubAnswer(fen, prefer = []) {
  const full = fen.split(' ').length >= 6 ? fen : `${fen} 0 1`;
  let pos;
  try {
    pos = Chess.fromSetup(parseFen(full).unwrap()).unwrap();
  } catch {
    return { white: 0, draws: 0, black: 0, moves: [], topGames: [], recentGames: [], opening: null };
  }
  const all = [];
  for (const [from, tos] of pos.allDests()) for (const to of tos) all.push({ from, to });
  const h = hash(placeOf(fen));
  const sans = all.map((m) => ({ m, san: makeSan(pos, m), k: hash(`${h}|${m.from}|${m.to}`) }));
  sans.sort((a, b) => a.k - b.k);
  const first = prefer.map((s) => sans.find((x) => x.san === s)).filter(Boolean);
  const rest = sans.filter((x) => !first.includes(x)).slice(0, Math.max(0, 8 - first.length));
  const picked = [...first, ...rest];
  const total = stubTotal(fen);
  // Zipf-like shares: the first move about 45%, the next ones fewer and fewer.
  const weights = picked.map((_, i) => 1 / Math.pow(i + 1, 1.4));
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const moves = picked.map((x, i) => {
    const n = Math.max(1, Math.floor((total * 0.97 * weights[i]) / sum));
    const w = Math.round(n * (0.36 + ((x.k >>> 8) % 100) / 1000));
    const d = Math.round(n * 0.27);
    return { uci: makeUci(x.m), san: x.san, white: w, draws: d, black: n - w - d, averageRating: 1700 + (x.k % 400) };
  });
  const white = Math.round(total * 0.38);
  const draws = Math.round(total * 0.27);
  return { white, draws, black: total - white - draws, moves, topGames: [], recentGames: [], opening: null };
}
