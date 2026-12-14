/**
 * Today: the day's training as one list with one button, puzzles first (tactics are where most
 * points are won and lost), then reviewing your games (the latest you haven't reviewed, until none
 * are left), then the opening moves that are due, then an endgame if one is due. Each step says how
 * big it is, checks itself off once it's done, and the end of each one offers the next (TodayNext), so
 * a day's work is a single path rather than a hunt through the tabs.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useSettings } from '../db/settings';
import { loadTrainCounts } from '../db/training';
import { startOfToday, useLearnedToday, useNow } from '../hooks';
import { fmtDuration, weekStart } from '../lib/plan';
import { href } from '../router';
import { gameVs, reviewHref, toReviewTab, useGamesToReview } from './NextGameToReview';
import { currentTrainSession } from '../services/trainSession';
import { blockInProgress, endgameDue, endgameHref, getDrill, MODE_LABEL, nextEndgameHref, puzzleBlockHref, startPuzzlesHref, useCurrentExercise } from '../services/exercises';

export type TodayId = 'puzzles' | 'openings' | 'game' | 'endgame';

export interface TodayStep {
  id: TodayId;
  title: string;
  /** How big it is, or what's been done. */
  detail: string;
  /** The button on its row ("Start", "Review"…). */
  action: string;
  /** What "Next: …" says at the end of the step before. */
  next: string;
  href: string;
  /** Before following the link (e.g. a game opens on its Review tab on a phone). */
  onClick?: () => void;
  done: boolean;
  /** Something you started and left: its button says Resume. */
  resume?: boolean;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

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
  const block = blockInProgress();
  const drill = getDrill();
  const data = useLiveQuery(async () => {
    const today = startOfToday();
    const week = weekStart(now);
    const [toSolve, puzzlesToday, activity, endgames, reviewedToday] = await Promise.all([
      db.tacticCards.where('due').belowOrEqual(now).filter((c) => !c.retired).count(),
      db.puzzleLog.where('startedAt').aboveOrEqual(today).count(),
      db.activity.where('start').aboveOrEqual(week).toArray(),
      db.endgames.toArray(),
      db.games.filter((g) => (g.reviewedAt ?? 0) >= today).count(),
    ]);
    const tactics = activity.filter((a) => a.third === 'tactics').reduce((t, a) => t + a.ms, 0);
    const endgamesDue = endgames.filter((p) => endgameDue(p, now)).length;
    const endgameToday = endgames.some((p) => (p.lastAt ?? 0) >= today);
    return { toSolve, puzzlesToday, tactics, endgamesDue, endgameToday, reviewedToday };
  }, [now]);

  if (!settings.loaded || !toTrain || !data || !toReview || learnedToday === undefined) return undefined;
  const steps: TodayStep[] = [];

  // 1. Puzzles: a block a day; done once you've done a block's worth today.
  const size = settings.puzzleBlock;
  const slots = settings.planSlots.filter((x) => x.third === 'tactics');
  const tacticsTarget = (slots.length ? slots.reduce((t, x) => t + x.minutes, 0) : settings.weeklyMinutes / 3) * 60_000;
  const tacticsWeek = tacticsTarget ? `tactics ${fmtDuration(data.tactics)} of ${fmtDuration(tacticsTarget)} this week` : '';
  const puzzlesDone = data.puzzlesToday >= size;
  if (block) {
    // A block you started and left: carry on with it.
    const left = block.size - block.attempts.length;
    steps.push({
      id: 'puzzles',
      title: 'Puzzles',
      detail: [`${MODE_LABEL[block.mode]} in progress: ${plural(left, 'puzzle')} left`, tacticsWeek].filter(Boolean).join(' · '),
      action: 'Resume',
      next: `Finish your block (${plural(left, 'puzzle')} left)`,
      href: puzzleBlockHref(block.mode),
      done: false,
      resume: true,
    });
  } else
    steps.push({
      id: 'puzzles',
      title: 'Puzzles',
      detail: [
        puzzlesDone ? `${data.puzzlesToday} done today` : `A block of ${size}`,
        !puzzlesDone && data.toSolve ? `${data.toSolve} to solve again` : '',
        tacticsWeek,
      ]
        .filter(Boolean)
        .join(' · '),
      action: puzzlesDone ? 'Another block' : 'Start',
      next: `A block of ${size} puzzles`,
      href: startPuzzlesHref(),
      done: puzzlesDone,
    });

  // 2. Game review, before openings: of the games picked from your recent sessions as worth reviewing,
  // the latest you haven't reviewed, until you've done today's number of reviews (Settings) or none
  // are left. (Not every game: the rest count as looked at.)
  const g = toReview[0];
  const perDay = Math.max(1, settings.gameReviewsPerDay);
  const reviewsDone = data.reviewedToday >= perDay;
  steps.push({
    id: 'game',
    title: 'Game review',
    detail: !g
      ? 'Nothing picked to review'
      : reviewsDone
        ? [`${data.reviewedToday} done today`, `${toReview.length} to review`].join(' · ')
        : [`Picked: ${gameVs(g)}`, `${data.reviewedToday} of ${perDay} today`, toReview.length > 1 ? `${toReview.length} picked` : '']
            .filter(Boolean)
            .join(' · '),
    action: !g ? 'Games' : reviewsDone ? 'Another game' : 'Review',
    next: g ? `Review your game ${gameVs(g)}` : 'Your games',
    href: g ? reviewHref(g.id) : href('games'),
    onClick: g ? toReviewTab : undefined,
    done: !g || reviewsDone,
  });

  // 3. Openings: what's due first; new moves only once the reviews are done (a backlog grows otherwise).
  const { due, fresh } = toTrain.all;
  const newLeft = Math.min(fresh, Math.max(0, settings.newPerDay - learnedToday));
  const t = String(now);
  // A session you left for another page: carry on with it.
  const session = currentTrainSession();
  steps.push(
    session
      ? {
          id: 'openings',
          title: 'Openings',
          detail: `${session.label} in progress (${session.name}): ${plural(session.left, 'move')} left`,
          action: 'Resume',
          next: `Finish your ${session.label.toLowerCase()} (${plural(session.left, 'move')} left)`,
          href: session.href,
          done: false,
          resume: true,
        }
      : due
      ? {
          id: 'openings',
          title: 'Openings',
          detail: `${plural(due, 'move')} to review`,
          action: 'Review',
          next: `Review ${plural(due, 'opening move')}`,
          href: href('train', { rep: 'all', mode: 'review', t }),
          done: false,
        }
      : newLeft
        ? {
            id: 'openings',
            title: 'Openings',
            detail: `Nothing due · ${plural(newLeft, 'new move')} to learn`,
            action: 'Learn',
            next: `Learn ${plural(newLeft, 'new move')}`,
            href: href('train', { rep: 'all', mode: 'learn', t }),
            done: false,
          }
        : {
            id: 'openings',
            title: 'Openings',
            detail: fresh ? 'All caught up, and today’s new moves are learned' : 'All caught up',
            action: 'Repertoire',
            next: 'Your repertoire',
            href: href('repertoire'),
            done: true,
          },
  );

  // 4. An endgame, when one's due (or you've played one today, or left one half-played).
  const playing = drill && !drill.over ? drill : undefined;
  if (playing)
    steps.push({
      id: 'endgame',
      title: 'Endgame',
      detail: `${playing.variant?.title ?? playing.title} in progress`,
      action: 'Resume',
      next: `Finish the endgame (${playing.variant?.title ?? playing.title})`,
      href: endgameHref(playing.id),
      done: false,
      resume: true,
    });
  else if (data.endgamesDue || data.endgameToday)
    steps.push({
      id: 'endgame',
      title: 'Endgame',
      detail: data.endgamesDue ? `${plural(data.endgamesDue, 'drill')} due` : 'Done for today',
      action: 'Play',
      next: `Play ${data.endgamesDue === 1 ? 'the endgame' : 'an endgame'} that’s due`,
      href: nextEndgameHref(),
      done: !data.endgamesDue,
    });

  return steps;
}

/** At the top of Home: the day's steps and one button for the next. */
export function TodayCard() {
  const steps = useToday();
  if (!steps) return <div className="hero today-card" style={{ minHeight: 120 }} />;
  // Something you started and left comes first (in the list's order, puzzles first); else the first
  // step not done yet.
  const next = steps.find((s) => s.resume) ?? steps.find((s) => !s.done);
  const started = steps.some((s) => s.done);
  const left = steps.filter((s) => !s.done).length;
  return (
    <div className="hero today-card">
      <div className="row today-head">
        <div className="col" style={{ gap: 2 }}>
          <h1 style={{ margin: 0 }}>Today</h1>
          <span className="muted small">{left ? `${plural(left, 'thing')} to do, in this order` : 'Everything on today’s list is done'}</span>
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
            <a className="today-text" href={s.href} onClick={s.onClick}>
              <b>{s.title}</b>
              <span className="muted small">{s.detail}</span>
            </a>
            {s !== next && (
              <a className="btn small ghost" href={s.href} onClick={s.onClick}>
                {s.action}
              </a>
            )}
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
  const rest = i < 0 ? steps : [...steps.slice(i + 1), ...steps.slice(0, i)];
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
