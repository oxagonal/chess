/**
 * Endgame tries, kept (lib/endgameTries): saved as a drill ends, judged (a practical drill's moves by
 * the tablebase with 7 pieces or fewer, else by Stockfish, in the background), and what you write at
 * each mistake and blunder. Synced like the rest of your data. The same judging marks every move on the
 * analysis board (components/useMoveMarks).
 */
import { makeFen, parseFen } from 'chessops/fen';
import { Chess } from 'chessops/chess';
import { db } from '../db/db';
import { keyOf, playUci } from '../lib/chess';
import { afterMove } from '../lib/endgame';
import { playedReplies } from '../lib/endgameLines';
import { judgeChances, judgeOutcomes, tryId, type EndgameTry, type TryMark } from '../lib/endgameTries';
import { winFor, type Score } from '../lib/review';
import type { MomentThought } from '../lib/threeWhys';
import { probe } from './tablebase';
import { evaluatePosition } from './engine';

/** The tablebase's limit. */
const TB_PIECES = 7;
/**
 * Stockfish's depth judging moves, or this long a position. Endings swing from one depth to the next: of 90 moves in real
 * endgames a look at depth 24 marks 13; depth 12 missed 5 of those and had 5 of its own, depth 20 missed 3 and had none.
 */
const JUDGE_DEPTH = 20;
const JUDGE_MS = 2500;
/** At most this many of your moves are judged. */
const JUDGE_MOVES = 40;

/** Saves a try that just ended; a practical drill's moves are then judged in the background. Its id. */
export async function saveTry(t: Omit<EndgameTry, 'id'>, opts: { judge?: boolean } = {}): Promise<string> {
  const id = tryId(t.drillId, t.at);
  await db.endgameTries.put({ ...t, id });
  if (opts.judge) void judgeTry(id).catch((e) => console.warn('Judging an endgame try failed', e));
  return id;
}

/** The lines you've played in a drill, for the other side to play another (chooseReply): its kept tries, and `more` (started again, not kept). */
export async function linesPlayed(drillId: string, more: readonly Pick<EndgameTry, 'fen' | 'you' | 'moves'>[] = []): Promise<Map<string, number>> {
  return playedReplies([...(await db.endgameTries.where('drillId').equals(drillId).toArray()), ...more]);
}

/* ------------------------------------------------------------- what moves came to */

/** Every move judged this visit, by its position and the move: one answer for the Moves tab and for Your tries. */
const verdicts = new Map<string, TryMark>();
const listeners = new Set<() => void>();
const moveKey = (before: Chess, uci: string) => `${keyOf(before)}|${uci}`;
function remember(before: Chess, uci: string, mark: TryMark) {
  verdicts.set(moveKey(before, uci), mark);
  listeners.forEach((f) => f());
}
/** What a move came to, if it has been judged (`loss: 0` and no judgement: it gave nothing up). */
export const verdictOn = (before: Chess, uci: string): TryMark | undefined => verdicts.get(moveKey(before, uci));
/** Called when a move has been judged. Returns a function that stops it. */
export function onVerdict(f: () => void): () => void {
  listeners.add(f);
  return () => void listeners.delete(f);
}

/** Stockfish on one position, asked once a visit (a position is the end of one move and the start of the next). */
const evals = new Map<string, ReturnType<typeof evaluatePosition>>();
function evalOf(pos: Chess) {
  const key = keyOf(pos);
  let e = evals.get(key);
  if (!e) {
    e = evaluatePosition(makeFen(pos.toSetup()), JUDGE_DEPTH, 1, JUDGE_MS);
    evals.set(key, e);
    // (It couldn't say: asked again another time.)
    void e.then((r) => r || evals.delete(key));
  }
  return e;
}
const score = (e: Score): Score => (e.mate !== undefined ? { mate: e.mate } : { cp: e.cp ?? 0 });

/**
 * One move, either side's: by the tablebase where it can say, else by Stockfish. `background`: nobody's waiting for it
 * (the tablebase's questions wait for a drill being played).
 */
export async function judgeMove(before: Chess, uci: string, opts: { background?: boolean } = {}): Promise<TryMark | undefined> {
  const known = verdictOn(before, uci);
  if (known) return known;
  const played = playUci(before, uci);
  if (!played) return undefined;
  const after = played.pos as Chess;
  const mover = before.turn;
  const small = before.board.occupied.size() <= TB_PIECES;
  if (small) {
    const tb = await probe(makeFen(before.toSetup()), undefined, opts).catch(() => undefined);
    const best = tb?.moves[0];
    const mine = tb?.moves.find((m) => m.uci === played.uci);
    const had = best && afterMove(best);
    const left = mine && afterMove(mine);
    if (had && left) {
      const mark = { ...judgeOutcomes(had, left), best: best.uci, had, left };
      remember(before, uci, mark);
      return mark;
    }
  }
  const top = await evalOf(before);
  if (!top?.best) return undefined;
  let mark: TryMark = { loss: 0, best: top.best };
  if (top.best !== played.uci) {
    const end: Score | undefined = after.isCheckmate() ? { mate: mover === 'white' ? 1 : -1 } : after.isEnd() ? { cp: 0 } : undefined;
    const left = end ?? (await evalOf(after))?.eval;
    if (!left) return undefined;
    mark = { ...judgeChances(winFor(top.eval, mover), winFor(left, mover)), best: top.best, bestEval: score(top.eval), playedEval: score(left) };
  }
  // (With 7 pieces or fewer the tablebase has the last word: asked again once it answers.)
  if (!small) remember(before, uci, mark);
  return mark;
}

