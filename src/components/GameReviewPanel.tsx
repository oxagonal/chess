import { useEffect, useRef, useState } from 'react';
import type { Chess } from 'chessops/chess';
import { db } from '../db/db';
import { useSettings } from '../db/settings';
import { fenOf, keyOf, playSan, playUci, type Color } from '../lib/chess';
import { engineLine } from '../services/tactics';
import { levelChance, levelOf } from '../lib/levelChance';
import { missedTactics, swings, type GameReview, type MissedTactic, type Score } from '../lib/review';
import { LEVEL_TITLE } from './ThreeWhys';
import { WinChanceGraph } from './WinChanceGraph';
import type { StoredGame } from '../lib/types';
import { evaluatePosition } from '../services/engine';
import { holdForReview } from '../services/backgroundReview';
import { checkPracticalGame } from '../services/endgames';

const DEPTHS = [10, 12, 14, 16];
/** The depth a review runs at by itself: 12, or the one you last picked (on this device). */
const DEPTH_KEY = 'review-depth';
function savedDepth(): number {
  try {
    const d = Number(localStorage.getItem(DEPTH_KEY));
    return DEPTHS.includes(d) ? d : 12;
  } catch {
    return 12;
  }
}

/** Engine score of a finished position (no legal moves): mate or draw. */
function terminalScore(pos: Chess): Score {
  // The side to move has been mated: a win for the other side.
  if (pos.isCheckmate()) return { mate: pos.turn === 'white' ? -1 : 1 };
  return { cp: 0 }; // stalemate / insufficient material
}

/** Save the analysis every this many positions, so leaving the page loses at most a few. */
const SAVE_EVERY = 6;

/** The computer review going through a game, and what you can do about it. */
export interface ReviewRun {
  /** Positions done of all of them, while it runs. */
  progress: { done: number; total: number } | null;
  pause: () => void;
  /** Carry on (or start) after a pause. */
  resume: () => void;
  /** Throw the review away and run it again, at this depth. */
  redo: (depth: number) => void;
}

/**
 * Runs Stockfish over every position of a game by itself when the game is opened, and saves the result
 * on the game as it goes: leaving the game stops it, and it carries on where it stopped next time. Kept
 * by the page (not the panel), so it runs whichever panes or tabs are showing.
 */
export function useComputerReview(game: StoredGame | undefined | null, positions: Chess[] | undefined): ReviewRun {
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  /** The game paused this visit: it doesn't start again until you say. */
  const [paused, setPaused] = useState<string | undefined>(undefined);
  /** The analysis running now; each run has its own token so a stopped one can't get in a new one's way. */
  const run = useRef<{ cancelled: boolean; gameId: string } | null>(null);
  const latest = useRef({ game, positions });
  latest.current = { game, positions };

  const analyze = async ({ depth, fresh = false }: { depth?: number; fresh?: boolean } = {}) => {
    const { game, positions } = latest.current;
    if (!game || !positions || (run.current && !run.current.cancelled)) return;
    const resume = !fresh && game.review?.complete === false ? game.review : undefined;
    const token = { cancelled: false, gameId: game.id };
    run.current = token;
    const d = resume?.depth ?? depth ?? savedDepth();
    const total = positions.length;
    const evals: (Score | null)[] = resume ? resume.evals.slice(0, total) : [];
    const best: (string | null)[] = resume ? resume.best.slice(0, total) : [];
    // The second-best move's evaluation too: an only move — a tactic to find — stands out from it.
    const second: (Score | null)[] = resume ? (resume.second ?? []).slice(0, total) : [];
    while (second.length < evals.length) second.push(null);
    // And the best line's first moves: a tactic's wins something, a positional move's doesn't.
    const lines: (string[] | null)[] = resume ? (resume.lines ?? []).slice(0, total) : [];
    while (lines.length < evals.length) lines.push(null);
    // A run stopped because another took over on the same game doesn't save (the new one owns the
    // result); one stopped by leaving the game, or by opening another, saves how far it got.
    const save = async (complete: boolean) =>
      (run.current === token || !token.cancelled || run.current?.gameId !== token.gameId) &&
      db.games.update(game.id, { review: { depth: d, analyzedAt: Date.now(), evals: [...evals], best: [...best], second: [...second], lines: [...lines], ...(complete ? {} : { complete: false }) } });
    setProgress({ done: evals.length, total });
    try {
      for (let i = evals.length; i < total; i++) {
        if (token.cancelled) break;
        const pos = positions[i];
        if (pos.isEnd()) {
          evals.push(terminalScore(pos));
          best.push(null);
          second.push(null);
          lines.push(null);
        } else {
          const r = await evaluatePosition(fenOf(pos), d, 2);
          if (token.cancelled) break;
          evals.push(r ? { cp: r.eval.cp, mate: r.eval.mate } : null);
          best.push(r?.best ?? null);
          second.push(r?.second ? { cp: r.second.cp, mate: r.second.mate } : null);
          lines.push(r?.line?.length ? r.line : null);
        }
        if (run.current === token) setProgress({ done: i + 1, total });
        if ((i + 1) % SAVE_EVERY === 0 && i + 1 < total) await save(false);
      }
      await save(evals.length >= total);
      // A practical endgame you didn't convert or hold becomes a drill (Endgames).
      if (evals.length >= total) void checkPracticalGame(game.id);
    } finally {
      if (run.current === token) {
        run.current = null;
        setProgress(null);
      }
    }
  };

  // A game without a finished review: Stockfish goes through it (or carries on) by itself.
  const id = game?.id;
  const needed = !!game && !!positions && (!game.review || game.review.complete === false);
  useEffect(() => {
    if (needed && paused !== id) void analyze();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, needed, paused]);
  // Leaving the game stops it (saved as far as it got).
  useEffect(() => () => void (run.current && (run.current.cancelled = true)), [id]);
  // While a game's review is open, the background review of your games steps aside (same Stockfish).
  useEffect(() => holdForReview(), []);

  return {
    progress,
    pause: () => {
      if (run.current) run.current.cancelled = true;
      setPaused(id);
    },
    resume: () => {
      setPaused(undefined);
      void analyze();
    },
    redo: (depth: number) => {
      if (!id || (run.current && !run.current.cancelled)) return;
      try {
        localStorage.setItem(DEPTH_KEY, String(depth));
      } catch {
        /* storage unavailable: just this once */
      }
      setPaused(id); // until the old review is gone: then this starts it
      void db.games.update(id, { review: undefined }).then(() => {
        setPaused(undefined);
        void analyze({ depth, fresh: true });
      });
    },
  };
}

