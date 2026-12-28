/**
 * Dev server only (docs/architecture.md, Stand-ins): made-up histories and finished sessions on top of the sample profile, so every
 * end-of-session screen can be opened with the numbers a real one would have. Each `end…` function writes the state
 * and says where the screen is; reload the page after it, since the blocks are read once as the app opens.
 */
import { makeFen } from 'chessops/fen';
import { db } from '../db/db';
import { addLine, createRepertoire } from '../db/repertoire';
import { loadScopeGraph } from '../db/scopes';
import { updateSettings } from '../db/settings';
import type { Color } from '../lib/chess';
import type { RepGraph } from '../lib/graph';
import type { LichessPuzzle } from '../lib/puzzle';
import type { BlockAttempt } from '../services/exercises';
import { LEAN_KEY } from '../services/mistakes';
import { sealMove } from '../services/sealedMoves';
import { isDueCard, missedCard, reviewed, type TacticCard } from '../lib/tacticCards';
import type { PuzzleAttempt, RepMove, ReviewLogEntry } from '../lib/types';
import { newProgress, type EndgameProgress } from '../lib/endgame';
import { playUci, posFromFen, positionsOf } from '../lib/chess';
import { dayKey } from '../lib/buttonUsage';
import { monthOf, type Month } from '../lib/month';
import { newCard } from '../lib/srs';
import { gameStructures } from '../lib/structureKey';
import { analyzed } from '../lib/gamePicks';
import { gamePoints, momentState, replayOf, tally } from '../lib/winback';
import { REPERTOIRE_LINES } from './fixtures';

const DAY = 86_400_000;
const MIN = 60_000;

/* ------------------------------------------------------------- made-up puzzles (short opening traps) */

