/**
 * The engine pass over a model game (Andras Toth's third time through: with the engine on, to check whether the
 * other side had better ways to defend and whether the winner missed anything). Stockfish, in your browser, goes
 * through every position on demand (kept with the game, picked up where it stopped); then the game's win-chance
 * graph, and the moves that gave something away, each with the engine's move instead: shown on the board, or made a
 * variation to work out (your reply to their better defense; why the game's move rather than the engine's).
 */
import { useEffect, useRef, useState } from 'react';
import type { Chess } from 'chessops/chess';
import { editModelGame } from '../db/modelGames';
import { holdForReview } from '../services/backgroundReview';
import { evaluatePosition } from '../services/engine';
import { compactLine, fenOf, playSan, playUci, startPos } from '../lib/chess';
import { engineFindings, positionAt, type ModelEngine, type ModelGame } from '../lib/modelGames';
import { formatEvalShort, JUDGEMENT_GLYPH, type Score, type Swing } from '../lib/review';
import { WinChanceGraph } from './WinChanceGraph';

/** How deep Stockfish looks at each position (a check, not a review of your own game). */
const DEPTH = 16;
/** Kept every this many positions, so leaving loses at most a few. */
const SAVE_EVERY = 6;

const shortName = (name: string) => name.split(',')[0].trim() || name;

/** The side to move has been mated: a win for the other; else (stalemate, too little left) a draw. */
const terminalScore = (pos: Chess): Score => (pos.isCheckmate() ? { mate: pos.turn === 'white' ? -1 : 1 } : { cp: 0 });

/** The engine's move at a position of the game, as SAN ("13.Bd3"), or undefined. */
export function engineSan(g: Pick<ModelGame, 'sans' | 'engine'>, ply: number): string | undefined {
  const uci = g.engine?.best[ply];
  if (!uci) return undefined;
  return playUci(positionAt(g.sans, ply), uci)?.san;
}

/** Runs the engine pass on a game; `progress` while it does. */
function useEngineRun(game: ModelGame) {
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const run = useRef<{ cancelled: boolean } | null>(null);
  useEffect(() => () => void (run.current && (run.current.cancelled = true)), [game.id]);
  const start = async () => {
    if (run.current && !run.current.cancelled) return;
    const token = { cancelled: false };
    run.current = token;
    // While it runs, the background review of your games steps aside (the same Stockfish).
    const release = holdForReview();
    const positions: Chess[] = [startPos()];
    for (const san of game.sans) {
      const r = playSan(positions[positions.length - 1], san);
      if (!r) break;
      positions.push(r.pos);
    }
    const total = positions.length;
    const resume = game.engine?.complete === false && game.engine.depth === DEPTH ? game.engine : undefined;
    const evals: (Score | null)[] = resume ? resume.evals.slice(0, total) : [];
    const best: (string | null)[] = resume ? resume.best.slice(0, evals.length) : [];
    const save = (complete: boolean) => {
      const engine: ModelEngine = { depth: DEPTH, analyzedAt: Date.now(), evals: [...evals], best: [...best], ...(complete ? {} : { complete: false }) };
      return editModelGame(game.id, { engine });
    };
    setProgress({ done: evals.length, total });
    try {
      for (let i = evals.length; i < total; i++) {
        if (token.cancelled) break;
        const pos = positions[i];
        if (pos.isEnd()) {
          evals.push(terminalScore(pos));
          best.push(null);
        } else {
          const r = await evaluatePosition(fenOf(pos), DEPTH, 1);
          if (token.cancelled) break;
          evals.push(r ? { cp: r.eval.cp, mate: r.eval.mate } : null);
          best.push(r?.best ?? null);
        }
        setProgress({ done: i + 1, total });
        if ((i + 1) % SAVE_EVERY === 0 && i + 1 < total) await save(false);
      }
      await save(evals.length >= total);
    } finally {
      release();
      if (run.current === token) run.current = null;
      setProgress(null);
    }
  };
  const stop = () => {
    if (run.current) run.current.cancelled = true;
  };
  return { progress, start, stop };
}

