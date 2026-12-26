/**
 * The end of every session, one part: one thing that beat your own usual (or nothing), one thing to fix with a
 * button that does it (or nothing), and everything else folded under Details. The buttons at its foot are the
 * frame's, where Continue always is. The rules for both lines: lib/sessionEnd.
 */
import { Children, useEffect, useState, type ReactNode } from 'react';
import type { Position } from 'chessops/chess';
import type { Color } from '../lib/chess';
import { SAY_AGAIN_DAYS, type Fact, type Said } from '../lib/sessionEnd';
import { FeedbackSheet } from './ExerciseFrame';
import { MiniBoard } from './MiniBoard';

export interface EndFix {
  /** What it is: "Forks", "16.Bc4 vs quiet.knight". */
  what: ReactNode;
  /** Why it: "4 of 11 solved in 30 days". */
  why: ReactNode;
  board?: { pos: Position; orientation: Color; lastMove?: string };
  /** What fixes it. */
  button: { label: string; href?: string; onClick?: () => void; done?: boolean };
}

export function SessionEnd({
  ready = true,
  fact,
  fix,
  count,
  children,
  main,
  className = '',
}: {
  /** Your history is in: the page is drawn whole, nothing slides in. */
  ready?: boolean;
  fact?: Fact;
  fix?: EndFix;
  /** The plain numbers, on the Details line: "12 solved · 4 missed · 20 min". */
  count: ReactNode;
  children: ReactNode;
  main: ReactNode;
  className?: string;
}) {
  return (
    <FeedbackSheet className={`se-sheet ${className}`} bodyClass={ready ? '' : 'se-wait'} main={main}>
      {fact && (
        <p className="se-fact" role="status">
          {fact.text}
        </p>
      )}
      {fix && (
        <div className="se-fix">
          {fix.board && <MiniBoard pos={fix.board.pos} orientation={fix.board.orientation} lastMove={fix.board.lastMove} size={104} />}
          <div className="se-fix-text">
            <span className="muted small">To fix</span>
            <b>{fix.what}</b>
            <span className="muted small">{fix.why}</span>
          </div>
          {fix.button.href ? (
            <a className="btn" href={fix.button.href}>
              {fix.button.label}
            </a>
          ) : (
            <button onClick={fix.button.onClick} disabled={fix.button.done}>
              {fix.button.label}
            </button>
          )}
        </div>
      )}
      {/* (Nothing to say or fix: open from the start, so the page isn't empty.) */}
      {Children.toArray(children).length > 0 ? (
        <details className="end-details" open={!fact && !fix}>
          <summary>
            <b>Details</b>
            <span className="muted">{count}</span>
          </summary>
          <div className="end-details-body">{children}</div>
        </details>
      ) : (
        <p className="end-count muted">{count}</p>
      )}
    </FeedbackSheet>
  );
}

/* What was said, on this device: a kind of fact waits a week (lib/sessionEnd). */
const SAID_KEY = 'chess-prep:endFacts';
export function saidFacts(): Said[] {
  try {
    return JSON.parse(localStorage.getItem(SAID_KEY) ?? '[]') as Said[];
  } catch {
    return [];
  }
}
/** The fact of a session that started at `at`, worked out once and noted as said. */
export function useFact(at: number, work: (() => Promise<Fact | undefined>) | undefined): { ready: boolean; fact?: Fact } {
  const [out, setOut] = useState<{ ready: boolean; fact?: Fact }>({ ready: false });
  useEffect(() => {
    let live = true;
    void (work ? work().catch(() => undefined) : Promise.resolve(undefined)).then((fact) => {
      if (!live) return;
      setOut({ ready: true, fact });
      if (!fact) return;
      const kept = saidFacts().filter((s) => s.at !== at && s.at > at - 2 * SAY_AGAIN_DAYS * 86_400_000);
      try {
        localStorage.setItem(SAID_KEY, JSON.stringify([...kept, { kind: fact.kind, at }]));
      } catch {
        /* (Private window: it may be said again within the week.) */
      }
    });
    return () => {
      live = false;
    };
    // (Once per session: its numbers don't change under you.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at]);
  return out;
}
