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
  bestReplies,
  materialRisk,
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
  keepersOf,
  type EndgameProgress,
  type Outcome,
  type Slip,
  type TbAnswer,
  type TbMove,
} from '../lib/endgame';
import { noNewTargets, randomVariant, type Variant } from '../lib/endgameVariants';
import { clockAt, endedBy, findPractical, findThrown, type PracticalFind } from '../lib/endgameGames';
import type { CustomEndgame } from '../lib/endgame';
import { customDrillId, practicalDrillId, practicalScanId, thrownId, thrownScanId } from '../lib/endgame';
import { levelsWon, oppEloOf } from '../lib/winback';
import { parseFen } from 'chessops/fen';
import type { EndgameDrill } from '../data/endgames';
import type { StoredGame } from '../lib/types';
import { probe } from './tablebase';

/** At most this many of the other side's equal best replies are weighed. */
const REPLY_CHOICES = 6;
/**
 * Weighing them (a question to the tablebase each, one at a time) stops after this long: on a slow
 * connection six questions took 16 seconds, and the drill looked frozen. The best weighed so far will do.
 */
export const WEIGH_MS = 1200;

/**
 * The other side's reply in a drill: the tablebase's best defense and, of equally good moves, the one
 * that leaves you the fewest moves keeping the goal, and doesn't end the drill (`ends`) if another
 * doesn't. Also the tablebase's answer for the position it leaves you (when known).
 */
export async function chooseReply(
  pos: Chess,
  goal: 'win' | 'draw',
  ends: (after: Chess) => boolean,
  signal?: AbortSignal,
): Promise<{ move: TbMove; after?: TbAnswer } | undefined> {
  const started = Date.now();
  const tb = await probe(makeFen(pos.toSetup()), signal);
  // (Weighed: the ones that don't give material away, in a draw there can be dozens.)
  const tied = safestFirst(pos, bestReplies(tb)).slice(0, REPLY_CHOICES);
  const options: { move: TbMove; after?: TbAnswer; ends?: boolean; risk?: number }[] = [];
  for (const move of tied) {
    const r = playUci(pos, move.uci);
    if (!r) continue;
    let after: TbAnswer | undefined;
    // (One question at a time, for WEIGH_MS at most; once one fails or time's up, the moves weighed so
    // far will do. A question cut short still gets its answer kept for later.)
    const left = WEIGH_MS - (Date.now() - started);
    if (tied.length > 1 && left > 0)
      after = await Promise.race([
        probe(makeFen(r.pos.toSetup()), signal).catch((e) => {
          if ((e as Error).name === 'AbortError') throw e;
          return undefined;
        }),
        new Promise<undefined>((done) => setTimeout(() => done(undefined), left)),
      ]);
    options.push({ move, after, ends: ends(r.pos), risk: materialRisk(pos, move.uci) });
    if (tied.length > 1 && !after) break;
  }
  const move = pickReply(options, goal) ?? tb.moves[0];
  return move && { move, after: options.find((o) => o.move === move)?.after };
}

/** After a try: its record (and, Win back your points, the level won back: `level`). */
export async function recordTry(id: string, clean: boolean, base?: EndgameProgress, level?: number): Promise<void> {
  const p = (await db.endgames.get(id)) ?? base ?? newProgress(id);
  const next = afterTry(p, clean, Date.now());
  await db.endgames.put(level ? { ...next, winLevels: Math.max(levelsWon(p), level) } : next);
}

