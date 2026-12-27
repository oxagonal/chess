/**
 * The sample profile (dev server only): made-up user data, so the views that need it can be visited locally and
 * in the phone check (scripts/phone-overflow.cjs). Everything comes from src/dev/fixtures.ts. Seeding twice
 * changes nothing: the rows have fixed ids (the chapters are found by name).
 *
 *   - your repertoire: two chapters with branches (the variation picker);
 *   - your games (Lichess, Chess.com, over the board), each with a computer review, some reviewed already, their
 *     middlegame slips one of each kind (lib/slipKinds) and most of them tagged with your own reasons;
 *   - your mistakes in them as puzzle cards, due now (Win back), and two missed Lichess puzzles;
 *   - a better move sealed at a mistake in one of them, not opened yet;
 *   - five positions with a folded corner (Home's Come back to): two in your lines, three in your games;
 *   - an endgame from a game you've tried before (the "what's the result?" question), due;
 *   - Positional's project on your Queen's Gambit structure, and model games: one played through, one not;
 *   - your usernames (made up, answered by the stand-ins) and a made-up Lichess token, so the explorer is asked.
 */
import { makeFen } from 'chessops/fen';
import { makeUci } from 'chessops/util';
import { db } from '../db/db';
import { addLine, createRepertoire } from '../db/repertoire';
import { updateSettings } from '../db/settings';
import { startProject } from '../db/positional';
import { setFold } from '../db/folds';
import { setNickname } from '../db/nicknames';
import { keyOf, playUci } from '../lib/chess';
import { afterMove, gameFoldId, linesFoldId } from '../lib/folds';
import { gameDrillId, newProgress } from '../lib/endgame';
import { stopId, tryDrill } from '../lib/lessons';
import { modelGameId } from '../lib/modelGames';
import { structureModelGame } from '../lib/structurePractice';
import { gameStructures } from '../lib/structureKey';
import { gameCards, missedCard } from '../lib/tacticCards';
import type { StoredGame } from '../lib/types';
import type { WhyReason } from '../lib/threeWhys';
import { sealMove, writeIdea } from '../services/sealedMoves';
import { videoListDb } from '../services/videoList';
import { fakeOutcome, fakeReview, fakeTablebase, OPENINGS, PICKER_LINE, positionsOf, PUZZLES, REPERTOIRE_LINES, strongGames, structureEntry, YOU, yourGames } from './fixtures';

const DAY = 86_400_000;

export interface Seeded {
  chapters: { qgd: string; caro: string };
  /** Games to open in the review, and where. */
  review: { opening: { id: string; ply: number }; middlegame: { id: string; ply: number }; eight: { id: string; ply: number }; seven: { id: string; ply: number }; unreviewed: string; reviewed: string; sealed: { id: string; ply: number } };
  /** The endgame drill (#/endgames?drill=…). */
  drill: string;
  /** A model game played through, and a chapter's (#/model/…). */
  modelGames: { played: string; chapter: string };
  /** Where the builder's variation picker opens (#/repertoire/<qgd>?line=…). */
  pickerLine: string;
  counts: Record<string, number>;
}

async function chapter(name: string, color: 'white' | 'black'): Promise<string> {
  const had = (await db.repertoires.toArray()).find((r) => r.name === name);
  return had?.id ?? (await createRepertoire(name, color)).id;
}

