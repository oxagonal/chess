/**
 * Today: the day's training as the three thirds of the 1/3 rule (tactics · your games · study), each a part
 * with a number of positions and a finish line (lib/dayParts): a block of puzzles; your games' two steps, Solve
 * again (the game mistakes that are due, then the endgames from your games that are due) and then the game to
 * review; the opening moves due, then today's new ones (or the endgames or plans due, for another study focus). Each part is capped, so a backlog waits for
 * tomorrow. A part with nothing to count is measured by its share of today's planned time instead (your week
 * plan's slots for today, else a third each of a seventh of your weekly hours); the time is recorded either way,
 * for the Plan tab and the week's 1/3 split (WeekPanel).
 * Each third is a row with its position on a board (a done row keeps the last one, dimmed), what to do there,
 * how far along it is, and, where there's more than one way to spend it, the others to pick from. One big
 * button runs the day, part after part: the end of each part offers the next (TodayNext), and the last one
 * the day's end (DayDone).
 */
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { anyRows, db } from '../db/db';
import { useSettings } from '../db/settings';
import { loadTrainCounts } from '../db/training';
import { reviewedIn, startOfToday, useLearnedToday, useNow, useTrainCounts } from '../hooks';
import { focusAt } from '../lib/studyTurns';
import { dayTargets, fmtDuration, gameDurationMs, planTotals, weekStart, weekday, THIRD_LABEL, THIRDS, TOPIC_LABEL } from '../lib/plan';
import type { Third } from '../lib/types';
import { href } from '../router';
import { gameVs, reviewHref, toReviewTab, useGamesToReview } from './NextGameToReview';
import { planText } from '../lib/solveAgain';
import { AGAIN_FIRST, againInBlock, isOpen } from '../lib/tacticCards';
import { currentTrainSession } from '../services/trainSession';
import { RUN_STRIKES, runCombo } from '../lib/puzzle';
import type { TodayPosition } from '../lib/todayPosition';
import { aboutMinutes, add, ENDGAME_CAP, estimate, finished, fitTo, gamesItems, openingCap, openingsItems, planned, RECALL_CAP, REVIEW_CAP, solveAgainDone, tacticsItems, TIME_CHOICES, weekDays, type Items } from '../lib/dayParts';
import { keepGoing, keepTodayCaps, keepTodayFit, setTodayMinutes, todayCaps, todayExtra, useTodayMinutes } from '../services/todayTime';
import {
  blockHref,
  blockInProgress,
  endgameHref,
  gameBlockSize,
  gameEndgameDue,
  getBlock,
  getDrill,
  MODE_LABEL,
  nextEndgameHref,
  puzzleBlockHref,
  startPuzzlesHref,
  studyEndgameDue,
  useCurrentExercise,
} from '../services/exercises';
import { inSessionBlock, sessionHref, sessionStep, updateSession, useWinbackSession } from '../services/winbackSession';
import { useAdjourned } from '../services/sealedMoves';
import { Envelope } from './SealedMove';
import { usePositionalReady, useStudyPosition } from './StudyPosition';
import { noteFromToday } from '../services/fromToday';
import { useFixes } from '../services/fixToday';
import { fixItems, nextFix } from '../lib/fixToday';
import { gapPick } from '../lib/studyPick';
import { useShareTodayLeft } from './TodayLeft';
import type { MouseEvent } from 'react';

/** A link followed out of Today (a row, its board, the big button, the end of a part): noted, so the page knows (services/fromToday). */
const noteLink = (e: MouseEvent) => {
  const a = (e.target as Element | null)?.closest?.('a[href]');
  if (a) noteFromToday(a.getAttribute('href') ?? '');
};
import { cachedQueue, EmptyBoard, endgamePosition, pickGameMistake, pickSolveAgain, puzzlePosition, reviewPosition, TodayBoard, useCachedPuzzle } from './TodayPositions';

export type TodayId = Third;

/** Another way to spend a third's time (the step's own button is the first). */
export interface TodayChoice {
  label: string;
  href: string;
  onClick?: () => void;
}

export interface TodayStep {
  id: TodayId;
  title: string;
  /** What's in it, or what's been done. */
  detail: string;
  /** Today's time in this third against its share (ms). */
  time: { done: number; target: number };
  /** Its positions: how many today, how many done (none to count: it's measured by its time). */
  items?: Items;
  /** Positions still to go (the orange numbers: lib/dayParts leftOf); study's by topic. */
  left: number;
  topics?: Partial<Record<'openings' | 'positional' | 'endgames', number>>;
  /** About how many minutes are left in it (an estimate). */
  minutesLeft: number;
  /** The button on its row ("Start", "Review"…). */
  action: string;
  /** What "Next: …" says at the end of the step before. */
  next: string;
  href: string;
  /** Before following the link (e.g. a game opens on its Review tab on a phone). */
  onClick?: () => void;
  choices: TodayChoice[];
  done: boolean;
  /** Something you started and left: its button says Resume. */
  resume?: boolean;
  /** One position to work on, on a small board (not on a row that's done). */
  position?: TodayPosition;
  /**
   * Nothing to do here yet, so neither done nor to do (your games, with no games at all): left out of the
   * count and the big button, with the way to start in its choices.
   */
  idle?: boolean;
}

/** "White to play", from a position's FEN. */
const toPlay = (fen: string) => `${fen.split(' ')[1] === 'b' ? 'Black' : 'White'} to play`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** "12 of 40 min", "1 h 5 min of 40 min". */
const ofTime = (done: number, target: number) => `${fmtDuration(done)} of ${fmtDuration(target)}`;
/** A part's progress, as its row and the end of a part say it: "4 of 10", or its time. */
export const progressOf = (s: Pick<TodayStep, 'items' | 'time'>) => (s.items ? `${s.items.done} of ${s.items.total}` : ofTime(s.time.done, s.time.target));
/** Game mistakes' puzzles are marked so (lib/tacticCards): they're your games' part, not tactics'. */
const isGameMistake = (a: { themes?: string[] }) => !!a.themes?.includes('your game');

/** (No queue: nothing to look up.) */
const NO_QUEUE: never[] = [];

/** A row's position with what its row does before following the link, too. */
const withClick = (p: TodayPosition | undefined, onClick: (() => void) | undefined): TodayPosition | undefined => (p && onClick ? { ...p, onClick } : p);

/**
 * The day's steps, in order (undefined while loading). `boards: false` where only the parts and their counts are
 * wanted (an exercise's top bar, the end of a part): the rows' positions aren't worked out (they read the most).
 */
