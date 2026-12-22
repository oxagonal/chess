/**
 * A made-up profile for the builder benchmark (scripts/bench-builder.cjs), seeded through the app's own modules (no
 * real player's data): four chapters with hundreds of lines each (two of each color, 1,600 lines and about 13,000 moves in all), the
 * explorer's answers for every position in them already cached (scripts/bench/explorerStub.mjs: the benchmark serves
 * the same answers for any other position), each color's coverage run worked out from them, 2,000 games with
 * computer reviews, and a fake Lichess token (so the explorer asks the stub, never Lichess). Imported by the
 * benchmark in the dev server: `await (await import('/scripts/bench/builderSeed.ts')).seed()`.
 *
 * The lines are random walks from each chapter's opening: your move in a position is always the same one (the
 * opening book's commonest, else one of its legal moves; a few early positions have two), the opponent's replies
 * are picked from the book's moves and then the position's own, the commonest most often (a long tail), so the
 * chapters branch like a real repertoire: wide near the start, thinner further on.
 */
import { db } from '../../src/db/db';
import { getSettings, repTarget, updateSettings } from '../../src/db/settings';
import { addEdges, createCollection, createRepertoire } from '../../src/db/repertoire';
import { loadScopeGraph } from '../../src/db/scopes';
import { computeCoverage } from '../../src/lib/coverage';
import { lichessParams, sourceLabel } from '../../src/services/coverage';
import { fenOf, keyOf, playSan, startPos, type Color } from '../../src/lib/chess';
import type { Position } from 'chessops/chess';
import { makeSan } from 'chessops/san';
import openings from '../../src/data/openings.json';
import type { PositionStats, StoredGame } from '../../src/lib/types';
import { synthGames } from '../../src/test/fixtures/synthGames';
import { RepGraph } from '../../src/lib/graph';
import { stubAnswer, stubTotal } from './explorerStub.mjs';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const DAY = 86_400_000;

interface ChapterSpec {
  name: string;
  color: Color;
  prefix: string;
  /** Random walks from the opening (lines, at most). */
  walks: number;
  seed: number;
}

export const CHAPTERS: ChapterSpec[] = [
  { name: "Queen's Gambit", color: 'white', prefix: 'd4 d5 c4', walks: 500, seed: 3 },
  { name: 'London System', color: 'white', prefix: 'd4 Nf6 Bf4', walks: 300, seed: 5 },
  { name: 'Caro-Kann Defense', color: 'black', prefix: 'e4 c6', walks: 500, seed: 7 },
  { name: 'Nimzo-Indian Defense', color: 'black', prefix: 'd4 Nf6 c4 e6 Nc3 Bb4', walks: 300, seed: 11 },
];

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0x100000000;
  };
}

function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** The opening book: for each position (by key), the moves its named lines play there, with how many lines do. */
function bookOf(): Map<string, Map<string, number>> {
  const book = new Map<string, Map<string, number>>();
  for (const [, moves] of openings as [string, string, string][]) {
    let pos = startPos();
    for (const san of moves.split(' ')) {
      const k = keyOf(pos);
      const r = playSan(pos, san);
      if (!r) break;
      const at = book.get(k) ?? new Map<string, number>();
      at.set(r.san, (at.get(r.san) ?? 0) + 1);
      book.set(k, at);
      pos = r.pos;
    }
  }
  return book;
}

/** The position's legal moves (SAN), in an order of its own: king moves (castling apart) last. */
function legalSans(pos: Position): string[] {
  const out: { san: string; k: number }[] = [];
  const h = hash(fenOf(pos));
  for (const [from, tos] of pos.allDests()) {
    const king = pos.board.get(from)?.role === 'king';
    for (const to of tos) {
      const san = makeSan(pos, { from, to });
      const castle = san.startsWith('O-O');
      out.push({ san, k: (king && !castle ? 2 ** 32 : 0) + hash(`${h}|${from}|${to}`) });
    }
  }
  return out.sort((a, b) => a.k - b.k).map((x) => x.san);
}

interface Edge {
  fromKey: string;
  toKey: string;
  san: string;
  uci: string;
}

