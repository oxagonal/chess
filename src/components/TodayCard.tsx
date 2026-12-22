/**
 * Today: the day's training as the three thirds of the 1/3 rule (tactics · your games · study), each sized
 * by time, so the list weighs them as the plan does. Tactics and study are done once their share of today's
 * planned time is in (your week plan's slots for today, else a third each of a seventh of your weekly hours);
 * your games are done once today's picked games are reviewed (playing fills that third's time on its own).
 * Each third has a main button and, where there's more than one way to spend it, the others to pick from.
 * One button at the top goes to the next third not done, and the end of each step offers the next
 * (TodayNext).
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useSettings } from '../db/settings';
import { loadTrainCounts } from '../db/training';
import { startOfToday, useLearnedToday, useNow } from '../hooks';
import { dayTargets, fmtDuration, gameDurationMs, weekday, TOPIC_LABEL } from '../lib/plan';
import type { Third } from '../lib/types';
import { href } from '../router';
import { gameVs, reviewHref, toReviewTab, useGamesToReview } from './NextGameToReview';
import { currentTrainSession } from '../services/trainSession';
import { RUN_STRIKES, runCombo } from '../lib/puzzle';
import type { TodayPosition } from '../lib/todayPosition';
import {
  blockHref,
  blockInProgress,
  endgameDue,
  endgameHref,
  gameBlockSize,
  getBlock,
  getDrill,
  MODE_LABEL,
  nextEndgameHref,
  puzzleBlockHref,
  startPuzzlesHref,
  useCurrentExercise,
} from '../services/exercises';
import { inSessionBlock, sessionHref, sessionStep, useWinbackSession } from '../services/winbackSession';
import { useStudyPosition } from './StudyPosition';
import { cachedQueue, pickGameMistake, pickSolveAgain, puzzlePosition, TodayBoard, useCachedPuzzle, useSessionGame } from './TodayPositions';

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
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** "12 of 40 min", "1 h 5 min of 40 min". */
const ofTime = (done: number, target: number) => `${fmtDuration(done)} of ${fmtDuration(target)}`;

