/**
 * A model game's stops (lib/modelStudy): before a key move of yours, your evaluation and plan in a line (and the
 * opponent's idea, if you like); after your guess, what was played and Stockfish's line beside your words. And the
 * guess check: a wrong guess is looked at by Stockfish against the game's move.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Position } from 'chessops/chess';
import { PositionText } from './NoteText';
import { analyseInBackground, analyseOnce } from '../services/engine';
import { compactLine, keyOf, playUci, type Color } from '../lib/chess';
import { EVAL_GUESSES, evalWords, judgeGuess, pickStops, STOP_WHY, type Stop, type StopNote } from '../lib/modelStudy';
import { formatEvalShort, type Score } from '../lib/review';
import { structureGames } from '../services/otbExplorer';
import { fianchettosAround, matchStructure, nextIdeas } from '../lib/structureSearch';
import { gameStructures } from '../lib/structureKey';
import { positionAt } from '../lib/modelGames';

/** Stockfish's depth for checking a guess (both moves at once) and for a stop's line. */
const GUESS_DEPTH = 14;
const STOP_DEPTH = 12;

/** Stockfish's verdict on a guess against the game's move (both searched at once). */
export async function checkGuess(pos: Position, guessUci: string, gameUci: string): Promise<{ good: boolean; loss: number; guess: Score; game: Score } | undefined> {
  const lines = await analyseOnce(keyOf(pos), GUESS_DEPTH, 2, [guessUci, gameUci]);
  const at = (u: string) => lines.find((l) => l.moves[0] === u)?.eval;
  const guess = at(guessUci);
  const game = at(gameUci);
  const v = judgeGuess(game, guess, pos.turn);
  return v && guess && game ? { ...v, guess, game } : undefined;
}

/** Stockfish's line in a position, as SAN from there (its first moves). */
export async function engineLine(pos: Position, depth = STOP_DEPTH, moves = 6): Promise<{ eval: Score; line: string[] } | undefined> {
  // (On the review's own Stockfish, so checking a guess meanwhile doesn't cut it short.)
  const [top] = await analyseInBackground(keyOf(pos), depth, 1);
  if (!top) return undefined;
  const line: string[] = [];
  let p: Position = pos;
  for (const u of top.moves.slice(0, moves)) {
    const r = playUci(p, u);
    if (!r) break;
    line.push(r.san);
    p = r.pos;
  }
  return { eval: { ...(top.eval.cp !== undefined ? { cp: top.eval.cp } : {}), ...(top.eval.mate !== undefined ? { mate: top.eval.mate } : {}) }, line };
}

/**
 * The game's stops: picked once guessing starts, with where strong players' pieces went with the game's pawns (the
 * position search, when it answers in time) and the engine pass's evaluations, if the game has them.
 */
