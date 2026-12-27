/**
 * Cards of tactics to solve again (missed puzzles, mistakes in your games): adding your game's mistakes,
 * and judging a move in a game position that isn't the engine's — your games aren't curated puzzles,
 * so another good move counts too.
 */
import { db } from '../db/db';
import { keyOf, legalDests, playSan, playUci, posFromFen, startPos, type Color } from '../lib/chess';
import { winChanceOf, type Score } from '../lib/review';
import { cardPly, cardReady, GAME_MOVE_OK_LOSS, gameCard, inSessionOrder, isDueCard, isOpen, LINE_VERSION, mistakeAt, needsLine, needsReform, needsUpgrade, reformed, staleGameCard, worthACard, type GameMistake, type TacticCard } from '../lib/tacticCards';
import { comesBack, mistakesByCost } from '../lib/comeBack';
import { markQuiet } from '../db/changes';
import { isOnlyMove, onlyMovesLine, type TopTwo } from '../lib/lineGain';
import { solutionTree, type Ask, type SolutionTree } from '../lib/solutionTree';
import { afterGameMove, theirPuzzle } from '../lib/theirTactic';
import type { Position } from 'chessops/chess';
import { type LichessPuzzle, puzzleStart } from '../lib/puzzle';
import type { StoredGame } from '../lib/types';
import { replayOf } from '../lib/winback';
import { analyseInBackground, analyseOnce, cloudLines, searchAhead, type EngineLine } from './engine';

/** A Stockfish search, once: analyseOnce, or analyseInBackground for work done ahead. */
type Search = (key: string, depth: number, multiPv: number, searchMoves?: string[]) => Promise<EngineLine[]>;

/** The engine's best move in a position, and its evaluation (White's view): Lichess's cloud analysis, else here. */
async function engineAt(key: string, search: Search = analyseOnce): Promise<{ best: string; eval: Score } | undefined> {
  const lines = (await cloudLines(key).catch(() => undefined)) ?? (await search(key, 16, 1));
  const top = lines?.[0];
  return top?.moves[0] ? { best: top.moves[0], eval: { cp: top.eval.cp, mate: top.eval.mate } } : undefined;
}

/**
 * The mistakes of a game that come back (lib/comeBack: the two that cost most, and any you marked) as cards, due from
 * tomorrow; the engine is asked for what the review didn't look at. The ones it has already stay as they are. How many
 * were added.
 */
export async function addGameCards(game: StoredGame): Promise<number> {
  const now = Date.now();
  const keys = keysOf(game);
  const have = new Set(await cardPlies(game.id));
  const cards: TacticCard[] = [];
  for (const m of mistakesByCost(game)) {
    if (!comesBack(game, m.ply, have)) continue;
    await fillFromEngine(m, keys);
    if (!cardReady(m) || !worthACard(game, m)) continue;
    cards.push(gameCard(game, m, now));
    have.add(m.ply);
  }
  return putGameCards(game, cards);
}

/** The moves of a game (their index) with a card, whatever became of it. */
const cardPlies = async (gameId: string) => (await db.tacticCards.where('id').startsWith(`g:${gameId}:`).primaryKeys()).map((id) => Number(id.slice(id.lastIndexOf(':') + 1)));

/** Adds these cards of a game, unless others came first meanwhile (Done reviewing and the review's own line both add them). */
export async function putGameCards(game: StoredGame, cards: readonly TacticCard[]): Promise<number> {
  if (!cards.length) return 0;
  return db.transaction('rw', db.tacticCards, async () => {
    const have = new Set(await cardPlies(game.id));
    let added = 0;
    for (const c of cards) {
      if (!comesBack(game, cardPly(c), have)) continue;
      await db.tacticCards.put(c);
      have.add(cardPly(c));
      added++;
    }
    return added;
  });
}

/** How many puzzles you missed are due to solve again. */
export async function missedWaiting(): Promise<number> {
  const now = Date.now();
  return (await db.tacticCards.where('due').belowOrEqual(now).toArray()).filter((c) => c.source === 'puzzle' && isDueCard(c, now)).length;
}

