/**
 * Your endgame practice: progress with each drill (synced), and the endgames from your own games where
 * you let a result slip — found by going through your recent games' positions with 7 pieces or fewer
 * against Lichess's tablebase, in the background, one game at a time.
 */
import { Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { parseSan } from 'chessops/san';
import { db, uid } from '../db/db';
import { playUci, stdUci } from '../lib/chess';
import {
  afterTry,
  keepersOf,
  kingToPawns,
  letsQueen,
  otherTries,
  queensAtOnce,
  stopsQueening,
  testingReplies,
  wantsEngine,
  materialLost,
  materialRisk,
  materialTaken,
  movesByOutcome,
  safestFirst,
  pickReply,
  gameDrillId,
  newProgress,
  outcomeOf,
  afterMove,
  pieceCount,
  resultOf,
  scanId,
  TB_PIECES,
  worse,
  type EndgameProgress,
  type Outcome,
  type ReplyOption,
  type Slip,
  type TbAnswer,
  type TbMove,
} from '../lib/endgame';
import { sameKey, testsYou } from '../lib/endgameLines';
import { noNewTargets, randomVariant, type Variant } from '../lib/endgameVariants';
import { clockAt, endedBy, findPractical } from '../lib/endgameGames';
import type { CustomEndgame } from '../lib/endgame';
import { customDrillId, practicalDrillId, practicalScanId } from '../lib/endgame';
import { parseFen } from 'chessops/fen';
import type { EndgameDrill } from '../data/endgames';
import type { StoredGame } from '../lib/types';
import { probe } from './tablebase';
import { defenseLines } from './engine';
import { friendlyError } from '../lib/friendlyError';

/** At most this many of the other side's equal best replies are weighed. */
const REPLY_CHOICES = 6;
/** (With this few pieces and your pawn about to queen, every drawing move is 0.00 to Stockfish too: it isn't asked.) */
const PLAIN_DRAW = 4;
/**
 * Weighing them (a question to the tablebase each, one at a time) stops after this long: on a slow
 * connection six questions took 16 seconds, and the drill looked frozen. The best weighed so far will do.
 */
export const WEIGH_MS = 1200;
/** Stockfish gets this long to say which defense is the most stubborn (its first answer waits for it to load); then the tablebase decides alone. */
export const ENGINE_WAIT_MS = 2000;

/** The side to move's best defenses with the tablebase's answer `tb`, all about as good, safest first: Stockfish says which where the tablebase can't. */
export async function strongestDefense(pos: Chess, tb: TbAnswer): Promise<TbMove[]> {
  const engine = wantsEngine(tb)
    ? await Promise.race([defenseLines(makeFen(pos.toSetup())).catch(() => []), new Promise<[]>((done) => setTimeout(() => done([]), ENGINE_WAIT_MS))])
    : [];
  return safestFirst(pos, testingReplies(tb, engine, pos.turn));
}

/** An answer from the tablebase, if it's there by then (it's kept for later all the same) and there's no error. */
async function askUntil(pos: Chess, until: number, signal?: AbortSignal): Promise<TbAnswer | undefined> {
  return Promise.race([
    probe(makeFen(pos.toSetup()), signal).catch((e) => {
      if ((e as Error).name === 'AbortError') throw e;
      return undefined;
    }),
    new Promise<undefined>((done) => setTimeout(() => done(undefined), Math.max(0, until - Date.now()))),
  ]);
}

interface Reply {
  move: TbMove;
  after?: TbAnswer;
}

/** What's happened in the drill so far, as the other side's reply needs to know it. */
export interface DrillSoFar {
  /** It would end the drill (a third repetition, a draw locked in…). */
  ends: (after: Chess) => boolean;
  /** The position has been on the board already. */
  again?: (after: Chess) => boolean;
  /** The lines you've played in it before (lib/endgameLines playedReplies). */
  played?: ReadonlyMap<string, number>;
  signal?: AbortSignal;
}

/**
 * The other side's reply in a drill: the best defense (the tablebase's, and Stockfish's where the tablebase can't tell
 * them apart) and, of equally good moves, the one that loses no material, repeats nothing and leaves you the fewest moves
 * keeping the goal, and doesn't end the drill if another doesn't. Holding a draw with your pawn about to queen, one that
 * stops it (stopsQueening). Played against it before, or it goes back to a position you've had? Then another reply that
 * tests you, if there is one (anotherLine). Also the tablebase's answer for the position it leaves you (when known).
 */
export async function chooseReply(pos: Chess, goal: 'win' | 'draw', soFar: DrillSoFar): Promise<Reply | undefined> {
  const { ends, again, signal } = soFar;
  let started = Date.now();
  const tb = await probe(makeFen(pos.toSetup()), signal);
  const asked = Date.now();
  const stops = goal === 'draw' && !movesByOutcome(tb).win.length ? stopsQueening(pos, tb) : undefined;
  const engine = stops && pieceCount(pos) <= PLAIN_DRAW ? [] : await strongestDefense(pos, tb);
  const strongest = stops ? stoppingFirst(pos, stops, engine, soFar) : engine;
  started += Date.now() - asked; // (Stockfish's time is its own.)
  // (Weighed: the ones that don't give material away, in a draw there can be dozens.)
  const tied = strongest.slice(0, REPLY_CHOICES);
  const options: ReplyOption[] = [];
  for (const move of tied) {
    const r = playUci(pos, move.uci);
    if (!r) continue;
    // (One question at a time, for WEIGH_MS at most; once one fails or time's up, the moves weighed so
    // far will do. A question cut short still gets its answer kept for later.)
    const until = started + WEIGH_MS;
    const after = tied.length > 1 && until > Date.now() ? await askUntil(r.pos, until, signal) : undefined;
    const risk = after ? materialLost(pos, move.uci, r.pos, after, goal) : materialRisk(pos, move.uci);
    options.push({ move, after, ends: ends(r.pos), risk, again: again?.(r.pos), times: timesPlayed(r.pos, soFar), far: kingToPawns(r.pos, pos.turn), lets: goal === 'draw' && letsQueen(r.pos, after) });
    if (tied.length > 1 && !after) break;
  }
  const move = pickReply(options, goal) ?? tb.moves[0];
  if (!move) return undefined;
  const best: Reply = { move, after: options.find((o) => o.move === move)?.after };
  const chosen = (goal === 'win' && (await harderReply(pos, tb, best, soFar))) || best;
  return (await anotherLine(pos, tb, goal, chosen, strongest, soFar)) ?? chosen;
}

/** The ones that stop your pawn (Stockfish's first, where it had a say), then the ones that don't, then the ones that only repeat or end the drill. */
function stoppingFirst(pos: Chess, { stop, rest }: { stop: TbMove[]; rest: TbMove[] }, engine: readonly TbMove[], { ends, again }: DrillSoFar): TbMove[] {
  const good = new Set(engine);
  const old = new Set(
    stop.filter((m) => {
      const next = playUci(pos, m.uci)?.pos;
      return !next || ends(next) || again?.(next);
    }),
  );
  const fresh = stop.filter((m) => !old.has(m));
  return [...fresh.filter((m) => good.has(m)), ...fresh.filter((m) => !good.has(m)), ...rest, ...old];
}

/** In how many of the lines you've played this position came after their reply (your move now). */
const timesPlayed = (after: Chess, { played }: DrillSoFar) => (played?.size ? (played.get(sameKey(after, after.turn)) ?? 0) : 0);

/** At most this many other tries are asked about, for this long. */
const TRIES = 8;
const TRIES_MS = 1500;

/**
 * You've played against the chosen reply before, or it brings back a position: another one you've met less often (the never
 * met first) that tests you (testsYou), loses no more material than the chosen one and repeats nothing. Undefined: the
 * chosen one is fine, or there's no other.
 */
async function anotherLine(pos: Chess, tb: TbAnswer, goal: 'win' | 'draw', chosen: Reply, strongest: readonly TbMove[], soFar: DrillSoFar): Promise<Reply | undefined> {
  const now = playUci(pos, chosen.move.uci)?.pos;
  if (!now) return undefined;
  const before = timesPlayed(now, soFar);
  const back = !!soFar.again?.(now);
  if (!before && !back) return undefined;
  // The ones about as good first (Stockfish's, where it had a say), then the rest that keep the same result.
  const pool = [...strongest, ...(goal === 'win' ? otherTries(pos, tb, strongest) : movesByOutcome(tb).draw.filter((m) => !strongest.includes(m)))];
  const others = pool.flatMap((move, i) => {
    const next = move === chosen.move ? undefined : playUci(pos, move.uci)?.pos;
    if (!next || soFar.ends(next) || soFar.again?.(next)) return [];
    const n = timesPlayed(next, soFar);
    return n < before || (back && n === before) ? [{ move, next, n, i }] : [];
  });
  if (!others.length) return undefined;
  others.sort((a, b) => a.n - b.n || a.i - b.i);
  const until = Date.now() + TRIES_MS;
  const answer = chosen.after ?? (await askUntil(now, until, soFar.signal));
  const least = answer ? materialLost(pos, chosen.move.uci, now, answer, goal) : 0;
  for (const { move, next } of others.slice(0, TRIES)) {
    const after = await askUntil(next, until, soFar.signal);
    if (!after) return undefined;
    if (testsYou(next, after, goal) && materialLost(pos, move.uci, next, after, goal) <= least) return { move, after };
  }
  return undefined;
}

/**
 * The chosen reply is the slowest loss, but it lets you queen at once and the drill is over, or it drops a pawn or a piece?
 * Then another losing move that doesn't, the one that leaves you the fewest winning moves: it's lost either way, but the
 * test (a check, a stalemate trick, a king that stays by its pawn) is in the one that goes on. Undefined: the chosen one is
 * fine, or nothing else goes on.
 */
async function harderReply(pos: Chess, tb: TbAnswer, chosen: Reply, { ends, signal }: DrillSoFar): Promise<Reply | undefined> {
  const next = playUci(pos, chosen.move.uci)?.pos;
  // (Taking something is reason enough. And what the device can tell is enough when there's nothing to ask.)
  if (!next || materialTaken(pos, chosen.move.uci)) return undefined;
  if (!canQueen(next) && !materialLost(pos, chosen.move.uci, next, undefined, 'win')) return undefined;
  const until = Date.now() + TRIES_MS;
  const after = chosen.after ?? (await askUntil(next, until, signal));
  if (!after) return undefined;
  const queens = queensAtOnce(next, after);
  const least = queens ? 1 : materialLost(pos, chosen.move.uci, next, after, 'win');
  let best: (Reply & { lost: number; left: number }) | undefined;
  let asked = 0;
  for (const move of least ? otherTries(pos, tb, [chosen.move]) : []) {
    const r = playUci(pos, move.uci)?.pos;
    if (!r || ends(r) || (!queens && materialLost(pos, move.uci, r, undefined, 'win') >= least)) continue;
    const a = ++asked <= TRIES ? await askUntil(r, until, signal) : undefined;
    if (!a) break;
    const lost = materialLost(pos, move.uci, r, a, 'win');
    if (lost >= least || queensAtOnce(r, a)) continue;
    const left = keepersOf(a, 'win').length;
    if (!best || lost < best.lost || (lost === best.lost && left < best.left)) best = { move, after: a, lost, left };
    if (!lost && left === 1) break;
  }
  return best;
}
/** The side to move has a pawn it can queen with now. */
const canQueen = (pos: Chess): boolean => [...pos.allDests()].some(([from, dests]) => pos.board.pawn.has(from) && [...dests].some((to) => to >> 3 === (pos.turn === 'white' ? 7 : 0)));

export async function recordTry(id: string, clean: boolean, base?: EndgameProgress): Promise<void> {
  const p = (await db.endgames.get(id)) ?? base ?? newProgress(id);
  await db.endgames.put(afterTry(p, clean, Date.now()));
}

/** What the scan keeps of a game while it goes through it: not its review and analysis. */
type ScanGame = Pick<StoredGame, 'id' | 'sans' | 'userScore' | 'userColor' | 'white' | 'black' | 'playedAt' | 'termination' | 'clocks'>;

function endgameMoves(g: Pick<StoredGame, 'sans' | 'userColor'>): { ply: number; fen: string; uci: string; san: string }[] {
  const out: { ply: number; fen: string; uci: string; san: string }[] = [];
  const pos = Chess.default();
  for (let i = 0; i < g.sans.length; i++) {
    const move = parseSan(pos, g.sans[i].replace(/[!?]+$/, ''));
    if (!move) break;
    if (pos.turn === g.userColor && pieceCount(pos) <= TB_PIECES) out.push({ ply: i, fen: makeFen(pos.toSetup()), uci: stdUci(pos, move), san: g.sans[i] });
    pos.play(move);
  }
  return out;
}

/** Could the game get down to the tablebase's 7 pieces? Only after 25 captures (a quick look at the moves). */
export function reachesTablebase(g: Pick<StoredGame, 'sans'>): boolean {
  let x = 0;
  for (const s of g.sans) if (s.includes('x')) x++;
  return x >= 32 - TB_PIECES;
}

/**
 * Where you let the game's endgame slip, if you did (and the tablebase can tell). What you have only
 * drops on your own moves (theirs can only give something back), so with the game's result worse than
 * the first endgame position was worth, the move where it dropped is found by halving the stretch of
 * your moves: a few questions to the tablebase per game, not one per move. (If the last of your moves
 * still kept it, the result came off the board — on time, say — and there's nothing to practice.)
 */
export async function findSlip(g: ScanGame, signal?: AbortSignal): Promise<Slip | undefined> {
  const moves = endgameMoves(g);
  if (!moves.length) return undefined;
  const result = resultOf(g.userScore);
  const ask = (i: number) => probe(moves[i].fen, signal, { background: true });
  const first = await ask(0);
  const start = outcomeOf(first.category);
  // Got what it was worth (or more): nothing to practice.
  if (!start || !result || !worse(result, start)) return undefined;
  const below = (o: Outcome | undefined) => !!o && worse(o, start);
  const left = (tb: TbAnswer, i: number) => {
    const played = tb.moves.find((x) => x.uci === moves[i].uci);
    return played && afterMove(played);
  };
  // Between `lo` (you still had the start's worth before your move) and `hi` (your move there left you
  // less): the drop is in between.
  let lo = 0;
  let atLo = first;
  let hi = moves.length - 1;
  const last = hi === 0 ? first : await ask(hi);
  if (below(outcomeOf(last.category))) hi--;
  else if (!below(left(last, hi))) return endedEarly(g, moves, hi, last, signal);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const tb = mid === moves.length - 1 ? last : await ask(mid);
    if (below(outcomeOf(tb.category))) hi = mid - 1;
    else {
      lo = mid;
      atLo = tb;
    }
  }
  const had = outcomeOf(atLo.category);
  const now = left(atLo, lo);
  if (!had || had === 'loss' || !now || !worse(now, had)) return undefined;
  const m = moves[lo];
  const best = atLo.moves.filter((x) => {
    const o = afterMove(x);
    return o && !worse(o, had);
  });
  return { ply: m.ply, fen: m.fen, goal: had, played: m.san, best: best.map((x) => x.san), kind: 'slip' };
}

