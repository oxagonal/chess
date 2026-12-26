import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { keyOf, legalMoves, playSan, posFromFen, START_KEY, turnOfKey } from '../lib/chess';
import { maiaBoards, maiaIndex, MAIA_POSITIONS, MAIA_RATINGS, MAIA_SCORES, maiaShares, shareText, yourMaiaRating } from '../lib/maia';

const square = (name: string) => (name.charCodeAt(1) - 49) * 8 + name.charCodeAt(0) - 97;
const OWN = { p: 1, n: 2, b: 3, r: 4, q: 5, k: 6 };
const OTHER = { p: 7, n: 8, b: 9, r: 10, q: 11, k: 12 };

/** The keys of a line's positions, from its start. */
function keysOf(sans: string, from = START_KEY): string[] {
  let pos = posFromFen(from)!;
  return [
    from,
    ...sans.split(' ').filter(Boolean).map((san) => {
      pos = playSan(pos, san)!.pos;
      return keyOf(pos);
    }),
  ];
}

describe('what the net reads', () => {
  it("is the side to move's board, its own pieces first", () => {
    const board = maiaBoards(START_KEY).subarray(-64);
    expect([board[square('a1')], board[square('b1')], board[square('e1')], board[square('d1')], board[square('e2')]]).toEqual([OWN.r, OWN.n, OWN.k, OWN.q, OWN.p]);
    expect([board[square('a8')], board[square('e8')], board[square('d8')], board[square('e7')], board[square('e4')]]).toEqual([OTHER.r, OTHER.k, OTHER.q, OTHER.p, 0]);
  });

  it('is turned over for Black, with the colors swapped (the files stay)', () => {
    const board = maiaBoards(keysOf('e4').at(-1)!).subarray(-64);
    expect([board[square('e1')], board[square('d1')], board[square('a2')]]).toEqual([OWN.k, OWN.q, OWN.p]);
    // White's pawn on e4 is on e5 from Black's side.
    expect([board[square('e5')], board[square('e7')], board[square('e8')]]).toEqual([OTHER.p, 0, OTHER.k]);
  });

  it('has the positions before it, oldest first, each from its own side to move', () => {
    const keys = keysOf('e4 e5 Nf3');
    const boards = maiaBoards(keys.at(-1)!, keys.slice(0, -1));
    expect(boards.length).toBe(MAIA_POSITIONS * 64);
    const at = (i: number) => [...boards.subarray(i * 64, (i + 1) * 64)];
    const alone = (key: string) => [...maiaBoards(key).subarray(-64)];
    expect([4, 5, 6, 7].map(at)).toEqual(keys.map(alone));
    // With fewer than seven before it, the first one fills in.
    for (const i of [0, 1, 2, 3]) expect(at(i)).toEqual(alone(START_KEY));
  });

  it('is only the last seven of a longer way here', () => {
    const keys = keysOf('e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 c3 d6');
    expect(maiaBoards(keys.at(-1)!, keys.slice(0, -1))).toEqual(maiaBoards(keys.at(-1)!, keys.slice(-8, -1)));
    expect([...maiaBoards(keys.at(-1)!, keys.slice(0, -1)).subarray(0, 64)]).toEqual([...maiaBoards(keys.at(-8)!).subarray(-64)]);
  });
});

