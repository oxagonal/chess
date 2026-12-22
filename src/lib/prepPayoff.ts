/**
 * Does your prep pay off? Your games, checked against your lines (lib/prep), sorted into the chapter
 * they were played in, with how each one left your prep, the evaluation there and your score — per
 * chapter, and where the games leave your lines. Pure: the evaluations come from outside (a game's
 * review, else Lichess's cloud analysis or Stockfish: services/prepEvals).
 */
import type { Color } from './chess';
import type { RepGraph } from './graph';
import { analyzeGame, gameKeys, type PrepKind, type RepWithGraph } from './prep';
import type { Score } from './review';
import type { StoredGame } from './types';
import { howItWent, outplayed, type GameTurn } from './howItWent';
import { keysAlong } from './pgn';

/** A chapter to sort games into: its moves, and the position its opening starts at. */
export interface ChapterRef {
  id: string;
  graph: RepGraph;
  anchor: string;
  /** A catch-all ("…: Other lines"): it takes the games that leave right where its opening starts. */
  catchAll?: boolean;
}

/** How a game left your prep (games outside your openings aren't counted). */
export type Exit = Extract<PrepKind, 'you-deviated' | 'opponent-deviated' | 'end-of-prep' | 'still-in-book'>;
export const EXITS: Exit[] = ['you-deviated', 'opponent-deviated', 'end-of-prep', 'still-in-book'];
export const EXIT_LABEL: Record<Exit, string> = {
  'you-deviated': 'you forgot',
  'opponent-deviated': 'they left',
  'end-of-prep': 'line ended',
  'still-in-book': 'in book to the end',
};

export interface PrepGame {
  game: StoredGame;
  kind: Exit;
  /** The chapter it was played in (undefined: it left your prep before any chapter's opening). */
  chapterId?: string;
  /** Plies played in your prep. */
  bookPlies: number;
  /** The moves up to where it left (the position before the move that left; the whole game if it never did). */
  path: string[];
  /** That position, and the move that left (absent when the game ended in book). */
  key: string;
  played?: string;
  /** For "you forgot": your prepared moves there. */
  expected?: string[];
  /**
   * Where the evaluation of how you came out is taken: the position after the move that left your
   * prep — or, where your line ended, its last position. Absent when the game ended in book.
   */
  outKey?: string;
  /** Its index in the game (a review's evals[outIndex]). */
  outIndex?: number;
  /**
   * Your lines have it now: you've answered the move that took you out (with a move of yours after it),
   * taken the line that ended further, or made the move you played instead of yours one of your own,
   * since the game. It still counts as it was then.
   */
  answeredSince?: boolean;
}

/**
 * The chapter a game was played in: the one whose lines it went deepest into before leaving your
 * prep. Where several go as deep (moves they share), the one whose opening it reached — and where it
 * left right where an opening starts, that opening's catch-all. Undefined: it left on move 1, or in
 * moves several chapters share before any one's opening.
 */
export function chapterOf(keys: readonly string[], depth: number, chapters: readonly ChapterRef[]): string | undefined {
  let best: { id: string; d: number; a: number; catchAll: boolean }[] = [];
  for (const c of chapters) {
    let d = -1;
    for (let i = depth; i >= 1; i--)
      if (c.graph.has(keys[i])) {
        d = i;
        break;
      }
    if (d < 1) continue;
    const at = keys.indexOf(c.anchor);
    const a = at >= 0 && at <= d ? at : -1;
    const entry = { id: c.id, d, a, catchAll: !!c.catchAll && d === a };
    if (!best.length || d > best[0].d) best = [entry];
    else if (d === best[0].d) best.push(entry);
  }
  if (best.length === 1) return best[0].id;
  const reached = best.filter((b) => b.a >= 0).sort((x, y) => y.a - x.a || Number(y.catchAll) - Number(x.catchAll));
  return reached[0]?.id;
}

/**
 * Your games in your prep: how each left it and the chapter it was in (games in other openings, and
 * games from before you had lines for that color, left out). Each against your lines as they were when
 * it was played: answering the move that took you out after the game doesn't turn it into one where you
 * forgot your move (it's marked answered since, instead).
 */
