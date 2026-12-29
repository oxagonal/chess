/**
 * A rematch: a game you lost after being clearly better, played on from your move that let it go (pages/PlayOut, against
 * Maia at their rating). Won from there, the game says so in your list. Pure.
 */
import { MAIA_RATINGS } from './maia';
import { standing, type Opponent } from './playOut';
import { winFor } from './review';
import { onLichessScale } from './slipKinds';
import type { StoredGame } from './types';

/** Clearly better: this win chance for you (about +2.3). */
const BETTER = 70;

export interface Rematch {
  /** Your move that let it go: the rematch starts before it. */
  ply: number;
  /** How you stood there: "clearly better", "winning". */
  stood: string;
}

/**
 * Where a lost game's rematch starts: the last of your moves that took you from clearly better to not. The last, so it's
 * the one the game never came back from. Undefined: not a loss, never clearly better, or lost on the clock while still ahead.
 */
export function rematchOf(game: Pick<StoredGame, 'userColor' | 'userScore' | 'review'>): Rematch | undefined {
  const { userColor: you, userScore, review: r } = game;
  if (userScore !== 0 || !r?.evals || r.complete === false) return undefined;
  // (Still clearly better at the end: the clock lost it, whatever dips there were on the way.)
  const end = r.evals.filter((e) => !!e).at(-1);
  if (end && winFor(end, you) >= BETTER) return undefined;
  for (let ply = r.evals.length - 2; ply >= 0; ply--) {
    const [before, after] = [r.evals[ply], r.evals[ply + 1]];
    if ((ply % 2 === 0) !== (you === 'white') || !before || !after) continue;
    if (winFor(before, you) >= BETTER && winFor(after, you) < BETTER) return { ply, stood: standing(before, you) };
  }
  return undefined;
}

/** Their rating as one of Maia's, when the game has it. */
export function theirMaiaRating(game: Pick<StoredGame, 'userColor' | 'whiteElo' | 'blackElo' | 'source'>): number | undefined {
  const elo = game.userColor === 'white' ? game.blackElo : game.whiteElo;
  if (!elo || elo <= 0) return undefined;
  const r = Math.round(onLichessScale(elo, game.source) / 100) * 100;
  return Math.min(MAIA_RATINGS[MAIA_RATINGS.length - 1], Math.max(MAIA_RATINGS[0], r));
}

/** A rematch won, kept with the game. */
export interface RematchWon {
  at: number;
  ply: number;
  against: Opponent;
}

/** "Won the rematch from move 16, against Maia 1500". */
export const rematchTitle = (w: RematchWon) => `You won the rematch from move ${Math.floor(w.ply / 2) + 1}, against ${w.against === 'stockfish' ? 'Stockfish' : `Maia ${w.against}`}`;