/**
 * The computer review of a game (run by useComputerReview): the eval graph and the tactics either side
 * missed (your biggest mistakes are the quick review's moments; the opponent's aren't listed: a short review
 * has no time for them).
 */
export function GameReviewPanel({
  game,
  positions,
  sans,
  cursor,
  onJump,
  userColor,
  prepPly,
  merged,
  run,
}: {
  game: StoredGame;
  positions: Chess[];
  sans: string[];
  cursor: number;
  onJump: (ply: number) => void;
  userColor: Color;
  prepPly?: number;
  /** The review with the Stockfish box's deeper evaluations (or just those, before a computer review). */
  merged?: GameReview;
  run: ReviewRun;
}) {
  const review = game.review;
  const shown = merged ?? review;
  const partial = review?.complete === false;
  const { progress } = run;

  const progressBar = progress && (
    <div style={{ marginTop: 10 }}>
      <div className="progress">
        <div style={{ width: `${(progress.done / progress.total) * 100}%` }} />
      </div>
      <div className="row muted small" style={{ marginTop: 4 }}>
        <span>
          Stockfish is going through the game… {progress.done}/{progress.total} positions (saved as it goes)
        </span>
        <span className="spacer" />
        <button className="small" onClick={run.pause}>
          Pause
        </button>
      </div>
    </div>
  );

  // Strong moves that stood out (above the second best) and weren't played.
  const ucis = positions.slice(0, sans.length).map((p, i) => playUciOfSan(p, sans[i]) ?? '');
  const candidates = shown ? missedTactics(shown, ucis) : [];
  // Only real tactics — the line mates or wins material — not a strong positional move (10.h4). A
  // review from before lines were kept: each candidate's line is looked up once (and kept on the game).
  const unchecked = candidates.filter((t) => t.tactic === undefined);
  const uncheckedSig = unchecked.map((t) => `${t.ply}:${t.best}`).join(',');
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    if (!unchecked.length) return;
    let off = false;
    setChecking(true);
    void (async () => {
      const found: Record<string, string[]> = {};
      for (const t of unchecked) {
        if (off) return;
        const line = await engineLine(keyOf(positions[t.ply]), t.best).catch(() => undefined);
        if (line && line.length > 1) found[t.ply] = line;
      }
      if (off) return;
      if (Object.keys(found).length) {
        const g = await db.games.get(game.id);
        await db.games.update(game.id, { bestLines: { ...(g?.bestLines ?? {}), ...found } });
      }
      setChecking(false);
    })();
    return () => {
      off = true;
      setChecking(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uncheckedSig, game.id]);
  // (Not known after all — the engine couldn't say: shown, as before.)
  const tactics = candidates.filter((t) => t.tactic === true || (t.tactic === undefined && !checking));
  const yourTactics = tactics.filter((t) => t.mover === userColor);
  const theirTactics = tactics.filter((t) => t.mover !== userColor);
  // White's points out of 100 at your level (lib/levelChance), as beside the better move of a moment.
  const level = levelOf(game, useSettings());
  const points = (s?: Score | null) => (s ? Math.round(levelChance(s, level)) : undefined);
  const tacticRow = (t: MissedTactic) => <TacticRow key={t.ply} t={t} points={[points(shown?.evals[t.ply]), points(shown?.evals[t.ply + 1]), points(shown?.second?.[t.ply])]} san={sans[t.ply]} prev={sans[t.ply - 1]} pos={positions[t.ply]} yours={t.mover === userColor} active={cursor === t.ply} onJump={onJump} />;
  // The graph and the tactics either side missed (with the Stockfish box's deeper evaluations).
  const findings = shown && shown.evals.some(Boolean) && (
    <>
      <EvalGraph review={shown} cursor={cursor} onJump={onJump} prepPly={prepPly} />
      {tactics.length > 0 && (
        <div className="swing-columns">
          <div className="col" style={{ gap: 6 }}>
            <h3 style={{ margin: 0 }} title="A move that mated or won material (and stood out above the second best) — you played something else">
              Tactics you missed
            </h3>
            {yourTactics.length ? <div className="col" style={{ gap: 6 }}>{yourTactics.map(tacticRow)}</div> : <div className="muted small">None — you found what was there.</div>}
          </div>
          <div className="col" style={{ gap: 6 }}>
            <h3 style={{ margin: 0 }} title="Your blunders they didn't punish: their winning reply, and what they played instead">
              Blunders they let you off
            </h3>
            {theirTactics.length ? <div className="col" style={{ gap: 6 }}>{theirTactics.map(tacticRow)}</div> : <div className="muted small">None.</div>}
          </div>
        </div>
      )}
    </>
  );

  const depths = review ? [...new Set([...DEPTHS, review.depth])].sort((a, b) => a - b) : DEPTHS;
  return (
    <div className="panel review-panel">
      <div className="row">
        <h3 style={{ margin: 0 }}>Computer review</h3>
        <span className="spacer" />
        {review && !partial && !progress ? (
          <label className="row muted small review-depth" title="How deep Stockfish looks at each position: pick another to go through the game again">
            Stockfish depth
            <select value={review.depth} onChange={(e) => run.redo(Number(e.target.value))}>
              {depths.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
        ) : (
          review && <span className="muted small">Stockfish depth {review.depth}</span>
        )}
        {partial && !progress && (
          <button className="small primary next-step" onClick={run.resume}>
            Continue ({review.evals.length}/{positions.length})
          </button>
        )}
        {review && !partial && !progress && (
          <button className="small ghost" onClick={() => run.redo(review.depth)} title="Throw this review away and go through the game again">
            Re-analyze
          </button>
        )}
        {!review && !progress && (
          <button className="small primary next-step" onClick={run.resume}>
            Analyze game
          </button>
        )}
      </div>
      {progressBar ??
        (!review && (
          <p className="muted small" style={{ marginTop: 8, marginBottom: 0 }}>
            Stockfish goes through every position (in your browser) and finds the swings. Saved with the game as it goes.
          </p>
        ))}
      {findings}
    </div>
  );
}

/** The move in UCI, from its SAN. */
function playUciOfSan(pos: Chess, san: string): string | undefined {
  const r = playSan(pos, san);
  return r?.uci;
}

/** A missed tactic: the move that was there, and what was played instead (for theirs, after your blunder). */
function TacticRow({ t, points, san, prev, pos, yours, active, onJump }: { t: MissedTactic; points: (number | undefined)[]; san: string; prev?: string; pos: Chess; yours: boolean; active: boolean; onJump: (ply: number) => void }) {
  const bestSan = playUci(pos, t.best)?.san ?? t.best;
  const no = (ply: number) => `${Math.floor(ply / 2) + 1}${ply % 2 === 0 ? '.' : '…'}`;
  return (
    <button className={`swing ${active ? 'active' : ''}`} onClick={() => onJump(t.ply)} title="Show the position with the tactic">
      <span className="swing-glyph">!</span>
      <span>
        {yours ? (
          <b>
            {no(t.ply)} <span className="keep-case">{bestSan}</span> was there
          </b>
        ) : (
          <b>
            After your {no(t.ply - 1)} <span className="keep-case">{prev}</span>: {no(t.ply)} <span className="keep-case">{bestSan}</span>
          </b>
        )}
        <br />
        <span className="small muted">
          {yours ? 'you' : 'they'} played <span className="keep-case">{san}</span> ·{' '}
          <span title={LEVEL_TITLE}>
            at your level White scores {points[0]} of 100 with it{points[2] !== undefined ? ` (${points[2]} with the next best move)` : ''}, {points[1]} after <span className="keep-case">{san}</span>
          </span>
        </span>
      </span>
    </button>
  );
}

/** White's win chance across the game; click to jump. Marks the swings, where you left prep (green, as prep is in the
 * moves) and where you are (the blue of the move you're on). (WinChanceGraph) */
function EvalGraph({ review, cursor, onJump, prepPly }: { review: GameReview; cursor: number; onJump: (ply: number) => void; prepPly?: number }) {
  const marks = swings(review)
    .filter((s) => s.judgement === 'blunder' || s.judgement === 'mistake')
    .map((s) => ({ ply: s.ply, color: s.judgement === 'blunder' ? 'var(--bad)' : 'var(--warn)' }));
  const lines = [...(prepPly !== undefined ? [{ at: prepPly, color: 'var(--good-soft)' }] : []), { at: cursor, color: 'var(--move-on)' }];
  return <WinChanceGraph evals={review.evals} onJump={onJump} marks={marks} lines={lines} label="White's win chance through the game (up: White better). Click to go to a move." />;
}
