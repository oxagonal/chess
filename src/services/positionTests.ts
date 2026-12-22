/**
 * Positional tests, the app's side: finding the positions (your quiet mistakes with your project's pawns, from the
 * computer reviews, and moments in strong games with those pawns), having Stockfish look at each in the background
 * on the review's own engine (lib/positionTests judgeCandidate: quiet best move that stands out, or a threat, in a
 * position not decided), kept on this device (testChecks) so it's done once; and saving your answers (testCards,
 * synced).
 */
import { db, uid, type TestCheckRow } from '../db/db';
import { analyseInBackground, analyseOnce, type EngineLine } from './engine';
import {
  afterAnswer,
  capturesIn,
  CLEAR_GAP,
  judgeCandidate,
  levelOf,
  passedFen,
  stableDepth,
  testCardId,
  UNDECIDED_CP,
  type CheckLine,
  type Moment,
  type TestAttempt,
  type TestCard,
} from '../lib/positionTests';
import { fenOf, keyOf, playSan, posFromFen, startPos, type Color } from '../lib/chess';
import { gamePoints } from '../lib/winback';
import { IN_STRUCTURE } from '../lib/positionalProject';
import type { StoredGame } from '../lib/types';
import type { Position } from 'chessops/chess';
import { readSts, STS_FILE, stsLevel, type StsFile, type StsPosition } from '../lib/sts';

/**
 * How deep Stockfish looks at a candidate: a quick look first (two lines), then, where the best move might stand
 * out, a deeper one; and at the position after passing (one line).
 */
export const SCREEN_DEPTH = 10;
export const CHECK_DEPTH = 14;
const PASS_DEPTH = 10;

const toCheck = (l: EngineLine): CheckLine => ({ moves: l.moves.slice(0, 8), ...(l.eval.mate !== undefined ? { mate: l.eval.mate } : { cp: l.eval.cp ?? 0 }) });

/** Your quiet mistakes with the structure's pawns: the review's big slips there where its better move was quiet. */
export function mistakeMoments(items: readonly { game: StoredGame; ply: number }[]): Moment[] {
  const out: Moment[] = [];
  for (const { game, ply: from } of items) {
    if (!game.review) continue;
    const points = gamePoints(game);
    if (!points) continue;
    for (const s of points.slips) {
      if (s.scramble || s.ply < from || s.ply >= from + IN_STRUCTURE) continue;
      const best = game.review.best[s.ply];
      if (!best) continue;
      let pos: Position = startPos();
      let ok = true;
      for (let i = 0; i < s.ply && ok; i++) {
        const r = playSan(pos, game.sans[i]);
        if (r) pos = r.pos;
        else ok = false;
      }
      if (!ok || capturesIn(pos, [best], 1)) continue;
      const fen = fenOf(pos);
      out.push({ key: keyOf(pos), fen, source: 'mistake', from: { gameId: game.id, white: game.white, black: game.black, year: new Date(game.playedAt).getFullYear(), ply: s.ply, played: game.sans[s.ply] } });
    }
  }
  return out;
}

/** Stockfish's look at one position: two lines, the depth its best move settled at, and passing for a threat. */
async function check(m: Moment): Promise<TestCheckRow> {
  const pos = posFromFen(m.fen)!;
  // The quick look: most positions have several moves about as good, and that's the end of it.
  const quick = (await analyseInBackground(m.key, SCREEN_DEPTH, 2)).map(toCheck);
  const q = judgeCandidate(pos, quick, undefined, CLEAR_GAP - 2);
  if (!q.ok && q.why !== 'not-quiet' && !(m.source === 'mistake' && q.why === 'no-gap')) return { key: m.key, lines: quick, depth: SCREEN_DEPTH, checkedAt: Date.now() };
  const bests: { depth: number; move: string }[] = [];
  const lines = await analyseInBackground(m.key, CHECK_DEPTH, 2, undefined, (ls, depth) => {
    const mv = ls[0]?.moves[0];
    if (mv && bests[bests.length - 1]?.depth !== depth) bests.push({ depth, move: mv });
    else if (mv) bests[bests.length - 1].move = mv;
  });
  const checks = lines.map(toCheck);
  let passed: TestCheckRow['passed'];
  // (What passing gives away, only where it can matter: an open position with a standing-out best move.)
  const first = judgeCandidate(pos, checks);
  if (first.ok || first.why === 'not-quiet' || (m.source === 'mistake' && first.why === 'no-gap')) {
    const pf = passedFen(pos);
    const pl = pf && (await analyseInBackground(pf.split(' ').slice(0, 4).join(' '), PASS_DEPTH, 1))[0];
    if (pl) passed = pl.eval.mate !== undefined ? { mate: pl.eval.mate } : { cp: pl.eval.cp ?? 0 };
  }
  let judged = judgeCandidate(pos, checks, passed);
  // Your own mistakes needn't have one move that stands out: several good ones are fine, as long as it's open and quiet.
  if (!judged.ok && m.source === 'mistake' && judged.why === 'no-gap' && checks[0] && checks[0].mate === undefined && Math.abs(checks[0].cp ?? 0) <= UNDECIDED_CP && !capturesIn(pos, checks[0].moves)) judged = { ok: true, kind: 'quiet' };
  return { key: m.key, lines: checks, depth: CHECK_DEPTH, ...(bests.length ? { stable: stableDepth(bests) } : {}), ...(passed ? { passed } : {}), ...(judged.ok ? { kind: judged.kind } : {}), checkedAt: Date.now() };
}

