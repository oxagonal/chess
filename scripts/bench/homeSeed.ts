/**
 * Made-up profiles for the Home benchmark (scripts/bench-home.cjs), seeded through the app's own modules
 * (no real player's data): `heavy`, a player of a couple of years (3,000 games with computer reviews, a
 * repertoire of each color of about 750 moves with their cards and review log, 300 tactic cards, 2,000
 * puzzles, 90 days of training time, endgames and pawn-structure notes, and each color's coverage run
 * worked out from the games), and `light`, a new player's first week. Imported by the benchmark in the
 * dev server: `await (await import('/scripts/bench/homeSeed.ts')).seed('heavy')`.
 */
import { db } from '../../src/db/db';
import { getSettings, repTarget } from '../../src/db/settings';
import { addLine, createCollection, createRepertoire } from '../../src/db/repertoire';
import { COLORS, loadScopeGraph } from '../../src/db/scopes';
import { computeCoverage } from '../../src/lib/coverage';
import { sourceLabel } from '../../src/services/coverage';
import { GameStatsIndex } from '../../src/lib/mygames';
import { fenOf, keyOf, playSan, posFromFen, startPos, type Color } from '../../src/lib/chess';
import { structureKey } from '../../src/lib/structureKey';
import { gameCard, missedCard } from '../../src/lib/tacticCards';
import { newProgress, scanId } from '../../src/lib/endgame';
import { ENDGAME_DRILLS } from '../../src/data/endgames';
import type { Activity, PuzzleAttempt, ReviewLogEntry, StoredGame, StructureNote } from '../../src/lib/types';
import type { Score } from '../../src/lib/review';
import type { EndgameProgress } from '../../src/lib/endgame';
import { synthGames } from '../../src/test/fixtures/synthGames';

const DAY = 86_400_000;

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

interface Profile {
  games: number;
  /** Days the games spread back over. */
  days: number;
  /** Moves of each color's repertoire, at most. */
  moves: number;
  depth: number;
  colors: Color[];
  gameCards: number;
  puzzleCards: number;
  puzzles: number;
  activityDays: number;
  endgames: number;
  notes: number;
  scans: number;
}

const PROFILES: Record<'heavy' | 'light', Profile> = {
  heavy: { games: 3000, days: 730, moves: 750, depth: 20, colors: ['white', 'black'], gameCards: 150, puzzleCards: 150, puzzles: 2000, activityDays: 90, endgames: 25, notes: 12, scans: 400 },
  light: { games: 12, days: 7, moves: 30, depth: 10, colors: ['white'], gameCards: 2, puzzleCards: 2, puzzles: 20, activityDays: 5, endgames: 0, notes: 0, scans: 0 },
};

/** A computer review of a game: an evaluation, a best move and a short line for every position. */
function reviewOf(g: StoredGame, rnd: () => number, now: number) {
  const n = g.sans.length + 1;
  const evals: (Score | null)[] = [];
  const best: (string | null)[] = [];
  const second: (Score | null)[] = [];
  const lines: (string[] | null)[] = [];
  let cp = 20;
  const sq = () => 'abcdefgh'[Math.floor(rnd() * 8)] + (1 + Math.floor(rnd() * 8));
  for (let i = 0; i < n; i++) {
    cp += Math.round((rnd() - 0.5) * (i > 20 ? 160 : 40));
    evals.push({ cp });
    second.push({ cp: cp - Math.round(rnd() * 120) });
    const line = Array.from({ length: 6 }, () => sq() + sq());
    best.push(line[0]);
    lines.push(line);
  }
  return { depth: 10, analyzedAt: now, evals, best, second, lines, complete: true };
}

/** The game's moves played out: each position (as a FEN) and each move as UCI. */
function replay(sans: readonly string[]) {
  let pos = startPos();
  const fens = [fenOf(pos)];
  const keys = [keyOf(pos)];
  const ucis: string[] = [];
  for (const san of sans) {
    const r = playSan(pos, san);
    if (!r) break;
    ucis.push(r.uci);
    pos = r.pos;
    fens.push(fenOf(pos));
    keys.push(keyOf(pos));
  }
  return { fens, keys, ucis };
}

