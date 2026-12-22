/**
 * Cards of tactics to solve again (missed puzzles, mistakes in your games): adding your game's mistakes,
 * and judging a move in a game position that isn't the engine's — your games aren't curated puzzles,
 * so another good move counts too.
 */
import { db } from '../db/db';
import { keyOf, legalDests, playSan, playUci, posFromFen, startPos, type Color } from '../lib/chess';
import { winChanceOf, type Score } from '../lib/review';
import { cardPly, cardReady, GAME_MOVE_OK_LOSS, gameCard, gameMistakes, inSessionOrder, isDueCard, LINE_VERSION, mistakeAt, needsLine, needsUpgrade, solutionLine, staleGameCard, worthACard, type GameMistake, type TacticCard } from '../lib/tacticCards';
import { isOnlyMove, onlyMovesLine, type TopTwo } from '../lib/lineGain';
import type { Position } from 'chessops/chess';
import { puzzleStart } from '../lib/puzzle';
import type { StoredGame } from '../lib/types';
import { analyseInBackground, analyseOnce, cloudLines, searchAhead, type EngineLine } from './engine';

/** A Stockfish search, once: analyseOnce, or analyseInBackground for work done ahead. */
type Search = typeof analyseOnce;

/** The engine's best move in a position, and its evaluation (White's view): Lichess's cloud analysis, else here. */
async function engineAt(key: string, search: Search = analyseOnce): Promise<{ best: string; eval: Score } | undefined> {
  const lines = (await cloudLines(key).catch(() => undefined)) ?? (await search(key, 16, 1));
  const top = lines?.[0];
  return top?.moves[0] ? { best: top.moves[0], eval: { cp: top.eval.cp, mate: top.eval.mate } } : undefined;
}

/**
 * Your mistakes in a game, as cards (those you already have keep their progress): your crucial swings,
 * the tactics you missed and the moves you marked ? or ??. What the engine hasn't looked at yet (the
 * move to find, their punishing reply) it finds now. How many were new.
 */
export async function addGameCards(game: StoredGame): Promise<number> {
  const now = Date.now();
  const keys = keysOf(game);
  const cards: TacticCard[] = [];
  for (const m of gameMistakes(game)) {
    await fillFromEngine(m, keys);
    if (cardReady(m) && worthACard(game, m)) cards.push(gameCard(game, m, now));
  }
  let added = 0;
  await db.transaction('rw', db.tacticCards, async () => {
    for (const c of cards) {
      if (await db.tacticCards.get(c.id)) continue;
      await db.tacticCards.put(c);
      added++;
    }
  });
  return added;
}

let pruning: Promise<string[]> | undefined;
/**
 * Once a session: drop the game cards that aren't real mistakes (made by an older rule: a swing in a
 * position that stayed won, the engine's own move, or a move in a position already lost). The ids that went (the same answer to every caller).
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
  return stale;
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

/** What the engine hasn't looked at yet: the move to find before yours, their reply after it. False if it couldn't say (no answer). */
async function fillFromEngine(m: GameMistake, keys: string[], search: Search = analyseOnce): Promise<boolean> {
  let answered = true;
  if ((!m.best || !m.before) && keys[m.ply]) {
    const e = await engineAt(keys[m.ply], search);
    if (e) [m.best, m.before] = [m.best ?? e.best, m.before ?? e.eval];
    else answered = false;
  }
  if ((m.kind === 'punish' ? !m.reply || !m.after : !m.after) && keys[m.ply + 1]) {
    const e = await engineAt(keys[m.ply + 1], search);
    if (e) [m.reply, m.after] = [m.reply ?? e.best, m.after ?? e.eval];
    else answered = false;
  }
  return answered;
}

/**
 * A game card made before blunders became punishment cards, sorted again by today's rules — a blunder
 * where many moves held becomes their punishment to find — keeping its progress (saved). As it was if
 * its game is gone or the engine can't say.
 */