/* ------------------------------------------------------------- a try's moves */

const startOf = (t: Pick<EndgameTry, 'fen'>): Chess | undefined => {
  const setup = parseFen(t.fen);
  const start = setup.isOk ? Chess.fromSetup(setup.value) : undefined;
  return start?.isOk ? start.value : undefined;
};

/**
 * Does a try still want its moves judged? One from a practical drill that hasn't been, or only at the old depth (unless
 * you've written about it: its questions stay as they were). A drill against the tablebase judged them as they were
 * played, a lesson's position as it was answered.
 */
export const wantsJudging = (t: EndgameTry): boolean => !t.slips && !t.drillId.startsWith('v:') && (!t.marks || ((t.judgedTo ?? 0) < JUDGE_DEPTH && !Object.keys(t.thinking ?? {}).length));

/** A kept try's verdicts, for the analysis board's move list: nothing judged twice, and the same marks as in Your tries. */
export function knowTry(t: EndgameTry) {
  if (!t.marks || wantsJudging(t)) return;
  let pos = startOf(t);
  let yours = 0;
  for (let i = 0; pos && i < t.moves.length; i++) {
    for (const sl of t.slips ?? []) if (sl.at === i) remember(pos, sl.uci, sl.mark);
    if (pos.turn === t.you) yours++;
    // (A drill against the tablebase: the moves kept all held, and the other side never errs. Judged both ways: what
    // has no mark gave nothing up.)
    const mark: TryMark | undefined = t.marks[String(i)] ?? t.theirs?.[String(i)] ?? (t.slips || (t.theirs && pos.turn !== t.you && yours <= JUDGE_MOVES) ? { loss: 0 } : undefined);
    if (mark) remember(pos, t.moves[i], mark);
    pos = playUci(pos, t.moves[i])?.pos as Chess | undefined;
  }
}

const judging = new Map<string, Promise<void>>();

/** Judges a practical try's moves (yours and the other side's, from the start), once: what's being judged is asked once at a time. */
export function judgeTry(id: string): Promise<void> {
  let run = judging.get(id);
  if (!run) {
    run = judge(id).finally(() => judging.delete(id));
    judging.set(id, run);
  }
  return run;
}

async function judge(id: string) {
  const t = await db.endgameTries.get(id);
  if (!t || !wantsJudging(t)) return;
  let pos = startOf(t);
  if (!pos) return;
  const marks: Record<string, TryMark> = {};
  const theirs: Record<string, TryMark> = {};
  let yours = 0;
  for (let i = 0; i < t.moves.length; i++) {
    const mine: boolean = pos.turn === t.you;
    if (mine && ++yours > JUDGE_MOVES) break;
    const played = playUci(pos, t.moves[i]);
    if (!played) break;
    const mark = await judgeMove(pos, t.moves[i], { background: true });
    if (mark && mine) marks[String(i)] = mark;
    else if (mark?.judgement) theirs[String(i)] = mark;
    pos = played.pos as Chess;
  }
  // (Written about in the meantime: what you wrote about stays.)
  await db.transaction('rw', db.endgameTries, async () => {
    const now = await db.endgameTries.get(id);
    if (now && wantsJudging(now)) await db.endgameTries.update(id, { marks, theirs, judgedTo: JUDGE_DEPTH });
  });
}

/** Saves one answer at a try's moment (in a transaction, as a game's are). */
export async function saveTryThought(id: string, key: string, patch: Partial<MomentThought>) {
  await db.transaction('rw', db.endgameTries, async () => {
    const t = await db.endgameTries.get(id);
    if (!t) return;
    const prev = t.thinking?.[key] ?? {};
    await db.endgameTries.update(id, { thinking: { ...(t.thinking ?? {}), [key]: { ...prev, ...patch } } });
  });
}

/** Keeps the lines you tried on the analysis board with the try (each a path of moves from its start). */
export async function saveTryAnalysis(id: string, lines: string[]) {
  const t = await db.endgameTries.get(id);
  if (!t) return;
  const all = [...new Set([...(t.analysis ?? []), ...lines])];
  // (A line that's the start of another adds nothing.)
  const kept = all.filter((l) => !all.some((o) => o !== l && o.startsWith(`${l} `)));
  if (kept.length !== (t.analysis ?? []).length || kept.some((l, i) => l !== t.analysis?.[i])) await db.endgameTries.update(id, { analysis: kept });
}