/** Lets these go, or brings them back (lib/cleanStart), as they are stored now: one solved or missed meanwhile stays as it is. */
export async function letGoCards(ids: readonly string[], at: number | undefined): Promise<void> {
  await db.transaction('rw', db.tacticCards, async () => {
    const now = (await db.tacticCards.bulkGet([...ids])).filter((c) => !!c);
    await db.tacticCards.bulkPut(now.filter((c) => (at ? isOpen(c) : !!c.letGo)).map((c) => ({ ...c, retired: at ? true : undefined, letGo: at })));
  });
}

let pruning: Promise<string[]> | undefined;
/**
 * Once a session: drop the game cards that aren't real mistakes (made by an older rule: a swing in a
 * position that stayed won, the engine's own move, or a move in a position already lost), and put the older
 * punishment cards the new way (reformCards). The ids that went (the same answer to every caller).
 */
export function pruneGameCards(): Promise<string[]> {
  pruning ??= prune().catch(() => []);
  return pruning;
}

async function prune(): Promise<string[]> {
  const cards = await db.tacticCards.where('id').startsWith('g:').toArray();
  const games = new Map<string, StoredGame | undefined>();
  const stale: string[] = [];
  for (const c of cards) {
    const id = c.game?.id;
    if (!id) continue;
    if (!games.has(id)) games.set(id, await db.games.get(id));
    const game = games.get(id);
    if (game && staleGameCard(c, game)) stale.push(c.id);
  }
  if (stale.length) await db.tacticCards.bulkDelete(stale);
  await reformCards(cards.filter((c) => needsReform(c) && !stale.includes(c.id)).map((c) => c.id)).catch(() => undefined);
  return stale;
}

/**
 * Older punishment cards (the position after your move) put the new way, the position before it (lib/tacticCards
 * reformed), with everything they've done kept. Each is stamped a millisecond after the copy it was made from,
 * not now: so it takes the place of that copy on every device (sync keeps the newer), while anything done to the
 * card on another device since (solved, missed) is newer still and wins, to be put the new way here in turn.
 * Those with no better move stored wait for the engine (prepareGameCard). The cards as they are now.
 */
export async function reformCards(ids: readonly string[]): Promise<TacticCard[]> {
  if (!ids.length) return [];
  return db.transaction('rw', db.tacticCards, async (tx) => {
    markQuiet(tx);
    const out: TacticCard[] = [];
    for (const id of ids) {
      const now = await db.tacticCards.get(id);
      if (!now) continue;
      let next = reformed(now);
      if (next !== now) {
        next = { ...next, modifiedAt: (now.modifiedAt ?? 0) + 1 };
        await db.tacticCards.put(next);
      }
      out.push(next);
    }
    return out;
  });
}

/** Each position's key in a game, from the start. */
function keysOf(game: StoredGame): string[] {
  const keys: string[] = [];
  let pos = startPos();
  keys.push(keyOf(pos));
  for (const san of game.sans) {
    const r = playSan(pos, san);
    if (!r) break;
    pos = r.pos;
    keys.push(r.key);
  }
  return keys;
}

/**
 * What the engine hasn't looked at yet: the move to find before yours (the card needs it), their reply after it
 * (a miss with your move shows it). False if it couldn't say the move to find (no answer).
 */
async function fillFromEngine(m: GameMistake, keys: string[], search: Search = analyseOnce): Promise<boolean> {
  let answered = true;
  if ((!m.best || !m.before) && keys[m.ply]) {
    const e = await engineAt(keys[m.ply], search);
    if (e) [m.best, m.before] = [m.best ?? e.best, m.before ?? e.eval];
    else answered = false;
  }
  if ((!m.reply || !m.after) && keys[m.ply + 1]) {
    const e = await engineAt(keys[m.ply + 1], search);
    if (e) [m.reply, m.after] = [m.reply ?? e.best, m.after ?? e.eval];
  }
  return answered;
}

/**
 * A game card that isn't put today's way, sorted again by today's rules and put the new way (your position before
 * the move), keeping its progress (saved): one from before cards had kinds, or an older punishment card with no
 * better move stored. As it was if its game is gone or the engine can't say.
 */
