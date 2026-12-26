/**
 * The position on each row of Home's Today list (lib/todayPosition): for your games, the first game
 * mistake that's due, as the mistakes solver would serve it; for tactics, a puzzle you missed that's due
 * again, else the next puzzle the Tactics page would serve, if it's already here (Home never asks Lichess
 * just to draw a board). The pickers are pure; the hooks look up what they need.
 */
import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Position } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { db } from '../db/db';
import { fenOf, moveNumberPrefix, playSan, posFromFen, startPos } from '../lib/chess';
import { puzzleStart, type LichessPuzzle, type PuzzleDifficulty } from '../lib/puzzle';
import { cardPly, isDueCard, needsReform, reformed, type TacticCard } from '../lib/tacticCards';
import type { TodayPosition } from '../lib/todayPosition';
import type { EndgameProgress } from '../lib/endgame';
import { pickMoments } from '../lib/threeWhys';
import type { StoredGame } from '../lib/types';
import { blockInProgress, type Block } from '../services/exercises';
import { MiniBoard } from './MiniBoard';

/* ------------------------------------------------------------- picking */

/**
 * The first due card of a kind, in the solver's order: the mistakes you tried to find a better move for
 * in a review and missed first, then by when they came due.
 */
function firstDue(cards: TacticCard[], now: number, games: boolean): TacticCard | undefined {
  const due = cards.filter((c) => isDueCard(c, now) && (c.source === 'game') === games);
  return due.sort((x, y) => Number(!!y.game?.missed) - Number(!!x.game?.missed) || x.due - y.due || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))[0];
}

/** The first of your game mistakes that's due, as the mistakes solver would serve it. */
export const pickGameMistake = (cards: TacticCard[], now: number) => firstDue(cards, now, true);

/** The first puzzle you missed that's due to solve again (today's mix serves it first). */
export const pickSolveAgain = (cards: TacticCard[], now: number) => firstDue(cards, now, false);

/**
 * Lichess's next puzzles the Tactics page would serve from what's kept on this device: those of a block
 * under way, or of the last block when a new one would start. None for a run (Lichess's streak is
 * fetched as it goes), for a block of only cards, or for a block kept for another angle.
 */
export function cachedQueue(b: Block | null | undefined, at: { angle: string; level: PuzzleDifficulty; run: boolean }): LichessPuzzle[] {
  const going = blockInProgress(b ?? null);
  if (going ? going.run || going.mode === 'games' || going.mode === 'missed' : at.run) return [];
  const q = b?.queues;
  return q && q.angle === at.angle ? (q.byLevel[at.level] ?? []) : [];
}

/* ------------------------------------------------------------- captions */

const SHORT_DATE = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const LONG_DATE = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
/** "Dec 3" (with the year when it isn't this one). */
const dayOf = (t: number, now: number) => (new Date(t).getFullYear() === new Date(now).getFullYear() ? SHORT_DATE : LONG_DATE).format(new Date(t));

/** A missed puzzle's card: when you last missed it (solved since, the first miss is the one known). */
const missedOn = (c: TacticCard) => (c.streak > 0 ? c.createdAt : (c.lastAt ?? c.createdAt));

/** Your move in the game a mistake's card is about ("26...Qxa4"). */
export function playedMove(card: TacticCard): string | undefined {
  const g = card.game;
  if (!g?.played) return undefined;
  return `${moveNumberPrefix(cardPly(card), true)}${g.played}`;
}

/**
 * A puzzle (or a card) as a Today position: its position from your side, the move that led there, and what to do
 * there. A mistake from your game is put as the solver puts it: your position before the move, their move before it
 * the last one, and only "your move" (an older punishment card the new way too: lib/tacticCards reformed).
 */
