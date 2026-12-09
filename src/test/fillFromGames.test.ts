import { describe, expect, it } from 'vitest';
import { START_KEY } from '../lib/chess';
import { edgesForLine } from '../lib/lines';
import { GameStatsIndex } from '../lib/mygames';
import { fillFromGames, type FillOptions } from '../lib/fillFromGames';
import type { StoredGame } from '../lib/types';

let n = 0;
/** `count` games with these moves, the player (or you) as White. */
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

// His games: the Morra accepted mostly, 3...Nf6 sometimes, 3...d3 once.
const his = new GameStatsIndex(
  [
    ...games(`${MORRA} dxc3 Nxc3 Nc6 Nf3 d6 Bc4`, 12),
    ...games(`${MORRA} dxc3 Nxc3 Nc6 Nf3 e6 Bc4`, 8),
    ...games(`${MORRA} dxc3 Nxc3 Nc6 Bc4 e6 Nf3`, 1), // his rarer 6th move
    ...games(`${MORRA} Nf6 e5 Nd5 cxd4`, 3),
    ...games(`${MORRA} d3 Bxd3`, 1),
  ],
  { color: 'white' },
);
// Your games: 3...d3 a lot, 3...Nf6 a few times, 3...d5 (which he's never met).
const yours = new GameStatsIndex([...games(`${MORRA} d3 Bxd3 Nc6`, 4), ...games(`${MORRA} Nf6 e5 Nd5`, 2), ...games(`${MORRA} d5 exd5`, 3)], { color: 'white' });

const base = (over: Partial<FillOptions>): FillOptions => ({
  startKey: keyAfter(MORRA),
  color: 'white',
  moves: { index: his, min: 1 },
  replies: { index: his, min: 3 },
  mineAt: () => [],
  ...over,
});