export function prepGames(games: readonly StoredGame[], colorGraphs: readonly RepWithGraph[], chapters: readonly (ChapterRef & { color: Color })[]): PrepGame[] {
  const out: PrepGame[] = [];
  for (const game of games) {
    const r = analyzeGame(game, colorGraphs, { asPlayed: true });
    if (r.kind === 'no-repertoire' || r.kind === 'other-opening') continue;
    const kind = r.kind;
    const ended = kind === 'still-in-book';
    const at = ended ? game.sans.length : (r.ply ?? 0);
    const keys = gameKeys(game, at + 1).keys.slice(0, at + 2);
    if (keys.length <= at) continue; // a move that doesn't replay
    const mine = chapters.filter((c) => c.color === game.userColor);
    const outIndex = ended ? undefined : kind === 'end-of-prep' ? at : at + 1;
    // Is it still open in your lines as they are now?
    const now = colorGraphs.filter((c) => c.rep.color === game.userColor).map((c) => c.graph);
    const answeredSince =
      kind === 'opponent-deviated'
        ? now.some((g) => {
            const e = r.played ? g.edge(keys[at], r.played) : undefined;
            return !!e && g.childrenOf(e.toKey).length > 0;
          })
        : kind === 'end-of-prep'
          ? now.some((g) => g.childrenOf(keys[at]).length > 0)
          : kind === 'you-deviated' && !!r.played && now.some((g) => !!g.edge(keys[at], r.played!)?.mine);
    out.push({
      game,
      kind,
      chapterId: chapterOf(keys, at, mine),
      bookPlies: r.bookPlies,
      path: game.sans.slice(0, at),
      key: keys[at],
      ...(ended ? {} : { played: r.played }),
      ...(r.expected ? { expected: r.expected } : {}),
      ...(outIndex !== undefined && keys[outIndex] ? { outKey: keys[outIndex], outIndex } : {}),
      ...(answeredSince ? { answeredSince: true } : {}),
    });
  }
  return out;
}

/** Evaluations beyond this many centipawns count as this much (a won position is a won position). */
export const EVAL_CLIP = 400;

/** An evaluation in centipawns from your side (clipped; a mate counts as the clip). */
export function yourCp(s: Score, you: Color): number {
  const cp = s.mate !== undefined ? (s.mate > 0 ? EVAL_CLIP : s.mate < 0 ? -EVAL_CLIP : 0) : Math.max(-EVAL_CLIP, Math.min(EVAL_CLIP, s.cp ?? 0));
  return you === 'white' ? cp : -cp;
}

/** The game's own evaluation where it left your prep (its review, else what the Stockfish box found). */
export function ownEval(g: PrepGame): Score | undefined {
  if (g.outIndex === undefined) return undefined;
  const r = g.game.review?.evals[g.outIndex];
  if (r) return r;
  const live = g.game.liveEvals?.[String(g.outIndex)];
  return live ? { cp: live.cp, mate: live.mate } : undefined;
}

export type EvalOf = (g: PrepGame) => Score | undefined;

/** Games won, drawn and lost (from your side). */
export interface Wdl {
  won: number;
  drawn: number;
  lost: number;
}

/** Won, drawn and lost in these games (a game without a result counts as none). */
export function wdlOf(games: readonly { game: { userScore?: number } }[]): Wdl {
  const r: Wdl = { won: 0, drawn: 0, lost: 0 };
  for (const g of games) addResult(r, g.game.userScore);
  return r;
}

function addResult(r: Wdl, score: number | undefined) {
  if (score === 1) r.won++;
  else if (score === 0.5) r.drawn++;
  else if (score === 0) r.lost++;
}

/** "8 won, 2 drawn, 3 lost" (the ones with none left out; "no results" when all are). */
export function wdlText(r: Wdl): string {
  const parts = [r.won && `${r.won} won`, r.drawn && `${r.drawn} drawn`, r.lost && `${r.lost} lost`].filter(Boolean);
  return parts.length ? parts.join(', ') : 'no results';
}

