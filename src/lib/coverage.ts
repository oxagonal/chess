/**
 * "1 in N games" analysis (the Chessbook idea).
 *
 * Assume you always play your repertoire moves and your opponents choose moves with the frequencies
 * seen in a reference database (Lichess games at your rating, masters, or your own past opponents).
 * Then every repertoire position has a probability of appearing on the board in one of your games.
 * Positions reached in at least 1 of N games are the ones worth knowing cold; opponent moves that
 * show up that often but are missing from the repertoire are gaps.
 */
import { keyOf, playUci, posFromFen } from './chess';
import type { Chess } from 'chessops/chess';
import { makeSquare } from 'chessops/util';
import type { RepGraph } from './graph';
import { moveGames, type CoverageGap, type CoverageNode, type CoverageResult, type GapBoost, type PositionStats, type ProbabilitySource } from './types';

/**
 * Bump when the analysis changes so stored results are recalculated. 2 = follows unsaved
 * transpositions; 3 = finds sharp lines with the engine and prepares them deeper (SHARP_STRETCH);
 * 4 = each chapter also covers 1 in N of its own games (ChapterGoals).
 * (Marking a move "prepare deeper" makes its chapters' runs stale on its own — see setDeeper.)
 */
export const COVERAGE_ALGO = 4;

/**
 * How much deeper a sharp line is prepared: after a move marked "prepare deeper" a position needs an
 * answer when it's reached this many times less often than the goal (×3: 1 in 800 → 1 in 2,400) —
 * for lines where not knowing a rare move loses on the spot. A position's `boost` is this factor (1
 * elsewhere); it only changes what needs an answer, never how often a position is said to come up.
 * You set it (settings.deeperFactor, Map → Details → Change target); this is the default.
 */
export const DEEPER = 3;
/** The factor before it was a setting: results without `deeper` were run with it. */
export const OLD_DEEPER = 10;

/**
 * Lets the app answer between bits of a long run: lookups already in memory answer at once, so without
 * this a run over thousands of positions would hold the screen (taps, scrolling) until it's done.
 */
export function breather(sliceMs = 12): () => Promise<void> {
  let since = Date.now();
  return async () => {
    if (Date.now() - since < sliceMs) return;
    await new Promise((r) => setTimeout(r, 0));
    since = Date.now();
  };
}

/** The factor as set (1–100; missing or bad: DEEPER). */
export function deeperFactor(v: number | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.min(100, v) : DEEPER;
}

/**
 * Sharp lines, found by the engine: a reply rarer than the goal still needs an answer when only one
 * or two of your moves hold after it (lib/sharp) — and the line goes on at the DEEPER goal until a
 * position of yours is quiet (about three moves roughly as good), for at most this many of your moves.
 */
export const SHARP_STRETCH = 6;

/** Is the position after the opponent's reply `uci` (from → to) sharp for you? Undefined: can't tell. */
export type SharpProvider = (fromKey: string, uci: string, toKey: string) => Promise<boolean | undefined>;

export type StatsProvider =(key: string) => Promise<PositionStats | undefined>;

export interface CoverageOptions {
  repId: string;
  threshold: number;
  /** Opponent positions less likely than this are not looked up (defaults to threshold). */
  queryCutoff?: number;
  source: ProbabilitySource;
  paramsLabel: string;
  /** Find sharp lines with the engine and prepare them deeper (see SHARP_STRETCH). */
  sharp?: SharpProvider;
  /** Each chapter's own goal (see ChapterGoals). */
  chapters?: ChapterGoals;
  /** How much deeper sharp lines and moves marked "prepare deeper" go (see DEEPER). */
  deeper?: number;
  onProgress?: (queried: number, current: string) => void;
  signal?: AbortSignal;
}

/**
 * Each chapter covers at least 1 in N of its own games too: under a chapter's opening position (an
 * `anchors` key) a position needs an answer when it comes up in `threshold` of the games reaching that
 * opening — or by the overall goal, whichever goes deeper. A rare opening (the Traxler, say) is
 * prepared well past the overall goal; a common one is no different.
 */
export interface ChapterGoals {
  anchors: string[];
  threshold: number;
}