export function useToday({ boards = true }: { boards?: boolean } = {}): TodayStep[] | undefined {
  const settings = useSettings();
  const now = useNow(60_000);
  const toTrain = useTrainCounts(now);
  const learnedToday = useLearnedToday();
  // Games to review: the Games tab's period, at the speeds you train at (the same as "Done reviewing" offers next).
  const toReview = useGamesToReview();
  // A puzzle block or an endgame drill you left for another page (this keeps the list up to date with them).
  useCurrentExercise();
  const going = blockInProgress();
  // Win back, your games' session: a block of it under way is your games' Resume, not tactics'; so is one of
  // the endgames from your games left half played (study's Resume is for the rest).
  const gamesSession = useWinbackSession();
  // Time today, when you picked one: each part fitted to it (below).
  const minutes = useTodayMinutes();
  const sessionBlock = inSessionBlock(going, gamesSession) ? going : undefined;
  const block = sessionBlock ? undefined : going;
  const drill = getDrill();
  const gameDrill = drill && !drill.over && /^[gp]:/.test(drill.id) ? drill : undefined;
  // The next puzzle from Lichess the Tactics page would serve, if it's already here (not fetched for Home).
  const cached = useCachedPuzzle(boards ? cachedQueue(getBlock(), { angle: settings.puzzleAngle, level: settings.puzzleDifficulty ?? 'normal', run: settings.puzzleRun !== false }) : NO_QUEUE);
  const studyPosition = useStudyPosition(boards);
  // (With another study focus: the opening moves that come after it.)
  const openingPosition = useStudyPosition(boards && settings.loaded && openingCap(settings.studyFocus) !== REVIEW_CAP, 'openings');
  // The day's openings to fix (services/fixToday): Home picks them, once a day.
  const fixDay = useFixes(boards);
  const speeds = settings.trainingSpeeds;
  const data = useLiveQuery(async () => {
    const today = startOfToday();
    const [due, activity, played, endgames, reviewedGames, anyGame, puzzlesToday, logsToday, notes] = await Promise.all([
      db.tacticCards.where('due').belowOrEqual(now).toArray(),
      db.activity.where('start').aboveOrEqual(today).toArray(),
      db.games.where('playedAt').aboveOrEqual(today).toArray(),
      db.endgames.toArray(),
      db.games.where('reviewedAt').aboveOrEqual(today).count(),
      anyRows(db.games),
      db.puzzleLog.where('startedAt').aboveOrEqual(today).toArray(),
      db.reviewLog.where('reviewedAt').aboveOrEqual(today).toArray(),
      db.structureNotes.toArray(),
    ]);
    // (Read whole and sorted out here: a filter reads a row at a time, each behind everything else Home reads.)
    const cards = due.filter(isOpen);
    const time: Record<Third, number> = { tactics: 0, games: 0, study: 0 };
    for (const a of activity) time[a.third] += a.ms;
    // Games you played count toward your games' third (as on the Plan tab).
    let playing = 0;
    for (const g of played) if (g.source !== 'otb' && speeds.includes(g.timeClass)) playing += gameDurationMs(g);
    time.games += playing;
    const tactics = puzzlesToday.filter((a) => !isGameMistake(a));
    const reviewed = reviewedIn(logsToday);
    return {
      time,
      playing,
      toSolve: cards.filter((c) => c.source !== 'game').length,
      mistakes: cards.filter((c) => c.source === 'game').length,
      // The ones Home shows: the first of each that's due, as the solvers would serve them.
      mistake: pickGameMistake(cards, now),
      solveAgain: pickSolveAgain(cards, now),
      // Study's endgames: the classics and your own positions. Those from your games are your games' (Win back).
      endgamesDue: endgames.filter((p) => studyEndgameDue(p, now)).length,
      endgamesToday: endgames.filter((p) => p.source !== 'game' && (p.lastAt ?? 0) >= today).length,
      gameEndgamesDue: endgames.filter((p) => gameEndgameDue(p, now)).sort((a, b) => (a.due ?? 0) - (b.due ?? 0)),
      gameEndgamesToday: endgames.filter((p) => p.source === 'game' && !!p.fen && (p.lastAt ?? 0) >= today).length,
      gameEndgameLast: new Map(endgames.filter((p) => p.source === 'game').map((p) => [p.id, p.lastAt ?? 0])),
      notesDue: notes.filter((n) => n.due <= now).length,
      notesToday: notes.filter((n) => (n.lastReviewed ?? 0) >= today).length,
      reviewedGames,
      noGames: !anyGame,
      // Today's puzzles (tactics: not your game mistakes, which are your games' part), and how many right.
      puzzles: { n: tactics.length, right: tactics.filter((a) => a.win).length },
      mistakesToday: puzzlesToday.filter(isGameMistake),
      // Opening moves reviewed today (each once), and how many of those reviews were misses.
      reviewedToday: reviewed.moves,
      missedToday: reviewed.missed,
    };
  }, [now, speeds.join()]);
  // Positional is offered once there's something to do there: a plan to recall, or a structure your games reach
  // often (not while that's worked out: the list doesn't wait for it).
  const positionalReady = usePositionalReady(boards) === true;

  if (!settings.loaded || !toTrain || !data || !toReview || learnedToday === undefined || fixDay === undefined) return undefined;
  const targets = dayTargets(settings.planSlots, settings.weeklyMinutes, weekday(now), settings.trainDays).by;
  const steps: TodayStep[] = [];
  const t = String(now);
  /** Done: its positions are, or (none to count) its share of time is in. */
  const doneBy = (items: Items | undefined, time: { done: number; target: number }) => (items ? finished(items) : time.done >= time.target);

  // Time today (picked on the card): the day's session fitted to the minutes you have, a third each and the most
  // overdue first (lib/dayParts fitTo). Each part's cap is then what's done plus what fits; the rest stays due.
  const focusKey = settings.studyFocus === 'endgames' || settings.studyFocus === 'positional' ? settings.studyFocus : 'openings';
  // Studying something else, a few opening moves a day still come after it (the most useful of what's due).
  const upkeep = focusKey !== 'openings';
  // Openings to fix come with openings as the focus (with another, Study's Openings card has them).
  const fixes = upkeep || !settings.fixesPerDay ? [] : (fixDay?.items ?? []);
  const f0 = fixItems(fixes);
  const fit = (() => {
    if (!minutes) return undefined;
    const left = (i: Items) => Math.max(0, i.total - i.done);
    const t0 = tacticsItems(settings.puzzleBlock, data.puzzles.n);
    const m0 = planned(data.mistakesToday.length, data.mistakes, gameBlockSize(settings.puzzleBlock));
    const g0 = planned(data.gameEndgamesToday, data.gameEndgamesDue.length, ENDGAME_CAP);
    const gameLeft = !data.noGames && toReview.length && data.reviewedGames < Math.max(1, settings.gameReviewsPerDay) ? 1 : 0;
    const o0 = openingsItems({ reviewedToday: data.reviewedToday, due: toTrain.all.due, learnedToday, fresh: toTrain.all.fresh, newPerDay: settings.newPerDay, reviewCap: openingCap(focusKey) });
    const e0 = planned(data.endgamesToday, data.endgamesDue, ENDGAME_CAP);
    const r0 = planned(data.notesToday, data.notesDue, RECALL_CAP);
    // What's done today in each part, whatever the plan was.
    const done = {
      puzzles: data.puzzles.n,
      mistakes: data.mistakesToday.length,
      gameEndgames: data.gameEndgamesToday,
      fixes: f0.done,
      reviews: data.reviewedToday,
      learn: learnedToday,
      endgames: data.endgamesToday,
      recalls: data.notesToday,
    };
    // Fitted once, when the time is picked, and kept for the day: worked out again from what's left at each visit,
    // every part done would make room for another of it, and 15 minutes would become the whole list.
    let caps = todayCaps();
    if (!caps) {
      // Keep going (a round after the day's session): out of everything still due, not the day's plan; new puzzles
      // never run out.
      const extra = todayExtra();
      const f = fitTo(
        minutes,
        extra
          ? {
              puzzles: Math.max(left(t0), 60),
              mistakes: data.mistakes,
              gameEndgames: data.gameEndgamesDue.length,
              games: !data.noGames && toReview.length ? 1 : 0,
              fixes: left(f0),
              reviews: toTrain.all.due,
              learn: focusKey === 'openings' ? left(o0.learn) : 0,
              endgames: focusKey === 'endgames' ? data.endgamesDue : 0,
              recalls: focusKey === 'positional' ? data.notesDue : 0,
            }
          : {
              puzzles: left(t0),
              mistakes: left(m0),
              gameEndgames: left(g0),
              games: gameLeft,
              fixes: left(f0),
              reviews: left(o0.reviews),
              learn: focusKey === 'openings' ? left(o0.learn) : 0,
              endgames: focusKey === 'endgames' ? left(e0) : 0,
              recalls: focusKey === 'positional' ? left(r0) : 0,
            },
        upkeep,
      );
      // (From what's actually done today, not the plan's share of it: past the plan, a part's count stops at the plan
      // (18 puzzles show as 8 of 8), and a round built on that would already be done.)
      caps = {
        puzzles: done.puzzles + f.puzzles,
        mistakes: done.mistakes + f.mistakes,
        gameEndgames: done.gameEndgames + f.gameEndgames,
        fixes: done.fixes + f.fixes,
        reviews: done.reviews + f.reviews,
        learn: done.learn + f.learn,
        endgames: done.endgames + f.endgames,
        recalls: done.recalls + f.recalls,
        gameWaits: gameLeft > 0 && f.games === 0,
      };
      keepTodayCaps(caps);
    }
    return {
      // What's left of each cap: the next block's size.
      puzzles: Math.max(0, caps.puzzles - done.puzzles),
      mistakes: Math.max(0, caps.mistakes - done.mistakes),
      gameEndgames: Math.max(0, (caps.gameEndgames ?? ENDGAME_CAP) - done.gameEndgames),
      puzzlesCap: caps.puzzles,
      mistakesCap: caps.mistakes,
      gameEndgamesCap: caps.gameEndgames ?? ENDGAME_CAP,
      fixesCap: caps.fixes ?? 0,
      reviewsCap: caps.reviews,
      learnCap: caps.learn,
      endgamesCap: caps.endgames,
      recallsCap: caps.recalls,
      /** A game was to be reviewed today, and waits for a longer day. */
      gameWaits: caps.gameWaits,
    };
  })();
  // (Win back starts from its own page: it takes its sizes from here.)
  keepTodayFit(fit?.mistakes, !!fit?.gameWaits, fit?.gameEndgames);

  // 1. Tactics: a block's worth of puzzles (your missed ones every other puzzle, or all of it while many wait).
  const tactics = { done: data.time.tactics, target: targets.tactics };
  const tItems = tacticsItems(fit?.puzzlesCap ?? settings.puzzleBlock, data.puzzles.n);
  const tacticsDone = finished(tItems);
  const tLeft = tItems.total - tItems.done;
  // (Its button starts what was picked last on the Tactics page. A run mixes none of the missed ones in, so it doesn't
  // say so; while many of those wait, or fitted to the time you have, it's a block whatever was picked.)
  const asBlock = data.toSolve > AGAIN_FIRST ? { as: 'block' } : undefined;
  const startsRun = settings.puzzleRun !== false && !asBlock && !block && !(fit && !going);
  const againIn = startsRun ? 0 : againInBlock(data.toSolve, tLeft);
  const tacticsPlan = startsRun
    ? `a run of new ones, ${settings.runStrikes === 1 ? 'one miss ends' : `${settings.runStrikes} misses end`} it`
    : againIn && againIn === tLeft ? `${plural(tLeft, 'puzzle')} to solve again` : `${plural(tItems.total, 'puzzle')}${againIn ? `: ${againIn} to solve again, ${tItems.total - againIn} new` : ''}`;
  const tacticsLeft = estimate({ puzzle: tItems.total - tItems.done });
  const missedAgain: TodayChoice[] = data.toSolve ? [{ label: `Missed puzzles · ${data.toSolve}`, href: puzzleBlockHref('missed') }] : [];
  // Its puzzle, one tap from solving it: the one on the board of the block you left (a block of your game
  // mistakes shows on your games' row; between two puzzles, none), else a puzzle you missed that's due
  // again, in a block of those (a run mixes nothing in), else Lichess's next one for a block, if it's here.
  const tacticsPuzzle = (): TodayPosition | undefined => {
    if (block) return block.current && block.mode !== 'games' ? puzzlePosition(block.current.puzzle, block.current.card, blockHref(block), now) : undefined;
    if (data.solveAgain) return puzzlePosition(data.solveAgain.puzzle, data.solveAgain, href('puzzles', { go: 'missed', start: '1' }), now);
    return cached ? puzzlePosition(cached, undefined, href('puzzles', { go: 'all', start: '1', as: 'block' }), now) : undefined;
  };
  const rightSoFar = data.puzzles.n ? ` · ${data.puzzles.right} right` : '';
  if (block && !tacticsDone) {
    // A block or run you started and left: carry on with it.
    const left = block.run ? runCombo(block.attempts, block.strikes ?? RUN_STRIKES).left : block.size - block.attempts.length;
    const leftText = block.run ? `${plural(block.attempts.length, 'puzzle')} in, ${left} ${left === 1 ? 'miss' : 'misses'} left` : `${plural(left, 'puzzle')} left`;
    steps.push({
      id: 'tactics',
      title: 'Tactics',
      detail: `${MODE_LABEL[block.mode]} in progress: ${leftText}`,
      time: tactics,
      items: tItems,
      left: tLeft,
      minutesLeft: tacticsLeft,
      action: 'Resume',
      next: block.run ? `Carry on with your run (${leftText})` : `Finish your block (${leftText})`,
      href: blockHref(block),
      choices: [],
      done: false,
      resume: true,
      position: tacticsPuzzle(),
    });
  } else {
    const tacticsPosition = tacticsDone ? undefined : tacticsPuzzle();
    // (With the session's block under way, puzzles start a block of today's mix rather than carry that one on.)
    const start =
      fit && !going
        ? href('puzzles', { go: 'all', start: '1', as: 'block', size: String(Math.max(1, fit.puzzles)) })
        : sessionBlock
          ? href('puzzles', { go: 'all', start: '1', ...asBlock })
          : startPuzzlesHref(!!asBlock);
    steps.push({
      id: 'tactics',
      title: 'Tactics',
      detail: tacticsDone
        ? `${plural(data.puzzles.n, 'puzzle')}${rightSoFar}`
        : tItems.done
          ? `${tItems.total - tItems.done} more to go${rightSoFar}`
          : [tacticsPosition ? toPlay(tacticsPosition.fen) : '', tacticsPlan].filter(Boolean).join(' · '),
      time: tactics,
      items: tItems,
      left: tLeft,
      minutesLeft: tacticsLeft,
      action: tacticsDone ? 'More puzzles' : 'Puzzles',
      next: tItems.done ? `${tItems.total - tItems.done} more puzzles` : tacticsPlan,
      href: block ? blockHref(block) : start,
      // (Done for today with a block or run still open: it's there to carry on with.)
      choices: tacticsDone ? [block ? { label: block.run ? 'Carry on with your run' : 'Finish your block', href: blockHref(block) } : { label: 'More puzzles', href: start }] : missedAgain,
      done: tacticsDone,
      position: tacticsPosition,
    });
  }

  // 2. Your games, two steps: Win back (the game mistakes that are due, a block's worth at most, then the
  // endgames from your games that are due, as one session: services/winbackSession), then Review a game (the game
  // picked to review, up to your reviews a day). Playing fills this third's time by itself.
  const g = toReview[0];
  const perDay = Math.max(1, settings.gameReviewsPerDay);
  const gamesTime = { done: data.time.games, target: targets.games };
  const cap = fit?.mistakesCap ?? gameBlockSize(settings.puzzleBlock);
  const waits = fit?.gameWaits ? 'the game waits for a longer day' : '';
  const played = data.playing ? `played ${fmtDuration(data.playing)}` : '';
  // Its position: the mistake on the board of the session's block you left, else the first that's due (as the
  // solver serves them), else the first endgame from your games that's due; then the game to review.
  const onBoard = (sessionBlock ?? (going?.mode === 'games' && !going.scope ? going : undefined))?.current?.card;
  const mistake = (onBoard?.source === 'game' ? onBoard : undefined) ?? data.mistake;
  const solvedToday = data.mistakesToday.length;
  const solvedRight = data.mistakesToday.filter((a) => a.win).length;
  if (data.noGames) {
    // No games at all: nothing to review yet, so not a third to tick off (nor done, as it used to be).
    steps.push({
      id: 'games',
      title: 'Your games',
      detail: 'No games yet. Bring in yours from Lichess or Chess.com, or add one played over the board.',
      time: gamesTime,
      left: 0,
      minutesLeft: 0,
      action: 'Games',
      next: 'Your games',
      href: href('games'),
      choices: [{ label: 'Bring in your games', href: href('games') }],
      done: false,
      idle: true,
    });
  } else {
    const it = gamesItems({
      mistakesToday: solvedToday,
      mistakesDue: data.mistakes,
      cap,
      endgamesToday: data.gameEndgamesToday,
      endgamesDue: data.gameEndgamesDue.length,
      endgameCap: fit?.gameEndgamesCap ?? ENDGAME_CAP,
      reviewedToday: data.reviewedGames,
      games: fit?.gameWaits ? 0 : toReview.length,
      perDay,
    });
    // Today's Win back: under way (its block, or one of its endgames, left half done), or over for today (what
    // it passed over counts as done: it's left for another day).
    const step = gamesSession && sessionStep(gamesSession, { due: data.mistakes, block: getBlock(), played: (id) => (data.gameEndgameLast.get(id) ?? 0) >= gamesSession.startedAt });
    const sessionOver = step?.kind === 'end';
    // Over, with more of your game mistakes in Time today's fit than it took (a longer time picked after it, or Keep
    // going's round): another block of it, that size. (Its endgames passed over still count as done.)
    const { done: solveDone, another } = solveAgainDone({ sessionOver, fitted: !!fit, mistakesDue: data.mistakes, mistakes: it.mistakes, solve: it.solve });
    const anotherBlock = another ? () => updateSession({ more: true, moreSize: fit?.mistakes || undefined }) : undefined;
    const reviewDone = !it.reviews.total || finished(it.reviews);
    const counted = it.total > 0;
    const done = counted ? solveDone && reviewDone : !g;
    const solveItems = sessionOver ? { done: another ? it.mistakes.done + it.endgames.total : it.solve.total, total: it.solve.total } : it.solve;
    const items: Items | undefined = counted ? { done: solveItems.done + it.reviews.done, total: it.total } : undefined;
    const solveLeft = { mistakes: it.mistakes.total - it.mistakes.done, endgames: another ? 0 : it.endgames.total - it.endgames.done };
    const solvePlan = solveDone ? '' : `${planText(solveLeft) || 'what’s left'} to solve again`;
    const game = !reviewDone && g ? `the game ${gameVs(g)}` : '';
    const plan = [solvePlan, game].filter(Boolean).join(', then ');
    const resume = !!sessionBlock || (!!gameDrill && !solveDone);
    const doneLine = [
      solvedToday ? `${solvedRight} of ${solvedToday} solved again` : '',
      data.gameEndgamesToday ? `${plural(data.gameEndgamesToday, 'endgame')} played` : '',
      data.reviewedGames ? `${plural(data.reviewedGames, 'game')} reviewed` : '',
    ]
      .filter(Boolean)
      .join(', ');
    const anotherGame: TodayChoice[] = g ? [{ label: 'Another game', href: reviewHref(g.id), onClick: toReviewTab }] : [];
    const moreSolve: TodayChoice[] = data.mistakes ? [{ label: `Win back · ${data.mistakes}`, href: sessionHref(), onClick: gamesSession ? () => updateSession({ more: true, moreSize: undefined }) : undefined }] : [];
    steps.push({
      id: 'games',
      title: 'Your games',
      detail: [
        done
          ? doneLine || 'Nothing due to solve again or picked to review'
          : resume
            ? `Win back in progress: ${solveItems.done} of ${solveItems.total} done`
            : items?.done
              ? `${items.done} of ${items.total} done · next, ${plan}`
              : plan,
        done ? '' : waits,
        played,
      ]
        .filter(Boolean)
        .join(' · '),
      time: gamesTime,
      items,
      left: (solveDone ? 0 : solveLeft.mistakes + solveLeft.endgames) + it.reviews.total - it.reviews.done,
      minutesLeft: done ? 0 : estimate({ mistake: solveDone ? 0 : solveLeft.mistakes, endgame: solveDone ? 0 : solveLeft.endgames, game: it.reviews.total - it.reviews.done }),
      action: done ? 'Another game' : !solveDone ? 'Win back' : 'Review a game',
      next: plan || 'Your games',
      // (An endgame from your games left half played carries on where it was.)
      href: !solveDone ? (gameDrill && !sessionBlock ? endgameHref(gameDrill.id) : sessionHref()) : g && !reviewDone ? reviewHref(g.id) : href('games'),
      onClick: solveDone && g && !reviewDone ? toReviewTab : gameDrill && !sessionBlock ? undefined : anotherBlock,
      // The other path, or more of either once both are done.
      choices: done ? [...anotherGame, ...moreSolve] : !solveDone && g && !reviewDone ? [{ label: 'Review a game', href: reviewHref(g.id), onClick: toReviewTab }] : [],
      done,
      resume,
      // (Win back done, the game to review.)
      position: done ? undefined : solveDone ? (g && !reviewDone ? withClick(reviewPosition(g, reviewHref(g.id)), toReviewTab) : undefined) : withClick(mistake ? puzzlePosition(mistake.puzzle, mistake, sessionHref(), now) : another ? undefined : data.gameEndgamesDue[0] ? endgamePosition(data.gameEndgamesDue[0], sessionHref()) : undefined, anotherBlock),
    });
  }

  // 3. Study: your study focus first, the other topics to pick from.
  const study = { done: data.time.study, target: targets.study };
  const { due, fresh } = toTrain.all;
  const moveItems = openingsItems({ reviewedToday: data.reviewedToday, due, learnedToday, fresh, newPerDay: settings.newPerDay, reviewCap: fit?.reviewsCap ?? openingCap(focusKey), learnCap: fit?.learnCap });
  // New moves only once the reviews are done (a backlog grows otherwise).
  const newLeft = moveItems.learn.total - moveItems.learn.done;
  const reviewsLeft = moveItems.reviews.total - moveItems.reviews.done;
  // First the day's openings to fix: the likeliest positions without an answer, one after another (pages/FixOpenings).
  const fItems = fixItems(fixes, fit?.fixesCap);
  const fixLeft = fItems.total - fItems.done;
  const oItems = add(moveItems, fItems);
  const openingsPlan = [reviewsLeft ? `${plural(reviewsLeft, 'move')} to review` : '', newLeft ? `${newLeft} new${reviewsLeft ? '' : newLeft === 1 ? ' move' : ' moves'}` : ''].filter(Boolean).join(', then ');
  // (A review of the day's share, not of the whole pile; past it, another share of what's still due.)
  const moves: TodayChoice & { what: string; items?: Items; minutes: number } = due
    ? { label: `Openings · ${reviewsLeft ? `${reviewsLeft} due` : `${Math.min(due, REVIEW_CAP)} more`}`, what: openingsPlan, href: href('train', { rep: 'all', mode: 'review', t, max: String(reviewsLeft || REVIEW_CAP) }), items: oItems, minutes: estimate({ review: reviewsLeft, learn: newLeft }) }
    : newLeft
      ? { label: `Openings · ${newLeft} new`, what: openingsPlan, href: href('train', { rep: 'all', mode: 'learn', t, ...(fit ? { max: String(newLeft) } : {}) }), items: oItems, minutes: estimate({ learn: newLeft }) }
      : { label: 'Openings', what: 'your repertoire', href: href('repertoire'), items: oItems.total ? oItems : undefined, minutes: 0 };
  const openings: typeof moves = fixLeft
    ? { label: `Openings · ${fixLeft} to fix`, what: [`${fixLeft} to fix`, openingsPlan].filter(Boolean).join(', then '), href: href('fix'), items: oItems, minutes: moves.minutes + estimate({ fix: fixLeft }) }
    : moves;
  const eItems = planned(data.endgamesToday, data.endgamesDue, fit?.endgamesCap ?? ENDGAME_CAP);
  const endgames: TodayChoice & { what: string; items?: Items; minutes: number } = data.endgamesDue
    ? { label: `Endgames · ${data.endgamesDue} due`, what: `${plural(eItems.total - eItems.done, 'endgame')} due`, href: nextEndgameHref(true), items: eItems, minutes: estimate({ endgame: eItems.total - eItems.done }) }
    : { label: 'Endgames', what: 'the endgames', href: href('endgames'), minutes: 0 };
  const rItems = planned(data.notesToday, data.notesDue, fit?.recallsCap ?? RECALL_CAP);
  const positional: TodayChoice & { what: string; items?: Items; minutes: number } = data.notesDue
    ? { label: `Positional · ${data.notesDue} due`, what: `${plural(rItems.total - rItems.done, 'plan')} to recall`, href: href('positional'), items: rItems, minutes: estimate({ recall: rItems.total - rItems.done }) }
    : { label: 'Positional', what: 'your structures', href: href('positional'), minutes: 0 };
  const topics = { openings, endgames, positional };
  const focus = settings.studyFocus in topics ? (settings.studyFocus as keyof typeof topics) : 'openings';
  // (Measured by its positions while there are some to count, else by its share of time.)
  const focusDone = doneBy(topics[focus].items, study);
  // The opening moves after another focus: part of the row's count, and what it's about once the focus is done.
  const also = upkeep && moveItems.reviews.total ? moveItems.reviews : undefined;
  const alsoLeft = also ? also.total - also.done : 0;
  const onOpenings = focusDone && alsoLeft > 0;
  const main = onOpenings ? { ...openings, what: `${plural(alsoLeft, 'move')} to review` } : topics[focus];
  const topic = onOpenings ? 'openings' : focus;
  const sItems = also && (topics[focus].items || focusDone) ? add(topics[focus].items ?? { done: 0, total: 0 }, also) : topics[focus].items;
  const studyDone = focusDone && !alsoLeft;
  const studyWhat = alsoLeft && !onOpenings ? `${main.what}, then ${plural(alsoLeft, 'opening move')}` : main.what;
  const studyLeft = onOpenings ? estimate({ review: alsoLeft }) : (topics[focus].items ? main.minutes : Math.max(0, Math.round((study.target - study.done) / 60_000))) + estimate({ review: alsoLeft });
  // To go: the focus's positions, and the opening moves after another focus.
  const inFocus = topics[focus].items;
  const topicsLeft: Partial<Record<keyof typeof topics, number>> = { [focus]: inFocus ? inFocus.total - inFocus.done : 0 };
  if (alsoLeft) topicsLeft.openings = alsoLeft;
  const toGo = Object.values(topicsLeft).reduce((n, x) => n + x, 0);
  const others = (Object.keys(topics) as (keyof typeof topics)[]).filter((k) => k !== topic && (k !== 'positional' || positionalReady)).map((k) => topics[k]);
  // Openings to fix come first: the likeliest one still to answer on the row's board.
  const fixing = topic === 'openings' && fixLeft > 0;
  const fixPosition = (): TodayPosition | undefined => {
    const f = nextFix(fixes);
    const pick = f && gapPick(f);
    return pick && { fen: pick.fen, orientation: pick.orientation, lastMove: pick.lastMove, caption: `Openings to fix: ${fixLeft === 1 ? 'one more' : `${fixLeft}, the commonest first`}`, href: href('fix') };
  };
  const session = currentTrainSession();
  // (An endgame from your games left half played is your games' Resume.)
  const playing = drill && !drill.over && !gameDrill ? drill : undefined;
  if ((session || playing) && !studyDone) {
    // Something you started and left: carry on with it.
    // (A drill whose result you haven't said yet isn't named: the name gives it away, as on its own page.)
    const title = session ? `${session.label} (${session.name}): ${plural(session.left, 'move')} left` : playing!.unasked ? 'An endgame' : `${playing!.variant?.title ?? playing!.title}`;
    steps.push({
      id: 'study',
      title: 'Study',
      detail: `${title} in progress`,
      time: study,
      items: sItems,
      left: toGo,
      topics: topicsLeft,
      minutesLeft: studyLeft,
      action: 'Resume',
      next: session ? `Finish your ${session.label.toLowerCase()} (${plural(session.left, 'move')} left)` : playing!.unasked ? 'Finish the endgame' : `Finish the endgame (${title})`,
      href: session ? session.href : endgameHref(playing!.id),
      choices: [],
      done: false,
      resume: true,
    });
  } else if (sItems || study.target > 0 || study.done > 0) {
    const doneLine =
      [
        focus === 'endgames' && data.endgamesToday ? `${plural(data.endgamesToday, 'endgame')} played` : '',
        focus === 'positional' && data.notesToday ? `${plural(data.notesToday, 'plan')} recalled` : '',
        data.reviewedToday ? `${plural(data.reviewedToday, upkeep ? 'opening move' : 'move')} reviewed${data.missedToday ? ` · ${data.missedToday} missed` : ''}` : '',
        focus === 'openings' && learnedToday ? `${learnedToday} new learned` : '',
        fItems.done ? `${plural(fItems.done, 'opening')} fixed` : '',
      ]
        .filter(Boolean)
        .join(', ') || 'Today’s share is in';
    steps.push({
      id: 'study',
      title: 'Study',
      // (The openings to fix are named beside their board: what comes after them.)
      detail: studyDone ? doneLine : fixing ? [sItems?.done ? `${sItems.done} of ${sItems.total} done` : '', openingsPlan ? `Then ${openingsPlan}` : ''].filter(Boolean).join(' · ') : sItems?.done ? `${TOPIC_LABEL[topic]}: ${sItems.done} of ${sItems.total} done · ${studyWhat}` : `${TOPIC_LABEL[topic]}: ${studyWhat}`,
      time: study,
      items: sItems,
      left: toGo,
      topics: topicsLeft,
      minutesLeft: studyDone ? 0 : studyLeft,
      action: studyDone ? 'More' : main.label.split(' · ')[0],
      next: `${TOPIC_LABEL[topic]}: ${studyWhat}`,
      href: main.href,
      choices: studyDone
        ? [
            // (Done for today with a session or a drill still open: it's there to carry on with.)
            ...(session ? [{ label: `Finish your ${session.label.toLowerCase()}`, href: session.href }] : playing ? [{ label: 'Finish the endgame', href: endgameHref(playing.id) }] : []),
            ...[main, ...others].map(({ label, href: to }) => ({ label, href: to })),
          ]
        : [...(fixing && moves.items && moves.minutes ? [{ label: moves.label.replace('Openings · ', 'Moves · '), href: moves.href }] : []), ...others].map(({ label, href: to }) => ({ label, href: to })),
      done: studyDone,
      position: studyDone ? undefined : ((fixing ? fixPosition() : onOpenings ? openingPosition : studyPosition) ?? undefined),
    });
  }

  return steps;
}

