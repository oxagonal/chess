/**
 * /api/stop — the phone check that runs when you open the Chess.com app (an iPhone Shortcuts
 * automation): it looks at your latest Chess.com and Lichess games and answers "STOP — …" or "OK — …"
 * by your stop rule. The rule comes from Tabiya (kept with your synced data: `?acct=<lichess user>/<key>`),
 * or from the link itself (`?cc=&li=&games=&losses=&drop=&ontime=`). A link from when sync went through a
 * GitHub gist (`?rule=<github user>/<gist id>`) says to copy the new one.
 * Runs on Cloudflare (worker/index.ts); `fetcher` is swappable for tests.
 */
import { fmtSpan, normalRule, pointsLost, ruleText, sessionText, stopCheck, stopText, stopWords, type SessionGame, type StopCheck, type StopRule, type StopRuleDoc } from '../lib/stopRule';
import { COPY_OLD_MS, copyTaken, readMonthGame, splitMonth, type PgnMonthGame } from '../lib/chesscomPgn';

export const UA = 'Tabiya stop check (+https://chess.oxagon.workers.dev)';
/** How far back to look: a session ends after STILL_PLAYING without a game, and sessions run long. */
export const LOOK_BACK = 12 * 3600_000;
/** A copy of your Chess.com games older than this: the phone check says so. */
const OLD_MS = 5 * 60_000;
const DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

function text(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*' },
  });
}

/**
 * A browser (the Test link, or the link opened in Safari) gets a page; the Shortcut gets plain text.
 * `view=page` / `view=text` pick one outright.
 */
export function wantsPage(url: URL, headers?: Headers): boolean {
  const view = url.searchParams.get('view');
  if (view) return view === 'page';
  return !!headers && /text\/html/.test(headers.get('accept') ?? '') && /^Mozilla\//.test(headers.get('user-agent') ?? '');
}

/** Your stop rule kept with your synced data, by the link's `acct=<username>/<key>` (undefined: none). */
export type AccountRule = (ref: string) => Promise<unknown>;

/** Your stop rule and accounts, from the link's query: your account, or the link itself. */
export async function loadDoc(q: URLSearchParams, accountRule?: AccountRule): Promise<{ doc: StopRuleDoc } | { error: string; status?: number }> {
  const acct = q.get('acct');
  if (acct) {
    try {
      const doc = accountRule && ((await accountRule(acct)) as StopRuleDoc | undefined);
      return doc ? { doc } : { error: "OK. Couldn't find your stop rule. Copy the link again from Tabiya's Plan tab.", status: 404 };
    } catch {
      return { error: "OK. Couldn't load your stop rule just now." };
    }
  }
  if (q.has('rule')) return { error: "OK. This link read your stop rule from a GitHub gist, which Tabiya doesn't use any more. Copy the new link from Tabiya's Plan tab.", status: 410 };
  const n = (k: string) => (q.has(k) ? Number(q.get(k)) : undefined);
  return { doc: { chesscom: q.get('cc') ?? undefined, lichess: q.get('li') ?? undefined, games: n('games'), losses: n('losses'), drop: n('drop'), onTime: q.has('ontime') ? q.get('ontime') !== '0' : undefined } };
}

export interface CheckRun {
  check: StopCheck;
  rule: StopRule;
  /** Sites that couldn't be reached. */
  failed: string[];
  /** When the newest copy of your Chess.com games was made. */
  seen?: number;
}

/** A player's latest games, and when the newest copy they were read from was made. */
export interface LatestGames {
  games: SessionGame[];
  taken?: number;
}

/**
 * Your latest games against your rule (undefined: no username to check). The watcher keeps track of your Chess.com games
 * itself (chesscomCopies.ts) and hands them in; the phone check reads them here.
 */