export interface ForwardOptions {
  threshold: number;
  /** Opponent positions less likely than this are not looked up (defaults to threshold). */
  queryCutoff?: number;
  /**
   * Every move of yours counts as played (each gets the whole probability) instead of your choices
   * splitting it evenly — for an import, before you've picked between its alternatives.
   */
  pickAll?: boolean;
  /** Find sharp lines with the engine and prepare them deeper (see SHARP_STRETCH). */
  sharp?: SharpProvider;
  /** Each chapter's own goal (see ChapterGoals). */
  chapters?: ChapterGoals;
  /** How much deeper sharp lines and moves marked "prepare deeper" go (see DEEPER). */
  deeper?: number;
  onProgress?: (queried: number, current: string) => void;
  signal?: AbortSignal;
}

export interface ForwardResult {
  /** How often each position comes up, summed over every move order that reaches it. */
  prob: Map<string, number>;
  gaps: CoverageGap[];
  unfinished: CoverageNode[];
  /** The likeliest holes rarer than the threshold (capped), see CoverageResult.minorGaps. */
  minorGaps: CoverageGap[];
  minorUnfinished: CoverageNode[];
  noData: string[];
  queried: number;
  statsAt: Map<string, PositionStats>;
  kidsOf: (key: string) => Edge[];
  order: string[];
  /** Each position's boost (see DEEPER): how much deeper it's prepared. Missing = 1. */
  boost: Map<string, number>;
  /** The opponent's replies that need an answer (`${fromKey}|${san}`), saved or not. */
  required: Set<string>;
}

/**
 * Forward pass: walks the repertoire in topological order so each position's probability is the sum
 * over all the ways it can arise (transpositions included) before it's used. Shared by the coverage
 * analysis and Play from memory, so both agree on how often a position comes up.
 */
