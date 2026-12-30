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
  /** Past the three: listed after them, to open if you want it. */
  extra?: boolean;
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
  touch = false,
  prep,
  prepPly,
  atPrep,
  moments,
  pick,
  whys,
  visited,
  done,
  finish,
  after,
  onGo,
}: {
  timeClass: string;
  time: ReviewTime;
  sans: readonly string[];
  /** On a phone: the steps' moves as buttons for a finger, and what's asked at one in the whole width of its tab. */
  touch?: boolean;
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
  done: boolean;
  /** The last step: "Done reviewing", then the next game to review. None: it's right above already. */
  finish?: ReactNode;
  /** Under the steps, once they're done (a rematch). */
  after?: ReactNode;
  onGo: (ply: number) => void;
}) {
  const over = time.earlierMs + useClockMs(time.clock) > reviewBudgetMs(timeClass);
  const moveLabel = (ply: number) => `${moveNumberPrefix(ply, true)}${sans[ply] ?? ''}`;
  const three = moments?.filter((m) => !m.extra);
  const extra = moments?.filter((m) => m.extra) ?? [];
  // (On a phone the one you're at is up with the three.)
  const others = extra.filter((m) => !m.active);
  const links = (list: MomentChip[], quiet = '') =>
    list.map((m, i) => (
      <span key={m.ply}>
        {i > 0 && ' · '}
        <button className={`linklike ${quiet} ${m.done ? 'qr-seen' : ''} ${m.active ? 'qr-active' : ''}`} onClick={() => onGo(m.ply)} title="Why did I play it? Why isn't it ideal? Why is the better move better?">
          {m.done ? '✓ ' : ''}
          {m.label}
        </button>
        {m.mark && <> {m.mark}</>}
      </span>
    ));
  const buttons = (list: MomentChip[]) =>
    list.map((m) => (
      <button key={m.ply} className={`qr-moment ${m.done ? 'qr-seen' : ''} ${m.active ? 'active' : ''}`} aria-current={m.active ? 'step' : undefined} onClick={() => onGo(m.ply)}>
        {m.done && <span className="qr-tick">✓</span>}
        {m.label}
        {m.mark}
      </button>
    ));
  const prepLine = (
    <>
      <span className={`qr-chip ${prep.tone}`}>{prep.label}</span>{' '}
      {prepPly !== undefined && (touch ? <b>{moveLabel(prepPly)}: </b> : (
        <>
          <button className="linklike" onClick={() => onGo(prepPly)} title="Go to the position">
            {moveLabel(prepPly)}
          </button>
          {': '}
        </>
      ))}
      {prep.text}
    </>
  );
  const seen = (ply: number) => visited.has(ply) || visited.has(ply + 1);
  return (
    <div className="quick-review col">
      <div className="row">
        <b>Quick review</b>
        <span className="spacer" />
        <ReviewTimer time={time} timeClass={timeClass} />
      </div>
      <ol className="qr-steps">
        <li className={prepPly === undefined || seen(prepPly) ? 'done' : ''} data-reveal={atPrep && prep.detail ? '' : undefined}>
          {touch && prepPly !== undefined ? (
            <button className="qr-prep" onClick={() => onGo(prepPly)}>
              <span>{prepLine}</span>
            </button>
          ) : (
            prepLine
          )}
          {atPrep && prep.detail && <div className="qr-detail">{prep.detail}</div>}
        </li>
        <li className={three?.length && three.every((m) => m.done) ? 'done' : ''}>
          {three?.length ? `${three.length} moment${three.length === 1 ? '' : 's'}${touch ? '' : ':'}` : 'Your mistakes'}{' '}
          {three === undefined ? (
            <span className="muted">— your three costliest, once Stockfish has gone through the game</span>
          ) : touch ? (
            <>
              {!three.length && <span className="muted">— none in this game</span>}
              {pick && (
                <button className="small ghost qr-pick" onClick={pick}>
                  + this move
                </button>
              )}
              {/* (One of the others, while you're at it: with the three.) */}
              <div className="qr-asks" data-reveal={whys ? '' : undefined}>
                {three.length + extra.filter((m) => m.active).length > 0 && <div className="qr-moments">{buttons([...three, ...extra.filter((m) => m.active)])}</div>}
                {whys}
              </div>
              {others.length > 0 && (
                <div className="small muted qr-extra">
                  {others.length} more, if you want {others.length === 1 ? 'it' : 'them'}
                  <div className="qr-moments">{buttons(others)}</div>
                </div>
              )}
            </>
          ) : (
            <>
              {links(three)}
              {!three.length && <span className="muted">— none in this game</span>}
              {pick && (
                <>
                  {' · '}
                  <button className="linklike muted" onClick={pick} title="Something went wrong here, even if the engine doesn't say much">
                    + this move
                  </button>
                </>
              )}
              {extra.length > 0 && (
                <div className="small muted qr-extra">
                  {extra.length} more, if you want {extra.length === 1 ? 'it' : 'them'}: {links(extra, 'muted')}
                </div>
              )}
            </>
          )}
          {whys && !(touch && three) && <div className="qr-detail">{whys}</div>}
        </li>
        {finish && <li className={`qr-finish ${done ? 'done' : ''}`}>{finish}</li>}
      </ol>
      {after}
      {over && (
        <div className="note warn-note small">
          Over {reviewBudgetMs(timeClass) / 60_000} minutes: finish the moment you're on and move on. A fast game doesn't need more (Studer reviews 2–6
          games a session).
        </div>
      )}
    </div>
  );
}
