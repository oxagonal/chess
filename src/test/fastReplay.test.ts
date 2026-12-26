import { describe, expect, it } from 'vitest';
import { parseSan, makeSan } from 'chessops/san';
import type { NormalMove } from 'chessops/types';
import { Chess } from 'chessops/chess';
import { replayCodes } from '../lib/fastReplay';
import { cleanSan, positionHashes } from '../lib/mygames';
import { moveCode } from '../lib/positionIndex';
import { startPos } from '../lib/chess';
import { synthGames } from './fixtures/synthGames';

/** What chessops gives for a game, as PartBuilder counted before lib/fastReplay. */
function slow(sans: readonly string[], maxPly: number) {
  const pos = startPos();
  const h = [0, 0] as [number, number];
  const out: number[] = [];
  for (let i = 0; i < Math.min(maxPly, sans.length); i++) {
    const move = parseSan(pos, cleanSan(sans[i]));
    if (!move || !('from' in move)) break;
    positionHashes(pos, h);
    out.push(h[0], h[1], moveCode(move));
    pos.play(move);
  }
  return out;
}

const H1 = new Uint32Array(512);
const H2 = new Uint32Array(512);
const MV = new Uint16Array(512);

/** The fast replay's answer in the same shape, or null where it hands the game to chessops. */
function fast(sans: readonly string[], maxPly: number) {
  const n = replayCodes(sans, maxPly, H1, H2, MV);
  if (n < 0) return null;
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(H1[i], H2[i], MV[i]);
  return out;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A random legal game (SAN as chessops writes it), leaning towards castling, captures and
 * promotions so the rarer rules come up, until it ends or `plies` moves.
 */
function randomGame(rnd: () => number, plies: number, seen: { ep: number }): string[] {
  const pos = Chess.default();
  const sans: string[] = [];
  for (let i = 0; i < plies; i++) {
    const moves: NormalMove[] = [];
    for (const [from, dests] of pos.allDests()) for (const to of dests) {
      const piece = pos.board.get(from)!;
      if (piece.role === 'pawn' && (to >> 3 === 0 || to >> 3 === 7)) for (const promotion of ['queen', 'rook', 'bishop', 'knight'] as const) moves.push({ from, to, promotion });
      else moves.push({ from, to });
    }
    if (!moves.length) break;
    const weight = (m: NormalMove) => {
      const piece = pos.board.get(m.from)!;
      if (piece.role === 'king' && pos.board.get(m.to)?.color === piece.color) return 30; // castling
      if (m.promotion) return 20;
      if (pos.board.get(m.to) || (piece.role === 'pawn' && m.to === pos.epSquare)) return 4;
      if (piece.role === 'pawn' && Math.abs(m.from - m.to) === 16) return 3;
      return 1;
    };
    const total = moves.reduce((t, m) => t + weight(m), 0);
    let r = rnd() * total;
    let move = moves[0];
    for (const m of moves) if ((r -= weight(m)) < 0) {
      move = m;
      break;
    }
    if (pos.board.get(move.from)!.role === 'pawn' && move.to === pos.epSquare) seen.ep++;
    sans.push(makeSan(pos, move));
    pos.play(move);
  }
  return sans;
}

describe('fastReplay', () => {
  it('gives what chessops gives, move by move, for thousands of random legal games', () => {
    const rnd = rng(7);
    let handed = 0;
    let plies = 0;
    let castles = 0;
    const seen = { ep: 0 };
    let promos = 0;
    let disambiguated = 0;
    for (let g = 0; g < 1200; g++) {
      const sans = randomGame(rnd, 40 + Math.floor(rnd() * 200), seen);
      for (const s of sans) {
        if (s.startsWith('O-O')) castles++;
        if (s.includes('=')) promos++;
        if (/^[NBRQ][a-h1-8]x?[a-h][1-8]/.test(s)) disambiguated++;
      }
      const want = slow(sans, 512);
      const got = fast(sans, 512);
      if (got === null) handed++;
      else expect(got).toEqual(want);
      plies += sans.length;
    }
    expect(plies).toBeGreaterThan(100_000);
    expect(castles).toBeGreaterThan(250);
    expect(promos).toBeGreaterThan(250);
    expect(disambiguated).toBeGreaterThan(250);
    expect(seen.ep).toBeGreaterThan(50);
    // Legal games written as chessops writes them never need chessops.
    expect(handed).toBe(0);
  }, 30_000);

  it('matches chessops on the benchmark’s games, at the explorer’s depth', () => {
    for (const g of synthGames({ playerId: 'p', n: 3000, seed: 3 })) expect(fast(g.sans, 40)).toEqual(slow(g.sans, 40));
  }, 30_000);

  it('takes en passant, and hashes the en passant square only where taking there is legal', () => {
    const ep = ['e4', 'a6', 'e5', 'd5', 'exd6', 'c5'];
    expect(fast(ep, 40)).toEqual(slow(ep, 40));
    // After ...f5 the e5 pawn can't take on f6: it's pinned along the fifth rank (king c5, rook g5).
    const pinned = ['e4', 'h5', 'e5', 'Rh6', 'Ke2', 'Rg6', 'Kd3', 'Rg5', 'Kc4', 'a6', 'Kc5', 'f5', 'a3'];
    expect(slow(pinned, 40)).toHaveLength(3 * pinned.length);
    expect(fast(pinned, 40)).toEqual(slow(pinned, 40));
    // And with the king elsewhere it can.
    const free = ['e4', 'h5', 'e5', 'Rh6', 'Ke2', 'Rg6', 'Kd3', 'Rg5', 'Kc4', 'a6', 'Kb3', 'f5', 'exf6'];
    expect(slow(free, 40)).toHaveLength(3 * free.length);
    expect(fast(free, 40)).toEqual(slow(free, 40));
  });

  it('hands notation it doesn’t read, and moves chessops refuses, to chessops', () => {
    const cases: string[][] = [
      ['e4!', 'e5'],
      ['1.e4', 'e5'],
      ['e2-e4'],
      ['e2e4', 'e7e5'],
      ['e4', 'e5', 'Ba6', 'Nxa6'],
      ['e4', 'e5', 'Ke2', 'Ke7', 'Ke3', 'Kd6', 'Kd4'],
      ['Nf3', 'Nf6', 'Nd4', 'Nd5', 'Nb5', 'Nb4', 'N5c3'],
      ['d4', 'e5', 'dxe5', 'f6', 'exf6', 'Nh6', 'fxg7', 'Bc5', 'gxh8=Q', 'Kf8'],
      ['d4', 'e5', 'dxe5', 'f6', 'exf6', 'Nh6', 'fxg7', 'Bc5', 'gxh8'],
      ['d4', 'e5', 'dxe5', 'f6', 'exf6', 'Nh6', 'fxg7', 'Bc5', 'gxh8=q'],
      ['O-O'],
      ['0-0'],
      ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'O-O-O'],
      ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'O-O+'],
      ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#'],
      ['e4', 'e5', 'Nc3', 'Nc6', 'Nge2'],
      ['e4', 'e5', 'Nc3', 'Nc6', 'Ne2'],
      ['xe4'],
      ['', 'e4'],
    ];
    for (const sans of cases) {
      const got = fast(sans, 40);
      if (got !== null) expect(got).toEqual(slow(sans, 40));
    }
    expect(fast(['e4!', 'e5'], 40)).toBeNull();
    expect(fast(['e4', 'e5', 'Bg2'], 40)).toBeNull();
  });

  it('sorts out which piece can move when one of two is pinned', () => {
    // The c3 knight is pinned by the bishop on b4, so Ne2 can only be the g1 knight.
    const sans = ['d3', 'e5', 'e4', 'Bb4+', 'Nc3', 'Nf6', 'Ne2'];
    expect(slow(sans, 40)).toHaveLength(3 * sans.length);
    const got = fast(sans, 40);
    expect(got).not.toBeNull();
    expect(got).toEqual(slow(sans, 40));
  });
});
