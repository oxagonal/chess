/**
 * Tactics you missed, brought back to solve again cold — spaced, not shown again right away: re-solving
 * after a delay is what makes it stick (retrieval practice); looking at the solution again only feels
 * like it does. A Lichess puzzle comes back after a day, and one clean solve (within your time per puzzle) and it's
 * done. A mistake from your game comes back after a day, then 3, and is done solved twice in a row. Missed again,
 * either starts over at a day. (One solve each, as fewer come back than anyone solves: twice, the pile only grew.) Pure.
 */
import type { LichessPuzzle } from './puzzle';
import type { PuzzleAttempt, StoredGame } from './types';
import type { Color } from './chess';
import { crucialSwings } from './quickReview';
import { judge, missedTactics, ONLY_MOVE_GAP, onlyMoveGap, winFor, withLiveEvals, type Judgement, type Score } from './review';
import { playSan, startPos } from './chess';
import { tokenizeMoveText } from './pgn';
import { GOOD_GUESS } from './modelStudy';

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
/** Solved this many times in a row (within your time) and a card is done: a mistake from your game twice, a Lichess puzzle once. */
export const SOLVES: Record<TacticCard['source'], number> = { game: 2, puzzle: 1 };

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
     * How the card is put: best, your position before the move, to play a move that holds (every card now).
     * punish: an older card, the position after your move, their punishment to find (then a better move); it's
     * put the new way by `reformed`, keeping its progress.
     */
    kind?: 'best' | 'punish';
    /**
     * Many moves held there and yours lost (a blunder, not a move that stood out). A miss there is their reply
     * not seen: a reason tapped means what it meant on the old "How could they punish…?" card (see tagCard).
     */
    held?: true;
    /** The evaluation after your move, with their best reply (White's view). */
    after?: Score;
    /** Their best line after your move, from their reply on (standard UCI), as far as it's known: a miss with your game's move plays it. */
    punishLine?: string[];
    /** punish (older cards): the engine's move before yours, shown once you'd found a better one. */
    betterMove?: string;
    /** What they actually replied in the game (did they find it?). */
    theyPlayed?: string;
    /** You tried to find a better move in the review and didn't: it comes first when due. */
    missed?: boolean;
    /**
     * The solution's other lines, each whole from your first move (standard UCI): replies of theirs you must have
     * seen besides the main line's, with the answer each needs (lib/solutionTree). The puzzle's own `solution` stays
     * the main line, all that an older version of the app on another device knows.
     */
    variations?: string[][];
    /** How the solution was worked out (LINE_VERSION: today's way; anything older is done again, see needsLine). */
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
  /** Done: solved SOLVES times in a row (or let go, below). Ask `isOpen`: a puzzle solved once before one was enough is done too. */
  retired?: boolean;
  /**
   * Let go by a clean start (lib/cleanStart), and when: it doesn't come back, but it wasn't solved either. `retired`
   * comes with it, so a device on an older version of the app leaves it alone too. Missed again, it's a card again.
   */
  letGo?: number;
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
    letGo: undefined,
  };
}

/** A card after you solve it again: `ok` — solved (a soft pass counts) within your time. */
export function reviewed(card: TacticCard, ok: boolean, now: number): TacticCard {
  if (!ok) return { ...card, step: 0, streak: 0, due: dueAfter(now, REVIEW_DAYS[0]), lastAt: now, retired: undefined, letGo: undefined };
  const streak = card.streak + 1;
  const step = Math.min(card.step + 1, REVIEW_DAYS.length - 1);
  return { ...card, streak, step, due: dueAfter(now, REVIEW_DAYS[step]), lastAt: now, retired: streak >= SOLVES[card.source] || undefined, letGo: undefined };
}

/** Solved as often as it takes. */
export const isDone = (c: Pick<TacticCard, 'source' | 'streak' | 'retired' | 'letGo'>) => !c.letGo && (!!c.retired || c.streak >= SOLVES[c.source]);
/** Still to solve: due now or coming back. */
export const isOpen = (c: Pick<TacticCard, 'source' | 'streak' | 'retired' | 'letGo'>) => !c.letGo && !isDone(c);

/** What your move in the game cost: the win chance it lost (0–100); undefined for a puzzle, or with nothing to go by. */
export function cardCost({ game: g }: Pick<TacticCard, 'game'>): number | undefined {
  return g?.best && g.after ? winFor(g.best, g.you) - winFor(g.after, g.you) : undefined;
}

