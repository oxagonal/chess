/**
 * Tactics you missed, brought back to solve again cold — spaced, not shown again right away: re-solving
 * after a delay is what makes it stick (retrieval practice); looking at the solution again only feels
 * like it does. A card comes back after 1 day, then 3, 7 and 30; solved twice in a row within your time
 * per puzzle, it's done; missed again, it starts over at a day. Pure.
 */
import type { LichessPuzzle } from './puzzle';
import type { PuzzleAttempt, StoredGame } from './types';
import type { Color } from './chess';
import { crucialSwings } from './quickReview';
import { missedTactics, ONLY_MOVE_GAP, onlyMoveGap, winFor, withLiveEvals, type Score } from './review';
import { playSan, startPos } from './chess';

/** Why a puzzle was missed (the tap after a miss) — the pattern says what to work on. */
export type MissReason = NonNullable<PuzzleAttempt['reason']>;

export const MISS_REASONS: { key: MissReason; label: string; tip: string }[] = [
  { key: 'unseen', label: "Didn't see the move", tip: 'Before anything else, look at every check, capture and threat — yours first.' },
  { key: 'defence', label: 'Missed their defense', tip: "Before you commit, look for their checks, captures and threats at each step — their best reply, not the one you hope for." },
  { key: 'calc', label: 'Miscalculated', tip: 'One move at a time: picture each position you reach before going on, and write the line down to the end.' },
  { key: 'short', label: "Didn't calculate far enough", tip: "Don't stop at a capture or a check: go on until nothing hangs and they have no checks, captures or threats left, then judge the position." },
  { key: 'eval', label: 'Misjudged the end', tip: "At the end of the line, count the material and look for their counterplay before calling it winning." },
  { key: 'rushed', label: 'Rushed', tip: 'Use your time per puzzle: commit only when the line is clear to the end.' },
];

/** Days until a card comes back, by how many times in a row it's been solved. */
export const REVIEW_DAYS = [1, 3, 7, 30];
/** Solved this many times in a row (within your time) and a card is done. */
export const RETIRE_AFTER = 2;

const DAY = 86_400_000;

export interface TacticCard {
  /** `p:${puzzleId}` for a Lichess puzzle, `g:${gameId}:${ply}` for a mistake in one of your games. */
  id: string;
  source: 'puzzle' | 'game';
  /** The position to solve, as a puzzle (a game's: its moves up to there, the engine's move as the answer). */
  puzzle: LichessPuzzle;
  /** A mistake from your game: what you played, the evaluation with best play (White's view), against whom. */
  game?: {
    id: string;
    played: string;
    /** The evaluation with best play before your move (White's view) — what a better move is judged by. */
    best?: Score;
    you: Color;
    opponent: string;
    playedAt: number;
    /**
     * best: find the move that was there (it stood out — a missed tactic). punish: a blunder where many
     * moves held — find their reply that punishes it (from your side of the board), then a better move.
     */
    kind?: 'best' | 'punish';
    /** The evaluation after your move, with their best reply (White's view). */
    after?: Score;
    /** punish: the engine's move before yours, shown once you've found a better one. */
    betterMove?: string;
    /** punish: what they actually replied in the game (did they find it?). */
    theyPlayed?: string;
    /** You tried to find a better move in the review and didn't: it comes first when due. */
    missed?: boolean;
    /** The solution has been made the engine's whole line (solutionLine), not just its first move. */
    /**
     * true: the solution has been made the engine's whole line; LINE_VERSION: and cut where your move
     * stops being the only good one (as a Lichess puzzle ends).
     */
    lineChecked?: boolean | number;
  };
  reason?: MissReason;
  /** Index into REVIEW_DAYS of the wait before it's due. */
  step: number;
  /** Solved within your time, in a row, since the last miss. */
  streak: number;
  /** When it comes back (the start of that day). */
  due: number;
  createdAt: number;
  lastAt?: number;
  /** Done: solved RETIRE_AFTER times in a row. */
  retired?: boolean;
  modifiedAt?: number;
}

