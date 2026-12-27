/**
 * Compare real games against your repertoire to find where you left your prep (forgot it), where they
 * left it (a move your repertoire has no answer to), or where your line ran out.
 */
import { playSan, posFromFen, START_KEY, turnOfKey, type Color } from './chess';
import type { Position } from 'chessops/chess';
import type { RepGraph } from './graph';
import type { RepMove, StoredGame } from './types';

export type PrepKind =
  | 'no-repertoire' // you have no repertoire for this color
  | 'other-opening' // your very first move was not in any repertoire
  | 'you-deviated' // you were in book with a prepared move and played something else  ← forgotten prep
  | 'opponent-deviated' // opponent played a move your repertoire does not cover  ← gap / surprise
  | 'end-of-prep' // the line in your repertoire ended
  | 'still-in-book'; // the game ended while still in book

export interface PrepResult {
  gameId: string;
  repId?: string;
  kind: PrepKind;
  /** Number of plies played inside the repertoire. */
  bookPlies: number;
  /** Ply index (0-based) of the first move outside the repertoire. */
  ply?: number;
  /** Position before the deviating move. */
  key?: string;
  played?: string;
  playedUci?: string;
  /** Your prepared move(s) at `key` (for you-deviated). */
  expected?: string[];
  /** You left your prep here on purpose (the game is marked so): counted as a different opening. */
  onPurpose?: boolean;
  /**
   * Times the game came back into your prep after leaving it (usually by transposition): from the
   * move that brought it back to where it left again — or the end of the game.
   */
  rejoins?: Rejoin[];
}

export interface Rejoin {
  /** The move (0-based ply) after which the game is in your prep again. */
  ply: number;
  key: string;
  /** Plies played in prep from there (moves ply+1 … ply+inBook). */
  inBook: number;
  /** How it left the prep again (absent: the game ended in it). */
  left?: { kind: 'you-deviated' | 'opponent-deviated' | 'end-of-prep'; ply: number; key: string; played: string; expected?: string[] };
}

/** What a game is checked against: in the app, each color's chapters as one union graph. */
export interface RepWithGraph {
  rep: { id: string; name: string; color: Color };
  graph: RepGraph;
}

/**
 * How far into a game its prep is looked for (leaving it, and coming back by transposition): 40 moves.
 * Replaying whole games — hundreds of them, on several pages — is what made pages slow.
 */
export const PREP_PLIES = 80;

/**
 * A game's positions, worked out as far as a check needs them (most games leave your prep in the
 * first moves: replaying them to move 40 for every page is what made opening the app slow).
 * keys[i] = the position before move i; keys[played.length] = after the last move worked out.
 */
interface Replay {
  sans: readonly string[];
  keys: string[];
  played: { san: string; uci: string }[];
  /** Where it got to, in the tree of moves your games share. */
  node: Step;
  /** That position, when just worked out (undefined: from the tree — set up again from its key if needed). */
  pos?: Position;
  done: boolean;
}

/**
 * Your games share their first moves (they're your openings): each position reached by the same
 * moves is worked out once, for all of them. A move as the game has it → what it leads to.
 */
interface Step {
  key: string;
  san: string;
  uci: string;
  next?: Map<string, Step>;
}
const TREE: Step = { key: START_KEY, san: '', uci: '' };
let treeSize = 0;
const TREE_MAX = 200_000;

/** Work the game out to at least `n` moves (or as far as it goes). */
function extend(r: Replay, n: number): void {
  const upTo = Math.min(n, PREP_PLIES, r.sans.length);
  while (!r.done && r.played.length < upTo) {
    const raw = r.sans[r.played.length];
    let step = r.node.next?.get(raw);
    if (step) {
      r.pos = undefined;
    } else {
      const pos = r.pos ?? posFromFen(r.node.key);
      const m = pos && playSan(pos, raw);
      if (!m) {
        r.done = true;
        break;
      }
      step = { key: m.key, san: m.san, uci: m.uci };
      if (treeSize < TREE_MAX) {
        (r.node.next ??= new Map()).set(raw, step);
        treeSize++;
      }
      r.pos = m.pos;
    }
    r.played.push(step);
    r.keys.push(step.key);
    r.node = step;
  }
  if (r.played.length >= Math.min(PREP_PLIES, r.sans.length)) r.done = true;
}

