import { describe, expect, it } from 'vitest';
import { firstMoveVerdict, gameCards, needsLine, needsReform, putBefore, reformed, reviewed, type TacticCard } from '../lib/tacticCards';
import { KIND_NAME, materialWords, revealSlip, tagCard } from '../lib/slipReveal';
import { kindsOver } from '../lib/slipKinds';
import { PUNISH_SHOWN, shownPunishment } from '../lib/lineGain';
import { playSan, startPos } from '../lib/chess';
import { puzzleStart } from '../lib/puzzle';
import type { StoredGame } from '../lib/types';
import type { Score } from '../lib/review';

const DAY = 86_400_000;
const noon = new Date(2026, 10, 22, 12, 0).getTime();
const cp = (v: number): Score => ({ cp: v });

/** The position after these moves (from the start), and the moves in UCI. */
function after(sans: string[]) {
  let pos = startPos();
  const ucis: string[] = [];
  for (const san of sans) {
    const r = playSan(pos, san)!;
    ucis.push(r.uci);
    pos = r.pos;
  }
  return { pos, ucis };
}

// 1.e4 e5 2.Qh5 Nc6 3.Bc4 Nf6?? 4.Qxf7#, you as Black (made-up players).
const SCHOLAR = ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#'];

/** A card made the old way: after your 3...Nf6, their 4.Qxf7# to find, then a better move (3...g6). */
function oldPunishCard(extra: Partial<TacticCard> = {}): TacticCard {
  return {
    id: 'g:lichess:abc:5',
    source: 'game',
    puzzle: {
      game: { id: 'lichess:abc', pgn: SCHOLAR.slice(0, 6).join(' '), players: [{ color: 'white', name: 'Opp' }, { color: 'black', name: 'Me' }] },
      puzzle: { id: 'g:lichess:abc:5', rating: 0, plays: 0, solution: ['h5f7'], themes: ['your game'], initialPly: 5 },
    },
    game: { id: 'lichess:abc', played: 'Nf6', best: cp(10), after: { mate: 1 }, you: 'black', opponent: 'Opp', playedAt: 5, kind: 'punish', betterMove: 'g7g6', theyPlayed: 'Qxf7#', lineChecked: 3 },
    step: 1,
    streak: 1,
    due: noon + 3 * DAY,
    createdAt: noon - 5 * DAY,
    lastAt: noon - 2 * DAY,
    reason: 'unseen',
    modifiedAt: noon - 2 * DAY,
    ...extra,
  } as TacticCard;
}

describe('every game card is put the same way', () => {
  it('your position before the move, the engine\u2019s move to find, nothing said about the kind (held kept apart)', () => {
    const game = {
      id: 'lichess:abc', white: 'Opp', black: 'Me', userColor: 'black', timeClass: 'blitz', playedAt: 5, sans: SCHOLAR,
      review: { depth: 18, analyzedAt: 1, complete: true, evals: [cp(30), cp(30), cp(20), cp(-50), cp(0), cp(10), { mate: 1 }, { mate: 0 }], best: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'd2d3', 'g7g6', 'h5f7', null] },
    } as unknown as StoredGame;
    const [c] = gameCards(game, noon);
    const start = puzzleStart(c.puzzle)!;
    expect([start.color, start.lastMove, c.puzzle.puzzle.solution, c.puzzle.puzzle.themes]).toEqual(['black', 'f1c4', ['g7g6'], ['your game']]);
    expect([c.game!.kind, c.game!.held, c.game!.punishLine]).toEqual(['best', true, ['h5f7']]);
    expect(putBefore(c)).toBe(true);
  });
});