const make = (id: string, pgn: string, solution: string, rating: number, themes: string[]): LichessPuzzle => ({
  game: { id: `g${id}`, pgn, players: [{ name: 'quiet.knight', color: 'white', rating: 1610 }, { name: 'pawn.storm.42', color: 'black', rating: 1580 }] },
  puzzle: { id, rating, plays: 4321, solution: solution.split(' '), themes, initialPly: pgn.split(' ').length - 1 },
});
export const P = {
  backRank: make('fx-e1', 'e4 e6 d4 d5 exd5 exd5 Bd3 Bd6 Nf3 Ne7 O-O O-O Re1 Bf5 Bxf5 Nxf5 Nbd2 c6 Nf1 Na6 Ne3 Nxe3 Bxe3 Re8 Qd2 Nc7 Bf4 Bxf4 Qxf4 Nb5 Re5 Rxe5 Qxe5 Qb6 Re1 Nxd4 Nxd4 Qxb2', 'e5e8 a8e8 e1e8', 1420, ['backRankMate', 'mateIn2', 'middlegame', 'short']),
  fork: make('fx-e2', 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Nxd5', 'g5f7 e8f7 d1f3', 1530, ['fork', 'opening', 'advantage']),
  fork2: make('fx-e3', 'e4 e5 Nf3 Nc6 Bc4 Nd4 Nxe5 Qg5 Nxf7', 'g5g2 h1f1 g2e4', 1680, ['fork', 'opening', 'crushing', 'long']),
  trapped: make('fx-e4', 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 d6 d4 b5 Bb3 Nxd4 Nxd4 exd4 Qxd4 c5 Qd5 Be6 Qc6+ Bd7 Qd5', 'c5c4', 1390, ['trappedPiece', 'opening', 'advantage']),
  discovered: make('fx-e5', 'e4 e5 Nf3 Nf6 Nxe5 Nxe4 Qe2 Nf6', 'e5c6 f8e7 c6d8', 1240, ['discoveredAttack', 'opening', 'crushing']),
  pin: make('fx-e6', 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Nbd7 cxd5 exd5 Nxd5', 'f6d5 g5d8 f8b4 d1d2 b4d2', 1760, ['pin', 'opening', 'long']),
  smothered: make('fx-e7', 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nd7 Qe2 Ngf6', 'e4d6', 1010, ['smotheredMate', 'mateIn1', 'opening']),
  legal: make('fx-e8', 'e4 e5 Nf3 d6 Bc4 Bg4 Nc3 g6 Nxe5 Bxd1', 'c4f7 e8e7 c3d5', 1290, ['mateIn2', 'sacrifice', 'opening']),
};

/* ------------------------------------------------------------- history */

const rng = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const MOTIFS = ['fork', 'pin', 'mateIn2', 'discoveredAttack', 'hangingPiece', 'deflection', 'trappedPiece', 'skewer'];

type R = 'w' | 's' | 'm' | 'o'; // clean, soft, missed, over time (solved)
/** A run's results from a word: "wwwmwww". */
const word = (w: string) => w.split('') as R[];

const attempt = (id: string, r: R, startedAt: number, rating: number, themes: string[], ms: number, more: Partial<PuzzleAttempt> = {}): PuzzleAttempt => ({
  id: `${id}|${startedAt}`,
  puzzleId: id,
  rating,
  themes,
  angle: 'mix',
  win: r !== 'm',
  ...(r === 's' ? { soft: true } : {}),
  ...(r === 'o' ? { overTime: true } : {}),
  ms,
  startedAt,
  ...more,
});

/** Runs over the last weeks: [days ago, results]. The streak's ladder: from about 1000, a step up with each one. */
const RUNS: [number, string][] = [
  [42, 'wwwwwwwwmwwmwwwm'],
  [36, 'wwwmwwwmwm'],
  [29, 'wwwwmwwmwwm'],
  [25, 'wwmwwwwmswm'],
  [21, 'wwwwwmwwwmwmm'],
  [17, 'wwwmwwwmwwwm'],
  [13, 'wwmwwwwmwwwm'],
  [9, 'wwwwwmwwwmwmm'],
  [6, 'wwwmwwwwmwwm'],
  [3, 'wwwwmwswwmwm'],
];
/** Blocks at your level. */
const BLOCKS: [number, string][] = [
  [27, 'wmwwowmwwm'],
  [23, 'wwmwmwwwmw'],
  [19, 'mwwwwmwwow'],
  [15, 'wwmwwwmwwm'],
  [11, 'wmwwwwowmw'],
  [8, 'wwwmwmwwwm'],
  [5, 'wwwwmwwmwo'],
];

export async function seedHistory(now = Date.now()) {
  const r = rng(11);
  const rows: PuzzleAttempt[] = [];
  let n = 0;
  const sitting = (daysAgo: number, results: string, run: boolean) => {
    let t = now - daysAgo * DAY - 40 * MIN;
    word(results).forEach((x, i) => {
      const rating = run ? 1000 + i * 75 + Math.round(r() * 30) : 1430 + Math.round(r() * 240);
      // (Forks are the weak spot: most misses are forks, and most forks are missed.)
      const theme = x === 'm' ? (r() < 0.36 ? 'fork' : MOTIFS[1 + Math.floor(r() * 7)]) : r() < 0.09 ? 'fork' : MOTIFS[1 + Math.floor(r() * 7)];
      const ms = x === 'o' ? 6.2 * MIN : 45_000 + Math.round(r() * 90_000);
      rows.push(attempt(`fx-h${n++}`, x, t, rating, [theme, run ? 'short' : 'middlegame'], ms, x === 'm' ? { reason: r() < 0.5 ? 'unseen' : 'defence' } : {}));
      t += ms + 15_000;
    });
  };
  for (const [d, w] of RUNS) sitting(d, w, true);
  for (const [d, w] of BLOCKS) sitting(d, w, false);
  await db.puzzleLog.bulkPut(rows);
  await updateSettings({ hideGettingStarted: true, boardLayoutPicked: true, gameReviewsPerDay: 1 });
}

/* ------------------------------------------------------------- a finished run or block */

const put = (k: string, v: unknown) => localStorage.setItem(k, JSON.stringify(v));

/** Attempts of today's sitting, each with its puzzle (the misses' are the ones shown), kept in the log as the app does. */
async function today(results: [R, LichessPuzzle, TacticCard?][], start: number, reason: PuzzleAttempt['reason'] = 'unseen'): Promise<BlockAttempt[]> {
  const out: BlockAttempt[] = [];
  let t = start;
  for (const [i, [x, puzzle, card]] of results.entries()) {
    const ms = x === 'o' ? 5.6 * MIN : 38_000 + ((i * 7919) % 71) * 1000;
    out.push({ puzzle, startedAt: t, ...(card ? { card } : {}), win: x !== 'm', ...(x === 's' ? { soft: true } : {}), ...(x === 'o' ? { overTime: true } : {}), ms, rated: false });
    await db.puzzleLog.put(attempt(puzzle.puzzle.id, x, t, puzzle.puzzle.rating, puzzle.puzzle.themes, ms, { ...(card ? { review: true } : {}), ...(x === 'm' ? { reason } : {}) }));
    if (card) await db.tacticCards.put({ ...reviewed(card, x !== 'm' && x !== 'o', t + ms), ...(x === 'm' ? { reason } : {}) });
    else if (x === 'm') await db.tacticCards.put({ ...missedCard(puzzle, t + ms), reason });
    t += ms + 12_000;
  }
  return out;
}
const plain = (i: number, rating: number): LichessPuzzle => make(`fx-t${i}`, 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nd7 Qe2 Ngf6', 'e4d6', rating, [MOTIFS[1 + (i % 7)], 'short']);
const withRating = (p: LichessPuzzle, rating: number): LichessPuzzle => ({ ...p, puzzle: { ...p.puzzle, rating } });

/** `record`: 7 clean in a row; `quiet`: an ordinary run (nothing to say). */
export async function endRun(kind: 'record' | 'quiet', now = Date.now()) {
  const w = word(kind === 'record' ? 'wwwmwwwwwwwmsmwm' : 'wwwmwwwsmwwm');
  const misses = kind === 'record' ? [P.fork, P.backRank, P.fork2, P.pin] : [P.trapped, P.backRank, P.fork];
  let k = 0;
  const attempts = await today(
    w.map((x, i) => [x, x === 'm' ? withRating(misses[k++], 1000 + i * 75) : plain(i, 1000 + i * 75)] as [R, LichessPuzzle]),
    now - w.length * 1.6 * MIN,
  );
  put('chess-prep:puzzleBlock', { mode: 'all', size: 100_000, run: true, strikes: 3, startedAt: attempts[0].startedAt, attempts, resumeAt: 0, stage: 'summary', touchedAt: now });
  return 'puzzles?go=all';
}

/** A block: a card missed twice before, solved this time (`again`), or an ordinary block with nothing to say (`quiet`). */
export async function endBlock(kind: 'again' | 'quiet', now = Date.now()) {
  const missedOn = async (p: LichessPuzzle, days: number[]) => {
    let card: TacticCard | undefined;
    for (const d of days) {
      const t = now - d * DAY;
      await db.puzzleLog.put(attempt(p.puzzle.id, 'm', t, p.puzzle.rating, p.puzzle.themes, 95_000, { ...(card ? { review: true } : {}), reason: 'unseen' }));
      card = missedCard(p, t, card);
    }
    return card!;
  };
  const again = await missedOn(P.backRank, kind === 'again' ? [23, 12] : [12]);
  const other = await missedOn(P.legal, [9]);
  const list: [R, LichessPuzzle, TacticCard?][] =
    kind === 'again'
      ? [['w', P.backRank, again], ['w', P.legal, other], ['w', plain(1, 1530)], ['m', P.fork], ['w', plain(2, 1490)], ['w', plain(3, 1560)], ['o', plain(4, 1610)], ['w', plain(5, 1475)], ['m', P.fork2], ['w', plain(6, 1540)]]
      : [['m', P.backRank, again], ['s', P.legal, other], ['w', plain(1, 1530)], ['m', P.trapped], ['w', plain(2, 1490)], ['m', P.pin], ['o', plain(4, 1610)], ['w', plain(5, 1475)], ['m', P.discovered], ['w', plain(6, 1540)]];
  const attempts = await today(list, now - 24 * MIN);
  put('chess-prep:puzzleBlock', { mode: 'all', size: 10, startedAt: attempts[0].startedAt, attempts, resumeAt: 0, stage: 'summary', touchedAt: now });
  return 'puzzles?go=all';
}

/** One puzzle on its own, solved. */
export async function endOne(now = Date.now()) {
  const attempts = await today([['m', P.fork]], now - 3 * MIN);
  put('chess-prep:puzzleBlock', { mode: 'all', size: 1, startedAt: attempts[0].startedAt, attempts, resumeAt: 0, stage: 'summary', touchedAt: now });
  return 'puzzles?go=all';
}

/* ------------------------------------------------------------- Win back */

/** Points won back, and solved once, across the reviewed games now (as pages/WinBack counts them, cards only). */
async function wonNow() {
  const cards = new Map((await db.tacticCards.toArray()).map((c) => [c.id, c]));
  const out = { won: 0, once: 0 };
  for (const g of await db.games.toArray()) {
    if (!g.reviewedAt || !analyzed(g)) continue;
    const p = gamePoints(g, replayOf(g));
    if (!p) continue;
    const t = tally(p.toWinBack, p.slips.map((sl) => ({ ...sl, state: cards.has(`g:${g.id}:${sl.ply}`) ? momentState(cards.get(`g:${g.id}:${sl.ply}`)!) : ('none' as const) })));
    out.won += t.won;
    out.once += t.once;
  }
  return out;
}

/** Two more endgames from the sample's games, played just now: clean once, and clean a second time in a row. */
async function moreEndgames(eg: EndgameProgress, now: number): Promise<string[]> {
  const games = (await db.games.toArray()).filter((g) => analyzed(g) && g.id !== eg.game!.id && g.sans.length > 30).slice(0, 2);
  const rows = games.map((g, k): EndgameProgress => {
    const pos = positionsOf(g.sans);
    let ply = g.sans.length - 3;
    if ((ply % 2 === 0) !== (g.userColor === 'white')) ply--;
    while (ply > 20 && (!g.review?.best[ply] || playUci(pos[ply], g.review.best[ply]!)?.san === g.sans[ply])) ply -= 2;
    const best = g.review?.best[ply] ? playUci(pos[ply], g.review.best[ply]!)?.san : undefined;
    return {
      ...newProgress(`p:${g.id}`, 'game'),
      practical: true,
      fen: makeFen(pos[ply].toSetup()),
      goal: k ? 'win' : 'draw',
      game: { id: g.id, opponent: g.userColor === 'white' ? g.black : g.white, playedAt: g.playedAt, you: g.userColor, ply, played: g.sans[ply], best: best ? [best] : [], kind: k ? 'conversion' : 'hold' },
      tries: 2 + k,
      clean: 1 + k,
      streak: 1 + k,
      step: 1 + k,
      due: now + (3 + 4 * k) * DAY,
      lastAt: now - (3 - k) * MIN,
      lastClean: true,
    };
  });
  await db.endgames.bulkPut(rows);
  return rows.map((r) => r.id);
}

/**
 * Win back's end: a block of 6 of your game mistakes and an endgame. `again`: one found that was missed twice; one
 * missed for the third time. `quiet`: all first tries, nothing to say. `at`: the session's end, or its block's.
 */
export async function endWinback(kind: 'again' | 'quiet', at: 'end' | 'block' | 'apart' = 'end', now = Date.now()) {
  const cards = (await db.tacticCards.where('id').startsWith('g:').toArray()).filter((c) => c.source === 'game').sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, 6);
  const log = (c: TacticCard, d: number) =>
    db.puzzleLog.put(attempt(c.puzzle.puzzle.id, 'm', now - d * DAY, 0, ['your game'], 80_000, { review: true, reason: 'defence' }));
  if (kind === 'again') {
    for (const d of [16, 9]) await log(cards[1], d);
    for (const d of [18, 11]) await log(cards[4], d);
  }
  // (Earlier Win backs, so there's a usual to compare with.)
  for (const [k, d] of [28, 24, 20, 14, 10, 7, 4].entries())
    for (let i = 0; i < 6; i++) await db.puzzleLog.put(attempt(`g:old${k}:${i}`, i < (k % 2 ? 4 : 5) ? 'w' : 'm', now - d * DAY + i * 2 * MIN, 0, ['your game'], 70_000, { review: true }));
  const start = now - 16 * MIN;
  const results: R[] = kind === 'again' ? ['w', 'w', 'w', 'w', 'm', 'w'] : ['w', 'm', 'w', 'm', 'w', 'w'];
  // (One solved cold a second time: won back.)
  await db.tacticCards.update(cards[0].id, { streak: 1, step: 1 });
  // (The games these are from, reviewed: their points count.)
  for (const id of new Set(cards.map((c) => c.game!.id))) await db.games.update(id, { reviewedAt: now - 2 * DAY });
  const before = await wonNow();
  const fresh = await db.tacticCards.bulkGet(cards.map((c) => c.id));
  const attempts = await today(
    fresh.map((c, i) => [results[i], c!.puzzle, c!] as [R, LichessPuzzle, TacticCard]),
    start + MIN,
    'defence',
  );
  const eg = (await db.endgames.toArray()).find((e) => e.source === 'game' && e.fen)!;
  // (Three endgames at the session's end: one that slipped, one played out clean once, one won back.)
  const more = at === 'end' ? await moreEndgames(eg, now) : [];
  if (at === 'end') await db.endgames.update(eg.id, { tries: 2, streak: 0, lastAt: now - 4 * MIN, lastClean: false, due: now + 0.8 * DAY });
  const block = { mode: 'games', size: 6, ...(at === 'apart' ? {} : { then: 'winback' }), startedAt: attempts[0].startedAt, attempts, resumeAt: 0, stage: 'summary', touchedAt: now };
  put('chess-prep:puzzleBlock', block);
  if (at !== 'apart')
    put('chess-prep:solveAgain', {
      startedAt: start,
      mistakes: 6,
      endgames: [eg.id, ...more],
      wonAtStart: before.won,
      onceAtStart: before.once,
      blocks: at === 'end' ? [{ startedAt: block.startedAt, solved: attempts.filter((a) => a.win).length, tried: 6 }] : [],
    });
  return at === 'end' ? 'solve' : at === 'block' ? 'mistakes?then=winback' : 'mistakes';
}

/* ------------------------------------------------------------- openings training */

function pathOf(graph: RepGraph, sans: string[]): RepMove[] {
  const out: RepMove[] = [];
  let key = graph.root;
  for (const s of sans) {
    const m = graph.edge(key, s);
    if (!m) break;
    out.push(m);
    key = m.toKey;
  }
  return out;
}

/** A finished review of the sample lines. `again`: a move missed twice before, right this time, and one missed for the third time. */
export async function endTraining(kind: 'again' | 'quiet', now = Date.now(), done = false) {
  const t = String(now - 9 * MIN);
  const played: { scopeId: string; path: string[]; missed: string[] }[] = [];
  const answered: [string, string, boolean][] = [];
  const queue: string[] = [];
  const logs: ReviewLogEntry[] = [];
  let i = 0;
  for (const l of REPERTOIRE_LINES.slice(0, 5)) {
    const color: Color = l.startsWith('e4') ? 'black' : 'white';
    const loaded = await loadScopeGraph(color);
    if (!loaded) continue;
    const path = pathOf(loaded.graph, l.split(' '));
    const missed: string[] = [];
    for (const m of path) {
      if (!loaded.graph.isMyTurn(m.fromKey) || queue.includes(m.id)) continue;
      const id = `${m.fromKey}|${m.san}`;
      const n = i++;
      const miss = n === 11 || (kind === 'quiet' && [17, 30, 40].includes(n));
      queue.push(m.id);
      answered.push([m.id, m.san, miss]);
      if (miss) missed.push(m.san);
      // The history: learned six weeks ago, then a review a week.
      logs.push({ cardId: id, color, rating: 3, state: 0, reviewedAt: now - 42 * DAY + n * 9000, source: 'learn' });
      for (const [k, d] of [30, 24, 18, 13, 8, 4].entries()) {
        const bad = (kind === 'again' && n === 6 && (d === 8 || d === 4)) || (n === 11 && (d === 18 || d === 4)) || (n + k * 5) % 19 === 3;
        logs.push({ cardId: id, color, rating: bad ? 1 : 3, state: 2, reviewedAt: now - d * DAY + n * 9000, source: 'review' });
      }
      logs.push({ cardId: id, color, rating: miss ? 1 : 3, state: 2, reviewedAt: now - 8 * MIN + n * 9000, source: 'review' });
      const card = { id, color, fromKey: m.fromKey, san: m.san, due: now + (miss ? DAY : 9 * DAY), stability: miss ? 1.2 : 11, difficulty: miss ? 7 : 5, elapsedDays: 4, scheduledDays: miss ? 1 : 9, learningSteps: 0, reps: 7, lapses: miss ? 3 : 0, state: 2, lastReview: now - 5 * MIN, createdAt: now - 42 * DAY };
      await db.cards.put(card);
    }
    played.push({ scopeId: color, path: path.map((m) => m.id), missed });
  }
  await db.reviewLog.bulkAdd(logs);
  // (Every other move learned and not due, when the day is to be done.)
  if (done) for (const c of await db.cards.toArray()) if (c.state === 0 || c.due <= now + DAY / 2) await db.cards.update(c.id, { state: 2, due: now + 5 * DAY, stability: 9, reps: 4, lastReview: now - 4 * DAY });
  const saved = { v: 1, t, href: `#/train?rep=all&mode=review&t=${t}`, mode: 'review', rep: 'all', name: 'All chapters', savedAt: now, scopes: ['white', 'black'], queue, pending: [], notes: [], teach: [], seen: [], graded: [], answered, missedPos: [], repeat: { started: true, queue: [], round: 1, roundMissed: false }, played, finished: true };
  sessionStorage.setItem(`chess-prep:train:${t}`, JSON.stringify(saved));
  sessionStorage.setItem('chess-prep:train-last', t);
  sessionStorage.setItem(`chess-prep:trainFrom:${t}`, '#/repertoire');
  return `train?rep=all&mode=review&t=${t}`;
}

/* ------------------------------------------------------------- endgames, review, positional, the day */

/** A classic played out clean, over. `studyDone`: today's endgames are in, so it hands on to the next part. */
export async function endEndgame(studyDone: boolean, now = Date.now()) {
  await updateSettings({ studyFocus: 'endgames' });
  const id = 'lucena';
  const { ENDGAME_DRILLS } = await import('../data/endgames');
  const d = ENDGAME_DRILLS.find((x) => x.id === id) ?? ENDGAME_DRILLS[0];
  await db.endgames.put({ ...newProgress(d.id, 'set'), tries: 5, clean: 1, streak: 1, step: 1, due: now + 3 * DAY, lastAt: now - MIN, lastClean: true });
  if (!studyDone) for (const x of ENDGAME_DRILLS.filter((y) => y.id !== d.id).slice(0, 2)) await db.endgames.put({ ...newProgress(x.id, 'set'), tries: 1, clean: 0, streak: 0, step: 0, due: now - DAY, lastAt: now - 3 * DAY, lastClean: false });
  sessionStorage.setItem(
    'chess-prep:endgameDrill',
    JSON.stringify({ id: d.id, title: d.title, fen: d.fen, moves: [], over: true, feedback: { kind: 'done', text: 'Won: the pawn promotes. Clean: it comes back in 3 days.' }, slips: 0, help: false, helped: false, hint: false, touchedAt: now }),
  );
  return `endgames?drill=${d.id}`;
}

/** The endgame from your game played out clean, over: the first time in a row, so one more turns its ?? into !. */
export async function endGameDrill(now = Date.now()) {
  // (One the tablebase knows: the speed check's made-up games end with the board still full.)
  const pieces = (fen: string) => fen.split(' ')[0].replace(/[^a-z]/gi, '').length;
  const e = (await db.endgames.toArray()).find((x) => x.source === 'game' && x.fen && !x.practical && pieces(x.fen) <= 7)!;
  await db.endgames.update(e.id, { tries: 2, clean: 1, streak: 1, step: 1, due: now + 3 * DAY, lastAt: now - MIN, lastClean: true });
  sessionStorage.setItem(
    'chess-prep:endgameDrill',
    JSON.stringify({ id: e.id, title: `Against ${e.game!.opponent}`, fen: e.fen, moves: [], over: true, feedback: { kind: 'done', text: 'You held it for 10 moves. Clean. It comes back in a while to make sure it sticks.' }, slips: 0, help: false, helped: false, hint: false, touchedAt: now }),
  );
  return `endgames?drill=${encodeURIComponent(e.id)}`;
}

/** A game marked reviewed a moment ago (its mistakes as cards). */
export async function endReview(now = Date.now()) {
  const g = (await db.games.toArray()).filter((x) => x.review && !x.reviewedAt && x.source === 'lichess').sort((a, b) => b.playedAt - a.playedAt)[1];
  await db.games.update(g.id, {
    reviewedAt: now - MIN,
    takeaways: 'Look at their checks and captures before pushing the f-pawn.',
    workOn: ['Tactics'],
  });
  return `games/${encodeURIComponent(g.id)}`;
}

/** More due to solve again than anyone gets to: 45 missed puzzles and 40 of your games' mistakes. */
export async function bigPile(now = Date.now()) {
  const cards = await db.tacticCards.toArray();
  const [mistakes, puzzles] = [cards.filter((c) => c.game), cards.filter((c) => !c.game)];
  await db.tacticCards.bulkPut([
    ...Array.from({ length: 40 }, (_, i) => {
      const c = mistakes[i % mistakes.length];
      const id = `fx-pile-${i >> 1}`;
      return { ...c, id: `g:${id}:${20 + 2 * (i % 2)}`, game: { ...c.game!, id }, streak: 0, step: 0, retired: undefined, due: now - DAY };
    }),
    ...Array.from({ length: 45 }, (_, i) => {
      const c = missedCard({ ...puzzles[0].puzzle, puzzle: { ...puzzles[0].puzzle.puzzle, id: `fx-pile-${i}` } }, now - 2 * DAY);
      return { ...c, due: now - DAY };
    }),
  ]);
  return 'puzzles';
}

/** A mistake made four times in a month: three earlier copies of a game, and that game to review (or its better move sealed). */
export async function sameMistake(sealed?: 'sealed') {
  const g = (await db.games.get('lichess:fx-00002'))!;
  const ply = 28;
  await db.games.update(g.id, { reviewedAt: undefined, thinking: undefined });
  const others = [6, 13, 18].map((d, i) => ({ ...g, id: `lichess:fx-again-${i}`, playedAt: g.playedAt - d * DAY, reviewedAt: Date.now() - d * DAY, thinking: undefined, black: ['mister.zugzwang', 'quiet.bishop', 'h.pawn.harry'][i] }));
  await db.games.bulkPut(others);
  if (sealed) sealMove({ gameId: g.id, ply, uci: 'f1e1', san: 'Rfe1' });
  return `games/${encodeURIComponent(g.id)}?ply=${ply}`;
}

/** Two whole months of training behind you, so the month page (#/month) has all its parts: the last one's is open. */
export async function lastMonth(now = Date.now()) {
  const [month, before] = [monthOf(now, -1), monthOf(now, -2)];
  const noon = (m: Month, day: number) => m.from + (day - 1) * DAY + 12 * 60 * MIN;
  const games = (await db.games.toArray()).filter((g) => g.review && g.source === 'lichess');
  for (const [k, m] of [before, month].entries()) {
    for (let d = 1; d <= m.days; d += k ? 1 : 2) {
      if (k && d % 6 === 5) continue;
      await db.activity.put({ id: `fx-m${m.id}-${d}`, third: (['tactics', 'games', 'study'] as const)[d % 3], ...(d % 3 === 2 ? { topic: 'openings' as const } : {}), what: 'puzzles', start: noon(m, d), ms: (35 + ((d * 17) % 60)) * MIN });
    }
    for (let i = 0; i < 40; i++) await db.puzzleLog.put(attempt(`fx-m${k}-${i}`, i % 5 < (k ? 3 : 2) || i % 7 === 0 ? 'w' : 'm', noon(m, 1 + (i % 28)) + i * MIN, 1500, ['fork'], 40_000));
    await db.games.bulkPut(Array.from({ length: 14 }, (_, i) => ({ ...games[i % games.length], id: `lichess:fx-m${k}-${i}`, playedAt: noon(m, 1 + 2 * i), reviewedAt: noon(m, 1 + 2 * i) + 60 * MIN })));
  }
  // Your White moves, learned over the two months: one missed often and got in the end, one that still slips.
  const graph = (await loadScopeGraph('white'))!.graph;
  const moves = [...graph.byId.values()].filter((m) => graph.isMyTurn(m.fromKey)).sort((a, b) => (graph.pathTo(b.fromKey)?.length ?? 0) - (graph.pathTo(a.fromKey)?.length ?? 0));
  const [deep, slips] = moves;
  const words: [Month, number, boolean][][] = moves.map((m, i) =>
    m === deep
      ? [[before, 2, true], [before, 6, false], [before, 12, false], [before, 19, false], [before, 26, false], [month, 4, false], [month, 8, true], [month, 13, true], [month, 22, true]]
      : m === slips
        ? [[before, 3, true], [before, 20, true], [month, 3, false], [month, 9, true], [month, 14, false], [month, 20, false], [month, 26, false]]
        : i % 3
          ? [[before, 2, true], [before, 5, true], [before, 14, true], [month, 8, true]]
          : [[month, 2, true], [month, 5, true], [month, 14, true]],
  );
  await db.cards.bulkPut(moves.map((m) => ({ ...newCard({ id: m.id, color: 'white', fromKey: m.fromKey, san: m.san }, before.from), due: now + 5 * DAY, stability: 20, difficulty: 5, elapsedDays: 5, scheduledDays: 20, reps: 4, state: 2, lastReview: now - 5 * DAY })));
  await db.reviewLog.bulkAdd(words.flatMap((w, i) => w.map(([m, day, right], k) => ({ cardId: moves[i].id, color: 'white' as const, rating: right ? 3 : 1, state: k ? 2 : 0, reviewedAt: noon(m, day), source: 'review' as const }))));
  await updateSettings({ studyFocus: 'openings', monthSeen: undefined });
  return 'month';
}

/** A game lost after a mate in one went by (4.Nc3 for 4.Qxf7#), reviewed: its end offers the rematch (or says it's won). */
export async function lostWinning(won?: 'won') {
  const g = (await db.games.get('lichess:fx-00000'))!;
  const id = 'lichess:fx-lost';
  const sans = 'e4 e5 Qh5 Nc6 Bc4 a6 Nc3 g6 Qf3 Nf6 Nd5 Bg7'.split(' ');
  const each = <T>(f: (ply: number) => T) => Array.from({ length: sans.length + 1 }, (_, i) => f(i));
  await db.games.put({
    ...g,
    ...{ id, sans, clocks: undefined, thinking: undefined, liveEvals: undefined, bestLines: undefined },
    ...{ userColor: 'white', userScore: 0, result: '0-1', playedAt: Date.now() - 20 * MIN, reviewedAt: Date.now() - MIN },
    review: { ...g.review!, complete: true, evals: each((i) => (i === 6 ? { mate: 1 } : { cp: i > 6 ? -30 : 10 })), best: each((i) => (i === 6 ? 'h5f7' : null)), second: each(() => ({ cp: 0 })), lines: each((i) => (i === 6 ? ['h5f7'] : null)) },
    ...(won ? { rematch: { at: Date.now() - MIN, ply: 6, against: 1700 } } : {}),
  });
  return `games/${encodeURIComponent(id)}?ply=${sans.length}`;
}

/** A made-up game with the same mate missed twice (Qxf7# on moves 4 and 5), at the second one (or its better move sealed). */
export async function mateTwice(sealed?: 'sealed') {
  const g = (await db.games.get('lichess:fx-00002'))!;
  const id = 'lichess:fx-mates';
  const sans = ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'a6', 'Nc3', 'b5', 'Nf3', 'g6', 'Qh4', 'Nf6'];
  const mate = (i: number) => i === 6 || i === 8;
  const plies = [...sans, ''].map((_, i) => i);
  const { ucis } = replayOf({ ...g, sans, review: undefined });
  await db.games.put({
    ...g,
    id,
    sans,
    userColor: 'white',
    clocks: sans.map((_, i) => 180 - 4 * i),
    reviewedAt: undefined,
    thinking: undefined,
    liveEvals: undefined,
    bestLines: undefined,
    review: {
      ...g.review!,
      complete: true,
      evals: plies.map((i) => (mate(i) ? { mate: 1 } : { cp: 10 })),
      best: plies.map((i) => (mate(i) ? 'h5f7' : (ucis[i] ?? 'd2d3'))),
      second: plies.map(() => ({ cp: 0 })),
      lines: plies.map((i) => (mate(i) ? ['h5f7'] : ucis[i] ? [ucis[i]] : null)),
    },
  });
  if (sealed) sealMove({ gameId: id, ply: 8, uci: 'h5f7', san: 'Qxf7#' });
  return `games/${encodeURIComponent(id)}?ply=8`;
}

/**
 * A made-up game that left your lines early (1.d4 d5 2.c4 e5, which the sample chapter has nothing against), open at
 * your move there: 'theirs' answered well, 'mistake' answered badly (your better move comes first); 'tie' is an
 * Vienna that neither of two chapters has, so adding your move asks which one.
 */
export async function leftPrep(kind: 'theirs' | 'mistake' | 'tie' = 'theirs') {
  const g = (await db.games.get('lichess:fx-00002'))!;
  const id = 'lichess:fx-left';
  const bad = kind === 'mistake';
  const tie = kind === 'tie';
  const sans = tie ? 'e4 e5 Nc3 Bc5 Nf3 d6 Bc4 Nf6 d3 O-O O-O c6'.split(' ') : ['d4', 'd5', 'c4', 'e5', bad ? 'e4' : 'dxe5', 'd4', 'Nf3', 'Nc6', 'g3', 'Nge7', 'Bg2', 'Ng6'];
  if (tie) {
    await addLine((await createRepertoire('Vienna Game: Stanley Variation', 'white')).id, 'e4 e5 Nc3 Nf6 Bc4 Nxe4 Qh5'.split(' '));
    await addLine((await createRepertoire('Vienna Game: Vienna Gambit', 'white')).id, 'e4 e5 Nc3 Nf6 f4 d5 fxe5'.split(' '));
  }
  const { ucis } = replayOf({ ...g, sans, review: undefined });
  const after = bad ? -260 : 40;
  await db.games.put({
    ...g,
    id,
    sans,
    userColor: 'white',
    clocks: sans.map((_, i) => 180 - 4 * i),
    reviewedAt: undefined,
    thinking: undefined,
    liveEvals: undefined,
    bestLines: undefined,
    review: {
      ...g.review!,
      complete: true,
      evals: [...sans, ''].map((_, i) => ({ cp: i <= 4 ? 45 : after })),
      best: [...sans, ''].map((_, i) => (i === 4 && !tie ? 'd4e5' : (ucis[i] ?? 'e1g1'))),
      second: [...sans, ''].map(() => ({ cp: 0 })),
      lines: [...sans, ''].map((_, i) => (i === 4 && !tie ? ['d4e5', 'd5d4', 'g1f3'] : ucis[i] ? [ucis[i]] : null)),
    },
  });
  return `games/${encodeURIComponent(id)}`;
}

/** A player who allows more tactics than they miss: the next block's new puzzles lean to defensive ones. */
export function leaning(now = Date.now()) {
  localStorage.setItem(LEAN_KEY, JSON.stringify({ day: dayKey(now), counts: { allowed: 34, missed: 15, miscalc: 9 } }));
  return 'puzzles';
}

/** One plan due to recall. */
export async function endRecall(now = Date.now()) {
  const g = (await db.games.toArray()).find((x) => x.userColor === 'white' && x.sans.length > 20)!;
  const s = gameStructures(g.sans).main!;
  await db.structureNotes.put({ id: `white|${s.key}`, color: 'white', key: s.key, plan: 'Minority attack: b4–b5 to make a weak c-pawn, then a knight to c5.', createdAt: now - 9 * DAY, due: now - DAY, interval: 3 });
  return 'positional';
}

/** Everything on Today done: puzzles, Win back, a game, the openings. */
export async function endDay(now = Date.now()) {
  await endTraining('quiet', now, true);
  await endWinback('quiet', 'end', now);
  await endBlock('quiet', now);
  for (const c of await db.tacticCards.toArray()) if (isDueCard(c, now)) await db.tacticCards.update(c.id, { due: now + 2 * DAY });
  for (const e of await db.endgames.toArray()) if (e.due && e.due <= now) await db.endgames.update(e.id, { due: now + 2 * DAY });
  await endReview(now);
  for (const [third, what, ms] of [['tactics', 'puzzles', 22], ['games', 'mistakes', 12], ['games', 'review', 14], ['study', 'train', 19]] as const)
    await db.activity.put({ id: `fx-day-${what}`, third, ...(third === 'study' ? { topic: 'openings' as const } : {}), what, start: now - 3_600_000, ms: ms * MIN });
  for (const d of [1, 2, 4, 5]) await db.activity.put({ id: `fx-day-${d}`, third: 'tactics', what: 'puzzles', start: now - d * DAY, ms: 25 * MIN });
  sessionStorage.removeItem('chess-prep:train-last');
  return '';
}

/** For the endgame's board: a legal FEN of the position it starts from (a check that the seed is sound). */
export const fenOk = (fen: string) => { const p = posFromFen(fen); return p ? makeFen(p.toSetup()) : undefined; };
