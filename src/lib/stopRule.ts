/**
 * Your stop rule for a playing session (Noël Studer: decide before you start how many games you'll
 * play, and stop after a losing streak or a loss on time): checked on your latest games by Tabiya's
 * tilt flag, and by the phone check that runs when you open the Chess.com app (the /api/stop
 * endpoint, worker/index.ts) — the same rule, set in Tabiya. Pure: no browser, no database.
 */

export interface StopRule {
  /** Games in one session (0 = no limit). */
  games: number;
  /** Losses in a row (0 = off). */
  losses: number;
  /** Rating points below where the session started (0 = off). */
  drop: number;
  /** A loss on time in your last two games. */
  onTime: boolean;
}

export const DEFAULT_STOP_RULE: StopRule = { games: 10, losses: 3, drop: 0, onTime: true };

/**
 * What the phone check reads (kept up to date in your account by Tabiya, or in the link itself): your
 * rule and the accounts to look at.
 */
export interface StopRuleDoc extends Partial<StopRule> {
  chesscom?: string;
  lichess?: string;
}

/** Games less than this apart belong to one session. */
export const SESSION_GAP = 45 * 60_000;
/** Still playing: your last game ended this recently (else the next game starts a fresh session). */
export const STILL_PLAYING = 90 * 60_000;

/** A finished game, as the rule sees it. */
export interface SessionGame {
  /** When it was played (ms). */
  at: number;
  /** Your score: 1, ½ or 0. */
  score: number;
  /** You lost on time. */
  lostOnTime: boolean;
  /** Your rating with it (as the site reports it), its speed and its site (each site has a rating per speed). */
  rating?: number;
  speed?: string;
  site?: 'chesscom' | 'lichess' | 'otb';
  /** Rated or not, where the site says. */
  rated?: boolean;
  /** The longest a game at its time control lasts (ms), where the site says it. */
  longest?: number;
}

/** Their ratings can be compared: the same speed on the same site (a Lichess blitz rating isn't a Chess.com one). */
export const samePool = (a: SessionGame, b: SessionGame): boolean => a.speed === b.speed && a.site === b.site;

export interface StopCheck {
  /** Time to stop: the reasons, in words (empty: carry on). */
  reasons: string[];
  /** This session's games, newest first (empty: not playing right now). */
  session: SessionGame[];
  /**
   * Your rule said stop in the last COOL_OFF: after which game (its time), why, the games played
   * since (newest first), and until when it keeps saying stop.
   */
  stopped?: { at: number; game: SessionGame; reasons: string[]; since: SessionGame[]; until: number };
}

/**
 * Once your rule says stop, it keeps saying so for this long: a win doesn't undo it (a losing streak
 * ends with a win, and that let one win after the stop open the way to 69 more games), and nor does a
 * break that starts a new session.
 */
export const COOL_OFF = 2 * 3_600_000;

/** The rule as saved (missing or bad fields: the defaults). */
export function normalRule(r: Partial<StopRule> | undefined): StopRule {
  const n = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : d);
  return {
    games: n(r?.games, DEFAULT_STOP_RULE.games),
    losses: n(r?.losses, DEFAULT_STOP_RULE.losses),
    drop: n(r?.drop, DEFAULT_STOP_RULE.drop),
    onTime: typeof r?.onTime === 'boolean' ? r.onTime : DEFAULT_STOP_RULE.onTime,
  };
}

/** Indexes (newest first) of the session you're playing: games less than SESSION_GAP apart, the last one recent. */
export function sessionIndexes(games: readonly { at: number }[], now: number): number[] {
  const order = games.map((g, i) => [g.at, i] as const).sort((a, b) => b[0] - a[0]);
  if (!order.length || now - order[0][0] > STILL_PLAYING) return [];
  const out = [order[0][1]];
  for (let k = 1; k < order.length && order[k - 1][0] - order[k][0] < SESSION_GAP; k++) out.push(order[k][1]);
  return out;
}

/**
 * Whether to stop now, by your rule, from your latest games (any order): what it says of the session
 * you're playing, and whether it said stop in the last COOL_OFF (then it still does).
 */
export function stopCheck(games: readonly SessionGame[], rule: StopRule, now: number): StopCheck {
  const session = sessionIndexes(games, now).map((i) => games[i]);
  const reasons = session.length ? ruleSays(session, rule) : [];
  const stop = lastStop(games, rule, now);
  if (!stop) return { reasons, session };
  const stopped = { ...stop, until: stop.at + COOL_OFF };
  return { reasons: reasons.length ? reasons : [`your rule said stop ${fmtSpan(now - stop.at)} ago (${list(stop.reasons)})`], session, stopped };
}