type Exit = { kind: 'you-deviated' | 'opponent-deviated' | 'end-of-prep'; ply: number; key: string; played: string; playedUci: string; expected?: string[] };

/** Whether a move was in your lines at a time (added by then); every move, without one. */
const addedBy = (asOf: number | undefined) => (m: RepMove) => asOf === undefined || (m.createdAt ?? 0) <= asOf;

/**
 * Follow the game in prep from ply `from` until it leaves (undefined: it never does). `asOf`: your
 * lines as they were then — the moves added by that time — rather than as they are now.
 */
function followFrom(graph: RepGraph, r: Replay, from: number, asOf?: number): Exit | undefined {
  const { keys, played } = r;
  const then = addedBy(asOf);
  for (let i = from; ; i++) {
    extend(r, i + 1);
    if (i >= played.length) break;
    const key = keys[i];
    const edges = asOf === undefined ? graph.childrenOf(key) : graph.childrenOf(key).filter(then);
    const base = { ply: i, key, played: played[i].san, playedUci: played[i].uci };
    if (!edges.length) return { kind: 'end-of-prep', ...base };
    // A move into a position your prep reaches another way is still in book (a transposition).
    const next = keys[i + 1];
    if (edges.some((e) => e.san === played[i].san) || (graph.has(next) && (asOf === undefined || graph.parentsOf(next).some(then)))) continue;
    if (turnOfKey(key) === graph.color) return { kind: 'you-deviated', ...base, expected: edges.filter((e) => e.mine).map((e) => e.san) };
    return { kind: 'opponent-deviated', ...base };
  }
  return undefined;
}

/**
 * After the game left prep at `exitPly`: each time it comes back (to a position with prep to follow).
 * `asOf`: against your lines as they were then, like the rest of the check, so the line you added
 * after the game, where it left them, doesn't look like the game coming back into them.
 */
function rejoinsAfter(graph: RepGraph, r: Replay, exitPly: number, asOf?: number): Rejoin[] {
  extend(r, PREP_PLIES);
  const { keys, played } = r;
  const then = addedBy(asOf);
  const out: Rejoin[] = [];
  for (let i = exitPly + 1; i <= played.length - 1; i++) {
    const key = keys[i];
    const known = graph.has(key) && (asOf === undefined || key === graph.root || graph.parentsOf(key).some(then));
    if (!known || !graph.childrenOf(key).filter(then).length) continue;
    const exit = followFrom(graph, r, i, asOf);
    const { kind, ply, played: san, expected } = exit ?? ({} as Partial<Exit>);
    out.push({ ply: i - 1, key, inBook: (exit ? exit.ply : played.length) - i, ...(exit ? { left: { kind: kind!, ply: ply!, key: exit.key, played: san!, ...(expected ? { expected } : {}) } } : {}) });
    if (!exit) break;
    i = exit.ply; // look for the next return after this exit
  }
  return out;
}

/**
 * Results kept per repertoire (its moves, as a fingerprint — every page builds its own copy of the
 * same graph) and game: the same game against the same lines is worked out once, not on every page and
 * every render.
 */
const byGraph = new WeakMap<RepGraph, Map<string, Omit<PrepResult, 'gameId'>>>();
const bySignature = new Map<string, Map<string, Omit<PrepResult, 'gameId'>>>();
function resultsFor(graph: RepGraph): Map<string, Omit<PrepResult, 'gameId'>> {
  let m = byGraph.get(graph);
  if (m) return m;
  let h = 0x811c9dc5;
  for (const mv of graph.byId.values()) {
    const s = `${mv.id}|${mv.fromKey}|${mv.san}|${mv.mine ? 1 : 0};`;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  }
  const sig = `${graph.color}|${graph.root}|${graph.size}|${h >>> 0}`;
  m = bySignature.get(sig);
  if (!m) {
    m = new Map();
    bySignature.set(sig, m);
    // A few repertoires' worth (they change as you edit).
    if (bySignature.size > 6) bySignature.delete(bySignature.keys().next().value!);
  }
  byGraph.set(graph, m);
  return m;
}

