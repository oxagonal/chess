/**
 * The stop watcher: a Durable Object per phone that has turned on "Tell me while I play" (Plan tab).
 * It checks your latest games against your stop rule — the same check as the phone link, /api/stop —
 * every minute while you're playing (every 10 seconds once one more loss would hit it, with a heads-up
 * then; every few minutes when you're not playing), and sends a notification the moment the rule says
 * stop, then again after each game you play past it. The phone check only runs
 * when you open the Chess.com app; this catches the games you play without leaving it.
 */
import { COOL_OFF, pointsLost, reasonsSentence, sinceText, stopCheck, type SessionGame, type StopCheck, type StopRule, type StopRuleDoc } from '../lib/stopRule';
import { makeVapid, sendPush, type PushSub, type Vapid } from './push';
import { loadDoc, runCheck, type AccountRule, type Fetcher } from './stop';
import { accountStopRule } from './account';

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
 * How often it looks: one game from your stop (or past it) — the moment the danger is pressing "New
 * game" straight after a loss —, while you're playing (a game in the last 90 minutes), and otherwise.
 */
export const FAST_MS = 10_000;
export const BUSY_MS = 60_000;
export const IDLE_MS = 3 * 60_000;
/** Your rule is read again (from your account or its gist) this often. */
const DOC_MS = 10 * 60_000;
/** How many of Chess.com's delays (a game's end to the watcher first seeing it) are kept. */
const LAGS = 12;

/** What the app is told about the watcher. */
export interface WatchInfo {
  watching: boolean;
  /** The last look: when, the session's games, the rule's reasons, sites that couldn't be reached. */
  last: { at: number; games: number; reasons: string[]; failed?: string[] } | null;
  /** The phone's subscription was refused by its push service (expired, or notifications turned off): when. */
  gone?: number;
  /** How late your games show up, typically (ms from a game's end to the watcher seeing it). */
  lagMs?: number;
}

/** The middle one. */
const median = (xs: readonly number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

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
    if (!past || (s.at === prev.session && past <= prev.told) || now - (prev.lastAt ?? 0) < REMIND_MS) return {};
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
  const loss: SessionGame = { at: now, score: 0, lostOnTime: false, rating: last.rating !== undefined ? last.rating - 8 : undefined, speed: last.speed };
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
        const body = (await req.json().catch(() => undefined)) as { subscription?: PushSub; query?: string; origin?: string } | undefined;
        const endpoint = body?.subscription?.endpoint;
        if (!endpoint || !/^https:\/\//.test(endpoint) || typeof body?.query !== 'string') return json({ error: 'bad request' }, 400);
        if (!(await this.s.get<Vapid>('vapid'))) return json({ error: 'no key yet' }, 409);
        await this.s.put('sub', { endpoint });
        await this.s.delete('gone');
        await this.s.put('query', body.query);
        await this.s.put('subject', /^https:\/\//.test(body.origin ?? '') ? body.origin : 'https://chess.oxagon.workers.dev');
        await this.s.delete('doc');
        await this.s.setAlarm(now + 1000);
        return json({ ok: true });
      }
      case 'stop':
        await this.s.deleteAlarm();
        await this.s.deleteAll();
        return json({ ok: true });
      case 'test': {
        const status = await this.push({ title: 'Notifications work', body: "Tabiya will tell you here when your stop rule says it's time to stop." }, now);
        if (gone(status)) await this.lost(now);
        return json({ status });
      }
      case 'message':
        return json((await this.s.get<Message>('message')) ?? {});
      case 'status': {
        const lags = (await this.s.get<number[]>('lags')) ?? [];
        const info: WatchInfo = {
          watching: !!(await this.s.get('sub')),
          last: (await this.s.get<WatchInfo['last']>('last')) ?? null,
          gone: await this.s.get<number>('gone'),
          lagMs: lags.length ? median(lags) : undefined,
        };
        return json(info);
      }
      default:
        return json({ error: 'not found' }, 404);
    }
  }

  /** Look at your games; tell you if it's time; look again in a minute (or a few). */
  async alarm(): Promise<void> {
    const query = await this.s.get<string>('query');
    if (!(await this.s.get('sub')) || query === undefined) return;
    const now = Date.now();
    // The next look first: a look that fails or is cut short (a site that hangs, Cloudflare's CPU
    // limit) must never end the watching — Cloudflare gives up on a failing alarm after a few retries.
    await this.s.setAlarm(now + BUSY_MS);
    let wait = IDLE_MS;
    try {
      const doc = await this.doc(query, now);
      const run = doc && (await runCheck(doc, now, this.fetcher));
      if (run) {
        const playing = run.check.session.length > 0;
        const near = oneFromStop(run.check, run.rule, now);
        wait = playing && (near || run.check.reasons.length) ? FAST_MS : playing ? BUSY_MS : IDLE_MS;
        const prev = await this.s.get<NonNullable<WatchInfo['last']>>('last');
        await this.s.put('last', { at: now, games: run.check.session.length, reasons: run.check.reasons, failed: run.failed });
        // How late Chess.com (or Lichess) lists a game: its end to the first look that sees it — counted
        // only when the look before was recent, so the wait between looks doesn't swamp it.
        const newest = run.check.session[0]?.at;
        if (newest !== undefined && newest > ((await this.s.get<number>('newest')) ?? 0)) {
          await this.s.put('newest', newest);
          if (prev && now - prev.at <= BUSY_MS + 15_000) {
            const lags = (await this.s.get<number[]>('lags')) ?? [];
            await this.s.put('lags', [...lags, Math.max(0, now - newest - (now - prev.at) / 2)].slice(-LAGS));
          }
        }
        // One heads-up a session, as you get one game from your stop.
        const session = playing ? run.check.session[run.check.session.length - 1].at : undefined;
        if (near && session !== undefined && (await this.s.get<number>('warned')) !== session) {
          const status = await this.push({ title: 'One more and you stop', body: near }, now);
          if (gone(status)) return this.lost(now);
          if (status >= 200 && status < 300) await this.s.put('warned', session);
        }
        const d = decide(run.check, await this.s.get<Told>('told'), now);
        if (d.message) {
          const status = await this.push(d.message, now);
          if (gone(status)) return this.lost(now);
          if (status >= 200 && status < 300) await this.s.put('told', d.next);
        }
      }
    } catch {
      /* a passing failure: look again next time */
    }
    await this.s.setAlarm(now + wait);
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

  /** Your rule and accounts (read again every few minutes). */
  private async doc(query: string, now: number): Promise<StopRuleDoc | undefined> {
    const cached = await this.s.get<{ at: number; doc: StopRuleDoc }>('doc');
    if (cached && now - cached.at < DOC_MS) return cached.doc;
    const loaded = await loadDoc(new URLSearchParams(query), now, this.fetcher, this.accountRule);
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
