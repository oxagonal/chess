import { describe, expect, it } from 'vitest';
import { START_KEY, playSan, startPos, type Color } from '../lib/chess';
import { GameStatsIndex } from '../lib/mygames';
import { addUp, buildPart, countParts, filterMask, mergeParts, positionOf, slotOf, type GameFilter, type Part } from '../lib/positionIndex';
import type { StoredGame } from '../lib/types';
import { synthGames } from './fixtures/synthGames';

const ALT = 'lichess:benchalt';
const games = synthGames({ playerId: 'p', n: 1500, seed: 99, otbShare: 0.05 });
// Some games with no result, an unknown time control, an illegal move and a promotion-heavy line.
games[3] = { ...games[3], result: '*' };
games[4] = { ...games[4], timeClass: 'daily' };
games[5] = { ...games[5], sans: [...games[5].sans.slice(0, 6), 'Qxz9', ...games[5].sans.slice(7)] };
// A Chess.com account too: every seventh online game.
for (let i = 0; i < games.length; i += 7) if (games[i].source !== 'otb') games[i] = { ...games[i], source: 'chesscom', account: 'benchcom' };

/** The positions the games go through (deduplicated), a few of each depth. */
function somePositions(gs: readonly StoredGame[], per = 4): string[] {
  const out = new Set<string>([START_KEY]);
  for (let gi = 0; gi < gs.length; gi += 37) {
    let pos = startPos();
    for (let i = 0; i < Math.min(40, gs[gi].sans.length); i++) {
      const p = playSan(pos, gs[gi].sans[i]);
      if (!p) break;
      if (i % per === 0) out.add(p.key);
      pos = p.pos;
    }
  }
  return [...out];
}

/** What the explorer counted before: a GameStatsIndex of the games the filter keeps. */
function expected(gs: readonly StoredGame[], f: GameFilter) {
  const alts = new Set(f.alts);
  const kept = gs.filter((g) =>
    g.source === 'otb' ? f.db : f.online && (!f.sites || f.sites.includes(g.source)) && g.playedAt >= f.since && f.timeClasses.includes(g.timeClass),
  );
  return new GameStatsIndex(kept, { color: f.color, isAlt: (g) => g.source !== 'otb' && alts.has(`${g.source}:${g.account}`) });
}

function lookup(parts: Part[], key: string, f: GameFilter) {
  const at = positionOf(key)!;
  const slot = slotOf(f.color === 'black' ? 1 : 0, at.h1);
  return addUp(
    at.pos,
    at.h1,
    at.h2,
    parts.map((p) => p.rows.get(slot)),
    parts.map((p) => p.meta),
    parts.map((p) => filterMask(p.meta, f)),
  );
}

const all = (color: Color): GameFilter => ({ color, online: true, db: true, since: 0, timeClasses: ['bullet', 'blitz', 'rapid', 'classical'], alts: [ALT] });

describe('position index (a scouted player’s games, kept in the database)', () => {
  const keys = somePositions(games);
  const filters: GameFilter[] = [
    all('white'),
    all('black'),
    { ...all('white'), db: false },
    { ...all('black'), online: false },
    // One site's games (the Players tab's Lichess / Chess.com).
    { ...all('white'), db: false, sites: ['lichess'] },
    { ...all('black'), db: false, sites: ['chesscom'] },
    { ...all('white'), since: games[700].playedAt, timeClasses: ['blitz', 'rapid'] },
    { ...all('black'), alts: [] },
  ];

  it('gives what a GameStatsIndex of the filtered games gives, position by position', () => {
    const part = buildPart(games);
    expect(keys.length).toBeGreaterThan(150);
    for (const f of filters) {
      const ref = expected(games, f);
      for (const key of keys) expect(lookup([part], key, f), key).toEqual(ref.get(key));
    }
  });

  it('the same in several parts, and in parts merged into one', () => {
    const a = buildPart(games.slice(0, 500));
    const b = buildPart(games.slice(500, 1100));
    const c = buildPart(games.slice(1100));
    const merged = mergeParts(mergeParts(a, b), c);
    expect(merged.ids).toEqual(games.map((g) => g.id));
    for (const f of filters.slice(0, 3)) {
      const ref = expected(games, f);
      for (const key of keys) {
        expect(lookup([a, b, c], key, f), key).toEqual(ref.get(key));
        expect(lookup([merged], key, f), key).toEqual(ref.get(key));
      }
    }
  });

  it('leaves out games marked deleted', () => {
    const part = buildPart(games);
    const gone = new Set<number>();
    for (let i = 0; i < games.length; i += 3) gone.add(i);
    for (const i of gone) part.meta.dead[i] = 1;
    const left = games.filter((_, i) => !gone.has(i));
    const ref = expected(left, all('white'));
    for (const key of keys) expect(lookup([part], key, all('white')), key).toEqual(ref.get(key));
  });

  it('counts what the player bar shows', () => {
    const part = buildPart(games);
    const since = games[900].playedAt;
    const tcs = ['blitz', 'bullet'];
    const online = games.filter((g) => g.source !== 'otb' && g.playedAt >= since && tcs.includes(g.timeClass));
    expect(countParts([part.meta], { since, timeClasses: tcs, alts: [ALT] })).toEqual({
      online: online.length,
      alt: online.filter((g) => `${g.source}:${g.account}` === ALT).length,
      db: games.filter((g) => g.source === 'otb').length,
      newest: Math.max(...online.map((g) => g.playedAt)),
      bySite: { lichess: online.filter((g) => g.source === 'lichess').length, chesscom: online.filter((g) => g.source === 'chesscom').length },
    });
  });

  it('a position nobody reached, or only in games the filter leaves out, has nothing', () => {
    const part = buildPart(games);
    expect(lookup([part], '8/8/8/8/8/8/8/K6k w - -', all('white'))).toBeUndefined();
    expect(lookup([part], START_KEY, { ...all('white'), online: false, db: false })).toBeUndefined();
  });
});
