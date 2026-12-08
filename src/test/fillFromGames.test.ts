import { describe, expect, it } from 'vitest';
import { START_KEY } from '../lib/chess';
import { edgesForLine } from '../lib/lines';
import { GameStatsIndex } from '../lib/mygames';
import { fillFromGames } from '../lib/fillFromGames';
import type { StoredGame } from '../lib/types';

let n = 0;
/** `count` games of the player as White with these moves. */
const games = (moves: string, count: number): StoredGame[] =>
  Array.from({ length: count }, () => ({
    id: `g${n++}`,
    source: 'lichess',
    account: 'marc',
    url: '',
    white: 'marc',
    black: 'opp',
    userColor: 'white',
    result: '1-0',
    timeClass: 'blitz',
    rated: true,
    playedAt: 1_700_000_000_000 + n,
    sans: moves.split(' '),
  }));

const keyAfter = (moves: string) => edgesForLine(moves.split(' '))!.at(-1)!.toKey;
const MORRA = 'e4 c5 d4 cxd4 c3';

describe('fill a chapter from a player’s games', () => {
  const index = new GameStatsIndex(
    [
      ...games(`${MORRA} dxc3 Nxc3 Nc6 Nf3 d6 Bc4`, 6),
      ...games(`${MORRA} dxc3 Nxc3 Nc6 Nf3 e6 Bc4`, 4),
      ...games(`${MORRA} dxc3 Nxc3 Nc6 Bc4 e6 Nf3`, 1), // his rarer 6th move
      ...games(`${MORRA} Nf6 e5 Nd5 cxd4`, 3),
      ...games(`${MORRA} d3 Bxd3`, 1), // too rare a reply
    ],
    { color: 'white' },
  );

  it('takes their most played move and every reply played often enough, ending on your move', () => {
    const r = fillFromGames(index, { startKey: keyAfter(MORRA), color: 'white', minGames: 3, mineAt: () => [] });
    expect(r.lines.map((l) => l.sans.join(' '))).toEqual(['dxc3 Nxc3 Nc6 Nf3 d6 Bc4', 'dxc3 Nxc3 Nc6 Nf3 e6 Bc4', 'Nf6 e5 Nd5 cxd4']);
    expect(r.lines.map((l) => l.games)).toEqual([6, 4, 3]);
    expect(r.edges.map((e) => e.san)).toEqual(['dxc3', 'Nxc3', 'Nc6', 'Nf3', 'd6', 'Bc4', 'e6', 'Bc4', 'Nf6', 'e5', 'Nd5', 'cxd4']);
    expect(r.mine).toBe(6);
    expect(r.fresh).toBe(12);
  });

  it('a higher bar keeps fewer lines', () => {
    const r = fillFromGames(index, { startKey: keyAfter(MORRA), color: 'white', minGames: 5, mineAt: () => [] });
    expect(r.lines.map((l) => l.sans.join(' '))).toEqual(['dxc3 Nxc3 Nc6 Nf3 d6 Bc4']);
  });

  it('follows the moves the chapter already has, and counts only what’s new', () => {
    const after = keyAfter(`${MORRA} dxc3 Nxc3 Nc6`);
    const bc4 = edgesForLine([...`${MORRA} dxc3 Nxc3 Nc6`.split(' '), 'Bc4'])!.at(-1)!;
    const have = new Set([`${keyAfter(MORRA)}|dxc3`]);
    const r = fillFromGames(index, {
      startKey: keyAfter(MORRA),
      color: 'white',
      minGames: 1,
      mineAt: (k) => (k === after ? [{ san: 'Bc4', uci: bc4.uci, toKey: bc4.toKey }] : []),
      has: (from, san) => have.has(`${from}|${san}`),
    });
    // Your 6.Bc4, not his usual 6.Nf3 (one game of his went that way).
    expect(r.lines[0].sans.join(' ')).toBe('dxc3 Nxc3 Nc6 Bc4 e6 Nf3');
    expect(r.edges.some((e) => e.san === 'Nf3' && e.fromKey === after)).toBe(false);
    expect(r.fresh).toBe(r.edges.length - 1);
  });

  it('nothing to add from a position they haven’t reached often enough', () => {
    expect(fillFromGames(index, { startKey: START_KEY, color: 'white', minGames: 100, mineAt: () => [] })).toEqual({ edges: [], fresh: 0, mine: 0, lines: [] });
  });
});
