import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { pickSts, readSts, standsOut, STS_MAX_SECOND, stsLevel, stsPoints, type StsFile } from '../lib/sts';
import { posFromFen } from '../lib/chess';

const file = JSON.parse(readFileSync(new URL('../../public/sts/sts-v6.json', import.meta.url), 'utf8')) as StsFile;
const all = readSts(file);

describe('the Strategic Test Suite pool', () => {
  it('reads the shipped file: 1,188 positions, each a legal position with its scored moves, best first', () => {
    expect(all).toHaveLength(1188);
    for (const p of all) {
      expect(posFromFen(p.fen)).toBeDefined();
      expect(p.points[0]).toBe(100);
      expect(p.moves.length).toBe(p.points.length);
    }
    expect(all[0].id).toBe('STS Undermine.001');
    expect(all.find((p) => p.id.startsWith('STS AKPC'))?.theme).toBe('Advancement of f/g/h pawns');
  });

  it('uses positions whose best move stands out by 25 points or more', () => {
    expect(all.filter(standsOut)).toHaveLength(684);
    expect(standsOut({ points: [100, STS_MAX_SECOND] })).toBe(true);
    expect(standsOut({ points: [100, 89, 86] })).toBe(false);
  });

  it('gives partial credit: the best move full marks, the others their share, anything else none', () => {
    const p = all[0]; // f5=100, Bf2=46, …
    expect(stsPoints(p, 'f4f5')).toBe(100);
    expect(stsPoints(p, 'd4f2')).toBe(46);
    expect(stsPoints(p, 'a4a3')).toBe(0);
  });

  it('rates difficulty by how many moves score half or more', () => {
    expect(stsLevel({ points: [100, 46, 23] })).toBe(4);
    expect(stsLevel({ points: [100, 63, 31] })).toBe(3);
    expect(stsLevel({ points: [100, 70, 60, 10] })).toBe(2);
  });

  it('fills a session with your side to move, none answered, themes mixed', () => {
    const picked = pickSts(all, 6, { side: 'black', level: 3, answered: new Set([all[1].fen.split(' ').slice(0, 4).join(' ')]) });
    expect(picked).toHaveLength(6);
    for (const p of picked) expect(p.pos.turn).toBe('black');
    expect(new Set(picked.map((p) => p.theme)).size).toBeGreaterThan(2);
    expect(pickSts(all, 0, { level: 3, answered: new Set() })).toEqual([]);
  });
});
