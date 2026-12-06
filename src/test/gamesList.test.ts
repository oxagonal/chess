import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/db';
import { updateSettings } from '../db/settings';
import { hasFilters, nameMatches, passes, readFilters, withFilters } from '../lib/gameFilters';
import { gamesToReview, needsReview } from '../lib/toReview';
import { checkRecentGames, isDue, RECENT_EVERY, RETRY_EVERY, syncSource, syncStatus } from '../services/sync';

describe('the Games list filters, in its address', () => {
  it('reads what it knows and leaves the rest out', () => {
    const q = new URLSearchParams('color=black&prep=end-of-prep&review=todo&tc=blitz&site=chesscom&range=3m&at=xyz&color2=1');
    expect(readFilters(q)).toEqual({ color: 'black', prep: 'end-of-prep', review: 'todo', tc: 'blitz', site: 'chesscom', range: '3m' });
    expect(readFilters(new URLSearchParams('color=purple&prep=nope&range=2w'))).toEqual({});
    expect(hasFilters({})).toBe(false);
    expect(hasFilters({ review: 'todo' })).toBe(true);
  });

  it('changes the filters and keeps the rest of the address (a position search)', () => {
    const q = new URLSearchParams('at=xyz&move=e4&color=white');
    const next = withFilters(q, { color: 'black', review: 'todo' });
    expect(next).toMatchObject({ at: 'xyz', move: 'e4', color: 'black', review: 'todo' });
    // Unset filters are undefined, so they drop out of the address.
    expect(next.prep).toBeUndefined();
    expect(withFilters(q, {}).color).toBeUndefined();
  });

  it('filters games by site, color, time control and whether they are reviewed', () => {
    const g = { source: 'chesscom' as const, userColor: 'black' as const, timeClass: 'blitz', reviewedAt: undefined, white: 'hooligann', black: 'me' };
    expect(passes(g, { color: 'black', site: 'chesscom', tc: 'blitz', review: 'todo' })).toBe(true);
    expect(passes(g, { color: 'white' })).toBe(false);
    expect(passes(g, { review: 'done' })).toBe(false);
    expect(passes({ ...g, reviewedAt: 5 }, { review: 'done' })).toBe(true);
  });

  it('finds a player by any part of the name, in any order, ignoring case and accents', () => {
    expect(readFilters(new URLSearchParams('vs=%20Esser%20'))).toEqual({ vs: 'Esser' });
    expect(readFilters(new URLSearchParams('vs='))).toEqual({});
    expect(hasFilters({ vs: 'x' })).toBe(true);
    expect(nameMatches('Esserman, Marc', 'marc esserman')).toBe(true);
    expect(nameMatches('Esserman, Marc', 'esser')).toBe(true);
    expect(nameMatches('Réti, Richard', 'reti')).toBe(true);
    expect(nameMatches('Esserman, Marc', 'marc carlsen')).toBe(false);
    expect(nameMatches(undefined, 'x')).toBe(false);
    // The opponent: the other side's name, not yours.
    const g = { source: 'lichess' as const, userColor: 'black' as const, timeClass: 'blitz', reviewedAt: undefined, white: 'hooligann', black: 'me' };
    expect(passes(g, { vs: 'HOOLI' })).toBe(true);
    expect(passes(g, { vs: 'me' })).toBe(false);
  });
});

describe('games still to review', () => {
  const game = (id: string, playedAt: number, extra: object = {}) => ({ id, playedAt, source: 'chesscom' as const, timeClass: 'blitz', reviewedAt: undefined as number | undefined, ...extra });
  const speeds = ['blitz', 'rapid'];

  it('are the unreviewed games of your training speeds (or over the board), newest first', () => {
    const games = [game('a', 1), game('b', 3), game('c', 2, { reviewedAt: 9 }), game('d', 4, { timeClass: 'bullet' }), game('e', 5, { source: 'otb', timeClass: 'classical' })];
    expect(gamesToReview(games, speeds, 0).map((g) => g.id)).toEqual(['e', 'b', 'a']);
    // Within the period, and not the game you're on.
    expect(gamesToReview(games, speeds, 2, 'e').map((g) => g.id)).toEqual(['b']);
    expect(needsReview(game('x', 1, { timeClass: 'bullet' }), speeds)).toBe(false);
  });
});

describe('downloading your games', () => {
  let now = 1_800_000_000_000;
  beforeEach(async () => {
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    await Promise.all(db.tables.map((t) => t.clear()));
    await updateSettings({ chesscomUsername: 'me', lichessUsername: '' });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('only counts a download that worked as checked, and says when one failed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ archives: [] }))));
    expect(await syncSource('chesscom')).toEqual({ source: 'chesscom', added: 0 });
    const ok = now;
    expect(await syncStatus('chesscom', 'me')).toMatchObject({ lastSyncAt: ok, failedAt: undefined });

    now += RECENT_EVERY + 1;
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    const r = await syncSource('chesscom');
    expect(r.error).toMatch(/didn't answer/);
    // Still the last one that worked; the failure is there to say so.
    expect(await syncStatus('chesscom', 'me')).toMatchObject({ lastSyncAt: ok, failedAt: now });
    // So it's tried again a minute later, not 10 minutes later.
    expect(isDue(await syncStatus('chesscom', 'me'), now + 30_000)).toBe(false);
    expect(isDue(await syncStatus('chesscom', 'me'), now + RETRY_EVERY)).toBe(true);

    // The next one that works clears it.
    now += RETRY_EVERY;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ archives: [] }))));
    expect((await checkRecentGames()).length).toBe(1);
    expect(await syncStatus('chesscom', 'me')).toMatchObject({ lastSyncAt: now, failedAt: undefined, error: undefined });
    // Then not again for 10 minutes.
    expect((await checkRecentGames()).length).toBe(0);
  });

  it('runs one download per site at a time', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        return new Response(JSON.stringify({ archives: [] }));
      }),
    );
    const [a, b] = await Promise.all([syncSource('chesscom'), syncSource('chesscom')]);
    expect(a).toEqual(b);
    expect(calls).toBe(1);
  });

  it('leaves a site never downloaded from to you (Home), unless asked (the Games tab)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ archives: [] }))));
    expect(await checkRecentGames()).toEqual([]);
    expect((await checkRecentGames({ first: true })).length).toBe(1);
  });
});
