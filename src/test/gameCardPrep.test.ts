import { describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import type { StoredGame } from '../lib/types';

// The cloud knows none of these positions; the background Stockfish answers (the position after each mate:
// nothing), as soon as `hold` lets it, and keeps a list of what it was asked. The Stockfish box's engine
// isn't to be used for this.
const asked: string[] = [];
let hold: Promise<void> = Promise.resolve();
vi.mock('../services/engine', async (orig) => ({
  ...(await orig<typeof import('../services/engine')>()),
  cloudLines: async () => undefined,
  analyseOnce: async () => {
    throw new Error("the Stockfish box's engine");
  },
  analyseInBackground: async (key: string) => {
    asked.push(key);
    await hold;
    return [];
  },
}));

const { db } = await import('../db/db');
const { gameCard, inSessionOrder, LINE_VERSION, reviewed } = await import('../lib/tacticCards');
const { prepareGameCard, prepareGameCards, readyGameCard } = await import('../services/tactics');
const { keyOf, playUci, posFromFen } = await import('../lib/chess');
const { puzzleStart } = await import('../lib/puzzle');

const DAY = 86_400_000;
// A mate missed in each: the moves (your slip last) and the move to find.
const MATES: Record<string, [StoredGame['userColor'], string, string]> = {
  scholar: ['white', 'e4 e5 Bc4 Nc6 Qh5 Nf6 d3', 'h5f7'],
  fool: ['black', 'f3 e5 g4 Nc6', 'd8h4'],
  smothered: ['white', 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nd7 Qe2 Ngf6 Nxf6+', 'e4d6'],
};

/** A game with that mate missed in it, and its card (not made ready yet: just the first move). */
async function seed(id: string, mate: keyof typeof MATES) {
  const [you, moves, best] = MATES[mate];
  const sans = moves.split(' ');
  const ply = sans.length - 1;
  const game = { id, source: 'otb', account: 'otb', url: '', white: 'W', black: 'B', userColor: you, result: '*', timeClass: 'rapid', rated: true, playedAt: 0, sans, annotations: { [String(ply)]: { glyphs: ['?'] } } } as StoredGame;
  await db.games.put(game);
  const card = { ...gameCard(game, { ply, kind: 'best', best, before: { cp: you === 'white' ? 300 : -300 } }, Date.now() - 2 * DAY), due: Date.now() - 1 };
  await db.tacticCards.put(card);
  return card;
}

/** The position after the card's first move: what the background engine is asked about. */
const afterFirst = (c: Awaited<ReturnType<typeof seed>>) => {
  const start = puzzleStart(c.puzzle)!;
  return keyOf(playUci(posFromFen(keyOf(start.pos))!, c.puzzle.puzzle.solution[0])!.pos);
};

describe('your game mistakes, made ready ahead', () => {
  it('a card is made ready once however many ask, on the background engine, and then is ready at once', async () => {
    const card = await seed('otb:once', 'scholar');
    expect(readyGameCard(card)).toBeUndefined();
    const n = asked.length;
    const [a, b] = await Promise.all([prepareGameCard(card), prepareGameCard(card)]);
    expect(asked.length - n).toBe(1);
    expect(a.game?.lineChecked).toBe(LINE_VERSION);
    expect(b).toEqual(a);
    // Even from the copy it started with (what's due may not have caught up yet).
    expect(readyGameCard(card)?.game?.lineChecked).toBe(LINE_VERSION);
    expect((await db.tacticCards.get(card.id))?.game?.lineChecked).toBe(LINE_VERSION);
    await prepareGameCard(card);
    expect(asked.length - n).toBe(1);
  });

  it('keeps what happened to the card while the engine looked, and brings back none deleted meanwhile', async () => {
    const kept = await seed('otb:kept', 'fool');
    const gone = await seed('otb:gone', 'smothered');
    let go!: () => void;
    hold = new Promise((r) => (go = r));
    const ready = [prepareGameCard(kept), prepareGameCard(gone)];
    await vi.waitFor(() => expect(asked).toContain(afterFirst(gone)));
    // Solved on another device and synced; the other one pruned.
    await db.tacticCards.put(reviewed(kept, true, Date.now()));
    await db.tacticCards.delete(gone.id);
    go();
    await Promise.all(ready);
    const now = await db.tacticCards.get(kept.id);
    expect([now?.streak, now?.step, now?.game?.lineChecked]).toEqual([1, 1, LINE_VERSION]);
    expect(await db.tacticCards.get(gone.id)).toBeUndefined();
  });

  it('one after another in the order given; a later list takes over', async () => {
    const [a, b, c] = [await seed('otb:a', 'scholar'), await seed('otb:b', 'fool'), await seed('otb:c', 'smothered')];
    let go!: () => void;
    hold = new Promise((r) => (go = r));
    const n = asked.length;
    prepareGameCards([a, b, c]);
    await vi.waitFor(() => expect(asked.length - n).toBe(1));
    // One at a time: the next waits for this one.
    await new Promise((r) => setTimeout(r, 20));
    expect(asked.slice(n)).toEqual([afterFirst(a)]);
    // A session of just these two, in its own order.
    prepareGameCards([c, b]);
    go();
    await vi.waitFor(() => expect(asked.length - n).toBe(3));
    expect(asked.slice(n)).toEqual([afterFirst(a), afterFirst(c), afterFirst(b)]);
    await vi.waitFor(async () => expect((await db.tacticCards.get(b.id))?.game?.lineChecked).toBe(LINE_VERSION));
  });

  it('in the order a session takes them: those you missed in a review first', () => {
    const card = (id: string, missed?: boolean) => ({ id, game: missed ? { missed } : {} }) as Parameters<typeof inSessionOrder>[0][number];
    expect(inSessionOrder([card('x'), card('y', true), card('z'), card('w', true)]).map((c) => c.id)).toEqual(['y', 'w', 'x', 'z']);
  });
});