describe('an older punishment card, put the new way', () => {
  it('keeps everything it has done: due, solved in a row, why you missed it, when it was made', () => {
    const old = oldPunishCard();
    expect([needsReform(old), putBefore(old)]).toEqual([true, false]);
    const c = reformed(old);
    const start = puzzleStart(c.puzzle)!;
    // Before your 3...Nf6 now, Black to move; the better move to find, its whole line worked out again.
    expect([start.color, start.lastMove, c.puzzle.puzzle.initialPly, c.puzzle.puzzle.solution]).toEqual(['black', 'f1c4', 4, ['g7g6']]);
    expect(needsLine(c)).toBe(true);
    // Their punishment kept, for a miss with 3...Nf6 to play; held, so "Didn't see the move" keeps meaning their reply.
    expect([c.game!.kind, c.game!.held, c.game!.punishLine, c.game!.betterMove, c.game!.theyPlayed]).toEqual(['best', true, ['h5f7'], undefined, 'Qxf7#']);
    expect([c.id, c.step, c.streak, c.due, c.createdAt, c.lastAt, c.reason, c.modifiedAt]).toEqual([old.id, 1, 1, noon + 3 * DAY, old.createdAt, old.lastAt, 'unseen', old.modifiedAt]);
    // Solved cold again: won back, as it would have been.
    expect(reviewed(c, true, noon + 3 * DAY).retired).toBe(true);
    // Once is enough: put the new way, it stays as it is.
    expect(reformed(c)).toBe(c);
    expect(needsReform(c)).toBe(false);
  });
  it('one with no better move stored waits for the engine; other cards are left alone', () => {
    const bare = oldPunishCard({ game: { ...oldPunishCard().game!, betterMove: undefined } });
    expect(reformed(bare)).toBe(bare);
    expect(putBefore(bare)).toBe(false);
    const best = { ...oldPunishCard(), game: { ...oldPunishCard().game!, kind: 'best' as const } };
    expect(reformed(best)).toBe(best);
  });
  it('the check against your tags reads a reason on it as before: their reply not seen', () => {
    const c = reformed(oldPunishCard());
    expect(tagCard(c)?.game?.kind).toBe('punish');
    const plain = { ...c, game: { ...c.game!, held: undefined } };
    expect(tagCard(plain)).toBe(plain);
    // Through the Games tab's check (lib/slipKinds kindsOver): "Didn't see the move" here is Allowed.
    const game = { id: 'lichess:abc', userColor: 'black', source: 'lichess', thinking: {} } as unknown as StoredGame;
    const slip = { ply: 5, value: 0.3, before: cp(10), after: { mate: 1 }, phase: 'middlegame' as const, scramble: false, counts: true };
    const moments = Array.from({ length: 10 }, () => ({ game, points: { slips: [slip] }, told: new Map([[5, 'allowed' as const]]) }));
    expect(kindsOver(moments, (id) => tagCard(id === c.id ? c : undefined)).agreement).toEqual({ agree: 10, tagged: 10 });
  });
});

describe('your first move on a game card', () => {
  it("the engine's is right, your game's move is a miss without asking, any other is Stockfish's to judge", () => {
    expect(firstMoveVerdict('g7g6', { engine: 'g7g6', played: 'g8f6' })).toBe('engine');
    expect(firstMoveVerdict('g8f6', { engine: 'g7g6', played: 'g8f6' })).toBe('played');
    expect(firstMoveVerdict('d8e7', { engine: 'g7g6', played: 'g8f6' })).toBe('ask');
    expect(firstMoveVerdict('d8e7', { engine: 'g7g6' })).toBe('ask');
  });
});