export async function upgradeGameCard(card: TacticCard, search: Search = analyseOnce): Promise<TacticCard> {
  const game = card.game && (await db.games.get(card.game.id));
  // (An older punishment card with no better move stored: only its game says what to find. Without it, as it was.)
  if (!game && needsReform(card)) return card;
  let next: TacticCard = { ...card, game: { ...card.game!, kind: 'best' } };
  if (game) {
    // (An older punishment card stays a blunder where many moves held: held, as its reasons were tapped.)
    const m = mistakeAt(game, cardPly(card), needsReform(card) ? 'punish' : undefined);
    // (No answer, e.g. Stockfish wouldn't start offline: as it was, unsaved, to be done again next time.)
    if (!(await fillFromEngine(m, keysOf(game), search).catch(() => false))) return card;
    if (cardReady(m)) next = gameCard(game, m, card.createdAt);
    else if (needsReform(card)) return card;
  }
  // (With its progress as it is now: it may have been solved, or synced, while the engine looked.)
  return saveOver(card.id, (now) => ({ ...next, step: now.step, streak: now.streak, due: now.due, createdAt: now.createdAt, lastAt: now.lastAt, reason: now.reason, retired: now.retired, letGo: now.letGo }), next);
}

/**
 * A card brought up to date by `change`, from the one stored now — not the copy the engine started from,
 * so what happened meanwhile (solved, synced from another device) stays. One deleted meanwhile (pruned)
 * isn't brought back: `gone` is what to go on with.
 */
async function saveOver(id: string, change: (now: TacticCard) => TacticCard | undefined, gone: TacticCard): Promise<TacticCard> {
  return db.transaction('rw', db.tacticCards, async () => {
    const now = await db.tacticCards.get(id);
    const next = now && change(now);
    if (!now || !next) return now ?? gone;
    await db.tacticCards.put(next);
    return next;
  });
}

/** How deep Stockfish looks here to judge a move of yours (deep enough for a trap a few moves on). */
export const JUDGE_DEPTH = 20;
/**
 * A move is judged at once from the search ahead (below) once that search is this deep, done or still deepening
 * (most moves are judged that way: you think longer than it takes); else the question about it is asked side by
 * side, given JUDGE_TIME_MS to get to JUDGE_DEPTH and taken from JUDGE_MIN_DEPTH. Deeper always wins: the search
 * ahead goes on to JUDGE_DEPTH while you think, and a slow device gets the time it needs to reach the least depth.
 */
export const JUDGE_MIN_DEPTH = 14;
export const JUDGE_TIME_MS = 1500;

/** Your move's evaluation and the engine's choice's, from one analysis (so they compare fairly), with your move's line. */
export async function sideBySide(key: string, mine: string, theirs: string): Promise<{ mine: Score; best: Score; line: string[] } | undefined> {
  // Lichess's cloud analysis, when it has both moves among its lines.
  const cloud = await cloudLines(key).catch(() => undefined);
  const a = cloud?.find((l) => l.moves[0] === mine);
  const b = cloud?.find((l) => l.moves[0] === theirs)?.eval;
  if (a && b) return { mine: a.eval, best: b, line: a.moves };
  // Else Stockfish here, on just those two moves: as deep as it gets in a moment, else (a slow device) on to the least
  // depth, once more if that comes back empty.
  for (let i = 0; i < 3; i++) {
    const lines = i ? await analyseOnce(key, JUDGE_MIN_DEPTH, 2, [mine, theirs]) : await analyseOnce(key, JUDGE_DEPTH, 2, [mine, theirs], JUDGE_TIME_MS);
    const x = lines.find((l) => l.moves[0] === mine);
    const y = lines.find((l) => l.moves[0] === theirs)?.eval;
    if (x && y && Math.min(x.eval.depth ?? 0, y.depth ?? 0) >= (i ? 1 : JUDGE_MIN_DEPTH)) return { mine: x.eval, best: y, line: x.moves };
  }
  return undefined;
}

/**
 * Does `uci` hold up in a position of your game (`key`) where best play scores `best` (White's view)?
 * It does if it loses less than `maxLoss` of the win chance. Against the engine's own choice there
 * (`engineBest`, which always holds), both are judged in one analysis — Lichess's cloud when it has
 * both, else Stockfish on just those two moves — so a move isn't let off by a shallower look at it.
 * Without one: the position after your move (the cloud, else Stockfish) against `best`.
 * Throws when neither can say (Stockfish didn't answer): not the same as "it doesn't hold".
 */