/**
 * Your moves kept it to the end, but the result didn't: you resigned a position you could hold (or
 * win), or a draw was agreed in one you were winning. The position to play out: the game's last one
 * if it's your move there (it usually is when you resign), else the one before your last move.
 */
async function endedEarly(g: ScanGame, moves: ReturnType<typeof endgameMoves>, hi: number, last: TbAnswer, signal?: AbortSignal): Promise<Slip | undefined> {
  const kind = endedBy(g.termination);
  const result = resultOf(g.userScore);
  if (!kind || !result) return undefined;
  const pos = Chess.default();
  for (const san of g.sans) {
    const m = parseSan(pos, san.replace(/[!?]+$/, ''));
    if (!m) return undefined;
    pos.play(m);
  }
  const played = kind === 'resigned' ? 'resigned' : 'agreed a draw';
  if (pos.turn === g.userColor && !pos.isEnd() && pieceCount(pos) <= TB_PIECES) {
    const fen = makeFen(pos.toSetup());
    const tb = await probe(fen, signal, { background: true });
    const o = outcomeOf(tb.category);
    if (!o || o === 'loss' || !worse(result, o)) return undefined;
    return { ply: g.sans.length, fen, goal: o, played, best: keepersOf(tb, o).map((x) => x.san), kind };
  }
  const o = outcomeOf(last.category);
  if (!o || o === 'loss' || !worse(result, o)) return undefined;
  return { ply: moves[hi].ply, fen: moves[hi].fen, goal: o, played, best: keepersOf(last, o).map((x) => x.san), kind };
}