export async function reachProbabilities(graph: RepGraph, provider: StatsProvider, opts: ForwardOptions): Promise<ForwardResult> {
  const { threshold } = opts;
  const DEEP = deeperFactor(opts.deeper);
  const cutoff = opts.queryCutoff ?? threshold;
  const { kidsOf, order } = withTranspositions(graph);
  const prob = new Map<string, number>([[graph.root, 1]]);
  const gaps: CoverageGap[] = [];
  const unfinished: CoverageNode[] = [];
  const minorGaps: CoverageGap[] = [];
  const minorUnfinished: CoverageNode[] = [];
  const noData: string[] = [];
  let queried = 0;

  const add = (key: string, p: number) => prob.set(key, (prob.get(key) ?? 0) + p);
  // How much deeper each position is prepared: after a move marked "prepare deeper", DEEPER — through
  // every move order into it (the most from any).
  const boost = new Map<string, number>([[graph.root, 1]]);
  const raise = (key: string, b: number) => b > (boost.get(key) ?? 1) && boost.set(key, b);
  // …and how much deeper because of a chapter's own goal (under its opening; see ChapterGoals).
  const chapterBoost = new Map<string, number>();
  const raiseChapter = (key: string, b: number) => b > (chapterBoost.get(key) ?? 1) && chapterBoost.set(key, b);
  const anchors = new Set(opts.chapters?.anchors ?? []);
  // Positions in a sharp stretch (found by the engine): how many of your moves into it (from 0).
  const stretch = new Map<string, number>();
  const extend = (key: string, n: number) => n < (stretch.get(key) ?? Infinity) && stretch.set(key, n);
  const required = new Set<string>();
  const pathSans = (key: string) => (graph.pathTo(key) ?? []).map((m) => m.san);
  const statsAt = new Map<string, PositionStats>();

  const breathe = breather();
  for (const key of order) {
    await breathe();
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const p = prob.get(key) ?? 0;
    if (p <= 0) continue;
    // A chapter starts here: from here on it covers 1 in N of its own games (if that's deeper).
    if (anchors.has(key) && opts.chapters) raiseChapter(key, threshold / (opts.chapters.threshold * p));
    const manual = boost.get(key) ?? 1;
    const ofChapter = chapterBoost.get(key) ?? 1;
    const inStretch = stretch.get(key);
    const b = Math.max(manual, ofChapter, inStretch !== undefined ? DEEP : 1);
    const kids = kidsOf(key);
    /** Why something this rare (`x`, rarer than the goal) needs an answer. */
    const why = (x: number, marked: number): GapBoost => (x * marked >= threshold ? 'deeper' : x * ofChapter >= threshold ? 'chapter' : 'sharp');

    if (graph.isMyTurn(key)) {
      if (!kids.length) {
        if (!isGameOver(key)) {
          const node: CoverageNode = { key, prob: p, path: pathSans(key), myTurn: true };
          if (p * b >= threshold) unfinished.push(p >= threshold ? node : { ...node, boost: why(p, manual) });
          else keepMinor(minorUnfinished, node);
        }
        continue;
      }
      // Several prepared moves: you pick between them evenly, or as often as you've said you play each
      // (or, for an import, play each).
      const shares = myShares(kids);
      kids.forEach((m, i) => {
        add(m.toKey, opts.pickAll ? p : p * shares[i]);
        raise(m.toKey, m.deeper ? DEEP : manual);
        raiseChapter(m.toKey, ofChapter);
        if (inStretch !== undefined) extend(m.toKey, inStretch);
      });
      continue;
    }

    if (p * b < cutoff) continue;
    opts.onProgress?.(queried, key);
    const stats = await provider(key);
    queried++;
    if (!stats || stats.total <= 0) {
      noData.push(key);
      continue;
    }
    statsAt.set(key, stats);
    for (const ms of stats.moves) {
      const games = moveGames(ms);
      if (!games) continue;
      const freq = games / stats.total;
      const edge = kids.find((m) => m.san === ms.san);
      const q = p * freq;
      // The position after the reply is prepared as deep as this one — or deeper, after a marked move.
      const marked = edge?.deeper ? DEEP : manual;
      const bc = Math.max(marked, ofChapter);
      let needed = q * bc >= threshold;
      // Rarer than that, but in a line still worth knowing (this position needs an answer): if only
      // one or two of your moves hold after the reply, the line is sharp — prepare it deeper, until
      // a position of yours is quiet again.
      let sharpFrom: number | undefined;
      const next = inStretch === undefined ? 0 : inStretch + 1;
      if (!needed && opts.sharp && p * b >= threshold && q * DEEP >= threshold && next < SHARP_STRETCH) {
        const toKey = edge?.toKey ?? afterUci(key, ms.uci);
        if (toKey && (await opts.sharp(key, ms.uci, toKey))) {
          needed = true;
          sharpFrom = next;
        }
        if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      }
      if (needed) required.add(`${key}|${ms.san}`);
      const gap: CoverageGap = { fromKey: key, san: ms.san, uci: ms.uci, prob: q, freq, games, path: pathSans(key) };
      if (edge) {
        add(edge.toKey, q);
        raise(edge.toKey, marked);
        raiseChapter(edge.toKey, ofChapter);
        if (sharpFrom !== undefined) extend(edge.toKey, sharpFrom);
      } else if (needed) gaps.push(q >= threshold ? gap : { ...gap, boost: sharpFrom !== undefined ? 'sharp' : why(q, marked) });
      else keepMinor(minorGaps, gap);
    }
  }
  // What the rest of the analysis reads: the deepest of the three.
  for (const k of stretch.keys()) raise(k, DEEP);
  for (const [k, v] of chapterBoost) raise(k, v);
  return { prob, gaps, unfinished, minorGaps, minorUnfinished, noData, queried, statsAt, kidsOf, order, boost, required };
}

