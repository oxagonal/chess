import { describe, expect, it } from 'vitest';
import { byPressing, commonestStructure, drillPick, endgamePick, gapPick, notePick, openingPick, openingStart, STRUCTURE_START, structurePick, studyFocusOf, type DueCard } from '../lib/studyPick';
import { RepGraph } from '../lib/graph';
import { keyFromFen, posFromFen, startPos, playSan, fenOf } from '../lib/chess';
import { cardIdOf } from '../lib/chapters';
import { structureOf } from '../lib/structures';
import type { EndgameProgress } from '../lib/endgame';
import type { HeldStructure } from '../lib/structureKey';
import type { Position } from 'chessops/chess';

const DAY = 86_400_000;
const NOW = 1_700_000_000_000;

/** The position after some moves from the start. */
function after(sans: string[]): Position {
  let pos: Position = startPos();
  for (const san of sans) pos = playSan(pos, san)!.pos;
  return pos;
}

describe('the study focus', () => {
  it('reads the setting as Today’s Study row does: anything else is openings', () => {
    expect(studyFocusOf('endgames')).toBe('endgames');
    expect(studyFocusOf('positional')).toBe('positional');
    expect(studyFocusOf('openings')).toBe('openings');
    expect(studyFocusOf('other')).toBe('openings');
    expect(studyFocusOf(undefined)).toBe('openings');
  });
});

describe('an opening position to drill', () => {
  const card = (id: string, lapses: number, due: number): DueCard => ({ id, color: 'white', fromKey: `k${id}`, due, lapses });

  it('takes the most lapses or misses first, then the longest overdue', () => {
    const cards = [card('a', 0, NOW - DAY), card('b', 2, NOW - 1000), card('c', 0, NOW - 3 * DAY), card('d', 1, NOW - 2 * DAY)];
    // c has three misses in the log (answered Again while learning): more than b's two lapses.
    expect(byPressing(cards, new Map([['c', 3]])).map((c) => c.id)).toEqual(['c', 'b', 'd', 'a']);
    // Without misses: lapses, then the longest overdue.
    expect(byPressing(cards, new Map()).map((c) => c.id)).toEqual(['b', 'd', 'c', 'a']);
  });

  it('shows the position before your move, the move that led there, and opens a review from it', () => {
    const pos = after(['e4', 'c5']);
    const fromKey = keyFromFen(fenOf(pos));
    const pick = drillPick(
      { id: `${fromKey}|Nf3`, color: 'white', fromKey, due: NOW, lapses: 0 },
      [
        { san: 'e4', uci: 'e2e4' },
        { san: 'c5', uci: 'c7c5' },
      ],
    );
    expect(pick.fen).toBe(`${fromKey} 0 2`);
    expect(pick.orientation).toBe('white');
    expect(pick.lastMove).toBe('c7c5');
    expect(pick.caption).toBe('Your move after 1...c5: due to review');
    expect(pick.go).toEqual({ to: 'review', color: 'white', at: fromKey });
  });

  it('says so when it’s your first move', () => {
    const fromKey = keyFromFen(fenOf(startPos()));
    const pick = drillPick({ id: `${fromKey}|e4`, color: 'white', fromKey, due: NOW, lapses: 1 }, []);
    expect(pick.lastMove).toBeUndefined();
    expect(pick.caption).toBe('Your first move: due to review');
    expect(pick.fen).toBe(`${fromKey} 0 1`);
  });
});