/** What your move in the game was (??, ? or ?!), by the win chance it lost. */
export function cardJudgement(card: Pick<TacticCard, 'game'>): Judgement | undefined {
  const cost = cardCost(card);
  return cost === undefined ? undefined : judge(cost);
}

export const isDueCard = (c: TacticCard, now: number) => isOpen(c) && c.due <= now;

/**
 * Cards in the order a session takes them: your games' mistakes with the costliest first (equally costly, the ones you
 * tried to find a better move for in the review and missed), else as they come.
 */
export const inSessionOrder = (cards: readonly TacticCard[]) =>
  [...cards].sort((x, y) => (cardCost(y) ?? 0) - (cardCost(x) ?? 0) || Number(!!y.game?.missed) - Number(!!x.game?.missed));

/** While more missed puzzles than this wait, a block is only those: new ones would add to them faster than you solve them. */
export const AGAIN_FIRST = 30;

/** How many of a block's `size` puzzles are ones you missed, with `due` waiting: every other one, or each while more than AGAIN_FIRST wait. */
export function againInBlock(due: number, size: number): number {
  let n = 0;
  let last = false;
  for (let i = 0; i < size; i++) {
    last = due > n && (!last || due - n > AGAIN_FIRST);
    if (last) n++;
  }
  return n;
}