export async function seedSample(): Promise<Seeded> {
  const now = Date.now();
  await updateSettings({ lichessUsername: YOU, chesscomUsername: YOU, lichessToken: 'fixture-token', lichessAccount: YOU, lichessScopes: '' });

  // Connected to the made-up program that keeps the video list (src/dev/videos.ts).
  await videoListDb.meta.put({ key: 'notes', value: { program: true } });

  // Your repertoire.
  const qgd = await chapter(OPENINGS.qgd.name, 'white');
  const caro = await chapter(OPENINGS.caro.name, 'black');
  for (const l of REPERTOIRE_LINES) await addLine(l.startsWith('e4') ? caro : qgd, l.split(' '));

  // Your games, each with a computer review; the ones marked reviewed with takeaways.
  const { games, endgame } = yourGames(now);
  const rows: StoredGame[] = games.map((g, i) => ({
    ...g.game,
    review: fakeReview(g, now),
    // Your reasons at your mistakes ("Why isn't it ideal?"), for the check of the kinds of slip against your own tags.
    ...(g.tags?.some((t) => t && t !== 'card')
      ? { thinking: Object.fromEntries(g.mistakes.flatMap((ply, k) => (g.tags?.[k] && g.tags[k] !== 'card' ? [[String(ply), { reason: g.tags[k] as WhyReason }]] : []))) }
      : {}),
    ...(g.reviewed
      ? {
          reviewedAt: now - (i + 1) * 3_600_000,
          takeaways: 'Traded the wrong pair of minor pieces and drifted into a worse structure; next time look for the minority attack before castling queenside, and keep an eye on the clock after move 25.',
          workOn: ['Tactics', 'Time management'],
        }
      : {}),
  }));
  // (And one over-the-board game for each repertoire line, against an opponent with a long name, as the phone check had.)
  REPERTOIRE_LINES.forEach((l, i) => {
    const white = !l.startsWith('e4');
    const sans = l.split(' ');
    rows.push({
      id: `otb:chk${i}`,
      source: 'otb',
      account: 'otb',
      url: '',
      white: white ? 'Me' : 'A. Very-Long-Opponent-Name',
      black: white ? 'A. Very-Long-Opponent-Name' : 'Me',
      userColor: white ? 'white' : 'black',
      result: '1/2-1/2',
      userScore: 0.5,
      timeClass: 'classical',
      rated: true,
      playedAt: now - (20 + i) * DAY,
      sans,
      review: fakeReview({ game: { sans, userColor: white ? 'white' : 'black' }, mistakes: [] }, now),
    });
  });
  await db.games.bulkPut(rows);
  // A better move sealed at a mistake of one of them, not opened yet (Home says Adjourned).
  const waits = games[4];
  const sealed = { id: waits.game.id, ply: waits.mistakes[0] };
  const there = positionsOf(waits.game.sans)[sealed.ply];
  const theirs = fakeReview(waits, now).best[sealed.ply];
  const mine = [...there.allDests()].flatMap(([from, to]) => [...to].map((t) => playUci(there, makeUci({ from, to: t })))).find((m) => m && m.san !== waits.game.sans[sealed.ply] && m.uci !== theirs)!;
  sealMove({ gameId: sealed.id, ply: sealed.ply, uci: mine.uci, san: mine.san }, now - 3_600_000);
  writeIdea(sealed.id, sealed.ply, 'Keeps the center closed while the king is still in the middle.');

  // Names of your own (one long), beside their moves and in the variation picker.
  for (const [l, name] of [[`${PICKER_LINE} Be7`, 'The slow road to the minority attack'], [`${PICKER_LINE} c6`, 'Side door'], ['e4 c6 d4 d5 e5', 'The long march']]) await setNickname(keyOf(positionsOf(l.split(' ')).at(-1)!), name);

  // Corners folded, to come back to: in your lines, and in your games.
  for (const [i, l] of [REPERTOIRE_LINES[0], REPERTOIRE_LINES.find((x) => x.startsWith('e4'))!].entries()) {
    const sans = l.split(' ').slice(0, 7 + i);
    const color = l.startsWith('e4') ? 'black' : 'white';
    const key = keyOf(positionsOf(sans).at(-1)!);
    await setFold(linesFoldId(color, key), { fen: key, orientation: color, after: afterMove(sans), lines: { color, chapterId: color === 'white' ? qgd : caro, sans } });
  }
  for (const [i, g] of games.slice(0, 3).entries()) {
    const ply = 24 + 3 * i;
    const { id, sans, userColor, opening } = g.game;
    await setFold(gameFoldId(id, ply), { fen: keyOf(positionsOf(sans)[ply]), orientation: userColor, after: afterMove(sans.slice(0, ply)), game: { id, ply, opening } });
  }

  // Your mistakes as puzzle cards, due now; and two Lichess puzzles you missed.
  // (A mistake tagged `card`: its puzzle missed for not seeing the move.)
  const missedFor = new Set(games.flatMap((g) => g.mistakes.filter((_, k) => g.tags?.[k] === 'card').map((ply) => `g:${g.game.id}:${ply}`)));
  const cards = rows.flatMap((g) => gameCards(g, now - 3 * DAY)).map((c) => ({ ...c, due: now - DAY, ...(missedFor.has(c.id) ? { reason: 'unseen' as const } : {}) }));
  // In your reviewed games, a mistake won back (solved twice, on different days), and one solved once so far.
  const redone = games.filter((g) => g.reviewed).map((g) => cards.filter((c) => c.id.startsWith(`g:${g.game.id}:`)));
  for (const c of [redone[0][0], redone.at(-1)![0]]) Object.assign(c, { streak: 2, step: 2, retired: true, lastAt: now - DAY, due: now + 6 * DAY });
  Object.assign(redone.at(-1)![1], { streak: 1, step: 1, lastAt: now - 3 * DAY });
  await db.tacticCards.bulkPut([...cards, ...PUZZLES.slice(2, 4).map((p) => ({ ...missedCard(p, now - 2 * DAY), due: now - DAY }))]);

  // The endgame from your game: tried once, due again.
  const eg = games[games.length - 1].game;
  const at = positionsOf(eg.sans)[endgame.drill];
  const drill = gameDrillId(eg.id);
  await db.endgames.put({
    ...newProgress(drill, 'game'),
    fen: makeFen(at.toSetup()),
    goal: fakeOutcome(at) === 'win' ? 'win' : 'draw',
    game: { id: eg.id, opponent: eg.black, playedAt: eg.playedAt, you: 'white', ply: endgame.drill, played: eg.sans[endgame.drill], best: fakeTablebase(at).moves.slice(0, 2).map((m) => m.san) },
    note: 'Pushed the pawn too early: the king belongs in front of it first.',
    tries: 1,
    clean: 0,
    streak: 0,
    step: 0,
    due: now - DAY,
    lastAt: now - 2 * DAY,
    lastClean: false,
  });

  // Positional: your Queen's Gambit structure as the project, and a strong game in it played through.
  const qgdGame = games[0].game;
  const structure = gameStructures(qgdGame.sans).main!.key;
  await startProject('white', structure);
  const strong = strongGames().filter((g) => g.opening === 'qgd' && !g.near);
  const entry = structureEntry(strong[0])!;
  const played = {
    ...structureModelGame('white', entry[0], entry, strong[0].sans, now - 4 * DAY),
    studiedAt: now - 3 * DAY,
    guesses: { right: 9, total: 14, good: 2 },
    plan: 'Minority attack: b4–b5 to make a weak c-pawn, then the knight to c5. Keep the light-squared bishops on.\nDon’t hurry e4.',
  };
  // A chapter's model game (from the masters database), not played yet.
  const master = strong[1];
  const chapterGame = {
    id: modelGameId(qgd, master.id),
    chapterId: qgd,
    color: 'white' as const,
    white: master.white,
    black: master.black,
    whiteElo: master.whiteElo,
    blackElo: master.blackElo,
    year: Math.floor(master.date / 10000),
    result: master.result === 1 ? ('1-0' as const) : master.result === 2 ? ('0-1' as const) : ('1/2-1/2' as const),
    ...(master.result === 1 ? { winner: 'white' as const } : master.result === 2 ? { winner: 'black' as const } : {}),
    gameId: master.id,
    sans: master.sans,
    branch: master.sans.slice(0, 18),
    createdAt: now - 5 * DAY,
  };
  await db.modelGames.bulkPut([played, chapterGame]);

  // Watch and solve: the first episode half watched, its third position missed once (src/dev/lessons.ts).
  const [video, missed] = ['lesson00001', '7K/8/k1P5/7p/8/8/8/8 w - -'];
  const drillId = tryDrill(video, { id: stopId(missed), key: missed });
  await db.lessonWork.put({ id: video, at: 250, watchedAt: now - DAY });
  await db.endgameTries.put({
    id: `${drillId}|${now - DAY}`,
    drillId,
    title: 'Endgames from zero 1: the king leads the pawn · 4:45',
    fen: `${missed} 0 1`,
    you: 'white',
    goal: 'draw',
    moves: ['c6c7'],
    analysis: ['c6c7'],
    at: now - DAY,
    result: 'slipped',
    marks: { 0: { judgement: 'mistake', loss: 50, best: 'h8g7', had: 'draw', left: 'loss' } },
  });

  const mid = games[0].game;
  return {
    chapters: { qgd, caro },
    review: {
      opening: { id: mid.id, ply: 8 },
      middlegame: { id: mid.id, ply: 36 },
      eight: { id: eg.id, ply: endgame.eight },
      seven: { id: eg.id, ply: endgame.drill },
      unreviewed: games.find((g) => !g.reviewed)!.game.id,
      reviewed: games.find((g) => g.reviewed)!.game.id,
      sealed,
    },
    drill,
    modelGames: { played: played.id, chapter: chapterGame.id },
    pickerLine: PICKER_LINE,
    counts: { games: await db.games.count(), cards: await db.tacticCards.count(), modelGames: await db.modelGames.count(), endgames: await db.endgames.count(), moves: await db.moves.count() },
  };
}
