/**
 * Endgame tries, kept (lib/endgameTries): saved as a drill ends, judged (a practical drill's moves by
 * the tablebase with 7 pieces or fewer, else by Stockfish, in the background), and what you write at
 * each mistake and blunder. Synced like the rest of your data.
 */
import { makeFen, parseFen } from 'chessops/fen';
import { Chess } from 'chessops/chess';
import { db } from '../db/db';
import { keyOf, playUci, type Color } from '../lib/chess';
import { afterMove } from '../lib/endgame';
import { playedReplies } from '../lib/endgameLines';
import { judgeChances, judgeOutcomes, tryId, type EndgameTry, type TryMark } from '../lib/endgameTries';
import type { MomentThought } from '../lib/threeWhys';
import { probe } from './tablebase';
import { analyseOnce, winChance, type MoveEval } from './engine';

/** The tablebase's limit. */
const TB_PIECES = 7;
/** Stockfish's depth judging a practical drill's moves (quick: it runs after the drill, in the background). */
const JUDGE_DEPTH = 12;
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

const judging = new Map<string, Promise<void>>();

/** Judges a try's moves (yours, from the start), once: what's being judged is asked once at a time. */
export function judgeTry(id: string): Promise<void> {
  let run = judging.get(id);
  if (!run) {
    run = judge(id).finally(() => judging.delete(id));
    judging.set(id, run);
  }
  return run;
}

/** For you, 0–100. */
const chanceFor = (e: MoveEval, you: Color) => (you === 'white' ? winChance(e) : 100 - winChance(e));

async function judge(id: string) {
  const t = await db.endgameTries.get(id);
  if (!t || t.marks) return;
  const setup = parseFen(t.fen);
  if (setup.isErr) return;
  const start = Chess.fromSetup(setup.value);
  if (start.isErr) return;
  let pos = start.value;
  const marks: Record<string, TryMark> = {};
  let yours = 0;
  for (let i = 0; i < t.moves.length && yours < JUDGE_MOVES; i++) {
    const played = playUci(pos, t.moves[i]);
    if (!played) break;
    if (pos.turn === t.you) {
      yours++;
      const mark = await judgeMove(pos, played.uci, played.pos, t.you);
      if (mark) marks[String(i)] = mark;
    }
    pos = played.pos;
  }
  await db.endgameTries.update(id, { marks });
}

/** One of your moves: by the tablebase where it can say, else by Stockfish. */
async function judgeMove(before: Chess, uci: string, after: Chess, you: Color): Promise<TryMark | undefined> {
  if (before.board.occupied.size() <= TB_PIECES) {
    const tb = await probe(makeFen(before.toSetup()), undefined, { background: true }).catch(() => undefined);
    const best = tb?.moves[0];
    const mine = tb?.moves.find((m) => m.uci === uci);
    const had = best && afterMove(best);
    const left = mine && afterMove(mine);
    if (had && left) return { ...judgeOutcomes(had, left), best: best.uci, had, left };
  }
  const [top] = await analyseOnce(keyOf(before), JUDGE_DEPTH, 1);
  if (!top) return undefined;
  const best = top.moves[0];
  if (best === uci) return { loss: 0, best };
  const [reply] = after.isEnd() ? [] : await analyseOnce(keyOf(after), JUDGE_DEPTH, 1);
  const afterEval: MoveEval | undefined = reply?.eval ?? (after.isCheckmate() ? { mate: after.turn === 'white' ? -1 : 1, depth: 0, source: 'local' } : after.isEnd() ? { cp: 0, depth: 0, source: 'local' } : undefined);
  if (!afterEval) return undefined;
  const j = judgeChances(chanceFor(top.eval, you), chanceFor(afterEval, you));
  const score = (e: MoveEval) => (e.mate !== undefined ? { mate: e.mate } : { cp: e.cp ?? 0 });
  return { ...j, best, bestEval: score(top.eval), playedEval: score(afterEval) };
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