/** A mistake of yours in a game worth bringing back. */
export interface GameMistake {
  /** The move's index in the game. */
  ply: number;
  /** best: there was a move to find (it stood out); punish: many moves held and yours lost (the card says so: held). */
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
export const marked = (game: Pick<StoredGame, 'annotations'>, ply: number) => !!game.annotations?.[String(ply)]?.glyphs?.some((g) => g === '?' || g === '??');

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
 * yours lost. Either way its card is the position before your move. Engine moves can be missing (no engine there yet).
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

/** A card's move index in its game (`g:${gameId}:${ply}` — the game's id can hold colons): your move's. */
export const cardPly = (card: TacticCard) => Number(card.id.slice(card.id.lastIndexOf(':') + 1));

/** A game card from before blunders became punishment cards: sorted again by today's rules. */
export const needsUpgrade = (card: TacticCard) => card.source === 'game' && !!card.game && !card.game.kind;

/** An older game card put the old way, after your move (their punishment to find): to put the new way (reformed). */
export const needsReform = (card: TacticCard) => card.source === 'game' && card.game?.kind === 'punish';

/** Has what its card needs: the move to find from the position before yours. */
export const cardReady = (m: GameMistake) => !!m.best;

/**
 * One of your game's mistakes as a card, always the same way, whatever kind of mistake it was: your position
 * before the move, your move to play, and nothing said about what's there (in a game nobody tells you there's a
 * tactic, or that something hangs). The solution is the engine's move (made its whole line later, see
 * withSolutionLine); any move that holds counts. Their line after your move comes along for a miss to show.
 */
export function gameCard(game: StoredGame, m: GameMistake, now: number, merged = mergedReview(game)): TacticCard {
  const you = game.userColor;
  const id = `g:${game.id}:${m.ply}`;
  const line = merged?.lines?.[m.ply + 1];
  const punishLine = line?.length && (!m.reply || line[0] === m.reply) ? [...line] : m.reply ? [m.reply] : undefined;
  return {
    id,
    source: 'game',
    puzzle: {
      game: {
        id: game.id,
        pgn: game.sans.slice(0, m.ply).join(' '),
        players: [
          { color: 'white', name: game.white, rating: game.whiteElo },
          { color: 'black', name: game.black, rating: game.blackElo },
        ],
      },
      puzzle: { id, rating: 0, plays: 0, solution: [m.best!], themes: ['your game'], initialPly: m.ply - 1 },
    },
    game: {
      id: game.id,
      played: game.sans[m.ply],
      best: m.before,
      you,
      opponent: you === 'white' ? game.black : game.white,
      playedAt: game.playedAt,
      kind: 'best',
      ...(m.kind === 'punish' ? { held: true as const } : {}),
      after: m.after,
      ...(punishLine ? { punishLine } : {}),
      ...(game.sans[m.ply + 1] ? { theyPlayed: game.sans[m.ply + 1] } : {}),
      ...(game.thinking?.[String(m.ply)]?.found === false ? { missed: true } : {}),
    },
    step: 0,
    streak: 0,
    due: dueAfter(now, REVIEW_DAYS[0]),
    createdAt: now,
  };
}

/**
 * An older card put after your move ("How could they punish 17.Qa4?") put the new way: your position before the
 * move, the engine's better move to find (its whole line worked out again, see needsLine), their punishment kept
 * as the line a miss with your game's move shows. Everything it has done stays: when it's due, solved in a row
 * (won back at two), why you last missed it, retired. Pure; the card as it is when it isn't such a card, or has no
 * better move to put (sorted again by the engine then: upgradeGameCard).
 */
export function reformed(card: TacticCard): TacticCard {
  const g = card.game;
  if (!needsReform(card) || !g?.betterMove) return card;
  const ply = cardPly(card);
  const moves = tokenizeMoveText(card.puzzle.game.pgn);
  if (moves.length < ply) return card;
  const punishLine = card.puzzle.puzzle.solution.length ? [...card.puzzle.puzzle.solution] : undefined;
  const { betterMove, lineChecked: _line, ...rest } = g;
  return {
    ...card,
    puzzle: {
      ...card.puzzle,
      game: { ...card.puzzle.game, pgn: moves.slice(0, ply).join(' ') },
      puzzle: { ...card.puzzle.puzzle, solution: [betterMove], initialPly: ply - 1 },
    },
    game: { ...rest, kind: 'best', held: true, ...(punishLine ? { punishLine } : {}) },
  };
}

/** Put on the board the new way: every card but an older punishment card that couldn't be reformed yet. */
export const putBefore = (card: TacticCard) => !needsReform(card);

/**
 * Your first move on a game card, before anything is asked: the engine's (right, and the line goes on if it's a
 * tactic), the one you played in the game (a miss: no need to ask), or another (Stockfish judges it).
 */
export function firstMoveVerdict(uci: string, at: { engine?: string; played?: string }): 'engine' | 'played' | 'ask' {
  if (at.engine && uci === at.engine) return 'engine';
  if (at.played && uci === at.played) return 'played';
  return 'ask';
}

/**
 * Your mistakes in a game as cards — those the engine's move is known for. (Mistakes in your own games
 * show your real blind spots; Nate Solon saves them for spaced review.)
 */
export function gameCards(game: StoredGame, now: number): TacticCard[] {
  const merged = mergedReview(game);
  return gameMistakes(game)
    .filter(cardReady)
    .filter((m) => worthACard(game, m))
    .map((m) => gameCard(game, m, now, merged));
}

/** A win chance lost (0–100, by the side to move) that still counts as a good move in your game's position. */
export const GAME_MOVE_OK_LOSS = 10;
/**
 * A move that holds on a game card (a better move than your mistake): no worse than an inaccuracy next to the
 * engine's, the review's good-guess margin (lib/modelStudy GOOD_GUESS; Lichess calls a drop of 5 an inaccuracy).
 * 7.b3 at −1.4 next to 7.Qd1 at −0.35 is 9: it doesn't hold. Your mistake itself lost at least 10 (CARD_MIN_LOSS,
 * unless you marked it ? yourself), so a move let through is clearly better than it.
 */
export const BETTER_MOVE_OK_LOSS = GOOD_GUESS;

export { LINE_GAIN, LINE_MAX_PLIES, solutionLine } from './lineGain';

/**
 * How game cards' solutions are made now (see lineChecked): 4, the engine's line and the critical replies beside it
 * (lib/solutionTree); 3 and before, that one line, cut where it had won something or stopped asking for only moves.
 */
export const LINE_VERSION = 4;
/** A game card whose solution isn't made the current way yet (one a newer version of the app made is left as it is). */
export const needsLine = (card: TacticCard) => card.source === 'game' && !!card.game && !(Number(card.game.lineChecked) >= LINE_VERSION);

/** Every line a card's answer is checked against, the main one first (a leftover for another first move is dropped). */
export function solutionLines(card: TacticCard): string[][] {
  const main = card.puzzle.puzzle.solution;
  return [main, ...(card.game?.variations ?? []).filter((v) => v.length > 1 && v[0] === main[0])];
}