/** The day's steps, in order (undefined while loading). */
export function useToday(): TodayStep[] | undefined {
  const settings = useSettings();
  const now = useNow(60_000);
  const toTrain = useLiveQuery(() => loadTrainCounts(now), [now]);
  const learnedToday = useLearnedToday();
  // Games to review: the Games tab's period, at the speeds you train at (the same as "Done reviewing" offers next).
  const toReview = useGamesToReview();
  // A puzzle block or an endgame drill you left for another page (this keeps the list up to date with them).
  useCurrentExercise();
  const going = blockInProgress();
  // (Win back, the beta: its daily session. A block of the session's under way is your games' Continue, not tactics' Resume.)
  const winback = useWinbackSession();
  const sessionPick = useSessionGame(winback);
  const sessionBlock = settings.winBackBeta && inSessionBlock(going, winback) ? going : undefined;
  const block = sessionBlock ? undefined : going;
  const drill = getDrill();
  // The next puzzle from Lichess the Tactics page would serve, if it's already here (not fetched for Home).
  const cached = useCachedPuzzle(cachedQueue(getBlock(), { angle: settings.puzzleAngle, level: settings.puzzleDifficulty ?? 'normal', run: settings.puzzleRun !== false }));
  const studyPosition = useStudyPosition();
  const speeds = settings.trainingSpeeds;
  const data = useLiveQuery(async () => {
    const today = startOfToday();
    const [cards, activity, played, endgames, reviewedToday] = await Promise.all([
      db.tacticCards.where('due').belowOrEqual(now).filter((c) => !c.retired).toArray(),
      db.activity.where('start').aboveOrEqual(today).toArray(),
      db.games.where('playedAt').aboveOrEqual(today).toArray(),
      db.endgames.toArray(),
      db.games.filter((g) => (g.reviewedAt ?? 0) >= today).count(),
    ]);
    const time: Record<Third, number> = { tactics: 0, games: 0, study: 0 };
    for (const a of activity) time[a.third] += a.ms;
    // Games you played count toward your games' third (as on the Plan tab).
    let playing = 0;
    for (const g of played) if (g.source !== 'otb' && speeds.includes(g.timeClass)) playing += gameDurationMs(g);
    time.games += playing;
    const endgamesDue = endgames.filter((p) => endgameDue(p, now)).length;
    return {
      time,
      playing,
      toSolve: cards.filter((c) => c.source !== 'game').length,
      mistakes: cards.filter((c) => c.source === 'game').length,
      // The ones Home shows: the first of each that's due, as the solvers would serve them.
      mistake: pickGameMistake(cards, now),
      solveAgain: pickSolveAgain(cards, now),
      endgamesDue,
      reviewedToday,
    };
  }, [now, speeds.join()]);

  if (!settings.loaded || !toTrain || !data || !toReview || learnedToday === undefined || sessionPick === undefined) return undefined;
  const targets = dayTargets(settings.planSlots, settings.weeklyMinutes, weekday(now)).by;
  const steps: TodayStep[] = [];
  const t = String(now);

  // 1. Tactics: puzzles until today's share of time is in.
  const tactics = { done: data.time.tactics, target: targets.tactics };
  const tacticsDone = tactics.done >= tactics.target;
  const solveAgain: TodayChoice[] = data.toSolve ? [{ label: `Solve again · ${data.toSolve}`, href: puzzleBlockHref('missed') }] : [];
  // Its puzzle, one tap from solving it: the one on the board of the block you left (a block of your game
  // mistakes shows on your games' row; between two puzzles, none), else a puzzle you missed that's due
  // again, in a block of those (a run mixes nothing in), else Lichess's next one for a block, if it's here.
  const tacticsPuzzle = (): TodayPosition | undefined => {
    if (block) return block.current && block.mode !== 'games' ? puzzlePosition(block.current.puzzle, block.current.card, blockHref(block), now) : undefined;
    if (data.solveAgain) return puzzlePosition(data.solveAgain.puzzle, data.solveAgain, href('puzzles', { go: 'missed', start: '1' }), now);
    return cached ? puzzlePosition(cached, undefined, href('puzzles', { go: 'all', start: '1', as: 'block' }), now) : undefined;
  };
  if (block) {
    // A block or run you started and left: carry on with it.
    const left = block.run ? runCombo(block.attempts, block.strikes ?? RUN_STRIKES).left : block.size - block.attempts.length;
    const leftText = block.run ? `${plural(block.attempts.length, 'puzzle')} in, ${left} ${left === 1 ? 'miss' : 'misses'} left` : `${plural(left, 'puzzle')} left`;
    steps.push({
      id: 'tactics',
      title: 'Tactics',
      detail: `${MODE_LABEL[block.mode]} in progress: ${leftText}`,
      time: tactics,
      action: 'Resume',
      next: block.run ? `Carry on with your run (${leftText})` : `Finish your block (${leftText})`,
      href: blockHref(block),
      choices: [],
      done: false,
      resume: true,
      position: tacticsPuzzle(),
    });
  } else if (tactics.target > 0 || tactics.done > 0) {
    // (With the session's block under way, puzzles start a block of today's mix rather than carry that one on.)
    const start = sessionBlock ? href('puzzles', { go: 'all', start: '1' }) : startPuzzlesHref();
    steps.push({
      id: 'tactics',
      title: 'Tactics',
      detail: tacticsDone ? 'Today’s share is in' : `Puzzles: ${fmtDuration(tactics.target - tactics.done)} to go`,
      time: tactics,
      action: tacticsDone ? 'More' : 'Puzzles',
      next: `Puzzles (${fmtDuration(Math.max(0, tactics.target - tactics.done))} of tactics to go)`,
      href: start,
      choices: tacticsDone ? [] : solveAgain,
      done: tacticsDone,
      position: tacticsDone ? undefined : tacticsPuzzle(),
    });
  }

  // 2. Your games: playing fills this third's time by itself, so it's done once today's picked games are
  // reviewed (Settings: how many a day) or none are left. The rest count as looked at.
  const g = toReview[0];
  const perDay = Math.max(1, settings.gameReviewsPerDay);
  const reviewsDone = data.reviewedToday >= perDay;
  const gamesTime = { done: data.time.games, target: targets.games };
  const mistakes: TodayChoice[] = [
    ...(data.mistakes ? [{ label: `Your mistakes · ${data.mistakes}`, href: puzzleBlockHref('games') }] : []),
    // (Win back, the beta: your game work in one place.)
    ...(settings.winBackBeta ? [{ label: 'Win back your points', href: href('winback') }] : []),
  ];
  const played = data.playing ? `played ${fmtDuration(data.playing)}` : '';
  // Its position: a game mistake to solve, the one on the board of a block of them you left, else the
  // first that's due (as the solver serves them).
  const onBoard = settings.winBackBeta ? sessionBlock?.current?.card : going?.mode === 'games' && !going.scope ? going.current?.card : undefined;
  const mistake = (onBoard?.source === 'game' ? onBoard : undefined) ?? data.mistake;
  const mistakeAt = (at: string) => (mistake ? puzzlePosition(mistake.puzzle, mistake, at, now) : undefined);
  if (settings.winBackBeta) {
    // Win back's daily session: a short block of the mistakes that are due, then a game to review. Done
    // once today's has ended, or with nothing due and nothing picked.
    const due = data.mistakes;
    const step = winback && sessionStep(winback, { due, block: getBlock(), reviewed: () => !sessionPick || !!sessionPick.reviewedAt });
    const ended = step === 'end';
    const k = Math.min(due, gameBlockSize(settings.puzzleBlock));
    const plan = [k ? `${k} to solve again` : '', g ? `review ${gameVs(g)}` : ''].filter(Boolean).join(', then ');
    const nothing = !winback && !plan;
    const done = ended || nothing;
    steps.push({
      id: 'games',
      title: 'Your games',
      detail: [
        winback ? (ended ? 'Today’s session done' : 'Today’s session: in progress') : nothing ? 'Nothing due to solve again or picked to review' : `Today’s session: ${plan}`,
        played,
      ]
        .filter(Boolean)
        .join(' · '),
      time: gamesTime,
      action: !winback ? (nothing ? 'Win back' : 'Start') : ended ? 'Another' : 'Continue',
      next: winback ? 'Carry on with today’s session' : `Today’s session (${plan})`,
      href: nothing ? href('winback') : sessionHref(),
      choices: mistakes,
      done,
      resume: !!sessionBlock,
      position: done ? undefined : mistakeAt(sessionHref()),
    });
  } else
    steps.push({
      id: 'games',
      title: 'Your games',
      detail: [!g ? 'Nothing picked to review' : reviewsDone ? `${data.reviewedToday} reviewed today` : `Review ${gameVs(g)} · ${data.reviewedToday} of ${perDay}`, played]
        .filter(Boolean)
        .join(' · '),
      time: gamesTime,
      action: !g ? 'Games' : reviewsDone ? 'Another' : 'Review',
      next: g ? `Review your game ${gameVs(g)}` : 'Your games',
      href: g ? reviewHref(g.id) : href('games'),
      onClick: g ? toReviewTab : undefined,
      choices: mistakes,
      done: !g || reviewsDone,
      position: !g || reviewsDone ? undefined : mistakeAt(href('mistakes', { start: '1' })),
    });

  // 3. Study: your study focus first, the other topics to pick from; done once today's share is in.
  const study = { done: data.time.study, target: targets.study };
  const studyDone = study.done >= study.target;
  const { due, fresh } = toTrain.all;
  // New moves only once the reviews are done (a backlog grows otherwise).
  const newLeft = Math.min(fresh, Math.max(0, settings.newPerDay - learnedToday));
  const openings: TodayChoice & { what: string } = due
    ? { label: `Openings · ${due} due`, what: `${plural(due, 'opening move')} to review`, href: href('train', { rep: 'all', mode: 'review', t }) }
    : newLeft
      ? { label: `Openings · ${newLeft} new`, what: `${plural(newLeft, 'new move')} to learn`, href: href('train', { rep: 'all', mode: 'learn', t }) }
      : { label: 'Openings', what: 'your repertoire', href: href('repertoire') };
  const endgames: TodayChoice & { what: string } = data.endgamesDue
    ? { label: `Endgames · ${data.endgamesDue} due`, what: `${plural(data.endgamesDue, 'endgame')} due`, href: nextEndgameHref() }
    : { label: 'Endgames', what: 'the endgames', href: href('endgames') };
  const positional: TodayChoice & { what: string } = { label: 'Positional', what: 'your structures', href: href('positional') };
  const topics = { openings, endgames, positional };
  const focus = settings.studyFocus in topics ? (settings.studyFocus as keyof typeof topics) : 'openings';
  const main = topics[focus];
  const others = (Object.keys(topics) as (keyof typeof topics)[]).filter((k) => k !== focus).map((k) => topics[k]);
  const session = currentTrainSession();
  const playing = drill && !drill.over ? drill : undefined;
  if (session || playing) {
    // Something you started and left: carry on with it.
    const title = session ? `${session.label} (${session.name}): ${plural(session.left, 'move')} left` : `${playing!.variant?.title ?? playing!.title}`;
    steps.push({
      id: 'study',
      title: 'Study',
      detail: `${title} in progress`,
      time: study,
      action: 'Resume',
      next: session ? `Finish your ${session.label.toLowerCase()} (${plural(session.left, 'move')} left)` : `Finish the endgame (${title})`,
      href: session ? session.href : endgameHref(playing!.id),
      choices: [],
      done: false,
      resume: true,
    });
  } else if (study.target > 0 || study.done > 0)
    steps.push({
      id: 'study',
      title: 'Study',
      detail: studyDone
        ? 'Today’s share is in'
        : `${TOPIC_LABEL[focus]}: ${main.what} · ${fmtDuration(study.target - study.done)} to go`,
      time: study,
      action: studyDone ? 'More' : main.label.split(' · ')[0],
      next: `${TOPIC_LABEL[focus]}: ${main.what}`,
      href: main.href,
      choices: studyDone ? [] : others,
      done: studyDone,
      position: studyDone ? undefined : (studyPosition ?? undefined),
    });

  return steps;
}