/** Midnight (local) of the day `t` is in. */
export function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** `days` days after the start of `t`'s day — from then on it's due (tomorrow, not in 24 hours). */
const dueAfter = (t: number, days: number) => startOfDay(t) + days * DAY + (new Date(t).getTimezoneOffset() - new Date(startOfDay(t) + days * DAY).getTimezoneOffset()) * 60_000;

export const cardId = (puzzleId: string) => `p:${puzzleId}`;

/** A puzzle you just missed, as a card (or the one you had for it, back to the start). */
export function missedCard(puzzle: LichessPuzzle, now: number, had?: TacticCard): TacticCard {
  return {
    ...(had ?? {}),
    id: cardId(puzzle.puzzle.id),
    source: 'puzzle',
    puzzle,
    step: 0,
    streak: 0,
    due: dueAfter(now, REVIEW_DAYS[0]),
    createdAt: had?.createdAt ?? now,
    lastAt: now,
    retired: undefined,
  };
}

/** A card after you solve it again: `ok` — solved (a soft pass counts) within your time. */
export function reviewed(card: TacticCard, ok: boolean, now: number): TacticCard {
  if (!ok) return { ...card, step: 0, streak: 0, due: dueAfter(now, REVIEW_DAYS[0]), lastAt: now };
  const streak = card.streak + 1;
  const step = Math.min(card.step + 1, REVIEW_DAYS.length - 1);
  return { ...card, streak, step, due: dueAfter(now, REVIEW_DAYS[step]), lastAt: now, retired: streak >= RETIRE_AFTER || undefined };
}

export const isDueCard = (c: TacticCard, now: number) => !c.retired && c.due <= now;

/** Cards in the order a session takes them: the mistakes you tried to find a better move for in a review and missed first, else as they come. */
export const inSessionOrder = (cards: readonly TacticCard[]) => [...cards].sort((x, y) => Number(!!y.game?.missed) - Number(!!x.game?.missed));

/** A mistake of yours in a game worth bringing back. */
export interface GameMistake {
  /** The move's index in the game. */
  ply: number;
  /** best: there was a move to find; punish: many moves held, yours lost — find their punishment. */
  kind: 'best' | 'punish';
  /** The engine's move before yours, and the evaluation with it (White's view). */
  best?: string;
  before?: Score;
  /** Their best reply after your move (the punishment), and the evaluation with it. */
  reply?: string;
  after?: Score;
}

/** You were at least this well off (win chance) before your move: likely there was a move to find. */
const WAS_BETTER = 65;

/**
 * A move of yours is worth a card only if it lost at least this much win chance (Lichess's mistake):
 * two pawns given back at +9 changes nothing, however big it looks in centipawns.
 */
export const CARD_MIN_LOSS = 10;

/**
 * Already lost before the move (your win chance with best play below this, about −2.3 or worse):
 * every move loses there, so there's no punishment worth finding and no better move to learn.
 */
export const ALREADY_LOST = 30;

/** You marked the move ? or ?? yourself: a card whatever the engine says. */
const marked = (game: StoredGame, ply: number) => !!game.annotations?.[String(ply)]?.glyphs?.some((g) => g === '?' || g === '??');

/**
 * Not a mistake worth a card: the engine's own move (a drop in the numbers there is two searches
 * disagreeing), one that cost less than a mistake's worth of win chance (a won position still won), or
 * one in a position that was lost already.
 */
function notAMistake(game: StoredGame, ply: number, engineMove: string | undefined, before: Score | undefined, after: Score | undefined): boolean {
  if (marked(game, ply)) return false;
  if (engineMove && engineMove === ucisOf(game.sans.slice(0, ply + 1))[ply]) return true;
  if (before && winFor(before, game.userColor) < ALREADY_LOST) return true;
  return !!before && !!after && winFor(before, game.userColor) - winFor(after, game.userColor) < CARD_MIN_LOSS;
}