/** A chapter's lines as random walks from its opening: its moves (each once), and how many walks took each. */
function chapterEdges(spec: ChapterSpec, book: Map<string, Map<string, number>>): { edges: Edge[]; counts: Map<string, number> } {
  const rnd = rng(spec.seed);
  const edges = new Map<string, Edge>();
  const counts = new Map<string, number>();
  const choices = (pos: Position, mine: boolean): string[] => {
    const k = keyOf(pos);
    const fromBook = [...(book.get(k) ?? new Map<string, number>()).entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s);
    const legal = legalSans(pos);
    const list = [...fromBook, ...legal.filter((s) => !fromBook.includes(s))];
    if (mine) return list.slice(0, fromBook.length >= 2 && hash(k) % 7 === 0 ? 2 : 1);
    return list.slice(0, 5);
  };
  const prefix = spec.prefix.split(' ');
  for (let w = 0; w < spec.walks; w++) {
    let pos = startPos();
    const depth = 16 + (w % 11);
    for (let ply = 0; ply < depth; ply++) {
      const mine = (ply % 2 === 0) === (spec.color === 'white');
      let san: string;
      if (ply < prefix.length) san = prefix[ply];
      else {
        const list = choices(pos, mine);
        if (!list.length) break;
        if (mine) san = list.length > 1 && rnd() < 0.3 ? list[1] : list[0];
        else {
          // A long tail: the first reply about half the time, the others less and less often.
          const weights = list.map((_, i) => 1 / Math.pow(i + 1, 1.5));
          let x = rnd() * weights.reduce((a, b) => a + b, 0);
          let i = 0;
          while (i < list.length - 1 && x > weights[i]) x -= weights[i++];
          san = list[i];
        }
      }
      const fromKey = keyOf(pos);
      const r = playSan(pos, san);
      if (!r) break;
      const id = `${fromKey}|${r.san}`;
      if (!edges.has(id)) edges.set(id, { fromKey, toKey: r.key, san: r.san, uci: r.uci });
      counts.set(id, (counts.get(id) ?? 0) + 1);
      pos = r.pos;
    }
  }
  return { edges: [...edges.values()], counts };
}

/** A computer review of a game, small: an evaluation and a best move for each position. */
function reviewOf(g: StoredGame, rnd: () => number, now: number) {
  const n = g.sans.length + 1;
  let cp = 20;
  const sq = () => 'abcdefgh'[Math.floor(rnd() * 8)] + (1 + Math.floor(rnd() * 8));
  const evals = [];
  const best = [];
  for (let i = 0; i < n; i++) {
    cp += Math.round((rnd() - 0.5) * (i > 20 ? 160 : 40));
    evals.push({ cp });
    best.push(sq() + sq());
  }
  return { depth: 10, analyzedAt: now, evals, best, second: evals.map((e) => ({ cp: (e.cp ?? 0) - 50 })), lines: best.map((b) => [b]), complete: true };
}

export async function seed(): Promise<Record<string, number | string>> {
  // The same ids every time, so two servers' profiles (before and after) look the same.
  const randomUUID = crypto.randomUUID.bind(crypto);
  let ids = 0;
  crypto.randomUUID = () => `${(++ids).toString(16).padStart(8, '0')}-0000-4000-8000-000000000000` as ReturnType<typeof randomUUID>;
  try {
    return await seedProfile();
  } finally {
    crypto.randomUUID = randomUUID;
  }
}

async function seedProfile(): Promise<Record<string, number | string>> {
  const now = Date.now();
  await db.delete();
  await db.open();
  // A fake token: the explorer asks the benchmark's stub for positions that aren't cached, never Lichess.
  await updateSettings({ lichessToken: 'bench-token', boardLayoutPicked: true });
  const settings = await getSettings();
  const params = lichessParams(settings);
  const cacheKey = (key: string) => `lichess|${[...params.speeds].sort().join(',')}|${[...params.ratings].sort((a, b) => a - b).join(',')}|${key}`;

  const book = bookOf();
  const chapterIds: Record<Color, string[]> = { white: [], black: [] };
  const out: Record<string, number | string> = {};
  // How often the walks took each move (by position and move), for each color: the explorer lists those first.
  const taken: Record<Color, Map<string, Map<string, number>>> = { white: new Map(), black: new Map() };
  for (const spec of CHAPTERS) {
    const rep = await createRepertoire(spec.name, spec.color);
    chapterIds[spec.color].push(rep.id);
    const { edges, counts } = chapterEdges(spec, book);
    await addEdges(rep.id, edges);
    for (const e of edges) {
      const at = taken[spec.color].get(e.fromKey) ?? new Map<string, number>();
      at.set(e.san, (at.get(e.san) ?? 0) + (counts.get(`${e.fromKey}|${e.san}`) ?? 0));
      taken[spec.color].set(e.fromKey, at);
    }
    out[`chapter ${spec.name}`] = rep.id;
  }
  for (const color of ['white', 'black'] as const) await createCollection(`${color === 'white' ? 'White' : 'Black'} repertoire`, color, chapterIds[color]);

  // The explorer's answers for every position in the chapters (and the positions they lead to), cached as if a
  // coverage run had fetched them: the chapters' moves first, the commonest first.
  const stats = new Map<string, PositionStats>();
  const statsOf = (key: string, color?: Color) => {
    let s = stats.get(key);
    if (!s) {
      const prefer = color ? [...(taken[color].get(key)?.entries() ?? [])].sort((a, b) => b[1] - a[1]).map(([san]) => san) : [];
      const raw = stubAnswer(key, prefer);
      s = { total: raw.white + raw.draws + raw.black, white: raw.white, draws: raw.draws, black: raw.black, moves: raw.moves, topGames: [], recentGames: [] };
      stats.set(key, s);
    }
    return s;
  };
  for (const color of ['white', 'black'] as const) {
    const loaded = await loadScopeGraph(color);
    if (!loaded) continue;
    for (const k of loaded.graph.reachableKeys()) statsOf(k, color);
  }

  // Each color's coverage run, from those answers (with today's settings, so it's fresh).
  for (const color of ['white', 'black'] as const) {
    const loaded = await loadScopeGraph(color);
    if (!loaded) continue;
    const result = await computeCoverage(loaded.graph, async (key) => statsOf(key, color), {
      repId: color,
      threshold: 1 / repTarget(loaded.scope, settings),
      source: settings.probabilitySource,
      paramsLabel: sourceLabel(settings),
      chapters: settings.chapterOneInN > 0 ? { anchors: [], threshold: 1 / settings.chapterOneInN } : undefined,
      deeper: settings.deeperFactor,
    });
    await db.coverage.put(result);
  }
  await db.explorerCache.bulkPut([...stats].map(([key, data]) => ({ key: cacheKey(key), fetchedAt: now, data })));

  // Games: 2,000 with computer reviews (the explorer's My games tab and the review reads them); the name is made up.
  const rnd = rng(17);
  const synth = synthGames({ playerId: 'me', n: 2000, seed: 23, newest: now - 3_600_000, years: 2, plies: 70, main: 'benchme', alt: 'benchme2' });
  const games: StoredGame[] = synth.map(({ playerId: _p, gameId, ...g }) => ({ ...g, id: gameId, account: 'benchme' }));
  for (const g of games) {
    g.review = reviewOf(g, rnd, now) as StoredGame['review'];
    if (rnd() < 0.3 && g.playedAt < now - 2 * DAY) g.reviewedAt = g.playedAt + DAY;
  }
  await db.games.bulkPut(games);

  for (const t of ['repertoires', 'moves', 'cards', 'explorerCache', 'coverage', 'games'] as const) out[t] = await db.table(t).count();
  return out;
}