/**
 * A repertoire of one color from the games: your first move in each position (most recent game first),
 * the replies the games met, to `depth` plies, until `budget` moves. As lines, grouped into chapters by
 * the first two moves.
 */
function repertoireLines(games: readonly StoredGame[], color: Color, budget: number, depth: number): Map<string, string[][]> {
  const mine = new Map<string, string>();
  const theirs = new Set<string>();
  let moves = 0;
  const chapters = new Map<string, string[][]>();
  for (const g of games) {
    if (g.userColor !== color || moves >= budget) continue;
    const { keys } = replay(g.sans.slice(0, depth));
    const line: string[] = [];
    for (let i = 0; i < Math.min(depth, keys.length - 1); i++) {
      const key = keys[i];
      const san = g.sans[i];
      const myTurn = (i % 2 === 0) === (color === 'white');
      if (myTurn) {
        const had = mine.get(key);
        if (had && had !== san) break;
        if (!had) {
          if (moves >= budget) break;
          mine.set(key, san);
          moves++;
        }
      } else if (!theirs.has(`${key}|${san}`)) {
        if (moves >= budget) break;
        theirs.add(`${key}|${san}`);
        moves++;
      }
      line.push(san);
    }
    if (line.length < 2) continue;
    const name = line.slice(0, 2).join(' ');
    const list = chapters.get(name) ?? [];
    list.push(line);
    chapters.set(name, list);
  }
  return chapters;
}

export async function seed(which: 'heavy' | 'light'): Promise<Record<string, number>> {
  // The same ids every time (chapters' ids decide the order of ties), so two servers' profiles look the same.
  const randomUUID = crypto.randomUUID.bind(crypto);
  let ids = 0;
  crypto.randomUUID = () => `${(++ids).toString(16).padStart(8, '0')}-0000-4000-8000-000000000000` as ReturnType<typeof randomUUID>;
  try {
    return await seedProfile(which);
  } finally {
    crypto.randomUUID = randomUUID;
  }
}