export interface PrepStats {
  games: number;
  /** Your points (1 a win, ½ a draw). */
  points: number;
  /** Won, drawn and lost: all of them, and by how the game left your prep. */
  wdl: Wdl;
  wdlByKind: Record<Exit, Wdl>;
  byKind: Record<Exit, number>;
  /** Points by how the game left your prep. */
  pointsByKind: Record<Exit, number>;
  /** Average plies in your prep. */
  avgBookPlies: number;
  /** Average evaluation (centipawns, your side, clipped) where they left it — of the games evaluated. */
  avgEval?: number;
  /** The same by how the game left your prep (none for a way with no game evaluated). */
  evalByKind: Partial<Record<Exit, number>>;
  evaluated: number;
  /** Games that need an evaluation (all but those that ended in book). */
  toEvaluate: number;
  /** Games you came out of clearly worse (−0.7 or less) / clearly better (+0.7 or more). */
  worse: number;
  better: number;
}

/** "Clearly" worse or better: by this many centipawns. */
export const CLEAR = 70;

export function prepStats(games: readonly PrepGame[], evalOf: EvalOf): PrepStats {
  const byKind = Object.fromEntries(EXITS.map((k) => [k, 0])) as Record<Exit, number>;
  const pointsByKind = { ...byKind };
  const wdl: Wdl = { won: 0, drawn: 0, lost: 0 };
  const wdlByKind = Object.fromEntries(EXITS.map((k) => [k, { won: 0, drawn: 0, lost: 0 }])) as Record<Exit, Wdl>;
  let points = 0;
  let plies = 0;
  let evalSum = 0;
  let evaluated = 0;
  let toEvaluate = 0;
  let worse = 0;
  let better = 0;
  const kindEval = Object.fromEntries(EXITS.map((k) => [k, { sum: 0, n: 0 }])) as Record<Exit, { sum: number; n: number }>;
  for (const g of games) {
    const pts = g.game.userScore ?? 0;
    points += pts;
    addResult(wdl, g.game.userScore);
    addResult(wdlByKind[g.kind], g.game.userScore);
    byKind[g.kind]++;
    pointsByKind[g.kind] += pts;
    plies += g.bookPlies;
    if (g.outKey === undefined) continue;
    toEvaluate++;
    const s = evalOf(g);
    if (!s) continue;
    const cp = yourCp(s, g.game.userColor);
    evalSum += cp;
    evaluated++;
    kindEval[g.kind].sum += cp;
    kindEval[g.kind].n++;
    if (cp <= -CLEAR) worse++;
    if (cp >= CLEAR) better++;
  }
  return {
    games: games.length,
    points,
    wdl,
    wdlByKind,
    byKind,
    pointsByKind,
    avgBookPlies: games.length ? plies / games.length : 0,
    ...(evaluated ? { avgEval: evalSum / evaluated } : {}),
    evalByKind: Object.fromEntries(EXITS.filter((k) => kindEval[k].n).map((k) => [k, kindEval[k].sum / kindEval[k].n])),
    evaluated,
    toEvaluate,
    worse,
    better,
  };
}

/** Where your games leave your prep: the same position and move, together. */
export interface ExitGroup {
  kind: Exit;
  key: string;
  /** The moves to that position (the first game's). */
  path: string[];
  played?: string;
  expected?: string[];
  chapterId?: string;
  games: PrepGame[];
  points: number;
  lastPlayedAt: number;
}