/** At the top of Home: the day's thirds and one button for the next. */
export function TodayCard() {
  const steps = useToday();
  if (!steps) return <div className="hero today-card" style={{ minHeight: 120 }} />;
  // Something you started and left comes first; else the first third not done yet.
  const next = steps.find((s) => s.resume) ?? steps.find((s) => !s.done);
  const started = steps.some((s) => s.done || s.time.done > 0);
  const left = steps.filter((s) => !s.done).length;
  const planned = steps.reduce((t, s) => t + s.time.target, 0);
  return (
    <div className="hero today-card">
      <div className="row today-head">
        <div className="col" style={{ gap: 2 }}>
          <h1 style={{ margin: 0 }}>Today</h1>
          <span className="muted small">
            {left ? `${left} of ${plural(steps.length, 'third')} to go` : 'Everything on today’s list is done'}
            {planned ? ` · ${fmtDuration(planned)} planned` : ''}
          </span>
        </div>
        <span className="spacer" />
        {next ? (
          <a className="btn primary today-start" href={next.href} onClick={next.onClick}>
            {next.resume ? 'Resume' : started ? 'Next' : 'Start'}: {next.title} →
          </a>
        ) : (
          <span className="good-text today-start">✓ All done</span>
        )}
      </div>
      <ol className="today-steps">
        {steps.map((s, i) => (
          <li key={s.id} className={`today-step ${s.done ? 'done' : ''} ${s === next ? 'current' : ''}`}>
            <span className="today-mark" aria-label={s.done ? 'Done' : undefined}>
              {s.done ? '✓' : i + 1}
            </span>
            <div className="today-text">
              <a className="today-title" href={s.href} onClick={s.onClick}>
                <b>{s.title}</b>
                {s.time.target > 0 && <span className="muted small today-time">{ofTime(s.time.done, s.time.target)}</span>}
              </a>
              {s.time.target > 0 && (
                <span className="today-bar" aria-hidden>
                  <span className={`plan-fill ${s.id}`} style={{ width: `${Math.min(100, (100 * s.time.done) / s.time.target)}%` }} />
                </span>
              )}
              <span className="muted small">{s.detail}</span>
              {!s.done && s.position && (
                <a className="today-caption small" href={s.position.href} onClick={s.position.onClick}>
                  {s.position.caption}
                </a>
              )}
              {s.choices.length > 0 && (
                <span className="today-choices small">
                  <span className="muted">or</span>
                  {s.choices.map((c) => (
                    <a key={c.label} href={c.href} onClick={c.onClick}>
                      {c.label}
                    </a>
                  ))}
                </span>
              )}
            </div>
            <div className="today-side">
              {!s.done && s.position && <TodayBoard p={s.position} />}
              {s !== next && (
                <a className="btn small ghost" href={s.href} onClick={s.onClick}>
                  {s.action}
                </a>
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * The first thing on today's list that isn't done, after `after` (going round to the start): undefined
 * while it's being counted, null when everything is done.
 */
export function useTodayNext(after: TodayId): TodayStep | null | undefined {
  const steps = useToday();
  if (!steps) return undefined;
  const i = steps.findIndex((s) => s.id === after);
  // The others first, then the same third again if it isn't done yet (a block can end before its time is in).
  const rest = i < 0 ? steps : [...steps.slice(i + 1), ...steps.slice(0, i), steps[i]];
  return rest.find((s) => !s.done) ?? null;
}

/**
 * At the end of a step (a puzzle block, a training session, a game review, an endgame): the next
 * thing on today's list, in one tap, or that the list is done.
 */
export function TodayNext({ after, className = '' }: { after: TodayId; className?: string }) {
  const next = useTodayNext(after);
  if (next === undefined) return null;
  if (!next)
    return (
      <div className={`today-next done small ${className}`}>
        ✓ That’s everything on today’s list. <a href={href('')}>Home</a>
      </div>
    );
  return (
    <a className={`btn today-next ${className}`} href={next.href} onClick={next.onClick}>
      <span className="muted small">Next today</span> {next.next} →
    </a>
  );
}
