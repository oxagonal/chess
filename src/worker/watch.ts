/**
 * The stop watcher: a Durable Object per phone that has turned on "Notify me when to stop" (Plan tab).
 * It checks your latest games against your stop rule — the same check as the phone link, /api/stop —
 * and sends a notification when the rule says stop, with a heads-up when one more loss would, and the
 * running total if you play on. Lichess is asked every minute while you're playing (every 10 seconds
 * once one more loss would hit your rule, every few minutes when you're not playing). Chess.com's
 * answers are 30-minute copies, so its three are read in turn, one every 10 minutes
 * (chesscomCopies.ts). The phone check only runs when you open the Chess.com app; this catches the
 * games you play without leaving it.
 */
import { COOL_OFF, SESSION_GAP, fmtSpan, pointsLost, reasonsSentence, sinceText, stopCheck, type SessionGame, type StopCheck, type StopRule, type StopRuleDoc } from '../lib/stopRule';
import { isPushEndpoint, makeVapid, sendPush, type PushSub, type Vapid } from './push';
import { SPREAD_MS, knownGames, lookAtChesscom, nextLook, seenAt, type ChesscomKnown } from './chesscomCopies';
import { lichessPlaying, loadDoc, runCheck, type AccountRule, type Fetcher } from './stop';
import { accountStopRule } from './account';
import { isLockKey, sendLock } from './lock';

/** What a Durable Object gets (the parts used here). */
export interface WatchStorage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean>;
  deleteAll(): Promise<void>;
  setAlarm(at: number): Promise<void>;
  deleteAlarm(): Promise<void>;
}
export interface WatchState {
  storage: WatchStorage;
}

/**
 * How often it asks Lichess: one game from your stop (or past it) — the moment the danger is pressing
 * "New game" straight after a loss —, while you're playing (a game in the last 90 minutes), and
 * otherwise. (IDLE_MS is also the longest it goes without a look, so the app can tell it's still going.)
 */
export const FAST_MS = 10_000;
export const BUSY_MS = 60_000;
export const IDLE_MS = 3 * 60_000;
/** While the lock waits for your Lichess game to end, Lichess is asked whether it has this often (as often as it says is fine). */
export const GAME_MS = 5_000;
/** The longest a game lasts where its time control isn't known. */
const LONGEST: Record<string, number> = { bullet: 3 * 60_000, blitz: 10 * 60_000, rapid: 20 * 60_000 };
/** The lock waits no longer than this for a game nobody can see. */
export const MAX_GAME_WAIT = 30 * 60_000;
/** Your rule is read again (from your account) this often. */
const DOC_MS = 10 * 60_000;
/**
 * A watcher the app hasn't handed its subscription again for this long ends (the app does at least every
 * 6 hours while it's opened: services/stopWatch): a phone that's gone, or Tabiya removed from it, isn't
 * looked after for ever. Opening Tabiya again starts it again by itself.
 */
export const WATCH_TTL_MS = 30 * 86_400_000;
/** A test notification at most this often (each one is a request to the phone's push service). */
export const TEST_EVERY_MS = 60_000;
/** The stop check's query (`acct=<user>/<key>`, or the rule and your names): short. */
export const MAX_QUERY = 500;
/** A request to the watcher: a subscription and a query, a few hundred characters. */
const MAX_BODY = 8_000;

/** What the app is told about the watcher. */
export interface WatchInfo {
  watching: boolean;
  /**
   * The last look: when, the session's games, the rule's reasons, sites that couldn't be reached, and
   * when the newest copy of your Chess.com games it has was made.
   */
  last: { at: number; games: number; reasons: string[]; failed?: string[]; seen?: number } | null;
  /** The phone's subscription was refused by its push service (expired, or notifications turned off): when. */
  gone?: number;
  /** The last lock message didn't go through: when, and what Bark answered (0: nothing). */
  lockFailed?: { at: number; status: number };
  /** It ended because the app hadn't handed it its subscription for WATCH_TTL_MS: when. */
  expired?: number;
}

/** What it last told you about a stop (known by the time of the game the rule said stop after). */
export interface Told {
  session: number;
  stopAt: number;
  /** Games past the stop when it last told you, and when that was. */
  told: number;
  lastAt?: number;
}

/** After "Time to stop", the running total at most this often (while you keep playing): not after every game. */
export const REMIND_MS = 30 * 60_000;