export async function runCheck(
  doc: StopRuleDoc,
  now: number,
  fetcher: Fetcher = fetch,
  chesscom: (user: string) => Promise<LatestGames> = (user) => chesscomGames(user, now, fetcher),
): Promise<CheckRun | undefined> {
  const rule = normalRule(doc);
  const sources: [string, Promise<LatestGames>][] = [];
  if (doc.chesscom?.trim()) sources.push(['Chess.com', chesscom(doc.chesscom.trim())]);
  if (doc.lichess?.trim()) sources.push(['Lichess', lichessGames(doc.lichess.trim(), now, fetcher).then((games) => ({ games }))]);
  if (!sources.length) return undefined;
  const games: SessionGame[] = [];
  const failed: string[] = [];
  let seen: number | undefined;
  for (const [name, p] of sources) {
    try {
      const got = await p;
      games.push(...got.games);
      seen ??= got.taken;
    } catch {
      failed.push(name);
    }
  }
  return { check: stopCheck(games, rule, now), rule, failed, seen };
}

export async function handleStop(url: URL, now = Date.now(), fetcher: Fetcher = fetch, headers?: Headers, accountRule?: AccountRule): Promise<Response> {
  const q = url.searchParams;
  const page = wantsPage(url, headers);
  const loaded = await loadDoc(q, accountRule);
  if ('error' in loaded) return text(loaded.error, loaded.status);
  const run = await runCheck(loaded.doc, now, fetcher);
  if (!run) return text("OK. There's no Chess.com or Lichess username to check. Add yours in Tabiya's Settings.");
  const { check, rule, failed, seen } = run;
  // Chess.com's copy of your games can be a while old: said, or a game missing from the count looks like a mistake.
  const old = seen !== undefined && now - seen > OLD_MS ? `Chess.com's list of your games is ${fmtSpan(now - seen)} old, so a newer one may be missing.` : '';
  if (q.get('format') === 'json') {
    return new Response(JSON.stringify({ stop: check.reasons.length > 0, reasons: check.reasons, games: check.session.length, rule, failed }), {
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*' },
    });
  }
  if (page) return new Response(stopPage(check, rule, failed, now, old), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  // In the middle of a game (Lichess says so; Chess.com doesn't): that one can be finished.
  if (check.reasons.length && loaded.doc.lichess?.trim() && (await lichessPlaying(loaded.doc.lichess, fetcher).catch(() => undefined))) return text(`OK. Finish the game you're in, then stop. ${stopWords(check, now)}`);
  return text(stopText(check, rule, now) + (failed.length ? ` (Couldn't reach ${failed.join(' or ')}.)` : '') + (old && ` ${old}`));
}

const esc = (x: string) => x.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The answer as a page: stop or not, why, this session's games and your rule. */
/** The app's colors (styles.css's tokens, from scripts/gen-tokens.mjs; a test checks they still match). */
export const STOP_COLORS = { bg: '#090808', panel: '#1c1b19', border: 'rgba(255, 255, 255, 0.13)', text: '#edeae6', muted: '#a49f98', good: '#74b95b', bad: '#ea6761' };

export function stopPage(c: StopCheck, rule: StopRule, failed: string[] = [], now = Date.now(), old = ''): string {
  const k = STOP_COLORS;
  const stop = c.reasons.length > 0;
  // Oldest first, like a scoresheet: a dot per game.
  const dots = [...c.session]
    .reverse()
    .map((g) => `<span class="dot ${g.score === 1 ? 'w' : g.score === 0 ? 'l' : 'd'}" title="${g.score === 1 ? 'Win' : g.score === 0 ? 'Loss' : 'Draw'}"></span>`)
    .join('');
  const lost = pointsLost(c.session);
  const rating = c.session[0]?.rating;
  const meta = [rating !== undefined && `Rating ${rating}`, lost && `down ${lost} since you started`].filter(Boolean).join(', ');
  const ruleLine = ruleText(rule);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="${k.bg}"><title>${stop ? 'Time to stop' : 'OK to play'} · Tabiya</title>
<style>
:root { color-scheme: dark; --bg: ${k.bg}; --panel: ${k.panel}; --border: ${k.border}; --text: ${k.text}; --muted: ${k.muted}; --good: ${k.good}; --bad: ${k.bad}; --draw: ${k.muted}; }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: max(20px, env(safe-area-inset-top)) 16px max(20px, env(safe-area-inset-bottom));
  background: var(--bg); color: var(--text); font: 16px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, system-ui, sans-serif; }
.card { width: min(400px, 100%); background: var(--panel); border-radius: 12px; padding: 24px 22px 22px; text-align: center; }
h1 { margin: 0 0 12px; font-size: 26px; letter-spacing: -0.02em; color: ${stop ? 'var(--bad)' : 'var(--good)'}; }
.why { margin: 0 0 16px; font-size: 17px; }
.dots { display: flex; justify-content: center; flex-wrap: wrap; gap: 7px; margin: 4px 0 8px; }
.dot { width: 14px; height: 14px; border-radius: 50%; background: var(--draw); }
.dot.w { background: var(--good); } .dot.l { background: var(--bad); }
.meta { color: var(--muted); font-size: 14px; margin: 0; }
.rule { margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--border); color: var(--muted); font-size: 14px; }
a.btn { display: inline-block; margin-top: 16px; padding: 10px 18px; border-radius: 10px; background: var(--border); color: var(--text); font-weight: 600; text-decoration: none; }
</style></head><body><main class="card">
<h1>${stop ? 'Time to stop' : esc(sessionText(c, rule))}</h1>
${stop ? `<p class="why">${esc(stopWords(c, now))}</p>` : ''}
${c.session.length ? `<div class="dots" aria-label="This session's games">${dots}</div>` : ''}
${meta ? `<p class="meta">${esc(meta)}</p>` : ''}
${failed.length ? `<p class="meta">Couldn't reach ${esc(failed.join(' or '))} just now.</p>` : ''}
${old ? `<p class="meta">${esc(old)}</p>` : ''}
<div class="rule">Your rule: ${esc(ruleLine)}</div>
<a class="btn" href="/#/${stop ? 'games' : 'plan'}">${stop ? 'Review a game' : 'Open Tabiya'}</a>
</main></body></html>`;
}

interface ChesscomSide {
  username: string;
  rating?: number;
  result: string;
}
interface ChesscomGame {
  end_time: number;
  time_control?: string;
  rules?: string;
  rated?: boolean;
  time_class?: string;
  white: ChesscomSide;
  black: ChesscomSide;
}

/** How much of the end of a month's archive is read: a few hundred games, far more than LOOK_BACK holds. */
export const TAIL_BYTES = 1_200_000;
const GAME_START = '{"url":"https://www.chess.com/game/';

/**
 * The last `max` bytes of a response, as text. A month's archive runs to megabytes by its end (1,500
 * games, 5 MB); the check only needs its newest games, and reading the whole of it on every look is
 * what could cut a look short (Cloudflare's CPU limit).
 */
export async function tailText(res: Response, max = TAIL_BYTES): Promise<{ text: string; cut: boolean }> {
  if (!res.body) return { text: await res.text(), cut: false };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let cut = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
    while (chunks.length > 1 && size - chunks[0].length >= max) {
      size -= chunks.shift()!.length;
      cut = true;
    }
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  return { text: new TextDecoder().decode(all), cut };
}

/**
 * The newest games of an archive's text (oldest first), back to `since`: each game parsed on its own,
 * from the end, instead of the whole month. Undefined when the text isn't laid out as expected (then
 * parse all of it).
 */
export function newestGames(text: string, since: number): ChesscomGame[] | undefined {
  let end = text.lastIndexOf(']');
  let i = text.lastIndexOf(GAME_START, end);
  if (end < 0 || i < 0) return undefined;
  const out: ChesscomGame[] = [];
  let older = 0;
  try {
    while (i >= 0) {
      const g = JSON.parse(text.slice(i, end).replace(/,\s*$/, '')) as ChesscomGame;
      out.push(g);
      // Games come oldest first; a few in a row from before `since`: done.
      if (g.end_time * 1000 < since && ++older >= 3) break;
      if (g.end_time * 1000 >= since) older = 0;
      end = i;
      i = text.lastIndexOf(GAME_START, i - 1);
    }
  } catch {
    return undefined;
  }
  return out.reverse();
}

/** The first games of a month's PGN download, the newest first, back to `since`: no more of it is read than that. */
export async function newestOfPgn(res: Response, since: number, max = TAIL_BYTES): Promise<PgnMonthGame[]> {
  const reader = res.body?.getReader();
  const decoder = new TextDecoder();
  let text = reader ? '' : await res.text();
  let done = !reader;
  const out: PgnMonthGame[] = [];
  for (let read = 0; ; ) {
    if (!done) {
      const next = await reader!.read();
      done = next.done;
      if (next.value) text += decoder.decode(next.value, { stream: true });
    }
    // (The last game in hand may be cut short; it's read once the next one starts, or at the end.)
    const games = splitMonth(text);
    const whole = done ? games.length : games.length - 1;
    for (; read < whole; read++) {
      const g = readMonthGame(games[read]);
      if (!g) continue;
      if (g.end_time * 1000 < since) {
        await reader?.cancel().catch(() => undefined);
        return out;
      }
      out.push(g);
    }
    if (done || text.length > max) {
      if (!done) await reader?.cancel().catch(() => undefined);
      return out;
    }
  }
}

/** The longest a game at this time control ("180", "180+2") lasts: both clocks run down, over 40 moves. */
export function longestGame(timeControl: string | undefined): number | undefined {
  const m = /^(\d+)(?:\+(\d+))?$/.exec(timeControl ?? '');
  return m ? 2 * (Number(m[1]) + 40 * Number(m[2] ?? 0)) * 1000 : undefined;
}

/**
 * Your latest games from one of Chess.com's two copies of a month, its list or its PGN download (this month's, and last
 * month's just after it turns), and when that copy was made.
 */
export async function readMonths(copy: 'list' | 'pgn', user: string, now: number, fetcher: Fetcher): Promise<{ games: SessionGame[]; taken: number }> {
  const d = new Date(now);
  const months = [[d.getUTCFullYear(), d.getUTCMonth() + 1]];
  if (now - Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) < LOOK_BACK) {
    const p = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));
    months.push([p.getUTCFullYear(), p.getUTCMonth() + 1]);
  }
  const name = user.toLowerCase();
  const out: SessionGame[] = [];
  let taken: number | undefined;
  for (const [y, m] of months) {
    const url = `https://api.chess.com/pub/player/${encodeURIComponent(name)}/games/${y}/${String(m).padStart(2, '0')}${copy === 'pgn' ? '/pgn' : ''}`;
    const res = await fetcher(url, { headers: { 'User-Agent': UA } });
    if (!res.ok && res.status !== 404) throw new Error(`Chess.com ${res.status}`);
    taken ??= copyTaken(res.headers, now);
    if (!res.ok) continue; // (no games in it yet)
    let games: ChesscomGame[] | undefined;
    if (copy === 'pgn') games = await newestOfPgn(res, now - LOOK_BACK);
    else {
      const { text, cut } = await tailText(res);
      games = newestGames(text, now - LOOK_BACK);
      // Not laid out as expected: the whole month, the slow way.
      if (!games) games = ((cut ? await (await fetcher(url, { headers: { 'User-Agent': UA } })).json() : JSON.parse(text)) as { games?: ChesscomGame[] }).games ?? [];
    }
    for (const g of games) {
      const at = g.end_time * 1000;
      if (now - at > LOOK_BACK || (g.rules && g.rules !== 'chess') || g.time_class === 'daily') continue;
      const me = g.white.username.toLowerCase() === name ? g.white : g.black.username.toLowerCase() === name ? g.black : undefined;
      if (!me) continue;
      out.push({
        at,
        score: me.result === 'win' ? 1 : DRAWS.has(me.result) ? 0.5 : 0,
        lostOnTime: me.result === 'timeout',
        rating: me.rating,
        speed: g.time_class,
        site: 'chesscom',
        ...(g.rated === undefined ? {} : { rated: g.rated }),
        ...(longestGame(g.time_control) ? { longest: longestGame(g.time_control) } : {}),
      });
    }
  }
  return { games: out, taken: taken ?? now };
}