export async function holdsUp(key: string, uci: string, best: Score | undefined, you: Color, engineBest?: string, maxLoss = GAME_MOVE_OK_LOSS): Promise<boolean> {
  return (await judgeAgainstBest(key, uci, best, you, engineBest, maxLoss)).ok;
}

/*
 * The search ahead: while you look for a better move, Stockfish already looks at the position (its best few
 * moves, to the depth a move of yours is judged at), so your move is usually judged as you play it: it's among
 * those moves, or worse than all of them. Otherwise the question about it starts from what this search found.
 */
/** How many of the position's best moves the search ahead keeps: most moves that hold are among them. */
export const AHEAD_PV = 4;
let lookingAt: { key: string; lines: EngineLine[]; done: boolean } | undefined;

/** Starts the search ahead on this position (where a move of yours is about to be judged), and asks Lichess's cloud about it. */
export function lookAhead(key: string): void {
  if (lookingAt?.key === key) return;
  const a = { key, lines: [] as EngineLine[], done: false };
  lookingAt = a;
  void cloudLines(key).catch(() => undefined);
  void searchAhead(key, JUDGE_DEPTH, AHEAD_PV, (lines) => (a.lines = lines)).then((lines) => {
    if (lines.length) a.lines = lines;
    a.done = true;
    // (Cut short: the next look at this position starts again.)
    if (lookingAt === a && !lines.every((l) => (l.eval.depth ?? 0) >= JUDGE_DEPTH)) lookingAt = undefined;
  });
}

/** The search ahead's lines for this position, once they're deep enough to judge a move by (done or still deepening). */
function aheadLines(key: string): EngineLine[] | undefined {
  const a = lookingAt?.key === key ? lookingAt.lines : undefined;
  return a?.length && a.every((l) => (l.eval.depth ?? 0) >= JUDGE_MIN_DEPTH) ? a : undefined;
}

/**
 * A move judged: whether it holds (`why` not, where it can be said in words: "a win became a draw"), the evaluations it went by (White's view: yours, and the one it's compared with,
 * `refMove`'s, or best play's when that's not said), and its line when the search had it (from your move on).
 */
export interface MoveJudged {
  ok: boolean;
  mine?: Score;
  ref?: Score;
  refMove?: string;
  line?: string[];
  why?: string;
}

/** holdsUp, with the evaluations it went by (White's view): your move's, and the one it's compared with; and your move's line. */
export async function judgeAgainstBest(key: string, uci: string, best: Score | undefined, you: Color, engineBest?: string, maxLoss = GAME_MOVE_OK_LOSS): Promise<MoveJudged> {
  const pos = posFromFen(key);
  const played = pos && playUci(pos, uci);
  if (!played) return { ok: false };
  if (played.pos.isCheckmate()) return { ok: true };
  const engine = engineBest && pos ? playUci(pos, engineBest) : undefined;
  if (engine?.uci === played.uci) return { ok: true };
  const lossOf = (ref: Score, after: Score) => (you === 'white' ? winChanceOf(ref) - winChanceOf(after) : winChanceOf(after) - winChanceOf(ref));
  // The search ahead, deep enough: your move against the engine's choice from its lines, at once. (Its choice not
  // among them: against its best, which this search rates higher still.)
  const lines = aheadLines(key);
  const refLine = lines && ((engine && lines.find((l) => l.moves[0] === engine.uci)) || lines[0]);
  if (lines && refLine) {
    const ref = refLine.eval;
    const refMove = refLine.moves[0];
    const mine = lines.find((l) => l.moves[0] === played.uci);
    if (mine) return { ok: lossOf(ref, mine.eval) < maxLoss, mine: mine.eval, ref, refMove, line: mine.moves };
    // Not among its best few: no better than the last of them. If even that one doesn't hold, yours doesn't.
    const last = lines[lines.length - 1].eval;
    if (lines.length >= AHEAD_PV && lossOf(ref, last) >= maxLoss) return { ok: false, ref, refMove };
  }
  if (engine) {
    const both = await sideBySide(key, played.uci, engine.uci);
    if (both) return { ok: lossOf(both.best, both.mine) < maxLoss, mine: both.mine, ref: both.best, refMove: engine.uci, line: both.line };
  }
  // (Meant to be compared with the engine's move, and no answer: not known, which isn't the same as wrong.)
  if (!best && engine) throw new Error("Stockfish didn't answer");
  if (!best) return { ok: false };
  const cloud = (await cloudLines(played.key).catch(() => undefined))?.[0];
  let after = cloud?.eval;
  let line = cloud?.moves;
  // Once more if the first search came back empty.
  for (let i = 0; !after && i < 2; i++) {
    const top = (await analyseOnce(played.key, JUDGE_DEPTH - 2, 1))[0];
    after = top?.eval;
    line = top?.moves;
  }
  if (!after) throw new Error("Stockfish didn't answer");
  return { ok: lossOf(best, after) < maxLoss, mine: after, ref: best, ...(line?.length ? { line: [played.uci, ...line] } : {}) };
}