export function EnginePass({
  game,
  onGo,
  onVariation,
}: {
  game: ModelGame;
  /** Show a position of the game (the one before move `i`). */
  onGo: (i: number) => void;
  /** Look at another move there as a variation (the engine's). */
  onVariation: (ply: number, san: string) => void;
}) {
  const { progress, start, stop } = useEngineRun(game);
  const e = game.engine;
  const done = !!e && e.complete !== false && e.evals.length >= game.sans.length + 1;
  const mine = shortName(game.color === 'white' ? game.white : game.black);
  const theirs = shortName(game.color === 'white' ? game.black : game.white);
  const { yours, theirs: theirFindings } = engineFindings(game);
  const row = (s: Swing) => {
    const san = engineSan(game, s.ply);
    return (
      <div key={s.ply} className="mg-finding">
        <button className="linklike mono" onClick={() => onGo(s.ply + 1)} title="Show the position after it">
          {compactLine([game.sans[s.ply]], s.ply)}
          {s.judgement ? JUDGEMENT_GLYPH[s.judgement] : ''}
        </button>{' '}
        <span className="muted small">
          {formatEvalShort(s.scoreBefore)} → {formatEvalShort(s.scoreAfter)}
        </span>
        {san && (
          <>
            {' · '}
            <span className="small">
              better{' '}
              <button className="linklike mono" onClick={() => onGo(s.ply)} title="Show the position, with the engine's move">
                {compactLine([san], s.ply)}
              </button>
            </span>{' '}
            <button className="small" onClick={() => onVariation(s.ply, san)} title={s.mover === game.color ? 'Why the game’s move rather than this one?' : 'What would you reply to it?'}>
              {s.mover === game.color ? 'Why not?' : 'Your reply'}
            </button>
          </>
        )}
      </div>
    );
  };
  return (
    <div className="panel col mg-engine" style={{ gap: 8 }}>
      <h3 style={{ margin: 0 }}>Engine pass</h3>
      {!done && !progress && (
        <>
          <p className="muted small" style={{ margin: 0 }}>
            The third time through, with the engine on: could {theirs} have defended better, and did {mine} miss anything? Stockfish goes through
            every position in your browser (a minute or two), and it's kept with the game.
          </p>
          {game.sans.length > 0 && (
            <div>
              <button className={`small ${game.studiedAt ? 'primary' : ''}`} onClick={() => void start()}>
                {e?.complete === false ? 'Carry on with the engine pass' : 'Run the engine pass'}
              </button>
            </div>
          )}
        </>
      )}
      {progress && (
        <div className="row small">
          <span>
            Stockfish is going through the game: {progress.done} of {progress.total} positions…
          </span>
          <button className="small" onClick={stop}>
            Stop
          </button>
        </div>
      )}
      {e && e.evals.length >= 2 && (
        <WinChanceGraph
          evals={e.evals}
          onJump={onGo}
          marks={[...yours, ...theirFindings].map((s) => ({
            ply: s.ply,
            color: s.judgement === 'blunder' ? 'var(--bad)' : s.judgement === 'mistake' ? 'var(--warn)' : '#8a8580',
            title: `${compactLine([game.sans[s.ply]], s.ply)}: ${formatEvalShort(s.scoreBefore)} → ${formatEvalShort(s.scoreAfter)}`,
          }))}
          label="White's win chance through the game, by the engine pass. Click to go to a move."
        />
      )}
      {done && (
        <>
          <div className="col" style={{ gap: 4 }}>
            <b className="small">What {mine} missed</b>
            {yours.length ? yours.map(row) : <span className="muted small">Nothing: no inaccuracies or worse by {mine} (Stockfish, depth {e!.depth}).</span>}
          </div>
          <div className="col" style={{ gap: 4 }}>
            <b className="small">Where {theirs} could have done better</b>
            {theirFindings.length ? theirFindings.map(row) : <span className="muted small">Nothing: {theirs} played the engine's way (or close to it).</span>}
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            <i>Your reply</i> opens their better move as a variation for your answer; <i>Why not?</i> asks why {mine}'s move rather than the engine's.
          </p>
        </>
      )}
    </div>
  );
}