/**
 * Your latest Chess.com games, read once. Chess.com hands out a copy of the month's list for 30 minutes, so a game you
 * just finished can be missing from it: an old one is filled in from the month's PGN download, a copy made at another time.
 */
export async function chesscomGames(user: string, now: number, fetcher: Fetcher = fetch): Promise<LatestGames> {
  const list = await readMonths('list', user, now, fetcher);
  if (now - list.taken <= COPY_OLD_MS) return list;
  const other = await readMonths('pgn', user, now, fetcher).catch(() => undefined);
  if (!other) return list;
  const have = new Set(list.games.map((g) => g.at));
  return { games: [...list.games, ...other.games.filter((g) => !have.has(g.at))], taken: Math.max(list.taken, other.taken) };
}

/** The game you're in on Lichess right now (undefined: none). Lichess is fine with being asked this every 5 seconds. */
export async function lichessPlaying(user: string, fetcher: Fetcher = fetch): Promise<string | undefined> {
  const res = await fetcher(`https://lichess.org/api/users/status?ids=${encodeURIComponent(user.trim().toLowerCase())}&withGameIds=true`, { headers: { Accept: 'application/json', 'User-Agent': UA } });
  if (!res.ok) throw new Error(`Lichess ${res.status}`);
  const [who] = (await res.json()) as { playing?: boolean; playingId?: string }[];
  return who?.playing ? (who.playingId ?? 'a game') : undefined;
}