describe('somewhere to start, with nothing due and no gap yet', () => {
  /** A chapter of one line, as a graph. */
  const chapter = (color: 'white' | 'black', sans: string[]) => {
    let pos: Position = startPos();
    return new RepGraph(
      color,
      sans.map((san, i) => {
        const fromKey = keyFromFen(fenOf(pos));
        const r = playSan(pos, san)!;
        pos = r.pos;
        return { id: `r|${fromKey}|${r.uci}`, repId: 'r', fromKey, toKey: r.key, san, uci: r.uci, mine: (i % 2 === 0) === (color === 'white'), createdAt: i };
      }),
    );
  };
  const only = (color: 'white' | 'black', g: RepGraph) => (c: string) => (c === color ? g : undefined);
  const newCard = (color: 'white' | 'black', before: string[], san: string): DueCard => {
    const fromKey = keyFromFen(fenOf(after(before)));
    return { id: `${color}|${fromKey}|${san}`, color, fromKey, due: NOW, lapses: 0 };
  };

  it('your first move not learned yet, to learn from there', () => {
    const g = chapter('white', ['e4', 'c5', 'Nf3', 'd6', 'd4']);
    const cards = [newCard('white', ['e4', 'c5', 'Nf3', 'd6'], 'd4'), newCard('white', ['e4', 'c5'], 'Nf3')];
    const pick = openingStart(cards.map((c) => ({ ...c, id: cardIdOf([...g.byId.values()].find((m) => m.fromKey === c.fromKey)!) })), only('white', g), [])!;
    expect(pick.caption).toBe('Your move after 1...c5: new, to learn');
    expect(pick.lastMove).toBe('c7c5');
    expect(pick.go).toEqual({ to: 'learn', color: 'white', at: keyFromFen(fenOf(after(['e4', 'c5']))) });
  });

  it('else where your line ends, to go on from there', () => {
    const end = openingStart([], only('white', chapter('white', ['e4', 'c5', 'Nf3'])), [])!;
    expect(end.caption).toBe('Your line ends at 2.Nf3: see what they play next');
    expect(end.go).toEqual({ to: 'builder', color: 'white', line: ['e4', 'c5', 'Nf3'] });
    expect(openingStart([], only('black', chapter('black', ['e4', 'c5', 'Nf3'])), [])!.caption).toBe('Add your move after 2.Nf3');
  });

  it('with no chapters, what your games reach most, on your move', () => {
    const game = (userColor: 'white' | 'black', line: string) => ({ userColor, sans: line.split(' ') });
    const games = [
      ...Array.from({ length: 6 }, () => game('white', 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4')),
      ...Array.from({ length: 4 }, () => game('white', 'e4 c5 Nf3 d6 d4 cxd4')),
      game('black', 'd4 d5'),
    ];
    const pick = openingStart([], () => undefined, games)!;
    expect(pick.go).toEqual({ to: 'builder', color: 'white', line: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'] });
    expect(pick.caption).toBe('Your games as White come here most: start a chapter');
    // Too few to say, or none.
    expect(openingStart([], () => undefined, games.slice(0, 2))!.caption).toBe('Start your first chapter here');
    expect(openingStart([], () => undefined, [])).toBeUndefined();
  });

  it('a structure to begin with is a real position with an isolated queen’s pawn', () => {
    const pos = posFromFen(STRUCTURE_START.fen)!;
    expect(structureOf(pos)?.id).toMatch(/iqp|isolated/i);
  });
});

describe('an opening position to add to', () => {
  it('shows the opponent’s move you have no answer to, and opens the builder there', () => {
    const pick = gapPick({ color: 'black', path: ['e4', 'c5', 'Nf3', 'd6', 'c3'], san: 'c3' })!;
    expect(pick.fen).toBe(fenOf(after(['e4', 'c5', 'Nf3', 'd6', 'c3'])));
    expect(pick.orientation).toBe('black');
    expect(pick.lastMove).toBe('c2c3');
    expect(pick.caption).toBe('Add your answer to 3.c3');
    expect(pick.go).toEqual({ to: 'builder', color: 'black', line: ['e4', 'c5', 'Nf3', 'd6', 'c3'] });
  });

  it('writes a Black move with its dots, and a position with nothing prepared as your move', () => {
    expect(gapPick({ color: 'white', path: ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'b6'], san: 'b6' })!.caption).toBe('Add your answer to 3...b6');
    expect(gapPick({ color: 'white', path: ['d4', 'Nf6', 'c4', 'e6'] })!.caption).toBe('Add your move after 2...e6');
    expect(gapPick({ color: 'white', path: [] })!.caption).toBe('Add your first move');
  });

  it('leaves out a line that isn’t legal', () => {
    expect(gapPick({ color: 'white', path: ['e4', 'e4'], san: 'e4' })).toBeUndefined();
  });
});

describe('the opening position Today shows', () => {
  // A White chapter: 1.e4 c5 2.Nf3 (your moves: e4, Nf3).
  const moves = [
    { san: 'e4', from: [] as string[] },
    { san: 'c5', from: ['e4'] },
    { san: 'Nf3', from: ['e4', 'c5'] },
  ].map(({ san, from }) => {
    const before = keyFromFen(fenOf(after(from)));
    const pos = after([...from, san]);
    return { id: `w|${before}|${san}`, repId: 'w', fromKey: before, toKey: keyFromFen(fenOf(pos)), san, uci: playSan(after(from), san)!.uci, mine: from.length % 2 === 0, createdAt: NOW };
  });
  const graph = new RepGraph('white', moves);
  const cardOf = (i: number, lapses = 0, due = NOW - DAY) => ({ id: `${moves[i].fromKey}|${moves[i].san}`, color: 'white' as const, fromKey: moves[i].fromKey, due, lapses });
  const gap = { color: 'white' as const, path: ['e4', 'e5'], san: 'e5' };

  it('drills the most pressing review that’s due in your lines, without asking for the gaps', () => {
    let asked = false;
    const pick = openingPick([cardOf(0), cardOf(2, 1)], new Map(), (c) => (c === 'white' ? graph : undefined), () => ((asked = true), [gap]))!;
    expect(pick.go).toEqual({ to: 'review', color: 'white', at: moves[2].fromKey });
    expect(pick.caption).toBe('Your move after 1...c5: due to review');
    expect(asked).toBe(false);
  });

  it('takes the misses in the log into account', () => {
    const pick = openingPick([cardOf(0), cardOf(2, 1)], new Map([[cardOf(0).id, 3]]), () => graph, () => [])!;
    expect(pick.go).toEqual({ to: 'review', color: 'white', at: moves[0].fromKey });
  });

  it('else the first gap that plays: a due card no chapter has, or a color without a graph, doesn’t count', () => {
    const stray = { id: 'k|Nc3', color: 'white' as const, fromKey: 'k', due: NOW, lapses: 5 };
    const black = { ...cardOf(0), id: 'b', color: 'black' as const };
    const pick = openingPick([stray, black], new Map(), (c) => (c === 'white' ? graph : undefined), () => [{ color: 'white', path: ['e4', 'e4'], san: 'e4' }, gap])!;
    expect(pick.go).toEqual({ to: 'builder', color: 'white', line: ['e4', 'e5'] });
    expect(openingPick([], new Map(), () => graph, () => [])).toBeUndefined();
  });
});

describe('the next endgame', () => {
  const drills = [
    { id: 'mate-q', title: 'Queen mate', fen: '8/8/8/3k4/8/8/8/Q3K3 w - - 0 1', goal: 'win' as const },
    { id: 'lucena', title: 'Lucena position', fen: '1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1', goal: 'win' as const },
    { id: 'philidor', title: 'Philidor: third-rank defense', fen: '4k3/7r/8/3KP3/8/8/8/R7 b - - 0 1', goal: 'draw' as const },
  ];
  const tried = (id: string, due: number): EndgameProgress => ({ id, source: 'set', tries: 2, clean: 1, streak: 1, step: 1, due });
  const fromGame = (id: string, playedAt: number, tries = 0): EndgameProgress => ({
    id,
    source: 'game',
    fen: '8/8/4k3/8/8/4K3/4P3/8 w - - 0 50',
    goal: 'win',
    game: { id: id.slice(2), opponent: `Opponent ${id.slice(2)}`, playedAt, you: 'white', ply: 98, played: 'Kd3', best: ['Kf3'] },
    tries,
    clean: 0,
    streak: 0,
    step: 0,
    ...(tries ? { due: NOW + DAY } : {}),
  });

  it('takes a classic that’s due', () => {
    const pick = endgamePick([tried('mate-q', NOW + DAY), tried('lucena', NOW - 1000)], drills, NOW)!;
    expect(pick.caption).toBe('Lucena position: due again');
    expect(pick.fen).toBe(drills[1].fen);
    expect(pick.orientation).toBe('white');
    expect(pick.go).toEqual({ to: 'endgame', id: 'lucena' });
  });

  it('puts a dot before what to do when the title has a colon of its own', () => {
    expect(endgamePick([tried('philidor', NOW - 1000)], drills, NOW)!.caption).toBe('Philidor: third-rank defense · due again');
  });

  it('takes your games’ endgames first, the newest first, while you haven’t played them', () => {
    const rows = [tried('lucena', NOW - 1000), fromGame('g:older', NOW - 5 * DAY), fromGame('g:newer', NOW - DAY), fromGame('g:done', NOW, 1)];
    const pick = endgamePick(rows, drills, NOW)!;
    expect(pick.go).toEqual({ to: 'endgame', id: 'g:newer' });
    expect(pick.caption).toBe('Your game vs Opponent newer: White to play and win');
  });

  it('takes a position you added before the classics', () => {
    const custom: EndgameProgress = {
      id: 'c:1',
      source: 'custom',
      fen: drills[2].fen,
      goal: 'draw',
      custom: { title: 'A rook ending from a book', addedAt: NOW - DAY },
      tries: 0,
      clean: 0,
      streak: 0,
      step: 0,
    };
    const pick = endgamePick([tried('lucena', NOW - 1000), custom], drills, NOW)!;
    expect(pick.caption).toBe('A rook ending from a book: Black to play and draw');
    expect(pick.orientation).toBe('black');
  });

  it('else the next classic you haven’t played, and nothing once they’re all played and none is due', () => {
    expect(endgamePick([tried('mate-q', NOW + DAY)], drills, NOW)).toMatchObject({ caption: 'Lucena position: next to learn', go: { to: 'endgame', id: 'lucena' } });
    expect(endgamePick([tried('mate-q', NOW + DAY), tried('lucena', NOW + DAY), tried('philidor', NOW + DAY)], drills, NOW)).toBeUndefined();
  });
});

describe('a pawn structure', () => {
  // A Carlsbad: White d4 and e3 with no c-pawn, Black c6 and d5 with no e-pawn.
  const carlsbad = ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'cxd5', 'exd5', 'Bg5', 'c6', 'e3', 'Be7', 'Bd3', 'O-O', 'Qc2', 'Nbd7', 'Nf3', 'Re8', 'O-O', 'Nf8'];

  it('asks for your plan on a note that’s due, on its position', () => {
    const key = keyFromFen(fenOf(after(carlsbad.slice(0, 18))));
    const pick = notePick({ color: 'white', fenKey: key })!;
    expect(pick.caption).toBe('Carlsbad: your plan here?');
    expect(pick.orientation).toBe('white');
    expect(pick.go).toEqual({ to: 'recall' });
    expect(notePick({ color: 'black' })).toBeUndefined();
  });

  it('finds your commonest structure as the Positional page groups them, with its newest game', () => {
    const game = (id: string, playedAt: number, userColor: 'white' | 'black') => ({ id, playedAt, userColor, sans: carlsbad });
    const games = [game('w1', NOW - 3 * DAY, 'white'), game('w2', NOW - DAY, 'white'), game('w3', NOW - 2 * DAY, 'white'), game('b1', NOW, 'black'), game('b2', NOW, 'black'), game('x', NOW, 'white')];
    const held = new Map<string, HeldStructure | null>([
      ['w1', { key: 'W carlsbad', ply: 17, plies: 10 }],
      ['w2', { key: 'W carlsbad', ply: 17, plies: 10 }],
      ['w3', { key: 'W carlsbad', ply: 17, plies: 10 }],
      ['b1', { key: 'B other', ply: 20, plies: 8 }],
      ['b2', { key: 'B other', ply: 20, plies: 8 }],
      ['x', null],
    ]);
    const group = commonestStructure(games, (id) => held.get(id))!;
    expect(group).toMatchObject({ key: 'W carlsbad', you: 'white', ply: 17, games: 3 });
    expect(group.game.id).toBe('w2');
    // Fewer than three games: no group.
    expect(commonestStructure(games.slice(3), (id) => held.get(id))).toBeUndefined();
    // Your Positional project instead, while your games reach it.
    const more = [...games, game('b3', NOW - DAY, 'black')];
    const project = commonestStructure(more, (id) => held.get(id) ?? (id === 'b3' ? { key: 'B other', ply: 20, plies: 8 } : undefined), { color: 'black', key: 'B other' })!;
    expect(project).toMatchObject({ key: 'B other', you: 'black', project: true });
    expect(structurePick(project)!.caption).toMatch(/^Your project/);
  });

  it('shows it from your move where it appeared, as Play your game out starts, and opens that', () => {
    // Ply 17 is after 9.Nf3 (Black to move): your move as White is after 9...Re8.
    const pick = structurePick({ key: 'W carlsbad', you: 'white', game: { id: 'g1', playedAt: NOW, userColor: 'white', sans: carlsbad }, ply: 17, games: 3 })!;
    expect(pick.fen).toBe(fenOf(after(carlsbad.slice(0, 18))));
    expect(pick.lastMove).toBe('f8e8');
    expect(pick.orientation).toBe('white');
    expect(pick.caption).toBe('Carlsbad: your plan here?');
    expect(pick.go).toEqual({ to: 'structure', color: 'white', key: 'W carlsbad' });
    // As Black at the same ply, it's already your move.
    const black = structurePick({ key: 'W carlsbad', you: 'black', game: { id: 'g2', playedAt: NOW, userColor: 'black', sans: carlsbad }, ply: 17, games: 3 })!;
    expect(black.fen).toBe(fenOf(after(carlsbad.slice(0, 17))));
    expect(black.lastMove).toBe('g1f3');
  });
});