/** A punishing line long enough to show as it is (their reply, your answer, their follow-up); shorter, Stockfish is asked for more. */
export const PUNISH_MIN_PLIES = 3;

/**
 * Their best line after a move of yours that doesn't hold, from their reply on (standard UCI): `known` (stored with
 * the card, for your game's move) when it's long enough, else the search ahead's line for that move, else Lichess's
 * cloud or Stockfish after the move, else `known` as it is. Empty when nobody can say (and the move didn't end the game).
 */
export async function punishingLine(key: string, uci: string, known?: readonly string[], search: Search = analyseOnce): Promise<string[]> {
  if (known && known.length >= PUNISH_MIN_PLIES) return [...known];
  const pos = posFromFen(key);
  const played = pos && playUci(pos, uci);
  if (!played || played.pos.isEnd()) return known ? [...known] : [];
  const ahead = lookingAt?.key === key ? lookingAt.lines.find((l) => l.moves[0] === played.uci) : undefined;
  if (ahead && ahead.moves.length > PUNISH_MIN_PLIES) return ahead.moves.slice(1);
  const after = (await cloudLines(played.key).catch(() => undefined))?.[0]?.moves ?? (await search(played.key, 16, 1).catch(() => []))[0]?.moves;
  return after?.length ? after : known ? [...known] : [];
}

/** The engine's line from `key` starting with `first`: Lichess's cloud analysis, else Stockfish after that move. */
export async function engineLine(key: string, first: string, search: Search = analyseOnce): Promise<string[]> {
  const pos = posFromFen(key);
  const r = pos && playUci(pos, first);
  if (!r) return [first];
  const cloud = await cloudLines(key).catch(() => undefined);
  const hit = cloud?.find((l) => l.moves[0] === r.uci);
  if (hit && hit.moves.length >= 3) return hit.moves;
  const after = (await cloudLines(r.key).catch(() => undefined))?.[0]?.moves ?? (await search(r.key, 16, 1))[0]?.moves ?? [];
  // (No answer in a position still in play: not a line to keep.)
  if (!after.length && !r.pos.isEnd()) throw new Error("Stockfish didn't answer");
  return [r.uci, ...after];
}

const filling = new Set<string>();
/**
 * The engine's lines at your move and at their reply, for a slip a review from before lines were kept can't tell
 * (lib/slipReveal wantsLines): each worked out once, on the review's own Stockfish, and kept with the game as
 * GameReviewPanel keeps a missed tactic's (bestLines), so the Games tab tells that slip from then on too.
 */
export async function fillSlipLines(gameId: string, ply: number): Promise<void> {
  const tag = `${gameId}:${ply}`;
  if (filling.has(tag)) return;
  filling.add(tag);
  const game = await db.games.get(gameId);
  if (!game) return;
  const replay = replayOf(game);
  const found: Record<string, string[]> = {};
  for (const i of [ply, ply + 1]) {
    const best = replay.review?.best[i];
    const pos = replay.positions[i];
    if (!best || !pos || replay.review?.lines?.[i]) continue;
    const line = await engineLine(keyOf(pos), best, analyseInBackground).catch(() => undefined);
    if (line && line.length > 1) found[i] = line;
  }
  // (Nothing found, e.g. offline: asked again next time.)
  if (!Object.keys(found).length) return void filling.delete(tag);
  await db.transaction('rw', db.games, async () => {
    const g = await db.games.get(gameId);
    if (g) await db.games.update(gameId, { bestLines: { ...(g.bestLines ?? {}), ...found } });
  });
}