/** How far back your games are checked, and at most how many in one go. */
const SCAN_DAYS = 183;
const SCAN_MAX = 120;
/**
 * Games read from the database at a time. Six months of games with their reviews is more than a
 * phone's Safari can hold at once (the page crashed), and most of them never get to 7 pieces.
 */
const SCAN_CHUNK = 40;
/**
 * Games already read on this device that never get down to the tablebase (most of them): not read
 * again. Kept on the device only (it's only to save reading), for the games still in the six months.
 */
const NOTHING_KEY = 'endgames.nothingToCheck.v1';
/**
 * Games read for practical endgames (more than 7 pieces) with nothing to check yet: no computer review
 * when they were read (checkPracticalGame looks again once one is done). Device only, like NOTHING_KEY.
 */
const NO_REVIEW_KEY = 'endgames.noReviewYet.v1';
const localSets = new Map<string, Set<string>>();
function localSet(key: string): Set<string> {
  let set = localSets.get(key);
  if (!set) {
    try {
      set = new Set(JSON.parse(localStorage.getItem(key) ?? '[]') as string[]);
    } catch {
      set = new Set();
    }
    localSets.set(key, set);
  }
  return set;
}
const nothingSet = () => localSet(NOTHING_KEY);
/** Keep the set to the games still in the six months. */
function keepLocal(key: string, recent: string[]) {
  const all = localSet(key);
  const kept = recent.filter((id) => all.has(id));
  localSets.set(key, new Set(kept));
  try {
    localStorage.setItem(key, JSON.stringify(kept));
  } catch {
    // Full or not allowed: read again next time.
  }
}