export function useStops(sans: readonly string[], start: number, color: Color, evals: readonly (Score | null)[] | undefined, structure?: string): Stop[] {
  const base = useMemo(() => pickStops({ sans, start, color, evals }), [sans, start, color, evals]);
  const [withTargets, setWithTargets] = useState<Stop[]>();
  useEffect(() => {
    let off = false;
    const main = structure ? { key: structure, ply: start } : gameStructures(sans).main;
    if (!main) return;
    structureGames(main.key)
      .then((games) => {
        if (off || !games.length) return;
        const at = positionAt(sans, main.ply);
        const ideas = nextIdeas(matchStructure(games, main.key, at, 120, fianchettosAround(sans, main.ply)));
        const targets = new Set(ideas[color].pieces.map((i) => i.move));
        setWithTargets(pickStops({ sans, start, color, evals, targets }));
      })
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, [sans, start, color, evals, structure]);
  return withTargets ?? base;
}

/** Before your move at a stop: your evaluation and plan (and their idea), then on to the guess. */
export function StopAsk({ stop, note, onChange, onDone, onSkip, before }: { stop: Stop; note: Partial<StopNote>; onChange: (n: Partial<StopNote>) => void; onDone: () => void; onSkip: () => void; before: Position }) {
  const ready = !!note.eval && !!note.plan?.trim();
  const [theirsOpen, setTheirsOpen] = useState(false);
  return (
    <div className="mg-stop col" style={{ gap: 8 }}>
      <div>
        <b>Stop: think first.</b> <span className="muted small">({STOP_WHY[stop.kind]})</span>
      </div>
      <div className="col" style={{ gap: 4 }}>
        <span className="small">
          Who's better here? <span className="muted">{EVAL_GUESSES.find((e) => e.key === note.eval)?.label ?? ''}</span>
        </span>
        <div className="mg-eval-chips" role="radiogroup" aria-label="Who's better here?">
          {EVAL_GUESSES.map((e) => (
            <button
              key={e.key}
              role="radio"
              className={note.eval === e.key ? 'chosen' : ''}
              aria-checked={note.eval === e.key}
              aria-label={e.label}
              title={e.label}
              onClick={() => onChange({ ...note, eval: e.key })}
            >
              {e.symbol}
            </button>
          ))}
        </div>
      </div>
      <label className="col small" data-typing-with style={{ gap: 4 }}>
        <span>Your plan, in a line</span>
        <input
          type="text"
          value={note.plan ?? ''}
          placeholder={`What ${before.turn === 'white' ? 'White' : 'Black'} aims for now`}
          onChange={(e) => onChange({ ...note, plan: e.target.value })}
          onKeyDown={(e) => e.key === 'Enter' && ready && onDone()}
        />
      </label>
      {theirsOpen || note.theirs ? (
        <label className="col small" data-typing-with style={{ gap: 4 }}>
          <span className="muted">Their idea</span>
          <input type="text" autoFocus={!note.theirs} value={note.theirs ?? ''} placeholder="What the other side wants" onChange={(e) => onChange({ ...note, theirs: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && ready && onDone()} />
        </label>
      ) : (
        <button className="link-btn small" style={{ alignSelf: 'flex-start' }} onClick={() => setTheirsOpen(true)}>
          + Their idea (optional)
        </button>
      )}
      <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
        <button className="primary" disabled={!ready} onClick={onDone}>
          Now find the move
        </button>
        <button className="link-btn small" onClick={onSkip}>
          Skip this stop
        </button>
      </div>
    </div>
  );
}

/** After the move at a stop: your words, the move played, Stockfish's view. */
export function StopReveal({ before, you, note, played, ply, verdict, onContinue }: { before: Position; you: Color; note: Partial<StopNote>; played: string; ply: number; verdict: ReactNode; onContinue: () => void }) {
  const sf = note.engine ? evalWords(note.engine) : undefined;
  const label = (k?: string) => EVAL_GUESSES.find((e) => e.key === k)?.label;
  return (
    <div className="mg-stop col" style={{ gap: 6 }}>
      <div>{verdict}</div>
      <div className="mg-stop-grid small">
        <span className="muted">You</span>
        <span>
          {label(note.eval) ?? '—'}
          {note.plan?.trim() ? (
            <>
              : <PositionText text={note.plan.trim()} pos={before} orientation={you} />
            </>
          ) : null}
          {note.theirs?.trim() ? (
            <>
              <br />
              <span className="muted">Their idea: </span>
              <PositionText text={note.theirs.trim()} pos={before} orientation={you} />
            </>
          ) : null}
        </span>
        <span className="muted">Played</span>
        <b>{compactLine([played], ply)}</b>
        <span className="muted">Stockfish</span>
        <span>
          {note.engine ? (
            <>
              <b className={sf === note.eval ? 'good-text' : undefined}>{formatEvalShort(note.engine)}</b> ({label(sf)}){note.line?.length ? `: ${compactLine(note.line, ply)}` : ''}
            </>
          ) : (
            <span className="muted">thinking…</span>
          )}
        </span>
      </div>
      <button className="primary" style={{ alignSelf: 'flex-start' }} onClick={onContinue}>
        Continue
      </button>
    </div>
  );
}