describe('what a miss plays on the board', () => {
  it('their line as far as it wins something, a few moves at most', () => {
    // After 4...g6?? in Légal's trap: 5.Nxe5 Bxd1 6.Bxf7+ Ke7 7.Nd5#, through the mate.
    const legal = after(['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Bg4', 'Nc3', 'g6']);
    expect(shownPunishment(legal.pos, ['f3e5', 'g4d1', 'c4f7', 'e8e7', 'c3d5', 'h7h6'])).toEqual(['f3e5', 'g4d1', 'c4f7', 'e8e7', 'c3d5']);
    // A quiet line: cut to PUNISH_SHOWN plies, ending on their move.
    const quiet = after(['e4', 'e5']);
    const line = after(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7']).ucis.slice(2);
    expect(shownPunishment(quiet.pos, line)).toEqual(line.slice(0, PUNISH_SHOWN));
    expect(shownPunishment(quiet.pos, [])).toEqual([]);
  });
});

describe('what kind of slip it was, said once you have answered', () => {
  // Légal's trap: 1.e4 e5 2.Nf3 d6 3.Bc4 Bg4 4.Nc3 g6?? (made-up players, rated 1500).
  const LEGAL = ['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Bg4', 'Nc3', 'g6', 'Nxe5', 'Bxd1', 'Bxf7+', 'Ke7', 'Nd5#'];
  const game = (sans: string[], you: 'white' | 'black', at: { ply: number; before: Score; after: Score; best: string; line?: string[]; reply?: string; replyLine?: string[]; second?: Score; replySecond?: Score }) => {
    const n = sans.length + 1;
    const evals: (Score | null)[] = Array.from({ length: n }, () => cp(20));
    const best: (string | null)[] = Array.from({ length: n }, () => null);
    const lines: (string[] | null)[] = Array.from({ length: n }, () => null);
    const second: (Score | null)[] = Array.from({ length: n }, () => null);
    evals[at.ply] = at.before;
    evals[at.ply + 1] = at.after;
    best[at.ply] = at.best;
    best[at.ply + 1] = at.reply ?? at.replyLine?.[0] ?? null;
    lines[at.ply] = at.line ?? null;
    lines[at.ply + 1] = at.replyLine ?? null;
    second[at.ply] = at.second ?? null;
    second[at.ply + 1] = at.replySecond ?? null;
    return {
      id: 'lichess:t', white: 'Ann Example', black: 'Bo Sample', whiteElo: 1500, blackElo: 1500, source: 'lichess', userColor: you, timeClass: 'blitz', playedAt: 1, sans,
      review: { depth: 18, analyzedAt: 1, complete: true, evals, best, ...(at.line || at.replyLine ? { lines, second } : {}) },
    } as unknown as StoredGame;
  };

  it('allowed their tactic: their line after your quiet move, and what it won', () => {
    const g = game(LEGAL, 'black', { ply: 7, before: cp(40), after: { mate: 3 }, best: 'b8c6', line: ['b8c6', 'h2h3', 'g4f3', 'd1f3'], replyLine: ['f3e5', 'g4d1', 'c4f7', 'e8e7', 'c3d5'] });
    expect(revealSlip(g, 7)).toEqual({ kind: 'allowed', name: 'Allowed their tactic', detail: '5.Nxe5 led to mate' });
  });

  it('missed your tactic: the better move that stood out, and what it would have won', () => {
    const sans = [...LEGAL.slice(0, 8), 'h3', 'Bxf3', 'Qxf3', 'Nc6'];
    const g = game(sans, 'white', { ply: 8, before: cp(380), after: cp(30), best: 'f3e5', second: cp(40), line: ['f3e5', 'g4d1', 'c4f7', 'e8e7', 'c3d5'], replyLine: ['g4f3', 'd1f3', 'b8c6'] });
    expect(revealSlip(g, 8)).toMatchObject({ kind: 'missed', detail: '5.Nxe5 would have mated' });
  });

  it('a thrown win, whatever the mechanism; evaluations from White\u2019s side', () => {
    const g = game(LEGAL, 'black', { ply: 7, before: cp(-650), after: cp(-100), best: 'b8c6', line: ['b8c6', 'h2h3', 'g4f3', 'd1f3'], replyLine: ['f3e5', 'g4d1', 'c4f7', 'e8e7', 'c3d5'] });
    expect(revealSlip(g, 7)).toMatchObject({ kind: 'thrown', name: 'Thrown win', detail: 'you were winning, −6.5 → −1.0' });
  });

  it('a review without the lines: not told yet, and worth asking the engine for them', () => {
    const g = game(LEGAL, 'black', { ply: 7, before: cp(40), after: { mate: 3 }, best: 'b8c6', reply: 'f3e5' });
    expect(revealSlip(g, 7)).toEqual({ kind: 'untold', name: KIND_NAME.untold, detail: 'looking at the lines…', wantsLines: true });
    // No better move stored at all: nothing to ask for, and nothing to say.
    const none = game(LEGAL, 'black', { ply: 7, before: cp(40), after: { mate: 3 }, best: '' });
    expect(revealSlip(none, 7)).toBeUndefined();
    // No evaluations on either side of the move (and none on the card): nothing to say.
    const bare = { ...g, review: undefined } as StoredGame;
    expect(revealSlip(bare, 7)).toBeUndefined();
    expect(revealSlip(bare, 7, { before: cp(40), after: cp(-300) })).toBeUndefined();
  });

  it('an unclear one says nothing; where one move stood out and nothing was won along the lines, that move', () => {
    // 1.e4 e5 2.Nf3 Nc6 3.Bc4 Nf6 4.d3 h6: ...Bb4+ is a check that wins nothing in its line.
    const sans = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'd3', 'h6', 'O-O'];
    const at = { ply: 7, before: cp(0), after: cp(110), best: 'f8b4', line: ['f8b4', 'c2c3', 'b4a5', 'e1g1'], replyLine: ['e1g1', 'd7d6', 'c2c3'], second: cp(60) };
    expect(revealSlip(game(sans, 'black', at), 7)).toBeUndefined();
    expect(revealSlip(game(sans, 'black', { ...at, second: cp(150) }), 7)).toMatchObject({ kind: 'missed', detail: '4...Bb4+ was the move to find' });
    expect(revealSlip(game(sans, 'black', { ...at, replySecond: cp(-20) }), 7)).toMatchObject({ kind: 'allowed', detail: '5.O-O punished it' });
  });

  it('material in words', () => {
    expect([0.5, 1, 2, 3, 4, 5, 6, 9].map(materialWords)).toEqual([undefined, 'a pawn', 'two pawns', 'a piece', 'a piece', 'a rook', 'a rook', 'the queen']);
  });
});