function analyzeAgainst(game: StoredGame, graph: RepGraph, asOf?: number): Omit<PrepResult, 'gameId'> {
  const cache = resultsFor(graph);
  const key = `${game.id}|${game.userColor}|${game.sans.length}|${game.sans[game.sans.length - 1] ?? ''}${asOf === undefined ? '' : `|@${asOf}`}`;
  const known = cache.get(key);
  if (known) return known;
  const r = analyzeFresh(game, graph, asOf);
  cache.set(key, r);
  return r;
}

/** Each game's replay, kept (every page and check uses it). */
const replays = new Map<string, Replay>();
function replayOf(game: Pick<StoredGame, 'id' | 'sans'>): Replay {
  const k = `${game.id}|${game.sans.length}|${game.sans[game.sans.length - 1] ?? ''}`;
  let r = replays.get(k);
  if (!r) {
    r = { sans: game.sans, keys: [START_KEY], played: [], node: TREE, done: false };
    replays.set(k, r);
    if (replays.size > 6000) replays.delete(replays.keys().next().value!);
  }
  return r;
}

/** A game's positions and moves, to at least `upTo` moves (as far as it goes, and at most PREP_PLIES). */
export function gameKeys(game: Pick<StoredGame, 'id' | 'sans'>, upTo = PREP_PLIES): { keys: readonly string[]; played: readonly { san: string; uci: string }[] } {
  const r = replayOf(game);
  extend(r, upTo);
  return { keys: r.keys, played: r.played };
}

function analyzeFresh(game: StoredGame, graph: RepGraph, asOf?: number): Omit<PrepResult, 'gameId'> {
  const r = replayOf(game);
  const exit = followFrom(graph, r, 0, asOf);
  if (!exit) return { kind: 'still-in-book', bookPlies: Math.min(game.sans.length, r.played.length) };
  const base = { bookPlies: exit.ply, ply: exit.ply, key: exit.key, played: exit.played, playedUci: exit.playedUci };
  if (exit.kind === 'you-deviated') return exit.ply <= 1 ? { kind: 'other-opening', ...base, expected: exit.expected } : { kind: 'you-deviated', ...base, expected: exit.expected };
  return { kind: exit.kind, ...base };
}

const KIND_RANK: Record<PrepKind, number> = {
  'you-deviated': 5,
  'opponent-deviated': 4,
  'end-of-prep': 3,
  'still-in-book': 2,
  'other-opening': 1,
  'no-repertoire': 0,
};

/**
 * Analyze one game against every repertoire for the color you played; the deepest match wins. With
 * `rejoins`, also the times it came back into that prep later (one game's review: it needs the game
 * worked out to move 40, which lists of games don't). With `asPlayed`, against your lines as they were
 * when the game was played (the moves added by then): a line you added after the game — the answer to
 * the move that took you out of your prep — doesn't make it look as if you forgot it. `asOf`: the same for another time.
 */
export function analyzeGame(game: StoredGame, reps: readonly RepWithGraph[], opts?: { rejoins?: boolean; asPlayed?: boolean; asOf?: number }): PrepResult {
  const asOf = opts?.asPlayed && game.playedAt > 0 ? game.playedAt : opts?.asOf;
  const then = addedBy(asOf);
  const candidates = reps.filter((r) => r.rep.color === game.userColor && r.graph.size > 0 && (asOf === undefined || r.graph.childrenOf(r.graph.root).some(then)));
  if (!candidates.length) return { gameId: game.id, kind: 'no-repertoire', bookPlies: 0 };
  let best: PrepResult | undefined;
  let bestGraph: RepGraph | undefined;
  for (const { rep, graph } of candidates) {
    const r: PrepResult = { gameId: game.id, repId: rep.id, ...analyzeAgainst(game, graph, asOf) };
    if (!best || r.bookPlies > best.bookPlies || (r.bookPlies === best.bookPlies && KIND_RANK[r.kind] > KIND_RANK[best.kind])) {
      best = r;
      bestGraph = graph;
    }
  }
  if (opts?.rejoins && best!.ply !== undefined && best!.kind !== 'still-in-book') {
    const rejoins = rejoinsAfter(bestGraph!, replayOf(game), best!.ply, asOf);
    if (rejoins.length) return { ...best!, rejoins };
  }
  return best!;
}

