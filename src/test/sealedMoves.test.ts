import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpenedMove } from '../services/sealedMoves';
import type { MoveJudged } from '../services/tactics';
import type { StoredGame } from '../lib/types';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

const { db } = await import('../db/db');
const { adjournedMove, givesBack, openedThought, openMove, sealedMoves, sealMove, unseal, writeIdea } = await import('../services/sealedMoves');

const KEY = 'tabiya:sealedMoves';
const move = { gameId: 'g1', ply: 28, uci: 'g3e4', san: 'Ne4' };
const at = { key: 'k', you: 'white' as const, best: 'c1e3', bestEval: { cp: -10 }, played: 'f3h4', playedEval: { cp: -170 } };
const game = (id: string, over: Partial<StoredGame> = {}) => ({ id, userColor: 'white', white: 'sample.player', black: 'club.player', ...over }) as StoredGame;

beforeEach(async () => {
  for (const s of sealedMoves()) unseal(s.gameId, s.ply);
  store.clear();
  await db.games.clear();
});

describe('a sealed move, kept on this device', () => {
  it('keeps the move and the idea until it is opened or taken back', () => {
    sealMove(move, 1);
    writeIdea('g1', 28, 'Closes the e-file');
    expect(JSON.parse(store.get(KEY)!)).toEqual([{ ...move, why: 'Closes the e-file', at: 1 }]);
    unseal('g1', 28);
    expect(sealedMoves()).toEqual([]);
    expect(store.has(KEY)).toBe(false);
  });

  it('another move there takes its place, without the old idea; the same one keeps it', () => {
    sealMove(move);
    writeIdea('g1', 28, 'Closes the e-file');
    sealMove(move);
    expect(sealedMoves().map((s) => s.why)).toEqual(['Closes the e-file']);
    sealMove({ ...move, uci: 'g3f5', san: 'Nf5' });
    expect(sealedMoves().map((s) => [s.san, s.why])).toEqual([['Nf5', '']]);
  });

  it('one each at several moments, and what another tab sealed meanwhile is kept', () => {
    sealMove(move);
    store.set(KEY, JSON.stringify([...sealedMoves(), { ...move, gameId: 'g2', why: '', at: 5 }]));
    sealMove({ ...move, ply: 40 });
    expect(sealedMoves().map((s) => `${s.gameId}:${s.ply}`)).toEqual(['g1:28', 'g2:28', 'g1:40']);
  });

  it('leaves out what it cannot read', () => {
    store.set(KEY, '[null,{"ply":3},"x"]');
    sealMove(move);
    expect(sealedMoves()).toHaveLength(1);
    store.set(KEY, '{"a":');
    sealMove(move);
    expect(sealedMoves()).toHaveLength(1);
  });
});