/** Worth a card, as far as the engine has looked: see notAMistake. */
export const worthACard = (game: StoredGame, m: GameMistake) => !notAMistake(game, m.ply, m.best, m.before, m.after);

/** A card made before cards had to be real mistakes (a swing at +9, the engine's own move, a lost position): to drop. */
export function staleGameCard(card: TacticCard, game: StoredGame): boolean {
  const g = card.game;
  if (card.source !== 'game' || !g) return false;
  const ply = cardPly(card);
  const engineMove = g.kind === 'punish' ? g.betterMove : card.puzzle.puzzle.solution[0];
  return notAMistake(game, ply, engineMove, g.best, g.after);
}

/**
 * Your mistakes in a game worth solving again: your crucial swings in the quick review (with what the
 * Stockfish box found deeper, or without a computer review at all), the tactics you missed, and the
 * moves you marked ? or ?? yourself, and your blunders they let you off (their missed tactics). Each is a missed tactic — one move stood out (above the second
 * best, when that's known; else you were clearly better) — or a blunder, where many moves held and
 * yours lost: then the card is their punishment. Engine moves can be missing (no engine there yet).
 */
export function gameMistakes(game: StoredGame): GameMistake[] {
  const you = game.userColor;
  const merged = mergedReview(game);
  const out = new Map<number, GameMistake>();
  const at = (ply: number, kind?: GameMistake['kind']) => mistakeAt(game, ply, kind, merged);
  const mine = (ply: number) => ply > 0 && ply < game.sans.length && (ply % 2 === 0 ? 'white' : 'black') === you;
  if (merged) {
    for (const s of crucialSwings(merged, game.timeClass, 8)) if (s.mover === you && mine(s.ply)) out.set(s.ply, at(s.ply));
    // (A strong positional move isn't a missed tactic — its swing, if big, is a mistake card anyway.)
    for (const t of missedTactics(merged, ucisOf(game.sans)).filter((x) => x.tactic !== false)) {
      if (t.mover === you && mine(t.ply) && !out.has(t.ply)) out.set(t.ply, at(t.ply, 'best'));
      // Their missed tactic: your move before it was a blunder they let you off — find the punishment.
      else if (t.mover !== you && mine(t.ply - 1) && !out.has(t.ply - 1)) out.set(t.ply - 1, at(t.ply - 1, 'punish'));
    }
  }
  for (const k of Object.keys(game.annotations ?? {})) {
    const ply = Number(k);
    if (!mine(ply) || out.has(ply) || !marked(game, ply)) continue;
    out.set(ply, at(ply));
  }
  return [...out.values()].filter((m) => worthACard(game, m)).sort((x, y) => x.ply - y.ply);
}

const mergedReview = (game: StoredGame) => withLiveEvals(game.review, game.liveEvals, game.sans.length + 1, ucisOf(game.sans), game.bestLines);

/**
 * Your move at `ply` as a mistake: a missed tactic if one move stood out (above the second best, when
 * that's known; else you were clearly better), else a blunder where many moves held.
 */
export function mistakeAt(game: StoredGame, ply: number, kind?: GameMistake['kind'], merged = mergedReview(game)): GameMistake {
  const before = merged?.evals[ply] ?? undefined;
  const gap = merged ? onlyMoveGap(merged, ply) : undefined;
  const stoodOut = gap !== undefined ? gap >= ONLY_MOVE_GAP : before !== undefined && winFor(before, game.userColor) >= WAS_BETTER;
  return {
    ply,
    // (A move that ended the game, such as a stalemate, has no reply to punish it with: find the better move instead.)
    kind: kind ?? (stoodOut || endsTheGame(game, ply) ? 'best' : 'punish'),
    best: merged?.best[ply] ?? undefined,
    before,
    reply: merged?.best[ply + 1] ?? undefined,
    after: merged?.evals[ply + 1] ?? undefined,
  };
}