interface Played {
  san: string;
  uci: string;
  /** The explorer's total in the position after it (stubTotal), to tell its rows from the last position's. */
  total: number;
  /** The position after it: its pieces and the side to move (the first two fields of its FEN). */
  place: string;
}

const placeOf = (fen: string) => fen.split(' ').slice(0, 2).join(' ');

/**
 * Lines for the benchmark to go to, from the seeded chapters in turn: random paths into a chapter, 4 to 20 moves
 * deep, each with a move the chapter has from there (`next`) and one it hasn't (`fresh`, among the explorer's
 * rows), and the explorer's total for each line and the line one move shorter.
 */
export async function samples(n = 120) {
  const chapters = await db.repertoires.toArray();
  const moves = await db.moves.toArray();
  const graphs = new Map(chapters.map((c) => [c.id, new RepGraph(c.color, moves.filter((m) => m.repId === c.id))]));
  const rnd = rng(31);
  const totals: Record<string, number> = { '': stubTotal(START_FEN) };
  const places: Record<string, string> = { '': placeOf(START_FEN) };
  const out: { chapter: string; line: string[]; next: Played; fresh: Played }[] = [];
  for (let i = 0; out.length < n && i < n * 20; i++) {
    const c = chapters[i % chapters.length];
    const g = graphs.get(c.id)!;
    const want = 4 + Math.floor(rnd() * 17);
    let pos = startPos();
    let key = g.root;
    const line: string[] = [];
    while (line.length < want) {
      const kids = g.childrenOf(key);
      if (!kids.length) break;
      const m = kids[Math.floor(rnd() * kids.length)];
      const r = playSan(pos, m.san)!;
      line.push(r.san);
      pos = r.pos;
      key = r.key;
      totals[line.join(' ')] = stubTotal(fenOf(pos));
      places[line.join(' ')] = placeOf(fenOf(pos));
    }
    const kids = g.childrenOf(key);
    if (line.length < 4 || !kids.length) continue;
    const next = kids[Math.floor(rnd() * kids.length)];
    const after = (san: string): Played => {
      const r = playSan(pos, san)!;
      return { san: r.san, uci: r.uci, total: stubTotal(fenOf(r.pos)), place: placeOf(fenOf(r.pos)) };
    };
    // (In none of the color's chapters: adding it mustn't ask about carrying on in another chapter.)
    const taken = new Set(chapters.filter((x) => x.color === c.color).flatMap((x) => graphs.get(x.id)!.childrenOf(key).map((k) => k.san)));
    const freshSan = stubAnswer(fenOf(pos)).moves.map((x) => x.san).find((s) => !taken.has(s));
    if (!freshSan) continue;
    out.push({ chapter: c.id, line, next: after(next.san), fresh: after(freshSan) });
  }
  return { chapters: chapters.map((c) => ({ id: c.id, name: c.name, color: c.color })), samples: out, totals, places };
}