describe('opening it', () => {
  const s = { ...move, why: ' Closes the e-file ', at: 1 };
  const judge = (j: MoveJudged) => vi.fn(async () => j);

  it("the engine's own move holds without asking", async () => {
    const ask = judge({ ok: false });
    const o = await openMove({ ...s, uci: 'c1e3', san: 'Be3' }, at, ask);
    expect(o).toMatchObject({ ok: true, same: true, mine: { cp: -10 } });
    expect(ask).not.toHaveBeenCalled();
    expect(openedThought(o)).toEqual({ found: true, better: 'c1e3', works: 'Closes the e-file' });
  });

  it('the move from the game is a miss, with its own number', async () => {
    const ask = judge({ ok: true });
    expect(await openMove({ ...s, uci: 'f3h4', san: 'Nh4' }, at, ask)).toMatchObject({ ok: false, again: true, mine: { cp: -170 }, ref: { cp: -10 } });
    expect(ask).not.toHaveBeenCalled();
  });

  it('another move that holds: the questions are about it, and your idea answers one', async () => {
    const o = await openMove(s, at, judge({ ok: true, mine: { cp: 0 }, ref: { cp: 5 }, refMove: 'c1e3' }));
    expect(o).toMatchObject({ ok: true, same: false, mine: { cp: 0 }, ref: { cp: 5 }, best: 'c1e3' });
    // (With its own number: the review's is Stockfish's move's.)
    expect(openedThought(o)).toEqual({ found: true, better: 'g3e4', betterEval: { cp: 0 }, works: 'Closes the e-file' });
    expect(openedThought({ ...o, why: '  ', mine: { mate: 3, depth: 20 } as OpenedMove['mine'] })).toEqual({ found: true, better: 'g3e4', betterEval: { mate: 3 } });
  });

  it("a miss saves only that: the idea was about a move that doesn't work", async () => {
    const o = await openMove(s, at, judge({ ok: false, mine: { cp: -160 }, ref: { cp: -10 } }));
    expect(openedThought(o)).toEqual({ found: false });
  });

  it("judged against another move: Stockfish's slip keeps its own move's number", async () => {
    expect(await openMove(s, at, judge({ ok: true, mine: { cp: 40 }, ref: { cp: 50 }, refMove: 'd1b3' }))).toMatchObject({ ref: { cp: -10 } });
  });

  it("is judged by the owner's 5 points of win chance, as when it's solved again", async () => {
    const ask = judge({ ok: false, mine: { cp: -100 }, ref: { cp: 0 }, refMove: 'c1e3' });
    await openMove(s, at, ask);
    expect(ask).toHaveBeenCalledWith(at.key, 'g3e4', at.bestEval, 'white', 'c1e3', 5);
  });

  it('says what it gives back in win chance, by the side you played', () => {
    // A pawn near level is 9 points; the same pawn at +8 is next to nothing.
    expect(givesBack({ ok: false, same: false, mine: { cp: -100 }, ref: { cp: 0 } }, 'white')).toBe(9);
    expect(givesBack({ ok: false, same: false, mine: { cp: 100 }, ref: { cp: 0 } }, 'black')).toBe(9);
    expect(givesBack({ ok: true, same: false, mine: { cp: 10 }, ref: { cp: 40 } }, 'white')).toBe(2);
    expect(givesBack({ ok: true, same: false, mine: { cp: 700 }, ref: { cp: 730 } }, 'white')).toBeUndefined();
    // Nothing to say: no number yet, better than Stockfish's, the same move, or numbers that say otherwise than the verdict.
    expect(givesBack({ ok: false, same: false, ref: { cp: 0 } }, 'white')).toBeUndefined();
    expect(givesBack({ ok: true, same: false, mine: { cp: 50 }, ref: { cp: 0 } }, 'white')).toBeUndefined();
    expect(givesBack({ ok: true, same: true, mine: { cp: 0 }, ref: { cp: 0 } }, 'white')).toBeUndefined();
    expect(givesBack({ ok: false, same: false, mine: { cp: 0 }, ref: { cp: 10 } }, 'white')).toBeUndefined();
  });

  it('nobody can say: it throws, and stays sealed', async () => {
    sealMove(move);
    await expect(openMove(s, at, async () => Promise.reject(new Error("Stockfish didn't answer")))).rejects.toThrow();
    expect(sealedMoves()).toHaveLength(1);
  });
});

describe('Adjourned, on Home', () => {
  it('names the newest one whose game is still here and still has its question open', async () => {
    await db.games.bulkPut([game('g1'), game('g2', { userColor: 'black', white: 'quiet.knight', black: 'sample.player' }), game('g3', { thinking: { '28': { found: true } } })]);
    const all = [
      { ...move, why: '', at: 1 },
      { ...move, gameId: 'g2', why: '', at: 2 },
      { ...move, gameId: 'g3', why: '', at: 3 },
      { ...move, gameId: 'deleted', why: '', at: 4 },
    ];
    expect(await adjournedMove(all)).toMatchObject({ vs: 'quiet.knight', count: 2, move: { gameId: 'g2' } });
    expect(await adjournedMove(all.slice(2))).toBeUndefined();
    expect(await adjournedMove([])).toBeUndefined();
  });
});