export async function computeCoverage(graph: RepGraph, provider: StatsProvider, opts: CoverageOptions): Promise<CoverageResult> {
  const { threshold } = opts;
  // Stamp with the start time: an edit made while this runs must make the result look stale.
  const startedAt = Date.now();
  const { prob, gaps, unfinished, minorGaps, minorUnfinished, noData, queried, statsAt, kidsOf, order, boost, required } = await reachProbabilities(
    graph,
    provider,
    opts,
  );

  // Backward pass: coverage of each position = share of games reaching it that stay in book until
  // they get rarer than the threshold. Consistent with the forward pass: at the root it equals
  // 1 − (gap mass + unprepared mass). Alongside, the part of that covered share that are rare
  // sidelines (`rare`): the opponent leaves your lines with a move rarer than the threshold *before
  // they reach your target depth* — at a position where some reply is still common enough to need an
  // answer. Once every reply is rarer than that, the games have gone as deep as your target asks: the
  // rest of them is past your lines' end, not a sideline (and preparing further there changes nothing).
  const cover = new Map<string, number>();
  const rare = new Map<string, number>();
  for (let i = order.length - 1; i >= 0; i--) {
    const key = order[i];
    const p = prob.get(key) ?? 0;
    if (p * (boost.get(key) ?? 1) < threshold) {
      cover.set(key, 1); // too rare to require anything from here on
      continue;
    }
    const kids = kidsOf(key);
    const childCover = (k: string) => cover.get(k) ?? 1;
    const childRare = (k: string) => rare.get(k) ?? 0;
    const evenly = (f: (k: string) => number) => kids.reduce((a, m) => a + f(m.toKey), 0) / kids.length;
    if (graph.isMyTurn(key)) {
      // As often as you play each move (as the forward pass split them).
      const shares = myShares(kids);
      const yours = (f: (k: string) => number) => kids.reduce((a, m, i) => a + f(m.toKey) * shares[i], 0);
      if (!kids.length) cover.set(key, isGameOver(key) ? 1 : 0);
      else {
        cover.set(key, yours(childCover));
        rare.set(key, yours(childRare));
      }
      continue;
    }
    const stats = statsAt.get(key);
    if (!stats) {
      cover.set(key, kids.length ? evenly(childCover) : 1);
      if (kids.length) rare.set(key, evenly(childRare));
      continue;
    }
    // Games that end here or continue with moves too rare to be listed count as covered.
    const freqOf = (ms: (typeof stats.moves)[number]) => moveGames(ms) / stats.total;
    const needed = (ms: (typeof stats.moves)[number]) => required.has(`${key}|${ms.san}`);
    const atDepth = !stats.moves.some(needed);
    let c = 1;
    let r = 0;
    for (const ms of stats.moves) {
      const freq = freqOf(ms);
      if (!freq) continue;
      const edge = kids.find((m) => m.san === ms.san);
      if (edge) {
        c -= freq * (1 - childCover(edge.toKey));
        r += freq * childRare(edge.toKey);
      } else if (needed(ms)) c -= freq;
      else if (!atDepth) r += freq;
    }
    cover.set(key, Math.max(0, Math.min(1, c)));
    rare.set(key, Math.max(0, Math.min(1, r)));
  }

  gaps.sort((a, b) => b.prob - a.prob);
  unfinished.sort((a, b) => b.prob - a.prob);
  const probs: Record<string, number> = {};
  for (const [k, v] of prob) if (v > 0) probs[k] = v;

  return {
    repId: opts.repId,
    computedAt: startedAt,
    threshold,
    source: opts.source,
    paramsLabel: opts.paramsLabel,
    probs,
    gaps,
    unfinished,
    minorGaps: minorGaps.sort((a, b) => b.prob - a.prob).slice(0, MINOR_KEEP),
    minorUnfinished: minorUnfinished.sort((a, b) => b.prob - a.prob).slice(0, MINOR_KEEP),
    noData,
    queried,
    coverage: Object.fromEntries(cover),
    sidelines: Object.fromEntries([...rare].filter(([, v]) => v > 0)),
    boost: Object.fromEntries([...boost].filter(([k, v]) => v > 1 && prob.has(k))),
    chapterOneInN: opts.chapters ? Math.round(1 / opts.chapters.threshold) : 0,
    deeper: deeperFactor(opts.deeper),
    algo: COVERAGE_ALGO,
  };
}

/** The position after a move (UCI) — for a reply that isn't in your lines. */
function afterUci(key: string, uci: string): string | undefined {
  const pos = posFromFen(key);
  return pos ? playUci(pos, uci)?.key : undefined;
}

interface Edge {
  san: string;
  toKey: string;
  /** A move marked "prepare deeper" (see DEEPER). */
  deeper?: boolean;
  /** Your move: how often you play it here (see RepMove.share). */
  share?: number;
}

/**
 * How often you play each of your moves in a position, as shares of your games there (they add up to
 * 1): a move's own share where you've set one, the rest split evenly between the others. If the
 * shares set leave nothing for the others (or every move has one), they all count in proportion, a
 * move without one as if it had the smallest share set.
 */
export function myShares(moves: readonly { share?: number }[]): number[] {
  if (moves.length <= 1) return moves.map(() => 1);
  const own = moves.map((m) => (m.share !== undefined && m.share > 0 && m.share < 1 ? m.share : undefined));
  const set = own.filter((x): x is number => x !== undefined);
  if (!set.length) return moves.map(() => 1 / moves.length);
  const fixed = set.reduce((a, x) => a + x, 0);
  const free = moves.length - set.length;
  if (free && fixed < 1) return own.map((x) => x ?? (1 - fixed) / free);
  const least = Math.min(...set);
  const weights = own.map((x) => x ?? least);
  const total = weights.reduce((a, x) => a + x, 0);
  return weights.map((w) => w / total);
}

