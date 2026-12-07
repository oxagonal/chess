/**
 * Your endgame practice: progress with each drill (synced), and the endgames from your own games where
 * you let a result slip — found by going through your recent games' positions with 7 pieces or fewer
 * against Lichess's tablebase, in the background, one game at a time.
 */
import { Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { parseSan } from 'chessops/san';
import { db } from '../db/db';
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
import { randomVariant, type Variant } from '../lib/endgameVariants';
import type { EndgameDrill } from '../data/endgames';
import type { StoredGame } from '../lib/types';
import { probe } from './tablebase';

/** At most this many of the other side's equal best replies are weighed. */
const REPLY_CHOICES = 6;

/**
 * The other side's reply in a drill: the tablebase's best defence and, of equally good moves, the one
 * that leaves you the fewest moves keeping the goal, and doesn't end the drill (`ends`) if another
 * doesn't. Also the tablebase's answer for the position it leaves you (when known).
 */
export async function chooseReply(
  pos: Chess,
  goal: 'win' | 'draw',
  ends: (after: Chess) => boolean,
  signal?: AbortSignal,
): Promise<{ move: TbMove; after?: TbAnswer } | undefined> {
  const tb = await probe(makeFen(pos.toSetup()), signal);
  // (Weighed: the ones that don't give material away, in a draw there can be dozens.)
  const tied = safestFirst(pos, bestReplies(tb)).slice(0, REPLY_CHOICES);
  const options: { move: TbMove; after?: TbAnswer; ends?: boolean; risk?: number }[] = [];
  for (const move of tied) {
    const r = playUci(pos, move.uci);
    if (!r) continue;
    let after: TbAnswer | undefined;
    // (One question at a time; once one fails, the moves weighed so far will do.)
    if (tied.length > 1)
      after = await probe(makeFen(r.pos.toSetup()), signal).catch((e) => {
        if ((e as Error).name === 'AbortError') throw e;
        return undefined;
      });
    options.push({ move, after, ends: ends(r.pos), risk: materialRisk(pos, move.uci) });
    if (tied.length > 1 && !after) break;
  }
  const move = pickReply(options, goal) ?? tb.moves[0];
  return move && { move, after: options.find((o) => o.move === move)?.after };
}

export async function recordTry(id: string, clean: boolean, base?: EndgameProgress): Promise<void> {
  const p = (await db.endgames.get(id)) ?? base ?? newProgress(id);
  await db.endgames.put(afterTry(p, clean, Date.now()));
}

/** Your moves in the game in positions the tablebase knows: the position (full FEN) and the move. */
function endgameMoves(g: StoredGame): { ply: number; fen: string; uci: string; san: string }[] {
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
 * still kept it, the result came off the board — on time, say — and there's nothing to practise.)
 */
export async function findSlip(g: StoredGame, signal?: AbortSignal): Promise<Slip | undefined> {
  const moves = endgameMoves(g);
  if (!moves.length) return undefined;
  const result = resultOf(g.userScore);
  const ask = (i: number) => probe(moves[i].fen, signal, { background: true });
  const first = await ask(0);
  const start = outcomeOf(first.category);
  // Got what it was worth (or more): nothing to practise.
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
  else if (!below(left(last, hi))) return undefined;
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
  return { ply: m.ply, fen: m.fen, goal: had, played: m.san, best: best.map((x) => x.san) };
}

/** How far back your games are checked, and at most how many in one go. */
const SCAN_DAYS = 183;
const SCAN_MAX = 120;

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
  const since = Date.now() - SCAN_DAYS * 86_400_000;
  // By their ids first: only the games not checked yet are read (all of them, with their reviews and
  // analysis, every time the page opened was a lot to hold on a phone).
  const checked = new Set((await db.endgames.toCollection().primaryKeys()) as string[]);
  const ids = ((await db.games.where('playedAt').aboveOrEqual(since).primaryKeys()) as string[]).filter((id) => !checked.has(scanId(id)) && !checked.has(gameDrillId(id)));
  const games = (await db.games.bulkGet(ids)).filter((g): g is StoredGame => !!g && g.userScore !== undefined).sort((a, b) => b.playedAt - a.playedAt);
  const todo = games.filter((g) => reachesTablebase(g) && endgameMoves(g).length > 0).slice(0, SCAN_MAX);
  set({ done: 0, total: todo.length, found: 0, running: true, error: undefined });
  try {
    for (const g of todo) {
      if (signal?.aborted) break;
      const slip = await findSlip(g, signal);
      if (slip) {
        const opponent = g.userColor === 'white' ? g.black : g.white;
        await db.endgames.put({
          ...newProgress(gameDrillId(g.id), 'game'),
          fen: slip.fen,
          goal: slip.goal,
          game: { id: g.id, opponent, playedAt: g.playedAt, you: g.userColor, ply: slip.ply, played: slip.played, best: slip.best },
          due: Date.now(),
        });
        set({ found: scan.found + 1 });
      } else await db.endgames.put({ ...newProgress(scanId(g.id), 'game') });
      set({ done: scan.done + 1 });
    }
  } catch (e) {
    if ((e as Error).name !== 'AbortError') set({ error: (e as Error).message });
  } finally {
    set({ running: false });
  }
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
    if (!v || seen.has(v.fen)) continue;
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
