import { describe, expect, it } from 'vitest';
import { COOL_OFF, DEFAULT_STOP_RULE, ruleText, sinceText, stopCheck, stopText, type SessionGame } from '../lib/stopRule';
import { chesscomGames, handleStop } from '../worker/stop';

const now = Date.UTC(2026, 10, 25, 20, 0);
const min = 60_000;

describe('the stop rule', () => {
  const g = (minAgo: number, score: number, rating?: number, extra: Partial<SessionGame> = {}): SessionGame => ({ at: now - minAgo * min, score, lostOnTime: false, rating, speed: 'blitz', ...extra });
  it('your numbers: games in the session, losses in a row, points down', () => {
    const rule = { games: 5, losses: 2, drop: 40, onTime: true };
    // Newest first: lost, lost, won, won — 2 losses in a row; 2000 → 1955.
    const session = [g(3, 0, 1955), g(10, 0, 1963), g(17, 1, 1971), g(24, 1, 1990), g(31, 0, 2000)];
    const c = stopCheck(session, rule, now);
    expect(c.reasons).toEqual(["you've lost 2 in a row", "you're down 45 points", "that's 5 games"]);
    expect(stopText(c, rule, now)).toBe(
      "STOP. You've lost 2 in a row, you're down 45 points and that's 5 games. That's where you said you'd stop. It stays stop for another 1 h 57 min.",
    );
    // One game in: carry on.
    expect(stopText(stopCheck([g(3, 1, 2008)], rule, now), rule, now)).toBe('OK. 1 of 5 games so far.');
    // Two hours since the rule said stop: a fresh start.
    expect(stopText(stopCheck(session.map((x) => ({ ...x, at: x.at - 120 * min })), rule, now), rule, now)).toBe('OK. No games yet.');
    expect(ruleText(rule)).toBe('stop after 5 games, 2 losses in a row, 40 points down or a loss on time');
    // 0 turns a part off.
    expect(stopCheck(session, { games: 0, losses: 0, drop: 0, onTime: false }, now).reasons).toEqual([]);
    // Points at the speed you're playing now only.
    expect(stopCheck([g(3, 0, 1500, { speed: 'rapid' }), g(10, 0, 2000)], { ...rule, losses: 0 }, now).reasons).toEqual([]);
    // And on the site you're playing on: a Lichess rating isn't a Chess.com one. Losses count across both.
    const cc = { site: 'chesscom' as const };
    const li = { site: 'lichess' as const };
    expect(stopCheck([g(3, 1, 2100, cc), g(10, 1, 2300, li)], rule, now).reasons).toEqual([]);
    expect(stopCheck([g(3, 0, 2060, cc), g(8, 1, 2300, li), g(14, 0, 2100, cc)], rule, now).reasons).toEqual(["you're down 40 points"]);
    expect(stopCheck([g(3, 0, 2060, cc), g(8, 0, 2300, li)], rule, now).reasons).toEqual(["you've lost 2 in a row"]);
    expect(sinceText({ at: 0, game: g(20, 0, 2300, li), reasons: [], since: [g(3, 1, 2100, cc)], until: 0 })).toBe('won 1 and lost 0');
  });
  it('once it says stop, it keeps saying so for two hours: a win, or a break and a new session, does not undo it', () => {
    const rule = { games: 0, losses: 3, drop: 0, onTime: false };
    // Oldest last: won, then lost 3 in a row (stop), then won one and lost two more.
    const played = [g(5, 0, 2122), g(15, 0, 2129), g(25, 1, 2136), g(35, 0, 2129), g(45, 0, 2136), g(55, 0, 2143), g(65, 1, 2150)];
    const c = stopCheck(played, rule, now);
    expect(c.stopped?.at).toBe(now - 35 * min);
    expect(c.stopped?.since.length).toBe(3);
    // The streak is 2 now, but it's still stop, with the running total since.
    expect(stopText(c, rule, now)).toBe(
      "STOP. Your rule said stop 35 min ago (you've lost 3 in a row). That's where you said you'd stop. 3 games since: won 1, lost 2 and 7 points down. It stays stop for another 1 h 25 min.",
    );
    // An hour's break (a new session) still within the two hours: still stop.
    const later = played.map((x) => ({ ...x, at: x.at - 60 * min }));
    expect(stopCheck(later, rule, now).reasons.length).toBe(1);
    // Past two hours: OK again.
    expect(stopCheck(played, rule, now - 35 * min + COOL_OFF + min).reasons).toEqual([]);
  });
  it('Tabiya’s defaults are the old tilt flag: 3 losses in a row, a loss on time, 10 games', () => {
    expect(DEFAULT_STOP_RULE).toEqual({ games: 10, losses: 3, drop: 0, onTime: true });
  });
});