/**
 * A lock message to send, once you're not in the middle of a game: the one you're in when your rule says stop can be finished,
 * one started after that can't. Lichess says whether you're in one, and which. Chess.com doesn't, and its games come up to
 * 10 minutes late, when the next one has usually begun: so there it waits as long as a game can last.
 */
export interface LockDue {
  /** Not before this. */
  from: number;
  /** Your Lichess name, and the game it's waiting for. */
  lichess?: string;
  game?: string;
  /** Lichess or Bark hasn't answered since. */
  failed?: number;
}

/** When a lock may go out at the earliest, by the last game known of: at once, or after a Chess.com game that may be going on. */
export function lockFrom(session: readonly SessionGame[], now: number): number {
  const last = session[0];
  if (last?.site !== 'chesscom') return now;
  const longest = session.find((g) => g.site === 'chesscom' && g.speed === last.speed && g.longest)?.longest ?? LONGEST[last.speed ?? ''] ?? LONGEST.blitz;
  return now + Math.min(longest, MAX_GAME_WAIT);
}

export interface Message {
  title: string;
  body: string;
  at: number;
}

/**
 * Whether to tell you now: once when the rule says stop, then, if you keep playing, the running total
 * since at most every REMIND_MS (after a game: the total has moved) — not after every game. A stop is
 * known by the game it came after (`session`: its time) and lasts COOL_OFF; the rule saying stop again
 * in that time is the same stop, not a new "Time to stop".
 */
export function decide(check: StopCheck, prev: Told | undefined, now: number): { message?: Omit<Message, 'at'>; next?: Told } {
  const s = check.stopped;
  if (!s) return {};
  const past = s.since.length;
  if (prev && Math.abs(s.at - prev.session) < COOL_OFF) {
    // (The same stop can move by a few minutes: known from Chess.com's ratings page first, then from its list.)
    if (!past || (Math.abs(s.at - prev.session) < SPREAD_MS && past <= prev.told) || now - (prev.lastAt ?? 0) < REMIND_MS) return {};
    const tally = sinceText(s);
    return {
      message: {
        title: past === 1 ? 'One game past your stop' : `${past} games past your stop`,
        body: `Since you were going to stop: ${tally}. Close the app: you said you'd stop.`,
      },
      next: { ...prev, session: s.at, told: past, lastAt: now },
    };
  }
  return {
    message: { title: 'Time to stop', body: `${reasonsSentence(s.reasons)} That's where you said you'd stop. It stays stop for the next 2 hours.` },
    next: { session: s.at, stopAt: s.at, told: past, lastAt: now },
  };
}

/**
 * One game from your stop: a loss next (not on time — any game could be that) would hit your rule.
 * In words, for the heads-up (undefined: not that close, or already past it).
 */