/* ------------------------------------------------------------- the card */

/** Where each row's last position is kept for the day, so a row that's done keeps its board (dimmed). */
const BOARDS_KEY = 'tabiya:todayBoards';
type KeptBoard = Pick<TodayPosition, 'fen' | 'orientation' | 'lastMove'>;

function readBoards(): { day: number; boards: Partial<Record<TodayId, KeptBoard>> } | undefined {
  try {
    const kept = JSON.parse(localStorage.getItem(BOARDS_KEY) ?? 'null');
    return kept && kept.day === startOfToday() ? kept : undefined;
  } catch {
    return undefined;
  }
}

/** Each row's position as it's shown, for later today (on this device only: a convenience, nothing synced). */
function useKeptBoards(steps: TodayStep[] | undefined): Partial<Record<TodayId, KeptBoard>> {
  const [kept, setKept] = useState(() => readBoards()?.boards ?? {});
  const shown = (steps ?? []).filter((s) => s.position).map((s) => `${s.id}|${s.position!.fen}`).join(',');
  useEffect(() => {
    if (!steps) return;
    const boards = { ...(readBoards()?.boards ?? {}) };
    for (const s of steps) if (s.position) boards[s.id] = { fen: s.position.fen, orientation: s.position.orientation, lastMove: s.position.lastMove };
    setKept(boards);
    try {
      localStorage.setItem(BOARDS_KEY, JSON.stringify({ day: startOfToday(), boards }));
    } catch {
      /* storage unavailable: kept until the page reloads */
    }
    // `shown` stands for the positions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);
  return kept;
}

/** "28 positions · about 35 min", "2 of 3 thirds to go · about 20 min left", "Done for today · 1 h 13 min". */
function headLine(steps: TodayStep[]): string {
  const counted = steps.filter((s) => !s.idle);
  const left = counted.filter((s) => !s.done);
  const spent = steps.reduce((t, s) => t + s.time.done, 0);
  if (!left.length) return `Done for today${spent ? ` · ${fmtDuration(spent)}` : ''}`;
  const minutes = left.reduce((m, s) => m + s.minutesLeft, 0);
  const started = steps.some((s) => s.done || s.time.done > 0 || (s.items?.done ?? 0) > 0);
  if (!started) {
    const positions = counted.reduce((n, s) => n + (s.items?.total ?? 0), 0);
    return [positions ? plural(positions, 'position') : '', minutes ? aboutMinutes(minutes) : ''].filter(Boolean).join(' · ') || `${plural(counted.length, 'third')} to go`;
  }
  return `${left.length} of ${plural(steps.length, 'third')} to go${minutes ? ` · ${aboutMinutes(minutes)} left` : ''}`;
}

/** Tomorrow's work, in a line, once today's is done: what comes due to solve again and to review. */
function useTomorrow(on: boolean): string | undefined {
  const now = useNow(60_000);
  // (Tomorrow's: a turn of Study's can end tonight.)
  const focus = focusAt(useSettings(), now + 86_400_000);
  return useLiveQuery(async () => {
    if (!on) return undefined;
    const end = startOfToday() + 2 * 86_400_000;
    const [due, train] = await Promise.all([db.tacticCards.where('due').below(end).toArray(), loadTrainCounts(end - 1)]);
    const cards = due.filter(isOpen).length;
    const parts = [cards ? `${cards} to solve again` : '', train.all.due ? `${plural(Math.min(train.all.due, openingCap(focus)), 'opening move')} to review` : ''].filter(Boolean);
    return parts.length ? `Tomorrow: ${parts.join(', ')}` : 'Nothing comes due tomorrow';
    // (Today's misses come back from tomorrow, so they're in it. Opening moves: the day's share of what's due.)
  }, [on, now, focus]);
}

/** A row's board: its position, one tap to work on it; a done row's last one, dimmed and checked; else an empty board. */
function RowBoard({ s, kept }: { s: TodayStep; kept?: KeptBoard }) {
  if (s.done)
    return (
      <a className="today-board done" href={s.href} onClick={s.onClick} aria-label={`${s.title}: done`}>
        {kept ? <TodayBoard p={{ ...kept, caption: '', href: s.href }} bare /> : <EmptyBoard />}
        <span className="today-board-check" aria-hidden>
          ✓
        </span>
      </a>
    );
  if (s.position) return <TodayBoard p={s.position} />;
  return (
    <a className={`today-board blank ${s.idle ? 'idle' : ''}`} href={s.href} onClick={s.onClick} aria-label={s.title}>
      <EmptyBoard />
    </a>
  );
}

/** At the top of Home: the day's thirds, a row each with its position, and one big button for the next. `onShown`: once it's on screen. */
export function TodayCard({ onShown }: { onShown?: () => void } = {}) {
  const steps = useToday();
  useShareTodayLeft(steps);
  const kept = useKeptBoards(steps);
  const adjourned = useAdjourned(useSettings().findBetterFirst !== false);
  const shown = !!steps;
  useEffect(() => {
    if (shown) onShown?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);
  const allDone = !!steps && steps.every((s) => s.done || s.idle);
  // Keep going: the round is fitted (Today's parts open up again), then straight on to its first part.
  const [going, setGoing] = useState(false);
  const keepGoingNow = (m: number) => {
    keepGoing(m);
    setGoing(true);
  };
  useEffect(() => {
    if (!going || !steps) return;
    const first = steps.find((s) => !s.done && !s.idle);
    if (!first) return;
    setGoing(false);
    // (As a tap on it would: e.g. another block of Win back, a game opening on its Review tab.)
    first.onClick?.();
    window.location.hash = first.href.replace(/^#/, '');
  }, [going, steps]);
  const tomorrow = useTomorrow(allDone);
  if (!steps) return <div className="hero today-card" style={{ minHeight: 120 }} />;
  // Something you started and left comes first; else the first third not done yet.
  const next = steps.find((s) => s.resume) ?? steps.find((s) => !s.done && !s.idle);
  const started = steps.some((s) => s.done || s.time.done > 0 || (s.items?.done ?? 0) > 0);
  // Your daily goal (the plan's minutes for today) against today's time, in minutes.
  const goalMs = steps.reduce((t, s) => t + s.time.target, 0);
  const goalLeft = Math.round((goalMs - steps.reduce((t, s) => t + s.time.done, 0)) / 60_000);
  return (
    <div className={`hero today-card ${allDone ? 'all-done' : ''}`} onClickCapture={noteLink}>
      <div className="today-head">
        <h1 style={{ margin: 0 }}>Today</h1>
        <span className="muted small">{headLine(steps)}</span>
      </div>
      {!allDone && <TimeToday />}
      <ol className="today-rows">
        {steps.map((s) => (
          <li key={s.id} className={`today-row ${s.done ? 'done' : ''} ${s.idle ? 'idle' : ''} ${s === next ? 'current' : ''}`}>
            <RowBoard s={s} kept={kept[s.id]} />
            <div className="today-text">
              <a className="today-title" href={s.href} onClick={s.onClick}>
                {s.done ? (
                  <span className="today-check" aria-label="Done">
                    ✓
                  </span>
                ) : (
                  <span className={`today-dot ${s.id}`} aria-hidden />
                )}
                <b>{s.title}</b>
              </a>
              {(s.items || s.time.target > 0) && (
                <span className="today-tline" title={s.items ? `Positions today; time: ${ofTime(s.time.done, s.time.target)}` : 'Today’s time in this third, against its share'}>
                  <span className="today-bar" aria-hidden>
                    <span className={`plan-fill ${s.id}`} style={{ width: `${fillOf(s)}%` }} />
                  </span>
                  <span className="muted small today-time">{progressOf(s)}</span>
                </span>
              )}
              {!s.done && s.position && (
                <a className="today-caption" href={s.position.href} onClick={s.position.onClick}>
                  {s.position.caption}
                </a>
              )}
              <span className="muted small today-detail">
                {s.resume && !s.done ? <InProgress text={s.detail} /> : s.detail}
              </span>
              {s.id === 'games' && adjourned && (
                <a className="today-adjourned small" href={`${reviewHref(adjourned.move.gameId)}?ply=${adjourned.move.ply}`} onClick={toReviewTab}>
                  <Envelope still />
                  <span>
                    <b>Adjourned</b>
                    <span className="muted">
                      {adjourned.count > 1 ? `${adjourned.count} moves are still sealed. Open the one vs ${adjourned.vs} ›` : `Your move vs ${adjourned.vs} is still sealed. Open it ›`}
                    </span>
                  </span>
                </a>
              )}
              {s.choices.length > 0 && (
                <span className="today-choices small">
                  <span className="faint">or</span>
                  {s.choices.map((c) => (
                    <a key={c.label} href={c.href} onClick={c.onClick}>
                      {c.label}
                    </a>
                  ))}
                </span>
              )}
            </div>
          </li>
        ))}
      </ol>
      {next ? (
        <div className="today-go-box">
          <a className="btn primary today-go" href={next.href} onClick={next.onClick}>
            {next.resume ? `Resume: ${next.title}` : started ? `Continue: ${next.title}` : 'Start today’s session'} →
          </a>
          <span className="muted small today-go-or">or tap a part to do just that one</span>
        </div>
      ) : (
        <div className="today-done">
          <b>✓ Done for today</b>
          {/* Short of your daily goal: another round, fitted to what's left of it (the app picks what's in it). */}
          {goalLeft >= 5 ? (
            <>
              <span className="muted small">About {goalLeft} min to your daily goal of {fmtDuration(goalMs)}.</span>
              <button className="btn primary today-go" onClick={() => keepGoingNow(goalLeft)}>
                Keep going: {goalLeft} min →
              </button>
            </>
          ) : (
            <button className="linklike small" onClick={() => keepGoingNow(15)} title="Another round of the three parts, about 15 minutes, from what's still due">
              More today? About 15 min
            </button>
          )}
          {tomorrow && <span className="muted small">{tomorrow}</span>}
          <span className="muted small">A day off doesn’t reset anything.</span>
        </div>
      )}
    </div>
  );
}

/** How full a part's bar is: its positions done, or its time against its share. */
function fillOf(s: TodayStep): number {
  if (s.items) return s.items.total ? Math.min(100, (100 * s.items.done) / s.items.total) : 0;
  return s.time.target ? Math.min(100, (100 * s.time.done) / s.time.target) : 0;
}

/** "Block in progress: 3 left" with its first words picked out (the amber of something left half done). */
function InProgress({ text }: { text: string }) {
  const i = text.indexOf(' in progress');
  if (i < 0) return <>{text}</>;
  const cut = i + ' in progress'.length + (text[i + ' in progress'.length] === ':' ? 1 : 0);
  return (
    <>
      <span className="warn-text">{text.slice(0, cut)}</span>
      {text.slice(cut)}
    </>
  );
}

/**
 * The next thing on today's list after `after`: that part again while it isn't done (a run can end before its
 * puzzles are in), else the parts after it, going round to the start. undefined while it's being counted, null
 * when everything is done.
 */
function nextAfter(steps: TodayStep[], after: TodayId): TodayStep | null {
  const i = steps.findIndex((s) => s.id === after);
  const rest = i < 0 ? steps : [steps[i], ...steps.slice(i + 1), ...steps.slice(0, i)];
  return rest.find((s) => !s.done && !s.idle) ?? null;
}

/**
 * The end of a part's way on: the next thing on today's list (that part again while it isn't done: "Finish
 * tactics"), or Home once the day is done; and whether the part just worked on is done. The main button of every
 * exercise's end (TodayContinue, or a board's main button), so each one hands on the same way.
 */
export interface TodayOn {
  label: string;
  href: string;
  onClick: () => void;
  /** The part just worked on is done for today (or has nothing to do): its end hands on to the next part. */
  partDone: boolean;
  next: TodayStep | null;
}

export function useTodayOn(after: TodayId): TodayOn | undefined {
  const steps = useToday({ boards: false });
  if (!steps) return undefined;
  const part = steps.find((s) => s.id === after);
  const next = nextAfter(steps, after);
  const to = next ? next.href : href('');
  return {
    label: !next ? 'Home' : next === part ? `Finish ${next.title.toLowerCase()}` : `Continue: ${next.title}`,
    href: to,
    onClick: () => {
      // (Followed out of today's list: the page it opens knows, as from Home.)
      if (next) noteFromToday(to);
      next?.onClick?.();
    },
    partDone: !part || part.done || !!part.idle,
    next,
  };
}

/** Follow a TodayOn from a button (a board's main button, where a link can't be). */
export function goOn(on: TodayOn) {
  on.onClick();
  window.location.hash = on.href;
}

/**
 * The main button at the end of every exercise: Continue to the next part of today's session (or Home, the day
 * done), at the foot of the feedback sheet. Its room is kept while the day is counted, so nothing moves.
 */
export function TodayContinue({ after, className = 'btn primary' }: { after: TodayId; className?: string }) {
  const on = useTodayOn(after);
  if (!on)
    return (
      <a className={className} style={{ visibility: 'hidden' }} aria-hidden>
        Continue →
      </a>
    );
  return (
    <a className={className} href={on.href} onClick={on.onClick}>
      {on.label}
      {on.next ? ' →' : ''}
    </a>
  );
}

/**
 * At the end of an endgame drill that goes on with today: the part just worked on ("✓ Study done for today", or how
 * far along it is) and what's next, over the page's own Continue; or the day's end (DayDone).
 */
export function TodayNext({ after, className = '' }: { after: TodayId; className?: string }) {
  const steps = useToday({ boards: false });
  if (!steps) return null;
  const part = steps.find((s) => s.id === after);
  const next = nextAfter(steps, after);
  if (!next) return <DayDone steps={steps} className={className} />;
  return (
    <div className={`panel part-done ${className}`}>
      {part && <PartHead part={part} />}
      <div className="part-next">
        <span className={`today-dot ${next.id}`} aria-hidden />
        <span className="part-next-text">
          <b>
            {next === part ? `Finish ${next.title.toLowerCase()}` : `Next: ${next.title}`}
            {next.minutesLeft > 0 && <span className="muted small part-next-time"> · {aboutMinutes(next.minutesLeft)}</span>}
          </b>
          <span className="muted small">{next.next}</span>
        </span>
      </div>
    </div>
  );
}

/** The part just worked on: done (and what was done), or how far along it is today. */
function PartHead({ part }: { part: TodayStep }) {
  if (part.idle) return null;
  return part.done ? (
    <div className="part-head">
      <span className="today-check" aria-hidden>
        ✓
      </span>
      <span>
        <b>{part.title} done for today</b>
        <span className="muted small"> · {part.detail}</span>
      </span>
    </div>
  ) : (
    <div className="part-head">
      <span className={`today-dot ${part.id}`} aria-hidden />
      <span>
        <b>{part.title}</b>
        <span className="muted small"> · {progressOf(part)} today</span>
      </span>
    </div>
  );
}

/**
 * The day's end, at the end of its last part: what each part came to, the week so far (a day off resets
 * nothing: no streak to lose), and what tomorrow holds (the page's own button goes Home).
 */
export function DayDone({ steps, className = '' }: { steps: TodayStep[]; className?: string }) {
  const tomorrow = useTomorrow(true);
  const spent = steps.reduce((t, s) => t + s.time.done, 0);
  const positions = steps.reduce((n, s) => n + (s.items?.done ?? 0), 0);
  return (
    <div className={`panel col day-done ${className}`}>
      <div className="day-done-head">
        <b className="day-done-title">Done for today</b>
        <span className="muted small">{[spent ? fmtDuration(spent) : '', positions ? plural(positions, 'position') : ''].filter(Boolean).join(' · ')}</span>
      </div>
      <ul className="day-done-parts">
        {steps
          .filter((s) => !s.idle)
          .map((s) => (
            <li key={s.id}>
              <span className={`today-dot ${s.id}`} aria-hidden />
              <span>{s.title}</span>
              <span className="muted small">{s.detail}</span>
            </li>
          ))}
      </ul>
      <WeekDots />
      {tomorrow && <span className="muted small">{tomorrow}</span>}
    </div>
  );
}

/* ------------------------------------------------------------- the week */

const DAY_LETTER = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** This week's training (Monday on): the days you trained, and the time by third against the 1/3 split. */
function useWeek() {
  const settings = useSettings();
  const now = useNow(60_000);
  const from = weekStart(now);
  return useLiveQuery(async () => {
    const [activity, games] = await Promise.all([db.activity.where('start').aboveOrEqual(from).toArray(), db.games.where('playedAt').aboveOrEqual(from).toArray()]);
    const trained = new Set(activity.filter((a) => a.ms > 0).map((a) => new Date(a.start).setHours(0, 0, 0, 0)));
    const totals = planTotals(activity, games, from, from + 8 * 86_400_000, settings.trainingSpeeds);
    return { days: weekDays(trained, from, startOfToday()), by: totals.by, total: totals.total, target: settings.weeklyMinutes * 60_000 };
  }, [from, settings.trainingSpeeds.join(), settings.weeklyMinutes]);
}

/** The week's days as squares: trained, not, today, to come; and "A day off doesn't reset anything". */
export function WeekDots({ note = true }: { note?: boolean }) {
  const week = useWeek();
  if (!week) return null;
  const n = week.days.filter((d) => d.trained).length;
  return (
    <div className="week-dots-box">
      <div className="row week-head">
        <b>This week</b>
        <span className="spacer" />
        <span className="muted small">
          {n} of 7 days
        </span>
      </div>
      <div className="week-dots" aria-label={`${n} of 7 days trained this week`}>
        {week.days.map((d, i) => (
          <span key={d.day} className={`week-dot ${d.trained ? 'on' : ''} ${d.today ? 'today' : ''} ${d.future ? 'future' : ''}`}>
            {DAY_LETTER[i]}
          </span>
        ))}
      </div>
      {note && <span className="muted small">A day off doesn’t reset anything.</span>}
    </div>
  );
}

/**
 * Under Today on Home: this week, the days you trained and the 1/3 split of your time (tactics, your games,
 * study) as one bar, with the Plan tab for the detail. The time-based plan lives here and on Plan.
 */
export function WeekPanel() {
  const week = useWeek();
  if (!week) return null;
  const share = (t: Third) => (week.total ? Math.round((100 * week.by[t]) / week.total) : 0);
  return (
    <div className="panel col week-panel">
      <WeekDots note={false} />
      <div className="week-split" aria-hidden>
        {THIRDS.map((t) => (
          <span key={t} className={`plan-fill ${t}`} style={{ flexGrow: week.total ? week.by[t] : 1 }} />
        ))}
      </div>
      <div className="row week-split-legend small">
        {THIRDS.map((t) => (
          <span key={t} className="muted">
            {THIRD_LABEL[t].replace('Your games', 'Games')} {share(t)}%
          </span>
        ))}
        <span className="spacer" />
        <a href={href('plan')}>
          {fmtDuration(week.total)} of {fmtDuration(week.target)} · Plan ›
        </a>
      </div>
    </div>
  );
}

/**
 * Time today: the minutes you have for today's session, or the whole list. A pick fits every part to it
 * (useToday), for today only.
 */
function TimeToday() {
  const minutes = useTodayMinutes();
  return (
    <div className="row today-time-pick">
      <span className="muted small">Time today</span>
      <div className="segmented" role="group" aria-label="Time today">
        {TIME_CHOICES.map((m) => (
          <button key={m} className={minutes === m ? 'active' : ''} aria-pressed={minutes === m} onClick={() => setTodayMinutes(m)}>
            {m}
          </button>
        ))}
        <button className={!minutes ? 'active' : ''} aria-pressed={!minutes} onClick={() => setTodayMinutes(undefined)} title="Today's whole list">
          All
        </button>
      </div>
      <span className="muted small" title="A third each, the most overdue first; the rest stays due">
        min
      </span>
    </div>
  );
}