/**
 * A game against your lines as they were when you played it (analyzeGame's asPlayed), so a move you
 * added afterwards — the answer to the move that took you out of your prep — isn't "forgot prep". A
 * game from before your repertoire covered its opening at all is checked against your lines now (`now`: as they were at
 * that time, so a move added from a review on screen doesn't move the place it's about).
 */
export function analyzeAsPlayed(game: StoredGame, reps: readonly RepWithGraph[], opts: { rejoins?: boolean; now?: number } = {}): PrepResult {
  const { rejoins, now } = opts;
  const then = analyzeGame(game, reps, { rejoins, asPlayed: true });
  const r = then.kind === 'no-repertoire' ? analyzeGame(game, reps, { rejoins, asOf: now }) : then;
  // Trying another opening on purpose isn't forgetting your prep: a different opening (no drill, not in the forgotten counts).
  return game.prepOnPurpose && r.kind === 'you-deviated' ? { ...r, kind: 'other-opening', onPurpose: true } : r;
}

/** Your move added to your lines since a game, where the game left them. */
export interface AddedSince {
  /** The ply of that move of yours, the position before it, your move(s) there now, and what you played. */
  ply: number;
  key: string;
  moves: string[];
  played?: string;
}

/**
 * Where a game left your lines (they played something you had no answer to, or your line ended):
 * the move of yours you've added there since the game, if you have.
 */
export function addedSince(game: StoredGame, graph: RepGraph, r: PrepResult): AddedSince | undefined {
  if (r.ply === undefined || (r.kind !== 'opponent-deviated' && r.kind !== 'end-of-prep')) return undefined;
  const yours = (ply: number) => (ply % 2 === 0) === (game.userColor === 'white');
  const ply = yours(r.ply) ? r.ply : r.ply + 1;
  const rep = replayOf(game);
  extend(rep, ply + 1);
  const key = rep.keys[ply];
  if (!key) return undefined;
  const added = graph.childrenOf(key).filter((m) => m.mine && (m.createdAt ?? 0) > game.playedAt);
  if (!added.length) return undefined;
  return { ply, key, moves: added.map((m) => m.san), played: rep.played[ply]?.san };
}

/**
 * Your moves where a game left your prep, to remind you of or to drill: your file's as it is now, but never the move
 * you left it with. (That one can be in your file since: added with a line of the game's own moves, say.)
 */
export function prepThere(graph: RepGraph, key: string, played: readonly (string | undefined)[]): RepMove[] {
  return graph.childrenOf(key).filter((m) => m.mine && !played.includes(m.san));
}

/** The move you left your prep with, when it's in your file since: it counts as your prep from then on. */
export function strayInPrep(graph: RepGraph, r: PrepResult): RepMove | undefined {
  if (r.key === undefined || r.played === undefined || (r.kind !== 'you-deviated' && !r.onPurpose)) return undefined;
  const m = graph.edge(r.key, r.played);
  return m?.mine ? m : undefined;
}

export interface ForgottenGroup {
  repId: string;
  key: string;
  expected: string[];
  played: Record<string, number>;
  count: number;
  lastPlayedAt: number;
  gameIds: string[];
  ply: number;
}

export interface SurpriseGroup {
  repId: string;
  key: string;
  san: string;
  uci: string;
  count: number;
  lastPlayedAt: number;
  gameIds: string[];
  ply: number;
  /** Your score in those games. */
  score: number;
}

