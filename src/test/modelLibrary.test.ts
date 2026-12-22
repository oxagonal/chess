import { describe, expect, it } from 'vitest';
import { closeness, gamePrefix, pickNext, prepPrefixes, sourceOf } from '../lib/modelLibrary';
import { encodeMoves } from '../lib/gamesdb';
import { RepGraph } from '../lib/graph';
import { playSan, START_KEY, startPos } from '../lib/chess';
import type { RepMove } from '../lib/types';

/** A chapter's moves from lines (as the builder stores them). */
function graphOf(lines: string[]): RepGraph {
  const moves: RepMove[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    let pos = startPos();
    let fromKey = START_KEY;
    for (const san of line.split(' ')) {
      const r = playSan(pos, san)!;
      const id = `${fromKey}|${r.san}`;
      if (!seen.has(id)) {
        seen.add(id);
        moves.push({ id, repId: 'c', fromKey, toKey: r.key, san: r.san, uci: r.uci, mine: true, createdAt: 0 } as RepMove);
      }
      fromKey = r.key;
      pos = r.pos;
    }
  }
  return new RepGraph('white', moves);
}

describe('the model-game library', () => {
  it('picks the closest to your project’s pawns, then your prep, never a game you played', () => {
    const next = pickNext([
      { id: 'chapter', source: 'chapter', played: false },
      { id: 'prep', source: 'prep', played: false, inPrep: 18 },
      { id: 'near', source: 'pawns', played: false, distance: 1, placement: 0.9 },
      { id: 'exact-played', source: 'pawns', played: true, distance: 0, placement: 1 },
      { id: 'exact', source: 'pawns', played: false, distance: 0, placement: 0.2 },
    ]);
    expect(next?.id).toBe('exact');
    expect(pickNext([{ id: 'chapter', source: 'chapter', played: false }, { id: 'prep', source: 'prep', played: false, inPrep: 14 }])?.id).toBe('prep');
    // Too short in your prep: just another game.
    expect(closeness({ id: 'x', source: 'prep', played: false, inPrep: 6 })).toBeLessThan(closeness({ id: 'y', source: 'chapter', played: false }));
    expect(pickNext([{ id: 'p', source: 'pawns', played: true, distance: 0 }])).toBeUndefined();
  });

  it('tells where a kept game came from', () => {
    expect(sourceOf({ chapterId: 'abc', gameId: 'xyz' })).toBe('chapter');
    expect(sourceOf({ chapterId: 'pos:white:W a | B b', gameId: 'lumbra:1' })).toBe('pawns');
    expect(sourceOf({ chapterId: 'pos:white:W a | B b', gameId: 'mine:lichess:1' })).toBe('yours');
  });

  it('finds games in your prep by their first twelve moves, without replaying them', () => {
    const line = 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O';
    const prefixes = prepPrefixes(graphOf([line, 'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Bc5 c3 d6 O-O a6']));
    // (The two lines meet after 9 moves by different orders, so each order of the other's last moves counts too.)
    expect(prefixes.size).toBe(4);
    const game = encodeMoves(`${line} h3 a6 Re1 Ba7`.split(' '));
    expect(prefixes.has(gamePrefix(game))).toBe(true);
    const other = encodeMoves('e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5'.split(' '));
    expect(prefixes.has(gamePrefix(other))).toBe(false);
  });
});