/**
 * Set while the scan reads your games, cleared once it has: still set when the page opens, the reading
 * was cut off (the app closed, or the page crashed), and the page waits to be asked before it reads
 * again, rather than crash over and over.
 */
const READING_KEY = 'endgames.reading';
export function scanCutShort(): boolean {
  try {
    return !!localStorage.getItem(READING_KEY);
  } catch {
    return false;
  }
}
function reading(on: boolean) {
  try {
    if (on) localStorage.setItem(READING_KEY, String(Date.now()));
    else localStorage.removeItem(READING_KEY);
  } catch {
    // Not allowed: no guard.
  }
}

export interface ScanState {
  done: number;
  total: number;
  found: number;
  running: boolean;
  error?: string;
}

let scan: ScanState = { done: 0, total: 0, found: 0, running: false };
const listeners = new Set<(s: ScanState) => void>();
const set = (s: Partial<ScanState>) => {
  scan = { ...scan, ...s };
  listeners.forEach((f) => f(scan));
};
export const scanState = () => scan;
export function onScan(f: (s: ScanState) => void): () => void {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

/** Go through your recent games not checked yet (newest first) for endgames you let slip. */
export async function scanGames(signal?: AbortSignal): Promise<void> {
  if (scan.running) return;
  set({ done: 0, total: 0, found: 0, running: true, error: undefined });
  try {
    const since = Date.now() - SCAN_DAYS * 86_400_000;
    // By their ids first (newest first), then a few at a time: only what the check needs is kept.
    const checked = new Set((await db.endgames.toCollection().primaryKeys()) as string[]);
    const recent = (await db.games.where('playedAt').aboveOrEqual(since).reverse().primaryKeys()) as string[];
    const nothing = nothingSet();
    const noReview = localSet(NO_REVIEW_KEY);
    const needsTb = (id: string) => !nothing.has(id) && !checked.has(scanId(id)) && !checked.has(gameDrillId(id));
    const needsPractical = (id: string) => !noReview.has(id) && !checked.has(practicalScanId(id)) && !checked.has(practicalDrillId(id));
    const ids = recent.filter((id) => needsTb(id) || needsPractical(id));
    const todo: ScanGame[] = [];
    if (ids.length) reading(true);
    for (let i = 0; i < ids.length && todo.length < SCAN_MAX; i += SCAN_CHUNK) {
      if (signal?.aborted) return;
      // (Written together, a read's worth at a time: each write has the page read its drills again and draw them.)
      const rows: EndgameProgress[] = [];
      let until = performance.now() + 10;
      for (const g of await db.games.bulkGet(ids.slice(i, i + SCAN_CHUNK))) {
        // (Going through a game's moves takes a millisecond or two: the page answers in between.)
        if (performance.now() > until) {
          await new Promise((r) => setTimeout(r, 0));
          until = performance.now() + 10;
        }
        // (A game not over yet is looked at again next time.)
        if (!g || g.userScore === undefined) continue;
        // More than 7 pieces, from its computer review (no questions to ask: done here).
        if (needsPractical(g.id)) {
          if (analyzedFully(g)) {
            rows.push(practicalRow(g));
          } else noReview.add(g.id);
        }
        if (!needsTb(g.id) || todo.length >= SCAN_MAX) continue;
        if (reachesTablebase(g) && endgameMoves(g).length > 0) {
          const { id, sans, userScore, userColor, white, black, playedAt, termination, clocks } = g;
          todo.push({ id, sans, userScore, userColor, white, black, playedAt, termination, clocks });
        } else nothing.add(g.id);
      }
      if (rows.length) {
        await db.endgames.bulkPut(rows);
        const found = rows.filter((r) => r.practical).length;
        if (found) set({ found: scan.found + found });
      }
      // A breath between reads, for the page.
      await new Promise((r) => setTimeout(r, 0));
    }
    keepLocal(NOTHING_KEY, recent);
    keepLocal(NO_REVIEW_KEY, recent);
    reading(false);
    set({ total: todo.length });
    for (const g of todo) {
      if (signal?.aborted) break;
      const slip = await findSlip(g, signal);
      if (slip) {
        const opponent = g.userColor === 'white' ? g.black : g.white;
        await db.endgames.put({
          ...newProgress(gameDrillId(g.id), 'game'),
          fen: slip.fen,
          goal: slip.goal,
          game: {
            id: g.id,
            opponent,
            playedAt: g.playedAt,
            you: g.userColor,
            ply: slip.ply,
            played: slip.played,
            best: slip.best,
            kind: slip.kind,
            ...(clockAt(g.clocks, slip.ply) !== undefined ? { clock: clockAt(g.clocks, slip.ply) } : {}),
          },
          due: Date.now(),
        });
        set({ found: scan.found + 1 });
      } else await db.endgames.put({ ...newProgress(scanId(g.id), 'game') });
      set({ done: scan.done + 1 });
    }
  } catch (e) {
    if ((e as Error).name !== 'AbortError') set({ error: friendlyError(e, 'Lichess’s tablebase') });
  } finally {
    reading(false);
    set({ running: false });
  }
}

/** A computer review that went through the whole game. */
const analyzedFully = (g: StoredGame) => !!g.review?.evals?.length && g.review.complete !== false;

/**
 * A game's practical endgame (more than 7 pieces) you didn't convert or hold, from its computer review,
 * as a drill (`p:`); else a note that it was checked (`pscan:`).
 */
function practicalRow(g: StoredGame): EndgameProgress {
  const find = findPractical(g);
  if (!find) return newProgress(practicalScanId(g.id), 'game');
  const opponent = g.userColor === 'white' ? g.black : g.white;
  const clock = clockAt(g.clocks, find.ply);
  return {
    ...newProgress(practicalDrillId(g.id), 'game'),
    fen: find.fen,
    goal: find.goal,
    practical: true,
    game: {
      id: g.id,
      opponent,
      playedAt: g.playedAt,
      you: g.userColor,
      ply: find.ply,
      played: find.played,
      best: find.best ? [find.best] : [],
      kind: find.kind,
      ...(clock !== undefined ? { clock } : {}),
    },
    due: Date.now(),
  };
}

/**
 * Once a game's computer review is done (in the background, or you went through it): look for a
 * practical endgame in it you didn't convert or hold. Only games of the last six months, once each.
 */
export async function checkPracticalGame(gameId: string): Promise<void> {
  try {
    const [done, drill] = await Promise.all([db.endgames.get(practicalScanId(gameId)), db.endgames.get(practicalDrillId(gameId))]);
    if (done || drill) return;
    const g = await db.games.get(gameId);
    if (!g || g.userScore === undefined || !analyzedFully(g) || g.playedAt < Date.now() - SCAN_DAYS * 86_400_000) return;
    localSet(NO_REVIEW_KEY).delete(gameId);
    await db.endgames.put(practicalRow(g));
  } catch {
    // Next time.
  }
}

/* ----------------------------------------------------- your own positions */

export interface CustomInput extends Omit<CustomEndgame, 'addedAt'> {
  fen: string;
  goal: 'win' | 'draw';
}

/** Pieces in a FEN (kings included), or undefined if it isn't one. */
export function piecesIn(fen: string): number | undefined {
  const setup = parseFen(fen);
  return setup.isOk ? setup.value.board.occupied.size() : undefined;
}

/**
 * Save a position you added (from a video, a book): due at once. With 7 pieces or fewer it's played
 * against the tablebase; with more, against a weaker Stockfish (practical). Editing one keeps its record.
 */
export async function saveCustomEndgame(input: CustomInput, id?: string): Promise<string> {
  const old = id ? await db.endgames.get(id) : undefined;
  const key = old?.id ?? customDrillId(uid());
  const pieces = piecesIn(input.fen) ?? 0;
  const { fen, goal, ...info } = input;
  const custom: CustomEndgame = { ...info, addedAt: old?.custom?.addedAt ?? Date.now() };
  const changed = !old || old.fen !== fen || old.goal !== goal;
  await db.endgames.put({
    ...(old ?? newProgress(key, 'custom')),
    source: 'custom',
    fen,
    goal,
    practical: pieces > TB_PIECES,
    custom,
    // A new position (or a changed one) starts again.
    ...(changed ? { tries: 0, clean: 0, streak: 0, step: 0, due: Date.now(), lastAt: undefined, lastClean: undefined } : {}),
  });
  return key;
}

export async function deleteEndgame(id: string): Promise<void> {
  await db.endgames.delete(id);
}

/** Your note on a drill (what went wrong, the plan), kept with it. */
export async function saveEndgameNote(id: string, note: string): Promise<void> {
  const p = await db.endgames.get(id);
  if (p) await db.endgames.put({ ...p, note: note.trim() || undefined });
}

/**
 * The drill set up another way (lib/endgameVariants), checked with the tablebase: the same result
 * with best play, still a move that would let it slip (or it isn't a test), and the mates far enough
 * from mate. Undefined if none of a few tries passes (then the textbook position it is). `avoid`: the
 * position just played, not to get it again.
 */
export async function variantOf(drill: EndgameDrill, signal?: AbortSignal, avoid?: string): Promise<Variant | undefined> {
  if (!drill.vary) return undefined;
  const seen = new Set([drill.fen, avoid]);
  let asked = 0;
  for (let i = 0; i < 40 && asked < 6; i++) {
    const v = randomVariant(drill);
    // (A piece hanging that isn't in the textbook position: no test. Not worth asking about.)
    if (!v || seen.has(v.fen) || !noNewTargets(v.fen, drill.fen)) continue;
    seen.add(v.fen);
    asked++;
    const tb = await probe(v.fen, signal);
    if (variantHolds(tb, drill.goal, v.minDtm)) return v;
  }
  return undefined;
}

/** A position fit for the drill: `goal` with best play, a move that loses it, and (mates) far enough from mate. */
export function variantHolds(tb: TbAnswer, goal: Outcome, minDtm?: number): boolean {
  if (outcomeOf(tb.category) !== goal) return false;
  if (keepersOf(tb, goal).length >= tb.moves.length) return false;
  return !minDtm || Math.abs(tb.dtm ?? 0) >= minDtm;
}