/** What the scan keeps of a game while it goes through it: not its review and analysis. */
type ScanGame = Pick<StoredGame, 'id' | 'sans' | 'userScore' | 'userColor' | 'white' | 'black' | 'playedAt' | 'termination' | 'clocks' | 'whiteElo' | 'blackElo'>;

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
    const needsThrown = (id: string) => !noReview.has(id) && !checked.has(thrownScanId(id)) && !checked.has(thrownId(id));
    const ids = recent.filter((id) => needsTb(id) || needsPractical(id) || needsThrown(id));
    const todo: ScanGame[] = [];
    if (ids.length) reading(true);
    for (let i = 0; i < ids.length && todo.length < SCAN_MAX; i += SCAN_CHUNK) {
      if (signal?.aborted) return;
      for (const g of await db.games.bulkGet(ids.slice(i, i + SCAN_CHUNK))) {
        // (A game not over yet is looked at again next time.)
        if (!g || g.userScore === undefined) continue;
        // More than 7 pieces, from its computer review (no questions to ask: done here); and where the
        // result slipped before the endgame (Win back your points).
        if (needsPractical(g.id) || needsThrown(g.id)) {
          if (analyzedFully(g)) {
            if (needsPractical(g.id) && (await putPractical(g))) set({ found: scan.found + 1 });
            if (needsThrown(g.id)) await putThrown(g);
          } else noReview.add(g.id);
        }
        if (!needsTb(g.id) || todo.length >= SCAN_MAX) continue;
        if (reachesTablebase(g) && endgameMoves(g).length > 0) {
          const { id, sans, userScore, userColor, white, black, playedAt, termination, clocks, whiteElo, blackElo } = g;
          todo.push({ id, sans, userScore, userColor, white, black, playedAt, termination, clocks, whiteElo, blackElo });
        } else nothing.add(g.id);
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
            ...resultOfGame(g),
          },
          due: Date.now(),
        });
        set({ found: scan.found + 1 });
      } else await db.endgames.put({ ...newProgress(scanId(g.id), 'game') });
      set({ done: scan.done + 1 });
    }
  } catch (e) {
    if ((e as Error).name !== 'AbortError') set({ error: (e as Error).message });
  } finally {
    reading(false);
    set({ running: false });
  }
}

/** A computer review that went through the whole game. */
const analyzedFully = (g: StoredGame) => !!g.review?.evals?.length && g.review.complete !== false;

/**
 * A game's practical endgame (more than 7 pieces) you didn't convert or hold, from its computer review,
 * as a drill (`p:`); else a note that it was checked (`pscan:`). True if it made a drill.
 */
async function putPractical(g: StoredGame): Promise<boolean> {
  return putFind(g, findPractical(g), practicalDrillId(g.id), practicalScanId(g.id), 'game');
}

/** Where the result slipped before the endgame (Win back your points): its position (`w:`), else a note that the game was checked. */
export async function putThrown(g: StoredGame): Promise<boolean> {
  return putFind(g, findThrown(g), thrownId(g.id), thrownScanId(g.id), 'thrown');
}

/** A game's result and the opponent's rating, kept with a position from it. */
const resultOfGame = (g: Pick<StoredGame, 'userScore' | 'userColor' | 'whiteElo' | 'blackElo'>) => {
  const opp = oppEloOf(g);
  return { ...(g.userScore !== undefined ? { score: g.userScore } : {}), ...(opp ? { oppElo: opp } : {}) };
};

async function putFind(g: StoredGame, find: PracticalFind | undefined, id: string, scan: string, source: 'game' | 'thrown'): Promise<boolean> {
  if (!find) {
    await db.endgames.put(newProgress(scan, 'game'));
    return false;
  }
  const opponent = g.userColor === 'white' ? g.black : g.white;
  const clock = clockAt(g.clocks, find.ply);
  await db.endgames.put({
    ...newProgress(id, source),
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
      ...resultOfGame(g),
    },
    due: Date.now(),
  });
  return true;
}

/**
 * Once a game's computer review is done (in the background, or you went through it): look for a
 * practical endgame in it you didn't convert or hold. Only games of the last six months, once each.
 */
export async function checkPracticalGame(gameId: string): Promise<void> {
  try {
    const have = await db.endgames.bulkGet([practicalScanId(gameId), practicalDrillId(gameId), thrownScanId(gameId), thrownId(gameId)]);
    const practical = !have[0] && !have[1];
    const thrown = !have[2] && !have[3];
    if (!practical && !thrown) return;
    const g = await db.games.get(gameId);
    if (!g || g.userScore === undefined || !analyzedFully(g) || g.playedAt < Date.now() - SCAN_DAYS * 86_400_000) return;
    localSet(NO_REVIEW_KEY).delete(gameId);
    if (practical) await putPractical(g);
    if (thrown) await putThrown(g);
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
