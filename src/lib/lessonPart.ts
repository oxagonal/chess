/**
 * Which part of your training a lesson's position belongs to: Openings, Tactics, Positional or Endgames. Sorted by the
 * app with the rules your games' mistakes are sorted by, and yours to change:
 *   - the phase, as Lichess divides a game (lib/divider): few pieces left is Endgames, not out of the opening yet is
 *     Openings;
 *   - in the middlegame, lib/slipKinds' rules, asked as if the second-best move had been played: where that would have
 *     missed or allowed something it's Tactics, and so is a win of material; several moves about as good and nothing
 *     won is Positional;
 *   - a win by force counts as Tactics in the opening too (a trap, a piece left hanging), and a forced mate anywhere.
 * Pure.
 */
import type { Position } from 'chessops/chess';
import type { Color } from './chess';
import type { Stop } from './lessons';
import { lessonPos } from './lessons';
import { divide } from './divider';
import { LINE_GAIN, pointsFor } from './lineGain';
import { ONLY_MOVE_GAP, winFor } from './review';
import { MATE_SOON, settle, tellSlipWhy } from './slipKinds';
import type { Line } from './solutionTree';
import type { StudyTopic, Third } from './types';
import type { Phase } from './winback';

export type LessonPart = 'openings' | 'tactics' | 'positional' | 'endgames';
/** In the order they're offered. */
export const LESSON_PARTS: readonly LessonPart[] = ['openings', 'tactics', 'positional', 'endgames'];
export const PART_LABEL: Record<LessonPart, string> = { openings: 'Openings', tactics: 'Tactics', positional: 'Positional', endgames: 'Endgames' };

/** Where its time goes on the Plan tab: tactics is a third of its own, the others are topics of study. */
export const partThird = (p: LessonPart): { third: Third; topic?: StudyTopic } => (p === 'tactics' ? { third: 'tactics' } : { third: 'study', topic: p });

/** A position's phase by itself, with no game before it to go by. */
export function phaseAt(pos: Position): Phase {
  const d = divide([pos.board]);
  return d.end === 0 ? 'endgame' : d.middle === 0 ? 'middlegame' : 'opening';
}

/** Is there something to win by force, or one move that keeps things together? By Stockfish's best lines (the first two are used). */
function tactical(pos: Position, lines: readonly Line[]): { yes: boolean; wins: boolean } {
  const you = pos.turn;
  const [best, second] = lines;
  const base = pointsFor(pos, you);
  const gain = (l: Line | undefined) => (l ? (settle(pos, l.moves, you)?.material ?? base) - base : 0);
  // (Two moves that both get a piece back and leave you level: in the middle of a trade, not a win.)
  const back = gain(second) >= LINE_GAIN && base + gain(best) < LINE_GAIN;
  const wins = gain(best) >= LINE_GAIN && !back;
  // The mistakes' rules are for a move that cost something: with another move about as good, only a win makes it a tactic.
  if (!second?.moves[0] || winFor(best.eval, you) - winFor(second.eval, you) < ONLY_MOVE_GAP) return { yes: wins, wins };
  const { how } = tellSlipWhy({
    before: pos,
    played: second.moves[0],
    base,
    evalBefore: best.eval,
    evalAfter: second.eval,
    best: best.moves[0],
    bestLine: best.moves,
    second: second.eval,
    replyLine: second.moves.slice(1),
  });
  return { yes: how !== 'positional', wins };
}

/** A mate the side to move has within reach. */
const mates = (line: Line, you: Color) => !!line.eval.mate && Math.abs(line.eval.mate) <= MATE_SOON && line.eval.mate > 0 === (you === 'white');

/** The part a position belongs to, by Stockfish's best lines in it (best first). */
export function sortPosition(pos: Position, lines: readonly Line[]): LessonPart {
  const phase = phaseAt(pos);
  if (lines[0] && mates(lines[0], pos.turn)) return 'tactics';
  if (phase === 'endgame') return 'endgames';
  const t = lines[0]?.moves.length ? tactical(pos, lines) : undefined;
  if (phase === 'opening') return t?.yes && t.wins ? 'tactics' : 'openings';
  return t?.yes ? 'tactics' : 'positional';
}

/** What you've said about a video's positions, and what the app made of them, by the stop's id. */
export interface PartsSaid {
  /** Yours. */
  parts?: Record<string, LessonPart>;
  /** The app's, once you've answered the position. */
  sorted?: Record<string, LessonPart>;
}

export interface PartTag {
  label: string;
  /** Undefined: a middlegame position not answered yet. Which it is, tactics or not, would be a hint. */
  part?: LessonPart;
  /** You picked it. */
  yours?: boolean;
}

/** A position's tag: the one you gave it, else the app's once you've answered it, else what anyone sees from the board. */
export function partTag(stop: Pick<Stop, 'id' | 'key'>, said: PartsSaid | undefined, answered: boolean): PartTag {
  const yours = said?.parts?.[stop.id];
  if (yours) return { label: PART_LABEL[yours], part: yours, yours: true };
  const sorted = answered ? said?.sorted?.[stop.id] : undefined;
  if (sorted) return { label: PART_LABEL[sorted], part: sorted };
  const pos = lessonPos(stop.key);
  const phase = pos ? phaseAt(pos) : 'endgame';
  if (phase === 'middlegame') return { label: 'Middlegame' };
  const part = phase === 'opening' ? 'openings' : 'endgames';
  return { label: PART_LABEL[part], part };
}