/** The engine's two best moves in a position: Lichess's cloud analysis, else Stockfish here. */
async function topTwo(pos: Position, search: Search = analyseOnce): Promise<TopTwo | undefined> {
  const key = keyOf(pos);
  let n = 0;
  for (const d of legalDests(pos).values()) n += d.length;
  const cloud = await cloudLines(key).catch(() => undefined);
  const lines = cloud && (cloud.length >= 2 || n < 2) ? cloud : await search(key, 16, 2);
  const [a, b] = lines;
  if (!a?.moves[0]) {
    if (n) throw new Error("Stockfish didn't answer");
    return undefined;
  }
  return { best: { uci: a.moves[0], cp: a.eval.cp, mate: a.eval.mate }, ...(b ? { second: { cp: b.eval.cp, mate: b.eval.mate } } : {}) };
}

/**
 * The move a position hangs on, if there's one: the engine's best, when every other move is far worse
 * (isOnlyMove) — 20.Qxb4 after 19.gxf5 Nxf5, the reason 19.gxf5 works. With the two evaluations (White's
 * view). Undefined when there isn't one, it's the only legal move, or the engine can't say.
 */
export async function onlyMoveIn(pos: Position): Promise<{ uci: string; best: Score; second: Score } | undefined> {
  const t = await topTwo(pos).catch(() => undefined);
  if (!t?.second || !isOnlyMove(t)) return undefined;
  return { uci: t.best.uci, best: { cp: t.best.cp, mate: t.best.mate }, second: t.second };
}

/** The engine's lines for a card's solution: Lichess's cloud analysis when it has as many as asked for, else Stockfish. */
export const askWith =
  (search: Search): Ask =>
  async (pos, lines, depth) => {
    const key = keyOf(pos);
    let n = 0;
    for (const d of legalDests(pos).values()) n += d.length;
    const cloud = await cloudLines(key).catch(() => undefined);
    return cloud && cloud.length >= Math.min(lines, n) ? cloud : search(key, depth, lines);
  };

/**
 * A game card's solution worked out (lib/solutionTree): the move to find, and on through the replies of theirs you
 * must have seen, each as long as your move is the only good one; so a sacrifice asks for its follow-up too, not only
 * the first move, and a line of your own that misses 21.gxf4 isn't called complete. The main line is the puzzle's
 * solution (all an older version of the app knows), the others are the card's `variations`. Done once per card
 * (saved); as it was if the engine can't say.
 */
export async function withSolutionLine(card: TacticCard, search: Search = analyseOnce): Promise<TacticCard> {
  if (!needsLine(card)) return card;
  const start = puzzleStart(card.puzzle);
  const first = card.puzzle.puzzle.solution[0];
  if (!start || !first) return card;
  let tree: SolutionTree;
  try {
    tree = await solutionTree(start.pos, first, askWith(search));
  } catch {
    return card;
  }
  const withLine = (c: TacticCard): TacticCard => {
    const { variations: _old, ...game } = c.game!;
    return {
      ...c,
      puzzle: { ...c.puzzle, puzzle: { ...c.puzzle.puzzle, solution: tree.solution } },
      game: { ...game, ...(tree.variations.length ? { variations: tree.variations } : {}), lineChecked: LINE_VERSION },
    };
  };
  // (Only onto the same position and first move: a card sorted again meanwhile is another puzzle. One synced back
  // the old way meanwhile is put the new way first.)
  const same = (c: TacticCard) => !!c.game && c.puzzle.puzzle.initialPly === card.puzzle.puzzle.initialPly && c.puzzle.puzzle.solution[0] === first;
  return saveOver(card.id, (now) => (same(reformed(now)) ? withLine(reformed(now)) : undefined), withLine(card));
}

const theirs = new Map<string, Promise<LichessPuzzle | undefined>>();
/** Worked out since the app opened (undefined in it: their line wins nothing, or the engine can't say). */
const theirsKnown = new Map<string, LichessPuzzle | undefined>();

/**
 * What they had after your move in the game, as a puzzle for once you've found a better move (lib/theirTactic): their
 * best line, as long as their move stays the only good one, like a card's own solution. On the review's own Stockfish
 * while you solve the card, once per card. Undefined when their line wins nothing, or the engine can't say.
 */