interface LichessGame {
  createdAt: number;
  lastMoveAt?: number;
  status: string;
  speed?: string;
  winner?: 'white' | 'black';
  players: Record<'white' | 'black', { user?: { id: string }; rating?: number; ratingDiff?: number }>;
}

/** Your latest Lichess games. */
export async function lichessGames(user: string, now: number, fetcher: Fetcher = fetch): Promise<SessionGame[]> {
  const id = user.toLowerCase();
  const params = new URLSearchParams({ since: String(now - LOOK_BACK), max: '60', moves: 'false', tags: 'false', clocks: 'false', evals: 'false', opening: 'false' });
  const res = await fetcher(`https://lichess.org/api/games/user/${encodeURIComponent(id)}?${params}`, {
    headers: { Accept: 'application/x-ndjson', 'User-Agent': UA },
  });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`Lichess ${res.status}`);
  const out: SessionGame[] = [];
  for (const line of (await res.text()).split('\n')) {
    if (!line.trim()) continue;
    const g = JSON.parse(line) as LichessGame;
    if (['created', 'started', 'aborted', 'noStart'].includes(g.status) || g.speed === 'correspondence') continue;
    const side = g.players.white.user?.id === id ? 'white' : g.players.black.user?.id === id ? 'black' : undefined;
    if (!side) continue;
    const p = g.players[side];
    out.push({
      at: g.lastMoveAt ?? g.createdAt,
      score: g.winner ? (g.winner === side ? 1 : 0) : 0.5,
      lostOnTime: g.status === 'outoftime' && !!g.winner && g.winner !== side,
      rating: p.rating !== undefined ? p.rating + (p.ratingDiff ?? 0) : undefined,
      speed: g.speed,
      site: 'lichess',
    });
  }
  return out;
}