/** How often you play `san` in `key` (see myShares): 1 if it's not one of your saved moves there (a move you're trying out). */
export function myShareOf(graph: RepGraph, key: string, san: string): number {
  const mine = graph.childrenOf(key).filter((m) => m.mine && !m.noTrain);
  const i = mine.findIndex((m) => m.san === san);
  return i < 0 ? 1 : myShares(mine)[i];
}

/** How many sub-threshold holes a run keeps (the likeliest). */
const MINOR_KEEP = 300;
/** Keep the MINOR_KEEP likeliest; trimmed in batches so it stays cheap. */
function keepMinor<T extends { prob: number }>(list: T[], item: T) {
  if (item.prob <= 0) return;
  list.push(item);
  if (list.length > MINOR_KEEP * 2) {
    list.sort((a, b) => b.prob - a.prob);
    list.length = MINOR_KEEP;
  }
}

/**
 * The repertoire's moves plus "transposition edges": an opponent move you haven't saved that lands on
 * a position you have. Coverage follows those too, so a position counts every way it can arise in your
 * games and such moves aren't reported as gaps. (Your own unsaved moves aren't added — the app can't
 * assume what you'd play outside your prep.) Returns each position's outgoing edges, minus any that
 * would close a cycle, and a topological order to process positions in.
 */
export function withTranspositions(graph: RepGraph): { kidsOf: (key: string) => Edge[]; order: string[] } {
  const reachable = graph.reachableKeys();
  // Every legal move of every opponent's position is looked at (tens of thousands of moves in a big repertoire, after
  // every edit): by the hash of the position each leads to (successorsOf, kept between runs), and only a move whose
  // hash is a position you have is played out (its SAN, its key checked) — a hash can match by chance.
  const hashes = new Set<number>();
  for (const k of reachable) hashes.add(keyHash(k));
  const extra = new Map<string, Edge[]>();
  for (const key of reachable) {
    if (graph.isMyTurn(key)) continue;
    const next = successorsOf(key);
    if (!next) continue;
    let pos: Chess | undefined;
    let saved: Set<string> | undefined;
    for (let i = 0; i < next.length; i += 2) {
      if (!hashes.has(next[i])) continue;
      pos ??= posFromFen(key);
      if (!pos) break;
      const r = playUci(pos, uciOf(pos, next[i + 1]));
      if (!r || !reachable.has(r.key)) continue;
      saved ??= new Set(graph.childrenOf(key).map((m) => m.san));
      if (saved.has(r.san)) continue;
      const list = extra.get(key) ?? [];
      if (!list.some((e) => e.san === r.san)) list.push({ san: r.san, toKey: r.key });
      extra.set(key, list);
    }
  }
  const all = (key: string): Edge[] => [...graph.childrenOf(key), ...(extra.get(key) ?? [])];

  // Iterative DFS: drop edges that point back onto the current path (cycles), record post-order.
  const back = new Set<string>();
  const state = new Map<string, 1 | 2>();
  const post: string[] = [];
  const stack: { key: string; kids: Edge[]; i: number }[] = [{ key: graph.root, kids: all(graph.root), i: 0 }];
  state.set(graph.root, 1);
  while (stack.length) {
    const top = stack[stack.length - 1];
    if (top.i < top.kids.length) {
      const e = top.kids[top.i++];
      const s = state.get(e.toKey);
      if (s === 1) back.add(`${top.key}|${e.san}`);
      else if (!s) {
        state.set(e.toKey, 1);
        stack.push({ key: e.toKey, kids: all(e.toKey), i: 0 });
      }
    } else {
      state.set(top.key, 2);
      post.push(top.key);
      stack.pop();
    }
  }
  return { kidsOf: (key) => all(key).filter((e) => !back.has(`${key}|${e.san}`)), order: post.reverse() };
}

