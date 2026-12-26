import type { ReactNode } from 'react';
import { moveNumberPrefix } from '../lib/chess';
import { clock, reviewBudgetMs } from '../lib/quickReview';
import { useClockMs } from '../hooks';
import type { ActivityClock } from '../services/activity';

/** The time on a game's review: this visit's clock (ticking every second) and earlier visits'. */
export interface ReviewTime {
  clock?: ActivityClock;
  earlierMs: number;
}

/** The review's time against its budget: green, then amber near the end, red when over. A real clock. */
export function ReviewTimer({ time, timeClass }: { time: ReviewTime; timeClass: string }) {
  const spentMs = time.earlierMs + useClockMs(time.clock);
  const budget = reviewBudgetMs(timeClass);
  const state = spentMs > budget ? 'over' : spentMs > budget * 0.8 ? 'near' : 'ok';
  const title = `Time on this review (while it's on screen and you're using it) — ${budget / 60_000} min is plenty for a ${timeClass} game`;
  return (
    <span className={`review-timer ${state}`} title={title}>
      ⏱ {clock(spentMs)} <span className="muted">/ {clock(budget)}</span>
    </span>
  );
}

/** Where the game left your prep, in a line: a label, its tone, and what happened. */
export interface PrepSummary {
  label: string;
  tone: 'bad' | 'hint' | 'good';
  text: ReactNode;
  /** Shown while the board is at that move: what to do about it (drill it, prepare an answer, your note). */
  detail?: ReactNode;
}

/** One of the game's moments (your mistakes), as the checklist shows it. */
export interface MomentChip {
  ply: number;
  label: string;
  /** After its label: won back since. */
  mark?: ReactNode;
  done: boolean;
  active: boolean;
}

/**
 * Noël Studer's quick review of a game: where your opening knowledge ended, three moments with three
 * whys each (3×3), a takeaway, done — within a few minutes for a fast game. Each step checks itself off
 * as you do it.
 */
export function QuickReview({
  timeClass,
  time,
  sans,
  prep,
  prepPly,
  atPrep,
  moments,
  pick,
  whys,
  visited,
  takeaway,
  done,
  finish,
  onGo,
}: {
  timeClass: string;
  time: ReviewTime;
  sans: readonly string[];
  prep: PrepSummary;
  /** Where your prep ended (the move's index), if it did. */
  prepPly?: number;
  /** The board is there now. */
  atPrep: boolean;
  /** The moments; undefined: no computer review yet. */
  moments?: MomentChip[];
  /** The board is at a move of yours that isn't one of them: make it one. */
  pick?: () => void;
  /** The three whys at the moment the board is at. */
  whys?: ReactNode;
  /** Positions of the game you've been to (move counts). */
  visited: ReadonlySet<number>;
  takeaway: boolean;
  done: boolean;
  /** The last step: "Done reviewing", then the next game to review. */
  finish?: ReactNode;
  onGo: (ply: number) => void;
}) {
  const over = time.earlierMs + useClockMs(time.clock) > reviewBudgetMs(timeClass);
  const moveLabel = (ply: number) => `${moveNumberPrefix(ply, true)}${sans[ply] ?? ''}`;
  const seen = (ply: number) => visited.has(ply) || visited.has(ply + 1);
  return (
    <div className="quick-review col">
      <div className="row">
        <b>Quick review</b>
        <span className="spacer" />
        <ReviewTimer time={time} timeClass={timeClass} />
      </div>
      <ol className="qr-steps">
        <li className={prepPly === undefined || seen(prepPly) ? 'done' : ''}>
          <span className={`qr-chip ${prep.tone}`}>{prep.label}</span>{' '}
          {prepPly !== undefined && (
            <>
              <button className="linklike" onClick={() => onGo(prepPly)} title="Go to the position">
                {moveLabel(prepPly)}
              </button>
              {': '}
            </>
          )}
          {prep.text}
          {atPrep && prep.detail && <div className="qr-detail">{prep.detail}</div>}
        </li>
        <li className={moments?.length && moments.every((m) => m.done) ? 'done' : ''}>
          {moments?.length ? `${moments.length} moment${moments.length === 1 ? '' : 's'}:` : 'Your mistakes'}{' '}
          {moments === undefined ? (
            <span className="muted">— every mistake of yours, once Stockfish has gone through the game</span>
          ) : (
            <>
              {moments.map((m, i) => (
                <span key={m.ply}>
                  {i > 0 && ' · '}
                  <button className={`linklike ${m.done ? 'qr-seen' : ''} ${m.active ? 'qr-active' : ''}`} onClick={() => onGo(m.ply)} title="Why did I play it? Why isn't it ideal? Why is the better move better?">
                    {m.done ? '✓ ' : ''}
                    {m.label}
                  </button>
                  {m.mark && <> {m.mark}</>}
                </span>
              ))}
              {!moments.length && <span className="muted">— none in this game</span>}
              {pick && (
                <>
                  {' · '}
                  <button className="linklike muted" onClick={pick} title="Something went wrong here, even if the engine doesn't say much">
                    + this move
                  </button>
                </>
              )}
            </>
          )}
          {whys && <div className="qr-detail">{whys}</div>}
        </li>
        <li className={takeaway ? 'done' : ''}>Next time I will… (at each moment, then the overall lesson in Takeaways)</li>
        <li className={`qr-finish ${done ? 'done' : ''}`}>{finish ?? 'Done reviewing'}</li>
      </ol>
      {over && (
        <div className="note warn-note small">
          Over {reviewBudgetMs(timeClass) / 60_000} minutes: write your takeaway and move on — a fast game doesn't need more (Studer reviews 2–6
          games a session).
        </div>
      )}
    </div>
  );
}