describe('which answer is which move', () => {
  it('is its from-square and to-square, turned over for Black', () => {
    expect(maiaIndex('e2e4', false)).toBe(square('e2') * 64 + square('e4'));
    expect(maiaIndex('e7e5', true)).toBe(square('e2') * 64 + square('e4'));
    expect(maiaIndex('a8a1', true)).toBe(square('a1') * 64 + square('a8'));
  });

  it("is the king's move for castling", () => {
    expect(maiaIndex('e1g1', false)).toBe(square('e1') * 64 + square('g1'));
    expect(maiaIndex('e8c8', true)).toBe(square('e1') * 64 + square('c1'));
    const castling = legalMoves(posFromFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq -')!).filter((m) => m.san.startsWith('O-O'));
    expect(castling.map((m) => m.uci).sort()).toEqual(['e1c1', 'e1g1']);
  });

  it('is a place of its own for each promotion', () => {
    expect(maiaIndex('a7a8q', false)).toBe(4096);
    expect(maiaIndex('b2a1n', true)).toBe(4096 + (1 * 8 + 0) * 4 + 3);
    const all = new Set<number>();
    const pos = posFromFen('1n1n1n1n/P1P1P1P1/8/8/8/8/8/k1K5 w - -')!;
    const moves = legalMoves(pos);
    for (const m of moves) all.add(maiaIndex(m.uci, false));
    expect(all.size).toBe(moves.length);
    expect(Math.max(...all)).toBeLessThan(MAIA_SCORES);
  });
});

describe('the shares', () => {
  it('add up to 1 over the legal moves, however large the scores', () => {
    const shares = maiaShares([900, 900 + Math.log(3), -1000]);
    expect(shares.map((s) => +s.toFixed(4))).toEqual([0.25, 0.75, 0]);
  });
  it('are written in whole percents', () => {
    expect([0.4567, 0.0251, 0.005, 0.0049, 0, 1].map(shareText)).toEqual(['46%', '3%', '1%', '<1%', '<1%', '100%']);
  });
});

describe('whose moves', () => {
  it('are yours at first: your rating as a Lichess one, to the nearest hundred', () => {
    expect(yourMaiaRating({ rating: 1740, ratingPool: 'lichess' })).toBe(1700);
    expect(yourMaiaRating({ rating: 1000, ratingPool: 'chesscom-blitz' })).toBe(1400);
  });
  it('stay among the ratings to choose from', () => {
    expect(yourMaiaRating({ rating: 100, ratingPool: 'lichess' })).toBe(MAIA_RATINGS[0]);
    expect(yourMaiaRating({ rating: 3100, ratingPool: 'lichess' })).toBe(MAIA_RATINGS.at(-1));
    expect(yourMaiaRating({ rating: NaN, ratingPool: 'lichess' })).toBe(1500);
  });
});

/**
 * The net itself, as the app runs it (maia.wasm on the packed weights), against the shares the authors' full-size
 * weights give for the same positions. Needs the net, which scripts/fetch-maia.mjs downloads.
 */
const NET = join(process.cwd(), 'public/maia/maia3-5m-q8-1.bin');
describe.skipIf(!existsSync(NET))("the net's own answers", () => {
  const cases: { fen?: string; line: string; self: number; other: number; top: [string, number][] }[] = [
    { line: '', self: 1500, other: 1500, top: [['e4', 0.643], ['d4', 0.242], ['c4', 0.025]] },
    { line: 'e4 c5 Nf3', self: 1700, other: 1700, top: [['Nc6', 0.455], ['d6', 0.305], ['e6', 0.164]] },
    { line: 'e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 c3 d6', self: 1400, other: 2000, top: [['O-O', 0.239], ['h3', 0.19], ['b4', 0.115]] },
    { line: 'd4 Nf6 c4 e6 Nc3 Bb4 e3', self: 2200, other: 2200, top: [['O-O', 0.425], ['c5', 0.2], ['b6', 0.154]] },
    { fen: '8/1K6/8/8/8/3k4/p7/1R6 b - -', line: '', self: 1000, other: 1000, top: [['axb1=Q+', 0.865], ['Kc2', 0.104], ['Kc3', 0.017]] },
  ];
  it('are the full-size net’s, to 2 points in 100', async () => {
    const { instance } = await WebAssembly.instantiate(readFileSync(join(process.cwd(), 'src/workers/maia.wasm')));
    const net = instance.exports as unknown as { memory: WebAssembly.Memory; net_ptr(): number; net_bytes(): number; boards_ptr(): number; logits_ptr(): number; net_run(a: number, b: number): void };
    const file = readFileSync(NET);
    expect(net.net_bytes()).toBe(file.length);
    new Uint8Array(net.memory.buffer).set(file, net.net_ptr());
    for (const c of cases) {
      const keys = keysOf(c.line, c.fen);
      const key = keys.at(-1)!;
      new Uint8Array(net.memory.buffer).set(maiaBoards(key, keys.slice(0, -1)), net.boards_ptr());
      net.net_run(c.self, c.other);
      const all = new Float32Array(net.memory.buffer, net.logits_ptr(), MAIA_SCORES);
      const moves = legalMoves(posFromFen(key)!);
      const shares = maiaShares(moves.map((m) => all[maiaIndex(m.uci, turnOfKey(key) === 'black')]));
      const best = moves.map((m, i) => [m.san, shares[i]] as [string, number]).sort((a, b) => b[1] - a[1]);
      expect(best.slice(0, 3).map(([san]) => san)).toEqual(c.top.map(([san]) => san));
      c.top.forEach(([, share], i) => expect(Math.abs(best[i][1] - share)).toBeLessThan(0.02));
    }
  });
});
