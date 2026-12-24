import { describe, expect, it } from 'vitest';
import { encodeMoves } from '../lib/gamesdb';
import { playSan, startPos } from '../lib/chess';
import { gameStructures } from '../lib/structureKey';
import { fianchettosAround, fianchettosOf, matchStructure, nextIdeas, notAReference } from '../lib/structureSearch';
import type { StructureGame } from '../lib/otbExplorer';
import type { Position } from 'chessops/chess';

// A Carlsbad (Queen's Gambit Exchange) reached two ways, and a French Advance.
const QGD = 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3 c6 Bd3 Nbd7 Qc2 O-O Nge2 Re8 O-O Nf8 f3 Be6 Rae1 Rc8 Kh1 N6d7 Bxe7 Qxe7 e4';
const QGD2 = 'd4 Nf6 c4 e6 Nc3 d5 cxd5 exd5 Bg5 c6 Qc2 Be7 e3 Nbd7 Bd3 O-O Nf3 Re8 O-O Nf8 Rab1 a5 a3 Ne4 Bxe7 Qxe7 b4 axb4';
const FRENCH = 'e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6 a3 c4 Nbd2 Bd7 Be2 Na5 O-O Ne7 Rb1 Nc8 Re1 Nb3 Nf1 Na5 Ng3 Be7 h4 h6';

function at(sans: string, ply: number): Position {
  let pos: Position = startPos();
  for (const s of sans.split(' ').slice(0, ply)) pos = playSan(pos, s)!.pos;
  return pos;
}
function entry(sans: string, white: string, elo: number, result: 1 | 2 | 3): StructureGame {
  const main = gameStructures(sans.split(' ')).main!;
  return [main.key, white, 'Opp', elo, elo, 20200101, result, main.ply, 'Ev', encodeMoves(sans.split(' '))];
}

describe('position search', () => {
  it('finds games with the same pawns, the closest piece placement first, and leaves other structures out', () => {
    const a = entry(QGD, 'A', 2500, 1);
    const b = entry(QGD2, 'B', 2700, 3);
    const c = entry(FRENCH, 'C', 2800, 2);
    const key = a[0];
    const mine = at(QGD, a[7]);
    const found = matchStructure([c, b, a], key, mine);
    expect(found.map((m) => m.game[1])).not.toContain('C');
    // Game A is your position itself: every piece on your squares, so it comes first despite B's rating.
    expect(found[0].game[1]).toBe('A');
    expect(found[0].placement).toBe(1);
    expect(found[0].pos.board.occupied.size()).toBe(mine.board.occupied.size());
  });

  it('counts what each side played after the structure, once per game, with its score', () => {
    const a = entry(QGD, 'A', 2500, 1);
    const ideas = nextIdeas(matchStructure([a], a[0], at(QGD, a[7])));
    const all = [...ideas.white.pawns, ...ideas.white.pieces, ...ideas.black.pawns, ...ideas.black.pieces];
    expect(all.every((i) => i.games === 1)).toBe(true);
    expect(ideas.white.pawns.find((i) => i.move === 'f3')).toMatchObject({ games: 1, score: 1 });
    expect(ideas.black.pieces.length).toBeGreaterThan(0);
    expect(ideas.black.pieces.every((i) => i.score === 0)).toBe(true);
  });

  it('leaves out computers and unnamed players, not people who share an engine’s name', () => {
    const g = (white: string, black: string): StructureGame => ['k', white, black, 2800, 2800, 20200101, 1, 16, '', ''];
    expect(notAReference(g('Hannibal 1.3 x64 4CPU', 'NN'))).toBe(true);
    expect(notAReference(g('Carlsen, Magnus', 'NN'))).toBe(true);
    expect(notAReference(g('Engine 2 CPU', 'Someone'))).toBe(true);
    expect(notAReference(g('Carlsen, Magnus', 'Caruana, Fabiano'))).toBe(false);
    expect(notAReference(g('Maurer, Fritz', 'Rybka, Simon'))).toBe(false);
  });
});

describe('a fianchetto counts', () => {
  // The same Carlsbad pawns, but Black's g-pawn on g6: the structure's key can't tell (flank pawns count by number).
  const QGD_G6 = 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3 c6 Bd3 Nbd7 Qc2 O-O Nge2 Re8 O-O g6 f3 Nf8 Rae1 Be6 Kh1 Rc8 Bxe7 Qxe7 e4';
  it('knows a fianchetto by its pawn, the bishop there or not', () => {
    expect(fianchettosOf(at('Nf3 d5 g3 c5 Bg2 Nc6', 6))).toEqual({ white: { g: true, b: false }, black: { g: false, b: false } });
    expect(fianchettosOf(at('d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O', 10)).black.g).toBe(true);
    expect(fianchettosOf(startPos()).white.g).toBe(false);
  });
  it('a game with a fianchetto yours lacks is a near variant, said, behind the ones like yours', () => {
    const a = entry(QGD, 'A', 2500, 1);
    const g = entry(QGD_G6, 'G', 2800, 1);
    expect(g[0]).toBe(a[0]);
    const found = matchStructure([g, a], a[0], at(QGD, a[7]));
    const mg = found.find((m) => m.game[1] === 'G')!;
    expect(mg.distance).toBe(2);
    expect(mg.fianchetto).toBe('with …g6 (fianchetto)');
    expect(found.find((m) => m.game[1] === 'A')!.distance).toBe(0);
    // And from the fianchetto's side (…g6 a few moves after the structure began: it counts), yours lacks it.
    const mine = fianchettosAround(QGD_G6.split(' '), g[7])!;
    expect(mine.black.g).toBe(true);
    expect(matchStructure([a], a[0], at(QGD_G6, g[7]), 200, mine)[0].fianchetto).toBe('without your …g6 (fianchetto)');
  });
});