describe('the phone check (/api/stop)', () => {
  const sec = (minAgo: number) => Math.round((now - minAgo * min) / 1000);
  const ccGame = (minAgo: number, mine: string, rating: number) => ({
    end_time: sec(minAgo),
    rules: 'chess',
    time_class: 'blitz',
    white: { username: 'MyName', rating, result: mine },
    black: { username: 'opp', rating: 2000, result: mine === 'win' ? 'resigned' : 'win' },
  });
  const ccArchive = { games: [ccGame(200, 'win', 2010), ccGame(30, 'win', 1990), ccGame(20, 'checkmated', 1982), ccGame(8, 'timeout', 1974)] };
  const fetcher = (routes: Record<string, unknown>) => async (url: string) => {
    for (const [k, body] of Object.entries(routes)) if (url.includes(k)) return new Response(typeof body === 'string' ? body : JSON.stringify(body));
    return new Response('{}', { status: 404 });
  };
  it("asks for the PGN too when Chess.com's list is an old copy, and says how old the newer of the two is", async () => {
    const urls: string[] = [];
    const site = (age: number, pgnAge: number) => async (url: string) => {
      urls.push(url);
      return url.endsWith('/pgn') ? new Response('', { headers: { age: String(pgnAge) } }) : new Response(JSON.stringify(ccArchive), { headers: { age: String(age) } });
    };
    const list = 'https://api.chess.com/pub/player/myname/games/2026/11';
    expect((await chesscomGames('MyName', now, site(20, 0))).taken).toBe(now - 20_000);
    expect(urls.splice(0)).toEqual([list]);
    expect(await chesscomGames('MyName', now, site(25 * 60, 12 * 60))).toMatchObject({ taken: now - 12 * min, games: [{}, {}, {}, {}] });
    expect(urls.splice(0)).toEqual([list, `${list}/pgn`]);
    const link = new URL('https://x/api/stop?cc=MyName&games=5&losses=3&ontime=0');
    expect(await (await handleStop(link, now, site(20, 0))).text()).toBe('OK. 3 of 5 games so far.');
    expect(await (await handleStop(link, now, site(25 * 60, 12 * 60))).text()).toBe("OK. 3 of 5 games so far. Chess.com's list of your games is 12 min old, so a newer one may be missing.");
  });

  it('reads your rule from your account and answers STOP or OK', async () => {
    const rule = { chesscom: 'MyName', games: 5, losses: 2, drop: 0, onTime: true };
    const f = fetcher({ 'api.chess.com/pub/player/myname/games/2026/11': ccArchive });
    const res = await handleStop(new URL('https://x/api/stop?acct=me/k1'), now, f, undefined, async (ref) => (ref === 'me/k1' ? rule : undefined));
    expect(await res.text()).toBe("STOP. You've lost 2 in a row and you just lost on time. That's where you said you'd stop. It stays stop for another 1 h 52 min.");
    // Your limit raised to 3 losses in a row (and no loss-on-time rule): still fine.
    expect(await (await handleStop(new URL('https://x/api/stop?acct=me/k1'), now, f, undefined, async () => ({ ...rule, losses: 3, onTime: false }))).text()).toBe('OK. 3 of 5 games so far.');
    // A link from when sync went through a GitHub gist: copy the new one (and nothing stops you meanwhile).
    const old = await handleStop(new URL('https://x/api/stop?rule=me/0123456789abcdef0123'), now, f);
    expect(await old.text()).toMatch(/^OK\. This link read your stop rule from a GitHub gist/);
  });
  it('the rule can be in the link instead; Lichess counts too; a site that is down does not block you', async () => {
    const li = [
      { createdAt: now - 20 * min, lastMoveAt: now - 15 * min, status: 'mate', speed: 'blitz', winner: 'black', players: { white: { user: { id: 'me' }, rating: 2000, ratingDiff: -6 }, black: { user: { id: 'x' } } } },
      { createdAt: now - 10 * min, lastMoveAt: now - 5 * min, status: 'resign', speed: 'blitz', winner: 'white', players: { white: { user: { id: 'x' } }, black: { user: { id: 'me' }, rating: 1994, ratingDiff: -6 } } },
    ]
      .map((x) => JSON.stringify(x))
      .join('\n');
    const f = fetcher({ 'lichess.org/api/games/user/me': li });
    expect(await (await handleStop(new URL('https://x/api/stop?li=Me&games=5&losses=2'), now, f)).text()).toMatch(/^STOP\. You've lost 2 in a row\./);
    const down = async (url: string) => (url.includes('chess.com') ? new Response('', { status: 503 }) : new Response(li));
    expect(await (await handleStop(new URL('https://x/api/stop?cc=MyName&li=me&games=5&losses=3'), now, down)).text()).toBe("OK. 2 of 5 games so far. (Couldn't reach Chess.com.)");
    // A browser gets a page; the Shortcut (not a browser) plain text.
    const safari = new Headers({ accept: 'text/html,application/xhtml+xml', 'user-agent': 'Mozilla/5.0 (iPhone) Safari' });
    const shortcut = new Headers({ accept: '*/*', 'user-agent': 'Shortcuts/2610 CFNetwork Darwin' });
    const pageRes = await handleStop(new URL('https://x/api/stop?li=Me&games=5&losses=2'), now, f, safari);
    expect([pageRes.headers.get('content-type'), (await pageRes.text()).includes('Time to stop')]).toEqual(['text/html; charset=utf-8', true]);
    expect((await handleStop(new URL('https://x/api/stop?li=Me&games=5&losses=2'), now, f, shortcut)).headers.get('content-type')).toMatch(/^text\/plain/);
  });
});