export interface PrepSummary {
  games: number;
  withRepertoire: number;
  byKind: Record<PrepKind, number>;
  avgBookPlies: number;
  forgotten: ForgottenGroup[];
  surprises: SurpriseGroup[];
}

/**
 * Home's recent games against your prep in one line when there's nothing to count: no game where you forgot your
 * prep, none where they left it, and no moves in book on average (Home would show three tiles of 0). Undefined
 * when there is something: the figures say it then.
 */
export function prepQuiet(s: Pick<PrepSummary, 'games' | 'byKind' | 'avgBookPlies'>): string | undefined {
  // (The moves in book as Home shows them, to a tenth: 0.04 moves is 0.0.)
  if (!s.games || s.byKind['you-deviated'] || s.byKind['opponent-deviated'] || Math.round((s.avgBookPlies / 2) * 10)) return undefined;
  return s.games === 1 ? 'The one game in this period didn’t go down your lines.' : `None of the ${s.games} games in this period went down your lines.`;
}

export function summarize(games: StoredGame[], results: Map<string, PrepResult>): PrepSummary {
  const byKind: Record<PrepKind, number> = {
    'no-repertoire': 0,
    'other-opening': 0,
    'you-deviated': 0,
    'opponent-deviated': 0,
    'end-of-prep': 0,
    'still-in-book': 0,
  };
  const forgotten = new Map<string, ForgottenGroup>();
  const surprises = new Map<string, SurpriseGroup & { scoreSum: number }>();
  let bookSum = 0;
  let withRep = 0;

  for (const g of games) {
    const r = results.get(g.id);
    if (!r) continue;
    byKind[r.kind]++;
    if (r.kind === 'no-repertoire' || r.kind === 'other-opening') continue;
    withRep++;
    bookSum += r.bookPlies;
    if (r.kind === 'you-deviated' && r.key && r.repId) {
      const id = `${r.repId}|${r.key}`;
      const grp = forgotten.get(id) ?? {
        repId: r.repId,
        key: r.key,
        expected: r.expected ?? [],
        played: {},
        count: 0,
        lastPlayedAt: 0,
        gameIds: [],
        ply: r.ply ?? 0,
      };
      grp.count++;
      grp.played[r.played!] = (grp.played[r.played!] ?? 0) + 1;
      grp.lastPlayedAt = Math.max(grp.lastPlayedAt, g.playedAt);
      grp.gameIds.push(g.id);
      forgotten.set(id, grp);
    }
    if (r.kind === 'opponent-deviated' && r.key && r.repId && r.played) {
      const id = `${r.repId}|${r.key}|${r.played}`;
      const grp = surprises.get(id) ?? {
        repId: r.repId,
        key: r.key,
        san: r.played,
        uci: r.playedUci ?? '',
        count: 0,
        lastPlayedAt: 0,
        gameIds: [],
        ply: r.ply ?? 0,
        score: 0,
        scoreSum: 0,
      };
      grp.count++;
      grp.scoreSum += g.userScore ?? 0;
      grp.lastPlayedAt = Math.max(grp.lastPlayedAt, g.playedAt);
      grp.gameIds.push(g.id);
      surprises.set(id, grp);
    }
  }

  const sortGroups = <T extends { count: number; lastPlayedAt: number }>(a: T, b: T) =>
    b.count - a.count || b.lastPlayedAt - a.lastPlayedAt;

  return {
    games: games.length,
    withRepertoire: withRep,
    byKind,
    avgBookPlies: withRep ? bookSum / withRep : 0,
    forgotten: [...forgotten.values()].sort(sortGroups),
    surprises: [...surprises.values()]
      .map(({ scoreSum, ...s }) => ({ ...s, score: s.count ? scoreSum / s.count : 0 }))
      .sort(sortGroups),
  };
}

export const PREP_LABEL: Record<PrepKind, string> = {
  'no-repertoire': 'No repertoire',
  'other-opening': 'Different opening',
  'you-deviated': 'Forgot prep',
  'opponent-deviated': 'They left your prep',
  'end-of-prep': 'End of prep',
  'still-in-book': 'In book to the end',
};