/** The places your games leave your prep, most games first (games that ended in book left out). */
export function exitGroups(games: readonly PrepGame[]): ExitGroup[] {
  const by = new Map<string, ExitGroup>();
  for (const g of games) {
    if (g.kind === 'still-in-book') continue;
    // Where a line ends, whatever was played next is the same gap: one group.
    const id = `${g.kind}|${g.key}|${g.kind === 'end-of-prep' ? '' : g.played}`;
    const grp = by.get(id) ?? {
      kind: g.kind,
      key: g.key,
      path: g.path,
      ...(g.kind !== 'end-of-prep' && g.played ? { played: g.played } : {}),
      ...(g.expected ? { expected: g.expected } : {}),
      chapterId: g.chapterId,
      games: [],
      points: 0,
      lastPlayedAt: 0,
    };
    grp.games.push(g);
    grp.points += g.game.userScore ?? 0;
    grp.lastPlayedAt = Math.max(grp.lastPlayedAt, g.game.playedAt);
    by.set(id, grp);
  }
  return [...by.values()].sort((a, b) => b.games.length - a.games.length || b.lastPlayedAt - a.lastPlayedAt);
}

/**
 * Is it the opening that loses your games? Of your losses with an evaluation where they left your prep,
 * how many you came out of level or better (not clearly worse: above −CLEAR/2 for you) — lost later on.
 */
export function lossesAfterTheOpening(games: readonly PrepGame[], evalOf: EvalOf): { losses: number; fine: number } {
  let losses = 0;
  let fine = 0;
  for (const g of games) {
    if (g.game.userScore !== 0) continue;
    const s = evalOf(g);
    if (!s) continue;
    losses++;
    if (yourCp(s, g.game.userColor) > -CLEAR / 2) fine++;
  }
  return { losses, fine };
}

/** A chapter's depth against your games: how far its lines go, and where its games leave them. */
export interface DepthCheck {
  /** The move its lines end on (the middle line end). */
  lineMove: number;
  /** The move its games leave them on (the middle game, of those that left a line that went on). */
  leaveMove: number;
  /** Games that left a line that went on (one side played something else). */
  games: number;
  /** Its lines go DEEP_GAP+ moves past where its games leave them (with DEPTH_MIN_GAMES+ games): worth saying. */
  tooDeep: boolean;
}

export const DEEP_GAP = 5;
export const DEPTH_MIN_GAMES = 5;

/** The middle value (the lower one of an even count). */
function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
}

/**
 * How deep a chapter's lines go against where its games leave them. Learning lines far past where your
 * games go is time the early moves your opponents actually play would pay back better (Solon, Studer).
 */
export function depthCheck(graph: RepGraph, games: readonly PrepGame[]): DepthCheck | undefined {
  const depths = graph.depths();
  const ends = graph
    .leaves()
    .map((k) => depths.get(k) ?? 0)
    .filter((d) => d > 0);
  const left = games.filter((g) => g.kind === 'opponent-deviated' || g.kind === 'you-deviated').map((g) => g.bookPlies + 1);
  if (!ends.length || !left.length) return undefined;
  const lineMove = Math.ceil(median(ends) / 2);
  const leaveMove = Math.ceil(median(left) / 2);
  return { lineMove, leaveMove, games: left.length, tooDeep: left.length >= DEPTH_MIN_GAMES && lineMove - leaveMove >= DEEP_GAP };
}

/** A game you were outplayed in after coming out of the opening fine: worth going back over the chapter's model game (Toth). */
export interface Revisit {
  chapterId: string;
  /** The latest such game in the chapter. */
  game: PrepGame;
  /** The evaluation where it left your prep, your side (centipawns). */
  cp: number;
  /** How it went from there (with a computer review): outplayed, and how (lib/howItWent). */
  turn?: GameTurn;
}

/**
 * Chapters to go back over a model game in: those with a game since `since` you came out of the opening level or
 * better from and were then outplayed (Toth: when you got outplayed, or felt out of your depth) — newest first,
 * unless you've gone over one of its model games since (`studiedAt`: the latest, per chapter). With a computer
 * review, outplayed is told from the evaluations (howItWent: your positional losses, whatever the result; a game
 * decided by a tactic is Solve again's, not a model game's); without one, a loss counts.
 */