let running: Promise<void> | undefined;
let runFor = '';

/**
 * Have Stockfish look at the moments not looked at yet, one at a time in the background (the review's engine,
 * so the Stockfish box and checking a guess don't wait), until `want` of them make good test positions. One run at a
 * time; asking again for the same moments while it runs is a no-op.
 */
export function ensureChecked(moments: readonly Moment[], want = 24, tag = ''): Promise<void> {
  if (running && runFor === tag) return running;
  runFor = tag;
  const run = (async () => {
    const known = new Map((await db.testChecks.bulkGet(moments.map((m) => m.key))).filter((r): r is TestCheckRow => !!r).map((r) => [r.key, r]));
    let good = [...known.values()].filter((r) => r.kind).length;
    for (const m of moments) {
      if (good >= want || runFor !== tag) break;
      if (known.has(m.key)) continue;
      const row = await check(m).catch(() => undefined);
      if (!row) continue;
      await db.testChecks.put(row);
      known.set(m.key, row);
      if (row.kind) good++;
    }
  })().finally(() => {
    if (runFor === tag) running = undefined;
  });
  running = run;
  return run;
}

/** Stockfish's best lines at a test position for the reveal (three), on the engine that answers at once. */
export async function revealLines(key: string, depth = 16): Promise<EngineLine[]> {
  return analyseOnce(key, depth, 3);
}

/** Stockfish's evaluation of your move there, when it isn't one of the lines already found. */
export async function moveEval(key: string, uci: string, depth = 14): Promise<EngineLine | undefined> {
  return (await analyseOnce(key, depth, 1, [uci]))[0];
}

/** Your answer at a position: kept with its card (a new card the first time), and the card's next due date. */
export async function saveAnswer(card: TestCard, attempt: TestAttempt): Promise<TestCard> {
  // (A session's card carries its pool key along: not kept.)
  const { key: _key, ...clean } = card as TestCard & { key?: string };
  const next = afterAnswer(clean, attempt);
  await db.testCards.put(next);
  return next;
}

/** A new card for a position the app picked (not stored until you answer it). */
export function newCard(m: Moment, structure: { color: Color; key: string } | undefined, check?: TestCheckRow): TestCard {
  return {
    id: testCardId(m.key),
    source: m.source,
    fen: m.fen,
    ...(structure ? { structure } : {}),
    from: m.from,
    ...(check?.kind === 'threat' ? { threat: true } : {}),
    level: levelOf(check?.stable),
    attempts: [],
    step: 0,
    streak: 0,
    due: Date.now(),
    createdAt: Date.now(),
  };
}

/** A position from a book of yours: the FEN, your answer and notes; due at once. Kept on your devices only. */
export async function addOwnPosition(fen: string, answer: string | undefined, notes: string | undefined, structure?: { color: Color; key: string }): Promise<TestCard> {
  const card: TestCard = {
    id: `own:${uid()}`,
    source: 'own',
    fen,
    ...(structure ? { structure } : {}),
    ...(answer ? { answer } : {}),
    ...(notes?.trim() ? { notes: notes.trim() } : {}),
    attempts: [],
    step: 0,
    streak: 0,
    due: Date.now(),
    createdAt: Date.now(),
  };
  await db.testCards.put(card);
  return card;
}

let stsLoad: Promise<StsPosition[]> | undefined;
/** The Strategic Test Suite (public/sts), fetched the first time a test needs it. */
export function loadSts(): Promise<StsPosition[]> {
  stsLoad ??= fetch(`${import.meta.env.BASE_URL}${STS_FILE}`)
    .then((r) => (r.ok ? (r.json() as Promise<StsFile>) : Promise.reject(new Error(`${r.status}`))))
    .then(readSts)
    .catch((e) => {
      stsLoad = undefined;
      throw e;
    });
  return stsLoad;
}

/** A card for a suite position (stored once you answer it). */
export function stsCard(p: StsPosition, key: string): TestCard {
  return {
    id: testCardId(key),
    source: 'sts',
    fen: p.fen,
    sts: { id: p.id, theme: p.theme, moves: p.moves, points: p.points },
    level: stsLevel(p),
    attempts: [],
    step: 0,
    streak: 0,
    due: Date.now(),
    createdAt: Date.now(),
  };
}
