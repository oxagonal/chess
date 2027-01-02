/**
 * Which lines of an endgame drill you've already played, so the other side plays another one when the drill comes back
 * (or you get it wrong and it's back tomorrow). A drill is set up differently each time (lib/endgameVariants), so a
 * position counts as the same one mirrored, moved along the files or with the colors swapped. Pure.
 */
import type { Position } from 'chessops/chess';
import { playUci, posFromFen, type Color } from './chess';
import { keepersOf, letsQueen, materialTaken, queensAtOnce, type TbAnswer } from './endgame';
import type { EndgameTry } from './endgameTries';

/** A position, the same for its mirror image, moved along the files, and with the colors swapped (`you`: the side you play). */
export function sameKey(pos: Position, you: Color): string {
  const pieces = [...pos.board].map(([sq, p]) => ({ file: sq & 7, rank: you === 'white' ? sq >> 3 : 7 - (sq >> 3), what: `${p.color === you ? '' : '-'}${p.role}` }));
  const least = Math.min(...pieces.map((p) => p.file));
  const most = Math.max(...pieces.map((p) => p.file));
  const written = (file: (f: number) => number) =>
    pieces
      .map((p) => `${file(p.file)}${p.rank}${p.what}`)
      .sort()
      .join(' ');
  const [a, b] = [written((f) => f - least), written((f) => most - f)];
  return `${a < b ? a : b} ${pos.turn === you ? 'you' : 'they'}`;
}

/** The positions the other side's replies led to in these tries (sameKey), and in how many of them. */
export function playedReplies(tries: readonly Pick<EndgameTry, 'fen' | 'you' | 'moves'>[]): Map<string, number> {
  const times = new Map<string, number>();
  for (const t of tries) {
    let pos = posFromFen(t.fen);
    const here = new Set<string>();
    for (const uci of t.moves) {
      const theirs = pos && pos.turn !== t.you;
      pos = pos && playUci(pos, uci)?.pos;
      if (!pos) break;
      if (theirs) here.add(sameKey(pos, t.you));
    }
    for (const k of here) times.set(k, (times.get(k) ?? 0) + 1);
  }
  return times;
}

/** You have a choice of at least this many moves, and at most FEW of them, or one in SHARE, keep the goal. */
const CHOICE = 4;
const FEW = 2;
const SHARE = 3;
/**
 * A reply that tests you, though it isn't the best defense: you have a choice and only a few of your moves keep the
 * goal, more than taking what was left there, and it doesn't let you queen at once. Holding a draw, a check you can answer
 * wrong is a test too, with three moves to choose from. `next`: the position after it, your move.
 */
export function testsYou(next: Position, after: TbAnswer, goal: 'win' | 'draw'): boolean {
  const keep = keepersOf(after, goal);
  if (!keep.length || keep.length === after.moves.length || after.moves.length < (goal === 'draw' ? CHOICE - 1 : CHOICE) || (keep.length > FEW && keep.length * SHARE > after.moves.length)) return false;
  if (keep.every((m) => materialTaken(next, m.uci) > 0)) return false;
  return goal === 'draw' ? !letsQueen(next, after) : !queensAtOnce(next, after);
}