export function puzzlePosition(p: LichessPuzzle, card: TacticCard | undefined, href: string, now: number): TodayPosition | undefined {
  const put = card && needsReform(card) ? reformed(card) : undefined;
  const start = puzzleStart(put && put !== card ? put.puzzle : p);
  if (!start) return undefined;
  const g = card?.game;
  if (card && g) {
    // (One still put after your move, its better move not known yet: the position before your move all the same.)
    const stillAfter = !!put && put === card;
    return {
      fen: fenOf(stillAfter ? start.before : start.pos),
      orientation: g.you,
      lastMove: stillAfter ? undefined : start.lastMove,
      // (Who it was against is on the card itself: a long username here would push the row wider than a phone.)
      caption: 'Your move, as in your game',
      href,
    };
  }
  return {
    fen: fenOf(start.pos),
    orientation: start.color,
    lastMove: start.lastMove,
    caption: card ? `Try it again: you missed it on ${dayOf(missedOn(card), now)}` : 'Solve this one',
    href,
  };
}

/**
 * An endgame from your games as a Today position (your games' row, when no mistake is due): its position from your
 * side and what to do there ("Play it out: White to win").
 */
export function endgamePosition(e: EndgameProgress, href: string): TodayPosition | undefined {
  if (!e.fen || !e.goal || !e.game) return undefined;
  const side = e.fen.split(' ')[1] === 'b' ? 'Black' : 'White';
  return { fen: e.fen, orientation: e.game.you, caption: `Play it out: ${side} to ${e.goal === 'win' ? 'win' : 'draw'}`, href };
}

/**
 * A game to review as a Today position (your games' row, once Win back is done): the first of its moments to look at,
 * as the review asks about it (before your move, their move the last one); without a computer review yet, how it ended.
 */
export function reviewPosition(g: Pick<StoredGame, 'sans' | 'userColor' | 'review' | 'thinking'>, href: string): TodayPosition | undefined {
  const moments = pickMoments(g.review, g.userColor, g.thinking);
  const upTo = moments[0]?.ply ?? g.sans.length;
  let pos = startPos();
  let lastMove: string | undefined;
  for (const san of g.sans.slice(0, upTo)) {
    const r = playSan(pos, san);
    if (!r) break;
    pos = r.pos;
    lastMove = r.uci;
  }
  if (!lastMove) return undefined;
  const caption = !moments.length ? 'How it ended' : moments.length === 1 ? 'One moment to look at' : `${moments.length} moments to look at, starting here`;
  return { fen: fenOf(pos), orientation: g.userColor, lastMove, caption, href };
}

/* ------------------------------------------------------------- hooks */

/** The first of `queue` not done before (Lichess can send the same ones again): null when there's none. */
export function useCachedPuzzle(queue: LichessPuzzle[]): LichessPuzzle | null | undefined {
  const head = queue.slice(0, 5);
  const ids = head.map((p) => p.puzzle.id);
  return useLiveQuery(async () => {
    if (!head.length) return null;
    const done = new Set((await db.puzzleLog.where('puzzleId').anyOf(ids).toArray()).map((a) => a.puzzleId));
    return head.find((p) => !done.has(p.puzzle.id)) ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join()]);
}


/* ------------------------------------------------------------- the board */

/** A FEN's board (a pawn structure without kings still shows, though chessops won't play from it). */
function boardOf(fen: string): Position | undefined {
  const pos = posFromFen(fen);
  if (pos) return pos;
  const setup = parseFen(fen.trim().split(/\s+/).length === 4 ? `${fen.trim()} 0 1` : fen.trim());
  return setup.isOk ? ({ board: setup.value.board } as unknown as Position) : undefined;
}

/** A Today row's position, small: one tap to work on it. `bare`: just the board (inside a link of its own). */
export function TodayBoard({ p, bare = false }: { p: TodayPosition; bare?: boolean }) {
  const pos = useMemo(() => boardOf(p.fen), [p.fen]);
  if (!pos) return bare ? <EmptyBoard /> : null;
  const board = <MiniBoard pos={pos} orientation={p.orientation} lastMove={p.lastMove} size="fill" />;
  if (bare) return board;
  return (
    <a className="today-board" href={p.href} onClick={p.onClick} title={p.caption} aria-label={p.caption}>
      {board}
    </a>
  );
}

/** A board with nothing on it: the place of a row's position when there's none to show. */
export function EmptyBoard() {
  return <MiniBoard pos={EMPTY} orientation="white" size="fill" />;
}
const EMPTY = { board: { [Symbol.iterator]: function* () {} } } as unknown as Position;