export function theirTactic(card: TacticCard): Promise<LichessPuzzle | undefined> {
  let p = theirs.get(card.id);
  if (!p) {
    p = (async () => {
      const at = afterGameMove(card);
      if (!at) return undefined;
      const line = await punishingLine(keyOf(at.before), at.uci, card.game?.punishLine, analyseInBackground);
      const puzzle = theirPuzzle(card, line);
      if (!puzzle) return undefined;
      const solution = await onlyMovesLine(at.pos, puzzle.puzzle.solution, (pos) => topTwo(pos, analyseInBackground));
      return { ...puzzle, puzzle: { ...puzzle.puzzle, solution } };
    })().catch(() => undefined);
    theirs.set(card.id, p);
    void p.then((x) => theirsKnown.set(card.id, x));
  }
  return p;
}

/** theirTactic's answer, if it's in already. */
export const readyTheirTactic = (card: TacticCard): LichessPuzzle | undefined => theirsKnown.get(card.id);

/*
 * Your game mistakes made ready ahead (sorted by today's rules, with the engine's whole line: some
 * Stockfish searches each, seconds on a phone), so a session of them goes from one position straight to
 * the next: while you solve one, the next ones get ready, on the review's own Stockfish. Each card once,
 * however many ask for it.
 */
const preparing = new Map<string, Promise<TacticCard>>();
/** Made ready since the app opened, as far as the engine could (what's stored may not have caught up yet). */
const prepared = new Map<string, TacticCard>();

/** The card as it's to be solved, if there's nothing (more) to do for it; else undefined. */
export function readyGameCard(card: TacticCard): TacticCard | undefined {
  return !needsUpgrade(card) && !needsReform(card) && !needsLine(card) ? card : prepared.get(card.id);
}

/**
 * A game card ready to solve: put the new way (an older punishment card), sorted by today's rules, with the
 * engine's whole line. Still put the old way (no better move stored, and no engine to find one): as it is, for
 * the solver to pass over (lib/tacticCards putBefore).
 */
export function prepareGameCard(card: TacticCard): Promise<TacticCard> {
  const ready = readyGameCard(card);
  if (ready) return Promise.resolve(ready);
  let p = preparing.get(card.id);
  if (!p) {
    p = (async () => {
      let c = needsReform(card) ? ((await reformCards([card.id]))[0] ?? reformed(card)) : card;
      if (needsUpgrade(c) || needsReform(c)) c = await upgradeGameCard(c, analyseInBackground);
      if (!needsReform(c)) c = await withSolutionLine(c, analyseInBackground);
      if (!needsReform(c)) prepared.set(card.id, c);
      return c;
    })().finally(() => preparing.delete(card.id));
    preparing.set(card.id, p);
  }
  return p;
}

/**
 * How many cards ahead are made ready: enough to keep ahead of your solving (a card takes a few
 * searches), few enough that the review's Stockfish isn't kept busy for long if you open a game's review.
 */
export const READY_AHEAD = 3;
/** What's still to make ready, in order, and whether that's under way. */
let ahead: TacticCard[] = [];
let working = false;

/**
 * Makes the first few of these game cards (READY_AHEAD) ready, one after another, in this order (the order
 * they'll be solved in), in the background. A later call takes over with its own list: what's on screen
 * now goes first.
 */
export function prepareGameCards(cards: readonly TacticCard[]): void {
  ahead = cards.slice(0, READY_AHEAD).filter((c) => c.source === 'game' && !readyGameCard(c));
  if (working || !ahead.length) return;
  working = true;
  void (async () => {
    for (let c = ahead.shift(); c; c = ahead.shift()) await prepareGameCard(c).catch(() => undefined);
    working = false;
  })();
}

/**
 * The game mistakes due now made ready ahead, on the way to a session of them (the Games tab, Win back):
 * in the order a session takes them, one game's first when it's that game's page.
 */
export async function prepareDueGameCards(gameId?: string): Promise<void> {
  const now = Date.now();
  const due = inSessionOrder((await db.tacticCards.where('due').belowOrEqual(now).toArray()).filter((c) => c.source === 'game' && isDueCard(c, now)));
  const its = (c: TacticCard) => c.game?.id === gameId;
  prepareGameCards(gameId ? [...due.filter(its), ...due.filter((c) => !its(c))] : due);
}