export function oneFromStop(check: StopCheck, rule: StopRule, now: number): string | undefined {
  const s = check.session;
  if (!s.length || check.reasons.length) return undefined;
  const last = s[0];
  const loss: SessionGame = { at: now, score: 0, lostOnTime: false, rating: last.rating !== undefined ? last.rating - 8 : undefined, speed: last.speed, site: last.site };
  if (!stopCheck([loss, ...s], rule, now).reasons.length) return undefined;
  let streak = 0;
  while (streak < s.length && s[streak].score === 0) streak++;
  if (rule.games > 0 && s.length + 1 >= rule.games) return `That's ${s.length} of ${rule.games} games: the next one is your last.`;
  if (rule.losses > 0 && streak + 1 >= rule.losses) return `${streak === 1 ? 'A loss' : `${streak} losses in a row`}. One more and your rule says stop. Take a breath before you press New game.`;
  const lost = pointsLost(s);
  return `${lost ? `Down ${lost} points. ` : ''}One more loss and your rule says stop. Take a breath before you press New game.`;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const gone = (status: number) => status === 404 || status === 410;

export class StopWatch {
  private readonly state: WatchState;
  private readonly fetcher: Fetcher;
  /** Your rule from your account (a link with `acct=`). */
  private readonly accountRule?: AccountRule;
  constructor(state: WatchState, env?: { ACCOUNT?: Parameters<typeof accountStopRule>[0] }, fetcher?: Fetcher) {
    this.state = state;
    this.fetcher = fetcher ?? ((u, i) => fetch(u, i));
    const ns = env?.ACCOUNT;
    if (ns) this.accountRule = (ref) => accountStopRule(ns, ref);
  }

  private get s() {
    return this.state.storage;
  }

  async fetch(req: Request): Promise<Response> {
    const action = new URL(req.url).pathname.split('/').pop();
    const now = Date.now();
    switch (action) {
      case 'key': {
        let v = await this.s.get<Vapid>('vapid');
        if (!v) {
          v = await makeVapid();
          await this.s.put('vapid', v);
        }
        return json({ publicKey: v.publicKey });
      }
      case 'watch': {
        const body = (await req.json().catch(() => undefined)) as { subscription?: PushSub; query?: string; origin?: string; lock?: string } | undefined;
        const endpoint = body?.subscription?.endpoint;
        // Only a browser's push service: anything else would have the watcher posting wherever it's told.
        if (!isPushEndpoint(endpoint) || typeof body?.query !== 'string' || body.query.length > MAX_QUERY) return json({ error: 'bad request' }, 400);
        if (!(await this.s.get<Vapid>('vapid'))) return json({ error: 'no key yet' }, 409);
        await this.s.put('sub', { endpoint });
        await this.s.delete('gone');
        await this.s.delete('expired');
        await this.s.put('renewed', now);
        // The rule is read again now; the last one read stands in if that fails (unless it's another rule's link).
        const doc = await this.s.get<{ at: number; doc: StopRuleDoc }>('doc');
        if (doc && (await this.s.get<string>('query')) === body.query) await this.s.put('doc', { ...doc, at: 0 });
        else await this.s.delete('doc');
        await this.s.put('query', body.query);
        // The phone's key for the lock message ('' takes it out; not said, as when the service worker renews: it stays).
        if (isLockKey(body.lock)) await this.s.put('lock', body.lock);
        else if (body.lock === '') for (const k of ['lock', 'lockDue', 'lockFailed']) await this.s.delete(k);
        await this.s.put('subject', /^https:\/\/[a-z0-9.-]{1,200}(:\d{1,5})?$/.test(body.origin ?? '') ? body.origin : 'https://chess.oxagon.workers.dev');
        await this.s.setAlarm(now + 1000);
        return json({ ok: true });
      }
      case 'stop':
        await this.s.deleteAlarm();
        await this.s.deleteAll();
        return json({ ok: true });
      case 'test': {
        const tested = (await this.s.get<number>('tested')) ?? 0;
        if (now - tested < TEST_EVERY_MS) return json({ error: 'too soon', retryAfter: Math.ceil((tested + TEST_EVERY_MS - now) / 1000) }, 429);
        const status = await this.push({ title: 'Notifications work', body: "Tabiya will tell you here when your stop rule says it's time to stop." }, now);
        if (status) await this.s.put('tested', now);
        if (gone(status)) await this.lost(now);
        return json({ status });
      }
      case 'lock': {
        const key = await this.s.get<string>('lock');
        if (!key) return json({ error: 'no key' }, 409);
        const tested = (await this.s.get<number>('lockTested')) ?? 0;
        if (now - tested < TEST_EVERY_MS) return json({ error: 'too soon', retryAfter: Math.ceil((tested + TEST_EVERY_MS - now) / 1000) }, 429);
        const status = await sendLock(key, 'A test from Tabiya.', this.fetcher).catch(() => 0);
        if (status === 200) {
          await this.s.put('lockTested', now);
          await this.s.delete('lockFailed');
        }
        return json({ status });
      }
      case 'message':
        return json((await this.s.get<Message>('message')) ?? {});
      case 'status': {
        const info: WatchInfo = {
          watching: !!(await this.s.get('sub')),
          last: (await this.s.get<WatchInfo['last']>('last')) ?? null,
          gone: await this.s.get<number>('gone'),
          lockFailed: await this.s.get<WatchInfo['lockFailed']>('lockFailed'),
          expired: await this.s.get<number>('expired'),
        };
        return json(info);
      }
      default:
        return json({ error: 'not found' }, 404);
    }
  }

  /** Look at your games; tell you if it's time; look again when there's something new to see. */
  async alarm(): Promise<void> {
    const query = await this.s.get<string>('query');
    const sub = await this.s.get<PushSub>('sub');
    if (!sub || query === undefined) return;
    const now = Date.now();
    // Not a browser's push service (handed over before they were checked): nothing to look after.
    if (!isPushEndpoint(sub.endpoint)) {
      await this.s.deleteAlarm();
      return this.s.deleteAll();
    }
    // Watchers from before renewals were noted count from now.
    const renewed = await this.s.get<number>('renewed');
    if (renewed === undefined) await this.s.put('renewed', now);
    else if (now - renewed > WATCH_TTL_MS) return this.expire(now);
    // The next look first: a look that fails or is cut short (a site that hangs, Cloudflare's CPU
    // limit) must never end the watching — Cloudflare gives up on a failing alarm after a few retries.
    await this.s.setAlarm(now + BUSY_MS);
    // Only here for the lock (waiting for a game to end): the next look at your games is later.
    const lookAt = (await this.s.get<number>('lookAt')) ?? 0;
    if (now < lookAt - 500 && (await this.s.get('lockDue')) !== undefined) {
      const wait = await this.lockPhone(now).catch(() => BUSY_MS);
      return this.s.setAlarm(Math.min(lookAt, now + Math.max(1000, wait)));
    }
    let wait = IDLE_MS;
    let lockWait = Infinity;
    try {
      const doc = await this.doc(query, now);
      if (!doc) await this.s.put('last', { at: now, games: 0, reasons: [], failed: ['your stop rule'] });
      let known: ChesscomKnown | undefined;
      let sure = true;
      const run =
        doc &&
        (await runCheck(doc, now, this.fetcher, async (user) => {
          const was = await this.s.get<ChesscomKnown>('chesscom');
          known = await lookAtChesscom(was, user, now, this.fetcher);
          if (known !== was) await this.s.put('chesscom', known);
          const got = knownGames(known, now);
          sure = got.sure;
          return { games: got.games, taken: seenAt(known) };
        }));
      if (run) {
        const playing = run.check.session.length > 0;
        // (Not from games whose order isn't known: "2 losses in a row" could be wrong.)
        const near = sure ? oneFromStop(run.check, run.rule, now) : undefined;
        if (doc.lichess?.trim()) wait = playing && (near || run.check.reasons.length) ? FAST_MS : playing ? BUSY_MS : IDLE_MS;
        if (known) wait = Math.min(wait, Math.max(1000, nextLook(known) - now));
        const failed = known?.again ? [...run.failed, 'Chess.com'] : run.failed;
        await this.s.put('last', { at: now, games: run.check.session.length, reasons: run.check.reasons, failed, seen: run.seen });
        // One heads-up a session, as you get one game from your stop. (The same one when its first game's time is a little
        // off: Chess.com's list says it more exactly than the ratings page, read first.)
        const session = playing ? run.check.session[run.check.session.length - 1].at : undefined;
        if (near && session !== undefined && Math.abs(session - ((await this.s.get<number>('warned')) ?? 0)) >= SESSION_GAP) {
          const status = await this.push({ title: 'One more and you stop', body: near }, now);
          if (gone(status)) return this.lost(now);
          if (status >= 200 && status < 300) await this.s.put('warned', session);
        }
        const d = decide(run.check, await this.s.get<Told>('told'), now);
        // The lock first: it doesn't hang on this phone's own notifications. (Playing on past a stop sends it again: the
        // first one may have been missed.)
        if (d.next && (await this.s.get<string>('lock'))) {
          const which = `${d.next.session}/${d.next.told}`;
          if ((await this.s.get<string>('locked')) !== which) {
            await this.s.put('locked', which);
            // (One that's still waiting stays as it is, or playing on would put it off for good.)
            if ((await this.s.get('lockDue')) === undefined) await this.s.put('lockDue', { from: lockFrom(run.check.session, now), lichess: doc.lichess?.trim() || undefined } satisfies LockDue);
          }
        }
        lockWait = await this.lockPhone(now);
        if (d.message) {
          const due = lockWait < Infinity ? await this.s.get<LockDue>('lockDue') : undefined;
          const lock = !due ? '' : due.game ? " Finish the game you're in: it locks after that." : due.from > now ? ` Finish the game you're in: it locks in ${fmtSpan(due.from - now)}.` : '';
          const status = await this.push({ ...d.message, body: d.message.body + lock }, now);
          if (gone(status)) return this.lost(now);
          if (status >= 200 && status < 300) await this.s.put('told', d.next);
        }
      }
    } catch {
      /* a passing failure: look again next time */
    }
    if (lockWait < wait) await this.s.put('lookAt', now + wait);
    await this.s.setAlarm(now + Math.min(wait, Math.max(1000, lockWait)));
  }

  /**
   * Send the lock message that's due, if any and if you're not in a game (LockDue). How long until it's tried again
   * (Infinity: nothing's due any more): it didn't go through (tried for half an hour), or a game is going on.
   */
  private async lockPhone(now: number): Promise<number> {
    const kept = await this.s.get<LockDue | number>('lockDue');
    const key = await this.s.get<string>('lock');
    if (kept === undefined || !key) return Infinity;
    // (A number: from before it waited for games.)
    const due: LockDue = typeof kept === 'number' ? { from: kept } : kept;
    if (now < due.from) return due.from - now;
    const given = due.failed !== undefined && now - due.failed > REMIND_MS;
    if (due.lichess) {
      try {
        const game = await lichessPlaying(due.lichess, this.fetcher);
        if (game && (due.game ?? game) === game) {
          if (!due.game || due.failed !== undefined) await this.s.put('lockDue', { ...due, game, failed: undefined });
          return GAME_MS;
        }
      } catch {
        if (!given) {
          if (due.failed === undefined) await this.s.put('lockDue', { ...due, failed: now });
          return BUSY_MS;
        }
      }
    }
    const status = await sendLock(key, 'Your stop rule says so.', this.fetcher).catch(() => 0);
    const sent = status === 200;
    if (sent) await this.s.delete('lockFailed');
    else await this.s.put('lockFailed', { at: now, status });
    if (sent || given) {
      await this.s.delete('lockDue');
      return Infinity;
    }
    if (due.failed === undefined) await this.s.put('lockDue', { ...due, failed: now });
    return BUSY_MS;
  }

  /**
   * The phone's push service refused the subscription (it expired, or notifications were turned off):
   * stop looking, but keep a note of it, so the app can say so and set it up again.
   */
  private async lost(now: number): Promise<void> {
    await this.s.deleteAlarm();
    await this.s.delete('sub');
    await this.s.put('gone', now);
  }

  /**
   * The app hasn't handed over its subscription for WATCH_TTL_MS: stop, and keep only the key (a
   * subscription made with it still works, so opening Tabiya again starts it without asking the phone
   * for a new one) and when it ended.
   */
  private async expire(now: number): Promise<void> {
    const vapid = await this.s.get<Vapid>('vapid');
    await this.s.deleteAlarm();
    await this.s.deleteAll();
    if (vapid) await this.s.put('vapid', vapid);
    await this.s.put('expired', now);
  }

  /** Your rule and accounts (read again every few minutes). */
  private async doc(query: string, now: number): Promise<StopRuleDoc | undefined> {
    const cached = await this.s.get<{ at: number; doc: StopRuleDoc }>('doc');
    if (cached && now - cached.at < DOC_MS) return cached.doc;
    const loaded = await loadDoc(new URLSearchParams(query), this.accountRule);
    if ('error' in loaded) return cached?.doc;
    await this.s.put('doc', { at: now, doc: loaded.doc });
    return loaded.doc;
  }

  private async push(m: Omit<Message, 'at'>, now: number): Promise<number> {
    const sub = await this.s.get<PushSub>('sub');
    const vapid = await this.s.get<Vapid>('vapid');
    if (!sub || !vapid) return 0;
    await this.s.put('message', { ...m, at: now });
    return sendPush(sub, vapid, { now, subject: (await this.s.get<string>('subject')) ?? 'https://chess.oxagon.workers.dev', fetcher: this.fetcher as typeof fetch });
  }
}

/** The parts of a Durable Object namespace used here. */
export interface WatchNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}

export const PUSH_PATH = /^\/api\/push\/(key|watch|stop|test|lock|message|status)$/;
/** What the app (and its service worker) send each with: changes are POSTs, reads GETs. */
const METHODS: Record<string, string> = { key: 'POST', watch: 'POST', stop: 'POST', test: 'POST', lock: 'POST', message: 'GET', status: 'GET' };

/** /api/push/<action>?id=… in the Worker: checks the request and hands it to that phone's watcher. */
export async function handlePush(request: Request, action: string, ns: WatchNamespace): Promise<Response> {
  if (request.method !== METHODS[action]) return new Response(`${METHODS[action]} only`, { status: 405, headers: { allow: METHODS[action] } });
  // A watcher's id: random, made by the phone (it's the only key to it).
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!/^[A-Za-z0-9-]{20,64}$/.test(id)) return new Response('bad id', { status: 400 });
  let body: string | undefined;
  if (request.method === 'POST') {
    if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return new Response('too big', { status: 413 });
    body = await request.text();
    if (body.length > MAX_BODY) return new Response('too big', { status: 413 });
  }
  const stub = ns.get(ns.idFromName(id));
  return stub.fetch(new Request(`https://watch/${action}`, { method: request.method, headers: request.headers, body }));
}