/** The last time your rule said stop, within COOL_OFF of now: each recent session played back game by game. */
function lastStop(games: readonly SessionGame[], rule: StopRule, now: number): { at: number; game: SessionGame; reasons: string[]; since: SessionGame[] } | undefined {
  const sorted = [...games].sort((a, b) => a.at - b.at);
  const sessions: SessionGame[][] = [];
  for (const g of sorted) {
    const last = sessions[sessions.length - 1];
    if (last && g.at - last[last.length - 1].at < SESSION_GAP) last.push(g);
    else sessions.push([g]);
  }
  for (let k = sessions.length - 1; k >= 0; k--) {
    const group = sessions[k];
    if (now - group[group.length - 1].at >= COOL_OFF) break;
    for (let i = 0; i < group.length; i++) {
      if (now - group[i].at >= COOL_OFF) continue;
      const said = ruleSays(group.slice(0, i + 1).reverse(), rule);
      if (said.length) return { at: group[i].at, game: group[i], reasons: said, since: sorted.filter((g) => g.at > group[i].at).reverse() };
    }
  }
  return undefined;
}

/** "25 min", "1 h 35 min". */
export function fmtSpan(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

/** Since the stop: "won 4, lost 8 and 40 points down" (points at the speed and on the site you were playing). */
export function sinceText(stopped: NonNullable<StopCheck['stopped']>): string {
  const { since, game: at } = stopped;
  const w = since.filter((g) => g.score === 1).length;
  const l = since.filter((g) => g.score === 0).length;
  const d = since.length - w - l;
  const parts = [`won ${w}`, `lost ${l}`, d ? `drew ${d}` : ''].filter(Boolean);
  const latest = since.find((g) => samePool(g, at) && g.rating !== undefined);
  const delta = at.rating !== undefined && latest ? latest.rating! - at.rating : undefined;
  if (delta) parts.push(delta < 0 ? `${-delta} points down` : `${delta} points up`);
  return list(parts);
}

/** What your rule says about a session (newest first), as of its last game. */
function ruleSays(session: readonly SessionGame[], rule: StopRule): string[] {
  const reasons: string[] = [];
  let streak = 0;
  while (streak < session.length && session[streak].score === 0) streak++;
  if (rule.losses > 0 && streak >= rule.losses) reasons.push(`you've lost ${streak} in a row`);
  if (rule.onTime) {
    const flagged = session.slice(0, 2).findIndex((g) => g.lostOnTime);
    if (flagged >= 0) reasons.push(flagged === 0 ? 'you just lost on time' : 'you lost on time the game before');
  }
  if (rule.drop > 0) {
    const lost = pointsLost(session);
    if (lost !== undefined && lost >= rule.drop) reasons.push(`you're down ${lost} points`);
  }
  if (rule.games > 0 && session.length >= rule.games) reasons.push(`that's ${session.length} games`);
  return reasons;
}

/** Rating points lost since the session began, at the speed and on the site you're playing now (undefined: unknown). */
export function pointsLost(session: readonly SessionGame[]): number | undefined {
  const same = session.filter((g) => samePool(g, session[0]) && g.rating !== undefined);
  if (same.length < 2) return undefined;
  return Math.max(0, same[same.length - 1].rating! - same[0].rating!);
}

/** "a, b and c" */
function list(xs: readonly string[], last = 'and'): string {
  return xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} ${last} ${xs[xs.length - 1]}`;
}

const cap = (x: string) => (x ? x[0].toUpperCase() + x.slice(1) : x);

/** The reasons as a sentence: "You've lost 2 in a row and you're down 45 points." */
export function reasonsSentence(reasons: readonly string[]): string {
  return `${cap(list(reasons))}.`;
}

/** Your rule in words: "stop after 5 games, 2 losses in a row, 40 points down or a loss on time". */
export function ruleText(rule: StopRule): string {
  const parts = [
    rule.games > 0 && `${rule.games} game${rule.games === 1 ? '' : 's'}`,
    rule.losses > 0 && `${rule.losses} loss${rule.losses === 1 ? '' : 'es'} in a row`,
    rule.drop > 0 && `${rule.drop} points down`,
    rule.onTime && 'a loss on time',
  ].filter((x): x is string => !!x);
  return parts.length ? `stop after ${list(parts, 'or')}` : 'no limits set';
}

/** "3 of 5 games so far" / "No games yet" */
export function sessionText(c: StopCheck, rule: StopRule): string {
  const n = c.session.length;
  if (!n) return 'No games yet';
  return `${n}${rule.games > 0 ? ` of ${rule.games}` : ''} game${n === 1 && rule.games <= 1 ? '' : 's'} so far`;
}

/**
 * The phone check's answer, for the Shortcut's alert. It starts with STOP or OK (the Shortcut
 * looks at that).
 */
export function stopText(c: StopCheck, rule: StopRule, now = Date.now()): string {
  if (c.reasons.length) return `STOP. ${stopWords(c, now)}`;
  return `OK. ${sessionText(c, rule)}.`;
}

/**
 * Why it's time to stop, in words: the reasons, the games since the rule said so (a running total),
 * and how long it keeps saying so.
 */
export function stopWords(c: StopCheck, now: number): string {
  const s = c.stopped;
  const why = `${reasonsSentence(c.reasons)} That's where you said you'd stop.`;
  if (!s) return why;
  const since = s.since.length ? ` ${s.since.length === 1 ? 'One game' : `${s.since.length} games`} since: ${sinceText(s)}.` : '';
  return `${why}${since} It stays stop for another ${fmtSpan(s.until - now)}.`;
}