export function revisits(games: readonly PrepGame[], evalOf: EvalOf, studiedAt: (chapterId: string) => number | undefined, since: number): Revisit[] {
  const by = new Map<string, Revisit>();
  for (const g of games) {
    if (!g.chapterId || g.game.playedAt < since) continue;
    const s = evalOf(g);
    if (!s) continue;
    const cp = yourCp(s, g.game.userColor);
    if (cp <= -CLEAR / 2) continue;
    const review = g.game.review;
    const turn = review && review.complete !== false ? howItWent(review, keysAlong([...g.game.sans]).ucis, g.game.userColor, Math.min(g.outIndex ?? g.bookPlies, g.game.sans.length)) : undefined;
    if (turn ? !outplayed(turn) : g.game.userScore !== 0) continue;
    const had = by.get(g.chapterId);
    if (!had || had.game.game.playedAt < g.game.playedAt) by.set(g.chapterId, { chapterId: g.chapterId, game: g, cp, ...(turn ? { turn } : {}) });
  }
  return [...by.values()].filter((r) => (studiedAt(r.chapterId) ?? 0) < r.game.game.playedAt).sort((a, b) => b.game.game.playedAt - a.game.game.playedAt);
}

/** One place to deal with, from your games. */
export interface InboxRow extends ExitGroup {
  color: Color;
}

/**
 * The places your games left your lines that are still open, newest first: not answered since (see
 * PrepGame.answeredSince), and — where you forgot your move — not reviewed right since the last game.
 */
export function inboxRows(games: readonly PrepGame[], reviewedRight: (cardIds: string[], after: number) => boolean): InboxRow[] {
  return exitGroups(games.filter((g) => !g.answeredSince))
    .filter((x) => x.kind !== 'you-deviated' || !reviewedRight((x.expected ?? []).map((san) => `${x.key}|${san}`), x.lastPlayedAt))
    .map((x) => ({ ...x, color: x.games[0].game.userColor }))
    .sort((a, b) => b.lastPlayedAt - a.lastPlayedAt || b.games.length - a.games.length);
}

/** What's open in a chapter, from your games: places to answer, moves to drill. */
export function openIn(rows: readonly InboxRow[], chapterId: string): { answer: number; drill: number } {
  let answer = 0;
  let drill = 0;
  for (const x of rows) {
    if (x.chapterId !== chapterId) continue;
    if (x.kind === 'you-deviated') drill++;
    else answer++;
  }
  return { answer, drill };
}

/** What a chapter's numbers say, in a few words (undefined: too few games, or nothing stands out). */
export interface Verdict {
  tone: 'bad' | 'warn' | 'good';
  text: string;
  /** What to do about it. */
  act: 'drill' | 'exits' | 'ends';
}

/** At least this many games before a chapter's numbers say anything. */
export const FEW_GAMES = 4;

export function verdictOf(s: PrepStats): Verdict | undefined {
  if (s.games < FEW_GAMES) return undefined;
  const forgot = s.byKind['you-deviated'];
  if (forgot >= 2 && forgot / s.games >= 0.25) return { tone: 'bad', text: `You forgot your prep in ${forgot} of ${s.games} games`, act: 'drill' };
  if (s.avgEval !== undefined && s.evaluated >= 3 && s.avgEval <= -50)
    return { tone: 'bad', text: 'You come out of your prep clearly worse on average', act: 'ends' };
  const left = s.byKind['opponent-deviated'];
  if (left / s.games >= 0.5 && s.avgBookPlies < 12) return { tone: 'warn', text: `Opponents leave your lines early, by move ${Math.ceil(s.avgBookPlies / 2) + 1} on average`, act: 'exits' };
  if (s.points / s.games >= 0.6 && (s.avgEval === undefined || s.avgEval >= 0)) return { tone: 'good', text: 'Working: more wins than losses', act: 'exits' };
  if (s.points / s.games < 0.4) return { tone: 'warn', text: 'More losses than wins here', act: 'exits' };
  return undefined;
}

export const pctOf = (x: number) => `${Math.round(x * 100)}%`;

/** Centipawns as pawns, signed: "+0.4", "−1.2", "0.0". */
export function fmtPawns(cp: number): string {
  const v = Math.round(cp / 10) / 10;
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}`;
}
