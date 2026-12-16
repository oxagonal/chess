import { describe, expect, it } from 'vitest';
import { playSan, startPos } from '../lib/chess';
import { describeStructure, gameStructures, groupByStructure, structureDistance, structureKey } from '../lib/structureKey';

const keyAfter = (line: string) => {
  let pos = startPos();
  for (const san of line.split(' ')) pos = playSan(pos, san)!.pos;
  return structureKey(pos);
};

describe('exact pawn structures', () => {
  // e5 against c6–d5–e6, with White's d-pawn and Black's b-pawn gone: reached from the Caro-Kann Advance and the Taimanov.
  const caro = keyAfter('e4 c6 d4 d5 e5 c5 Nf3 cxd4 Nxd4 Nc6 Nxc6 bxc6 Bd3 e6');
  const taimanov = keyAfter('e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6 Nxc6 bxc6 Bd3 d5 O-O Nf6 Qe2 Be7 e5 Nd7');

  it('gives the same key to the same structure from different openings', () => {
    expect(caro).toBe('W a b c~ e5 f~ g h | B a c~ d5 e6 f~ g h');
    expect(taimanov).toBe(caro);
  });

  it('keeps the French apart: White still has a d-pawn there', () => {
    const french = keyAfter('e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3');
    expect(french).not.toBe(caro);
    expect(structureDistance(french, caro)).toBe(Infinity);
  });

  it('keeps the Sicilian Four Knights with ...Nd5 apart: Black’s d-pawn is still on d7', () => {
    const fourKnights = keyAfter('e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e6 Nxc6 bxc6 e5 Nd5');
    expect(fourKnights).toContain('d7');
    expect(structureDistance(fourKnights, caro)).toBe(Infinity);
  });

  it('treats a3, h3 or ...h6 as the same Carlsbad', () => {
    const carlsbad = keyAfter('d4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 c6 e3 Be7 Bd3');
    expect(keyAfter('d4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 c6 e3 Be7 Bd3 h6 h3')).toBe(carlsbad);
    expect(keyAfter('d4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 c6 e3 Be7 Bd3 O-O a3')).toBe(carlsbad);
  });

  it('measures small differences, groups rare structures with near ones, and says what it is', () => {
    // One flank pawn less: distance 1.
    expect(structureDistance('W a b c~ d4 e3 f~ g h | B a b c~ d5 f~ g h', 'W a c~ d4 e3 f~ g h | B a b c~ d5 f~ g h')).toBe(1);
    const { groups, rare } = groupByStructure(
      [
        { key: caro, item: 1 },
        { key: caro, item: 2 },
        { key: caro, item: 3 },
        { key: caro.replace('B a ', 'B '), item: 4 },
        { key: 'W d4 | B d5', item: 5 },
      ],
      3,
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].items).toEqual([1, 2, 3, 4]);
    expect(rare).toEqual([5]);
    expect(describeStructure(caro)).toBe('White e5 (no d-pawn) against Black d5–e6 (no b-pawn)');
  });

  it('finds the structures a game holds, and its main one', () => {
    // Quiet moves after ...e6 (b3 keeps one b-pawn): the structure holds to the end.
    const sans = 'e4 c6 d4 d5 e5 c5 Nf3 cxd4 Nxd4 Nc6 Nxc6 bxc6 Bd3 e6 O-O Ne7 Qe2 Ng6 Re1 Be7 Nd2 O-O Nf3 Rb8 b3 Qc7'.split(' ');
    const { held, main } = gameStructures(sans);
    expect(held).toHaveLength(1);
    expect(held[0]).toMatchObject({ key: caro, ply: 14 });
    expect(main?.key).toBe(caro);
    // A structure that changes within 6 plies doesn't count.
    expect(gameStructures('e4 c6 d4 d5 e5 c5 Nf3 cxd4 Nxd4 Nc6 Nxc6 bxc6 Bd3 e6 O-O Ne7 f4 Ng6 f5'.split(' ')).held.some((h) => h.key === caro)).toBe(false);
  });
});