export async function upgradeGameCard(card: TacticCard, search: Search = analyseOnce): Promise<TacticCard> {
  const game = card.game && (await db.games.get(card.game.id));
  let next: TacticCard = { ...card, game: { ...card.game!, kind: 'best' } };
  if (game) {
    const m = mistakeAt(game, cardPly(card));
    // (No answer, e.g. Stockfish wouldn't start offline: as it was, unsaved, to be done again next time.)
    if (!(await fillFromEngine(m, keysOf(game), search).catch(() => false))) return card;
    if (cardReady(m)) next = gameCard(game, m, card.createdAt);
  }
  // (With its progress as it is now: it may have been solved, or synced, while the engine looked.)
  return saveOver(card.id, (now) => ({ ...next, step: now.step, streak: now.streak, due: now.due, createdAt: now.createdAt, lastAt: now.lastAt, reason: now.reason, retired: now.retired }), next);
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

/** Your move's evaluation and the engine's choice's, from one analysis (so they compare fairly). */
async function sideBySide(key: string, mine: string, theirs: string): Promise<{ mine: Score; best: Score } | undefined> {
  // Lichess's cloud analysis, when it has both moves among its lines.
  const cloud = await cloudLines(key).catch(() => undefined);
  const a = cloud?.find((l) => l.moves[0] === mine)?.eval;
  const b = cloud?.find((l) => l.moves[0] === theirs)?.eval;
  if (a && b) return { mine: a, best: b };
  // Else Stockfish here, on just those two moves.
  for (let i = 0; i < 2; i++) {
    const lines = await analyseOnce(key, JUDGE_DEPTH, 2, [mine, theirs]);
    const x = lines.find((l) => l.moves[0] === mine)?.eval;
    const y = lines.find((l) => l.moves[0] === theirs)?.eval;
    if (x && y) return { mine: x, best: y };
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

/** The search ahead's lines for this position, if it went all the way. */
function aheadLines(key: string): EngineLine[] | undefined {
  const a = lookingAt?.key === key && lookingAt.done ? lookingAt.lines : undefined;
  return a?.length && a.every((l) => (l.eval.depth ?? 0) >= JUDGE_DEPTH) ? a : undefined;
}

/** holdsUp, with the evaluations it went by (White's view): your move's, and the one it's compared with. */
export async function judgeAgainstBest(
  key: string,
  uci: string,
  best: Score | undefined,
  you: Color,
  engineBest?: string,
  maxLoss = GAME_MOVE_OK_LOSS,
): Promise<{ ok: boolean; mine?: Score; ref?: Score }> {
  const pos = posFromFen(key);
  const played = pos && playUci(pos, uci);
  if (!played) return { ok: false };
  if (played.pos.isCheckmate()) return { ok: true };
  const engine = engineBest && pos ? playUci(pos, engineBest) : undefined;
  if (engine?.uci === played.uci) return { ok: true };
  const lossOf = (ref: Score, after: Score) => (you === 'white' ? winChanceOf(ref) - winChanceOf(after) : winChanceOf(after) - winChanceOf(ref));
  // The search ahead, done: your move against the engine's choice (else its best) from its lines, at once.
  const lines = aheadLines(key);
  const refLine = lines && (engine ? lines.find((l) => l.moves[0] === engine.uci) : lines[0]);
  if (lines && refLine) {
    const ref = refLine.eval;
    const mine = lines.find((l) => l.moves[0] === played.uci)?.eval;
    if (mine) return { ok: lossOf(ref, mine) < maxLoss, mine, ref };
    // Not among its best few: no better than the last of them. If even that one doesn't hold, yours doesn't.
    const last = lines[lines.length - 1].eval;
    if (lines.length >= AHEAD_PV && lossOf(ref, last) >= maxLoss) return { ok: false, ref };
  }
  if (engine) {
    const both = await sideBySide(key, played.uci, engine.uci);
    if (both) return { ok: lossOf(both.best, both.mine) < maxLoss, mine: both.mine, ref: both.best };
  }
  if (!best) return { ok: false };
  const cloud = await cloudLines(played.key).catch(() => undefined);
  let after = cloud?.[0]?.eval;
  // Once more if the first search came back empty.
  for (let i = 0; !after && i < 2; i++) after = (await analyseOnce(played.key, JUDGE_DEPTH - 2, 1))[0]?.eval;
  if (!after) throw new Error("Stockfish didn't answer");
  return { ok: lossOf(best, after) < maxLoss, mine: after, ref: best };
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

/**
 * A game card's solution as the engine's whole line — until it has won something (solutionLine) — so
 * a sacrifice asks for its follow-up too, not only the first move; and like a Lichess puzzle, only
 * while your move is the only good one (onlyMovesLine), which also keeps a quiet line's forced
 * follow-up (25...Qb1+ 26.Kh2 Qf5). Done once per card (saved); as it was if the
 * engine can't say.
 */
export async function withSolutionLine(card: TacticCard, search: Search = analyseOnce): Promise<TacticCard> {
  if (!needsLine(card)) return card;
  const start = puzzleStart(card.puzzle);
  const first = card.puzzle.puzzle.solution[0];
  if (!start || !first) return card;
  let line: string[];
  try {
    line = solutionLine(start.pos, await engineLine(keyOf(start.pos), first, search));
    if (!line.length || line[0] !== first) line = [first];
    line = await onlyMovesLine(start.pos, line, (pos) => topTwo(pos, search));
  } catch {
    return card;
  }
  const withLine = (c: TacticCard): TacticCard => ({ ...c, puzzle: { ...c.puzzle, puzzle: { ...c.puzzle.puzzle, solution: line } }, game: { ...c.game!, lineChecked: LINE_VERSION } });
  // (Only onto the same position and first move: a card sorted again meanwhile is another puzzle.)
  const same = (c: TacticCard) => !!c.game && c.puzzle.puzzle.initialPly === card.puzzle.puzzle.initialPly && c.puzzle.puzzle.solution[0] === first;
  return saveOver(card.id, (now) => (same(now) ? withLine(now) : undefined), withLine(card));
}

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
  return !needsUpgrade(card) && !needsLine(card) ? card : prepared.get(card.id);
}

/** A game card ready to solve: sorted by today's rules, with the engine's whole line. */
export function prepareGameCard(card: TacticCard): Promise<TacticCard> {
  const ready = readyGameCard(card);
  if (ready) return Promise.resolve(ready);
  let p = preparing.get(card.id);
  if (!p) {
    p = (async () => {
      const sorted = needsUpgrade(card) ? await upgradeGameCard(card, analyseInBackground) : card;
      const c = await withSolutionLine(sorted, analyseInBackground);
      prepared.set(card.id, c);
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
 * The game mistakes due now made ready ahead, on the way to a session of them (the Games tab, Solve again):
 * in the order a session takes them, one game's first when it's that game's page.
 */
export async function prepareDueGameCards(gameId?: string): Promise<void> {
  const now = Date.now();
  const due = inSessionOrder((await db.tacticCards.where('due').belowOrEqual(now).toArray()).filter((c) => c.source === 'game' && isDueCard(c, now)));
  const its = (c: TacticCard) => c.game?.id === gameId;
  prepareGameCards(gameId ? [...due.filter(its), ...due.filter((c) => !its(c))] : due);
}