async function seedProfile(which: 'heavy' | 'light'): Promise<Record<string, number>> {
  const p = PROFILES[which];
  const rnd = rng(which === 'heavy' ? 7 : 11);
  const now = Date.now();
  const today = new Date(now).setHours(0, 0, 0, 0);
  await db.delete();
  await db.open();

  // Games: newest an hour ago, back over `days`; the user's name is made up.
  const synth = synthGames({ playerId: 'me', n: p.games, seed: which === 'heavy' ? 99 : 5, newest: now - 3_600_000, years: p.days / 365, plies: 80, main: 'benchme', alt: 'benchme2', otbShare: 0.01 });
  const games: StoredGame[] = synth.map(({ playerId: _p, gameId, ...g }) => ({ ...g, id: gameId, account: g.account === 'lgb:2025' ? g.account : 'benchme' }));
  for (const g of games) {
    g.review = reviewOf(g, rnd, now);
    g.clocks = g.sans.map((_, i) => Math.max(1, 180 - i * 2));
    g.timeControl = '180+2';
    // Your reviews of the older games, marked done.
    if (rnd() < 0.3 && g.playedAt < now - 2 * DAY) g.reviewedAt = g.playedAt + DAY;
  }
  await db.games.bulkPut(games);

  // Repertoires: chapters grouped by the first two moves, a repertoire (collection) of each color.
  const settings = await getSettings();
  const chapterIds: Record<Color, string[]> = { white: [], black: [] };
  for (const color of p.colors) {
    const lines = repertoireLines(games, color, p.moves, p.depth);
    for (const [name, list] of lines) {
      const rep = await createRepertoire(name, color);
      chapterIds[color].push(rep.id);
      for (const line of list) await addLine(rep.id, line);
    }
    if (which === 'heavy') await createCollection(`${color === 'white' ? 'White' : 'Black'} repertoire`, color, chapterIds[color]);
  }

  // Cards: most learned and reviewed, due over the next two months (some overdue); the rest new.
  const cards = await db.cards.toArray();
  const logs: ReviewLogEntry[] = [];
  for (const c of cards) {
    if (rnd() < (which === 'heavy' ? 0.1 : 0.5)) continue;
    const reps = 2 + Math.floor(rnd() * 8);
    const lapses = rnd() < 0.3 ? Math.floor(rnd() * 4) : 0;
    const due = rnd() < 0.06 ? now - Math.floor(rnd() * 5 * DAY) : now + Math.floor(rnd() * 60 * DAY);
    Object.assign(c, { state: 2, reps, lapses, stability: 5 + rnd() * 50, difficulty: 3 + rnd() * 5, scheduledDays: 1 + Math.floor(rnd() * 60), elapsedDays: 5, due, lastReview: now - Math.floor(rnd() * 30 * DAY) });
    for (let i = 0; i < reps; i++) {
      const at = i === 0 ? c.createdAt - Math.floor(rnd() * 120 * DAY) : now - Math.floor(rnd() * 120 * DAY);
      logs.push({ cardId: c.id, color: c.color, rating: rnd() < 0.15 ? 1 : 3, state: i === 0 ? 0 : 2, reviewedAt: Math.min(at, today - 1), source: 'review' });
    }
  }
  // Today so far: a few reviews and a few new moves learned.
  for (const c of cards.slice(0, which === 'heavy' ? 12 : 3)) logs.push({ cardId: c.id, color: c.color, rating: rnd() < 0.2 ? 1 : 3, state: rnd() < 0.3 ? 0 : 2, reviewedAt: today + 3_600_000, source: 'review' });
  await db.cards.bulkPut(cards);
  await db.reviewLog.bulkAdd(logs);

  // Coverage: each color's run, from your own games' statistics (made with today's settings, so it's fresh).
  for (const color of p.colors) {
    const loaded = await loadScopeGraph(color);
    if (!loaded) continue;
    const idx = new GameStatsIndex(games.filter((g) => g.userColor === color));
    const result = await computeCoverage(loaded.graph, async (key) => idx.get(key), {
      repId: color,
      threshold: 1 / repTarget(loaded.scope, settings),
      source: settings.probabilitySource,
      paramsLabel: sourceLabel(settings),
      chapters: settings.chapterOneInN > 0 ? { anchors: [], threshold: 1 / settings.chapterOneInN } : undefined,
      deeper: settings.deeperFactor,
    });
    await db.coverage.put(result);
  }

  // Tactic cards: your game mistakes and the puzzles you missed, due from ten days ago to a month on.
  const tactic = [];
  const picked = games.filter((g) => g.sans.length > 30).slice(0, p.gameCards + p.puzzleCards);
  for (const [i, g] of picked.entries()) {
    const { ucis } = replay(g.sans);
    const mineAt = (ply: number) => ((ply % 2 === 0) === (g.userColor === 'white') ? ply : ply + 1);
    const ply = mineAt(14 + Math.floor(rnd() * 14));
    const due = rnd() < 0.3 ? now - Math.floor(rnd() * 10 * DAY) : now + Math.floor(rnd() * 30 * DAY);
    if (i < p.gameCards) {
      const card = gameCard(g, { ply, kind: 'best', best: ucis[ply + 1] ?? ucis[ply], before: { cp: 150 }, reply: ucis[ply + 1], after: { cp: -50 } }, g.playedAt + DAY);
      tactic.push({ ...card, due, retired: rnd() < 0.2 ? true : undefined });
    } else {
      const puzzle = {
        game: { id: `pz${i}`, pgn: g.sans.slice(0, ply).join(' ') },
        puzzle: { id: `pz${i.toString(36)}x`, rating: 1500 + Math.floor(rnd() * 800), plays: 1000, solution: [ucis[ply], ucis[ply + 1] ?? ucis[ply]], themes: ['middlegame', 'fork'], initialPly: ply - 1 },
      };
      tactic.push({ ...missedCard(puzzle, g.playedAt), due, retired: rnd() < 0.2 ? true : undefined });
    }
  }
  await db.tacticCards.bulkPut(tactic);

  // Puzzles: about eleven a day back over six months; three today so far.
  const attempts: PuzzleAttempt[] = [];
  for (let i = 0; i < p.puzzles; i++) {
    const startedAt = i < 3 ? today + 1_800_000 + i * 60_000 : now - Math.floor(rnd() * (which === 'heavy' ? 180 : 7) * DAY) - DAY;
    const game = rnd() < 0.1;
    attempts.push({ id: `pz${i}|${startedAt}`, puzzleId: `pz${i}`, rating: 1500 + Math.floor(rnd() * 800), themes: game ? ['your game'] : ['middlegame', 'fork'], angle: 'mix', win: rnd() < 0.7, ms: 30_000 + Math.floor(rnd() * 90_000), startedAt });
  }
  await db.puzzleLog.bulkPut(attempts);

  // Training time: two to four sittings a day, the thirds in turn.
  const activity: Activity[] = [];
  const thirds = ['tactics', 'games', 'study'] as const;
  for (let d = 0; d < p.activityDays; d++) {
    const day = today - d * DAY;
    const n = d === 0 ? 2 : 2 + Math.floor(rnd() * 3);
    for (let k = 0; k < n; k++) {
      const third = thirds[(d + k) % 3];
      activity.push({ id: `a${d}-${k}`, third, what: third === 'tactics' ? 'puzzles' : third === 'games' ? 'review' : 'train', ...(third === 'study' ? { topic: 'openings' as const } : {}), start: day + (8 + k * 3) * 3_600_000, ms: (5 + Math.floor(rnd() * 25)) * 60_000 });
    }
  }
  await db.activity.bulkPut(activity.filter((a) => a.start < now));

  // Endgames: classics with progress, drills from your games, and the games already checked for one.
  const endgames: EndgameProgress[] = [];
  for (const d of ENDGAME_DRILLS.slice(0, p.endgames)) {
    const tries = 1 + Math.floor(rnd() * 5);
    endgames.push({ ...newProgress(d.id), tries, clean: Math.floor(tries / 2), streak: 1, step: 1, due: now + Math.floor((rnd() - 0.3) * 20 * DAY), lastAt: now - Math.floor(rnd() * 30 * DAY) });
  }
  for (const g of games.slice(0, Math.min(p.endgames, games.length))) {
    const { fens } = replay(g.sans);
    endgames.push({ ...newProgress(`g:${g.id}`, 'game'), fen: fens[fens.length - 1], goal: 'draw', game: { id: g.id, opponent: g.userColor === 'white' ? g.black : g.white, playedAt: g.playedAt, you: g.userColor, ply: g.sans.length - 1, played: g.sans[g.sans.length - 1], best: [] }, tries: rnd() < 0.5 ? 0 : 1, due: now + Math.floor((rnd() - 0.5) * 20 * DAY) });
  }
  for (const g of games.slice(p.endgames, p.endgames + p.scans)) endgames.push(newProgress(scanId(g.id), 'game'));
  await db.endgames.bulkPut(endgames);

  // Pawn-structure notes, a few due.
  const notes: StructureNote[] = [];
  // (Real structure keys, one note each: Positional draws the pawns from them.)
  const noted = new Set<string>();
  for (const g of games) {
    if (notes.length >= p.notes) break;
    const { keys } = replay(g.sans.slice(0, 24));
    const fenKey = keys[keys.length - 1];
    const key = structureKey(posFromFen(fenKey)!);
    const id = `${g.userColor}|${key}`;
    if (noted.has(id)) continue;
    noted.add(id);
    notes.push({ id, color: g.userColor, key, plan: 'Play on the queenside: b4-b5, then the c-file.', fenKey, createdAt: now - 40 * DAY, due: now + Math.floor((rnd() - 0.3) * 20 * DAY), interval: 7, lastReviewed: now - 10 * DAY });
  }
  await db.structureNotes.bulkPut(notes);

  const counts: Record<string, number> = {};
  for (const t of ['games', 'repertoires', 'moves', 'cards', 'reviewLog', 'tacticCards', 'puzzleLog', 'activity', 'endgames', 'structureNotes', 'coverage', 'collections'] as const) counts[t] = await db.table(t).count();
  return counts;
}

/** A write as training makes one: a puzzle done (the log), and a review (a card and its log). */
export async function write(): Promise<void> {
  const now = Date.now();
  await db.puzzleLog.add({ id: `w|${now}`, puzzleId: `w${now}`, rating: 1700, themes: ['fork'], angle: 'mix', win: true, ms: 40_000, startedAt: now });
}

export { COLORS };