/** FNV-1a of a position key, 32 bits. */
function keyHash(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/**
 * A position's legal moves (promotions to a queen), each as two numbers: the hash of the position it leads to
 * (keyHash) and its squares (from × 64 + to; castling as the king taking its rook). Positions don't change, so
 * these are kept (a few hundred bytes each, at most SUCCESSORS_KEPT positions): a coverage run after an edit
 * finds the transpositions without playing every move again.
 */
const successors = new Map<string, Uint32Array | null>();
const SUCCESSORS_KEPT = 40_000;
function successorsOf(key: string): Uint32Array | undefined {
  const known = successors.get(key);
  if (known !== undefined) return known ?? undefined;
  const pos = posFromFen(key);
  let out: Uint32Array | null = null;
  if (pos) {
    const list: number[] = [];
    for (const [from, dests] of pos.allDests()) {
      const pawn = pos.board.get(from)?.role === 'pawn';
      for (const to of dests) {
        const next = pos.clone();
        next.play(pawn && (to >> 3 === 0 || to >> 3 === 7) ? { from, to, promotion: 'queen' } : { from, to });
        list.push(keyHash(keyOf(next)), from * 64 + to);
      }
    }
    out = Uint32Array.from(list);
  }
  if (successors.size >= SUCCESSORS_KEPT) successors.clear();
  successors.set(key, out);
  return out ?? undefined;
}

/** A move kept by successorsOf, as UCI (a pawn reaching the last rank promotes to a queen). */
function uciOf(pos: Chess, squares: number): string {
  const from = Math.floor(squares / 64);
  const to = squares % 64;
  const promotes = pos.board.get(from)?.role === 'pawn' && (to >> 3 === 0 || to >> 3 === 7);
  return `${makeSquare(from)}${makeSquare(to)}${promotes ? 'q' : ''}`;
}

function isGameOver(key: string): boolean {
  const pos = posFromFen(key);
  return !pos || pos.isEnd();
}

/** Repertoire positions sorted by how often they occur (only those ≥ threshold). */
export function likelyPositions(graph: RepGraph, result: CoverageResult, threshold = result.threshold): CoverageNode[] {
  return Object.entries(result.probs)
    .filter(([, p]) => p >= threshold)
    .map(([key, p]) => ({ key, prob: p, path: (graph.pathTo(key) ?? []).map((m) => m.san), myTurn: graph.isMyTurn(key) }))
    .sort((a, b) => b.prob - a.prob);
}

/** "1 in 37" style label. */
export function oneIn(prob: number): string {
  if (prob <= 0) return '—';
  const n = 1 / prob;
  if (n < 1.05) return 'every game';
  if (n < 10) return `1 in ${n.toFixed(1).replace(/\.0$/, '')}`;
  return `1 in ${Math.round(n).toLocaleString()}`;
}

/**
 * Whether a place a game left your lines is worth preparing: on the coverage run's list of holes ('listed'), as common
 * as your goal though not listed yet ('common': added to since the run), or rarer ('rare': one move there is enough).
 */
export function worthPreparing(
  prob: number,
  run: Pick<CoverageResult, 'threshold' | 'boost' | 'gaps' | 'unfinished'>,
  at: { fromKey?: string; san?: string; key: string },
): 'listed' | 'common' | 'rare' {
  if (run.gaps.some((g) => g.fromKey === at.fromKey && g.san === at.san) || run.unfinished.some((u) => u.key === at.key)) return 'listed';
  const boost = run.boost?.[at.key] ?? (at.fromKey ? run.boost?.[at.fromKey] : undefined) ?? 1;
  return prob * boost >= run.threshold ? 'common' : 'rare';
}

/** Just N from "1 in N" (e.g. "142", "2.5"); "1" for every game. */
export function oneInNumber(prob: number): string {
  if (prob <= 0) return '—';
  const n = 1 / prob;
  if (n < 1.05) return '1';
  if (n < 10) return n.toFixed(1).replace(/\.0$/, '');
  return Math.round(n).toLocaleString();
}

const compactN = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });

/** oneInNumber kept short like a count of games: "2.5", "142", "1.2K", "14.8K", "1.4M". */
export function oneInShort(prob: number): string {
  if (prob <= 0) return '—';
  const n = 1 / prob;
  if (n < 1.05) return '1';
  if (n < 10) return n.toFixed(1).replace(/\.0$/, '');
  return compactN.format(Math.round(n));
}

export function pct(x: number, digits = 1): string {
  return `${(x * 100).toFixed(digits)}%`;
}