/** Your move at `ply` ended the game (stalemate, mate, nothing left to mate with): no reply comes after it. */
export function endsTheGame(game: Pick<StoredGame, 'sans'>, ply: number): boolean {
  let pos = startPos();
  for (let i = 0; i <= ply && i < game.sans.length; i++) {
    const r = playSan(pos, game.sans[i]);
    if (!r) return false;
    pos = r.pos;
  }
  return ply < game.sans.length && pos.isEnd();
}

/** The game's moves in standard UCI. */
function ucisOf(sans: readonly string[]): string[] {
  const out: string[] = [];
  let pos = startPos();
  for (const san of sans) {
    const r = playSan(pos, san);
    if (!r) break;
    out.push(r.uci);
    pos = r.pos;
  }
  return out;
}

/** A card's move index in its game (`g:${gameId}:${ply}` — the game's id can hold colons). */
export const cardPly = (card: TacticCard) => Number(card.id.slice(card.id.lastIndexOf(':') + 1));

/** A game card from before blunders became punishment cards: sorted again by today's rules. */
export const needsUpgrade = (card: TacticCard) => card.source === 'game' && !!card.game && !card.game.kind;

/** Has what its card needs: the move to find (best), or their reply (punish). */
export const cardReady = (m: GameMistake) => (m.kind === 'best' ? !!m.best : !!m.reply);

/**
 * One of your game's mistakes as a card. best: the position before your move, "what should you have
 * played?" punish: the position after it, their move to find — the board from your side — then a
 * better move of yours.
 */
export function gameCard(game: StoredGame, m: GameMistake, now: number): TacticCard {
  const you = game.userColor;
  const id = `g:${game.id}:${m.ply}`;
  const punish = m.kind === 'punish';
  return {
    id,
    source: 'game',
    puzzle: {
      game: {
        id: game.id,
        pgn: game.sans.slice(0, punish ? m.ply + 1 : m.ply).join(' '),
        players: [
          { color: 'white', name: game.white, rating: game.whiteElo },
          { color: 'black', name: game.black, rating: game.blackElo },
        ],
      },
      puzzle: { id, rating: 0, plays: 0, solution: [punish ? m.reply! : m.best!], themes: ['your game'], initialPly: punish ? m.ply : m.ply - 1 },
    },
    game: {
      id: game.id,
      played: game.sans[m.ply],
      best: m.before,
      you,
      opponent: you === 'white' ? game.black : game.white,
      playedAt: game.playedAt,
      kind: m.kind,
      after: m.after,
      ...(punish ? { betterMove: m.best, theyPlayed: game.sans[m.ply + 1] } : {}),
      ...(game.thinking?.[String(m.ply)]?.found === false ? { missed: true } : {}),
    },
    step: 0,
    streak: 0,
    due: dueAfter(now, REVIEW_DAYS[0]),
    createdAt: now,
  };
}

/**
 * Your mistakes in a game as cards — those the engine's move is known for. (Mistakes in your own games
 * show your real blind spots; Nate Solon saves them for spaced review.)
 */
export function gameCards(game: StoredGame, now: number): TacticCard[] {
  return gameMistakes(game)
    .filter(cardReady)
    .filter((m) => worthACard(game, m))
    .map((m) => gameCard(game, m, now));
}

/** A win chance lost (0–100, by the side to move) that still counts as a good move in your game's position. */
export const GAME_MOVE_OK_LOSS = 10;
/**
 * A better move than your mistake: no worse than an inaccuracy next to the engine's (Lichess calls a
 * drop of 5 an inaccuracy). 7.b3 at −1.4 next to 7.Qd1 at −0.35 is 9: not a better move.
 */
export const BETTER_MOVE_OK_LOSS = 5;

export { LINE_GAIN, LINE_MAX_PLIES, solutionLine } from './lineGain';

/** How game cards' solutions are made now (see lineChecked). */
export const LINE_VERSION = 3;
/** A game card whose solution isn't made the current way yet (only the engine's first move, not cut to only moves, or a quiet line stopped after one move). */
export const needsLine = (card: TacticCard) => card.source === 'game' && !!card.game && card.game.lineChecked !== LINE_VERSION;