describe('fill a chapter from a player’s games', () => {
  it('takes their most played move and every reply played often enough, ending on your move', () => {
    const r = fillFromGames(base({}));
    expect(r.lines.map((l) => l.sans.join(' '))).toEqual(['dxc3 Nxc3 Nc6 Nf3 d6 Bc4', 'dxc3 Nxc3 Nc6 Nf3 e6 Bc4', 'Nf6 e5 Nd5 cxd4']);
    expect(r.lines.map((l) => l.games)).toEqual([12, 8, 3]);
    expect(r.edges.map((e) => e.san)).toEqual(['dxc3', 'Nxc3', 'Nc6', 'Nf3', 'd6', 'Bc4', 'e6', 'Bc4', 'Nf6', 'e5', 'Nd5', 'cxd4']);
    expect(r.mine).toBe(6);
    expect(r.fresh).toBe(12);
    expect(r.gaps).toEqual([]);
  });

  it('only where they’ve played the position often enough: the other replies are left for you', () => {
    const r = fillFromGames(base({ moves: { index: his, min: 10 } }));
    // He's been after 5...e6 eight times and after 3...Nf6 three: not enough for his answers to count.
    expect(r.lines.map((l) => l.sans.join(' '))).toEqual(['dxc3 Nxc3 Nc6 Nf3 d6 Bc4']);
    expect(r.gaps).toEqual([
      { sans: ['dxc3', 'Nxc3', 'Nc6', 'Nf3', 'e6'], games: 8, theirs: 8 },
      { sans: ['Nf6'], games: 3, theirs: 3 },
    ]);
  });

  it('replies from your own games, answered with his moves', () => {
    const r = fillFromGames(base({ replies: { index: yours, min: 2 } }));
    expect(r.lines.map((l) => l.sans.join(' '))).toEqual(['d3 Bxd3', 'Nf6 e5 Nd5 cxd4']);
    // You meet 4...Nc6 and 3...d5; he's never been there.
    expect(r.gaps).toEqual([
      { sans: ['d3', 'Bxd3', 'Nc6'], games: 4, theirs: 0 },
      { sans: ['d5'], games: 3, theirs: 0 },
    ]);
  });

  it('follows the moves the chapter already has, and lists only lines with something new', () => {
    const after = keyAfter(`${MORRA} dxc3 Nxc3 Nc6`);
    const bc4 = edgesForLine([...`${MORRA} dxc3 Nxc3 Nc6`.split(' '), 'Bc4'])!.at(-1)!;
    const r = fillFromGames(
      base({
        replies: { index: his, min: 1 },
        mineAt: (k) => (k === after ? [{ san: 'Bc4', uci: bc4.uci, toKey: bc4.toKey }] : []),
        has: (from, san) => (from === keyAfter(MORRA) && san === 'Nf6') || (from === after && san === 'Bc4'),
      }),
    );
    // Your 6.Bc4, not his usual 6.Nf3 (one game of his went that way).
    expect(r.lines.map((l) => l.sans.join(' '))).toContain('dxc3 Nxc3 Nc6 Bc4 e6 Nf3');
    expect(r.edges.some((e) => e.san === 'Nf3' && e.fromKey === after)).toBe(false);
    // 3...Nf6 is in the chapter already (and your 6.Bc4 isn't added again).
    expect(r.edges.some((e) => e.san === 'Bc4' && e.fromKey === after)).toBe(false);
    expect(r.fresh).toBe(r.edges.length - 1);
  });

  it('a reply where their games stop (only the first moves are kept) isn’t left for you', () => {
    const short = new GameStatsIndex(games(`${MORRA} dxc3 Nxc3 Nc6 Nf3 d6`, 12), { color: 'white' });
    const r = fillFromGames(base({ moves: { index: short, min: 10 }, replies: { index: short, min: 3 } }));
    expect(r.lines.map((l) => l.sans.join(' '))).toEqual(['dxc3 Nxc3 Nc6 Nf3']);
    expect(r.gaps).toEqual([]);
  });

  it('nothing to add from a position they haven’t reached often enough', () => {
    expect(fillFromGames(base({ startKey: START_KEY, moves: { index: his, min: 100 } }))).toEqual({ edges: [], fresh: 0, mine: 0, lines: [], gaps: [] });
  });

  describe('replies by share of games (Lichess at your rating)', () => {
    // 100 games from the start: 3...dxc3 80 (then 6...d6 50, 6...e6 30), 3...Nf6 15, 3...d3 4, 3...d5 1.
    const lichess = new GameStatsIndex(
      [
        ...games(`${MORRA} dxc3 Nxc3 Nc6 Nf3 d6 Bc4`, 50),
        ...games(`${MORRA} dxc3 Nxc3 Nc6 Nf3 e6 Bc4`, 30),
        ...games(`${MORRA} Nf6 e5 Nd5 cxd4`, 15),
        ...games(`${MORRA} d3 Bxd3`, 4),
        ...games(`${MORRA} d5 exd5`, 1),
      ],
      { color: 'white' },
    );
    const lines = (goals: NonNullable<FillOptions['replies']['goals']>) => fillFromGames(base({ replies: { index: lichess, goals } })).lines.map((l) => l.sans.join(' '));

    it('keeps the replies in at least 1 in N of the games from here', () => {
      expect(lines([{ share: 1 / 20 }])).toEqual(['dxc3 Nxc3 Nc6 Nf3 d6 Bc4', 'dxc3 Nxc3 Nc6 Nf3 e6 Bc4', 'Nf6 e5 Nd5 cxd4']);
      expect(lines([{ share: 1 / 4 }])).toEqual(['dxc3 Nxc3 Nc6 Nf3 d6 Bc4', 'dxc3 Nxc3 Nc6 Nf3 e6 Bc4']);
    });

    it('counts from further back: half the games get here, so 1 in 10 of those is 1 in 5 of these', () => {
      expect(lines([{ share: 1 / 10, startShare: 0.5 }])).toEqual(['dxc3 Nxc3 Nc6 Nf3 d6 Bc4', 'dxc3 Nxc3 Nc6 Nf3 e6 Bc4']);
    });

    it('goes as deep as the deepest goal', () => {
      expect(lines([{ share: 1 / 10, startShare: 0.5 }, { share: 1 / 25 }])).toEqual(['dxc3 Nxc3 Nc6 Nf3 d6 Bc4', 'dxc3 Nxc3 Nc6 Nf3 e6 Bc4', 'Nf6 e5 Nd5 cxd4', 'd3 Bxd3']);
    });

    it('a goal from a later position (the chapter’s opening) counts once the lines get there', () => {
      const opening = keyAfter(`${MORRA} dxc3 Nxc3`);
      expect(lines([{ share: 1 / 2 }])).toEqual(['dxc3 Nxc3 Nc6 Nf3 d6 Bc4']);
      // 6...e6 is 3 in 8 of the games from the opening: in, at 1 in 4 of those. 3...Nf6 comes before it.
      expect(lines([{ share: 1 / 2 }, { share: 1 / 4, from: opening }])).toEqual(['dxc3 Nxc3 Nc6 Nf3 d6 Bc4', 'dxc3 Nxc3 Nc6 Nf3 e6 Bc4']);
    });

    it('lists the common replies he never answered, with how often they come', () => {
      const r = fillFromGames(base({ replies: { index: lichess, goals: [{ share: 1 / 100 }] } }));
      expect(r.gaps).toEqual([{ sans: ['d5'], games: 1, theirs: 0, share: 0.01 }]);
    });
  });

  it('follows the way to the chapter’s gaps, however rare, and answers them', () => {
    const start = keyAfter(MORRA);
    const nf6 = keyAfter(`${MORRA} Nf6 e5`);
    // No reply is played 100 times: nothing, unless it's on the way to a gap (…Nf6 e5 Nd5).
    expect(fillFromGames(base({ replies: { index: his, min: 100 } })).lines).toEqual([]);
    const along = (k: string) => (k === start ? [{ san: 'Nf6', uci: 'g8f6' }] : k === nf6 ? [{ san: 'Nd5', uci: 'f6d5' }] : []);
    const r = fillFromGames(base({ replies: { index: his, min: 100 }, along }));
    expect(r.lines.map((l) => l.sans.join(' '))).toEqual(['Nf6 e5 Nd5 cxd4']);
    // …also when the replies' games never had the move (3...d5: you met it, he didn't): left for you.
    const toD5 = fillFromGames(base({ replies: { index: his, min: 100 }, along: (k) => (k === start ? [{ san: 'd5', uci: 'd7d5' }] : []) }));
    expect(toD5.gaps).toEqual([{ sans: ['d5'], games: 0, theirs: 0 }]);
  });
});

