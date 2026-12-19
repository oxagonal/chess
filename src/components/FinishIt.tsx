/**
 * Finish it (lib/finishIt): a puzzle that ends in a clear edge, played on against Stockfish (at your
 * practical-endgame strength) for up to 15 of your moves. Slip, and the move where it slipped comes back
 * tomorrow as a missed puzzle: find the move that kept it.
 */
import { useEffect, useRef, useState } from 'react';
import type { Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { Board } from './Board';
import { boardEnd, type Ply } from './PracticalDrill';
import { db } from '../db/db';
import { formatLine, moveNumberPrefix, playUci, type Color } from '../lib/chess';
import { BEST_DEFENSE, evalFor, opponentText, outcomeOf, practicalByTablebase, TB_PIECES, type PracticalVerdict } from '../lib/endgame';
import { FINISH, finishVerdict, slipIndex, slipPuzzle } from '../lib/finishIt';
import type { LichessPuzzle } from '../lib/puzzle';
import { cardId, missedCard } from '../lib/tacticCards';
import { bestMoveFor, opponentMove } from '../services/engine';
import { probe } from '../services/tablebase';

export function FinishIt({
  start,
  startSans,
  startEval,
  you,
  puzzle,
  elo,
  hideRatings,
  onClose,
}: {
  /** Where the puzzle ended, and its moves from the game's start. */
  start: Chess;
  startSans: string[];
  /** Stockfish's evaluation there (yours, centipawns). */
  startEval: number;
  you: Color;
  puzzle: LichessPuzzle;
  elo: number;
  hideRatings: boolean;
  onClose: () => void;
}) {
  const [line, setLine] = useState<Ply[]>([{ pos: start }]);
  // One evaluation per move of yours: Stockfish's, of the position you left it (yours).
  const [evals, setEvals] = useState<number[]>([]);
  const [verdict, setVerdict] = useState<PracticalVerdict>();
  const [thinking, setThinking] = useState(false);
  const [arrow, setArrow] = useState<string>();
  const [helped, setHelped] = useState(false);
  const [note, setNote] = useState<string>();
  const [error, setError] = useState<string>();
  const startEvalRef = useRef(startEval);
  const cur = line[line.length - 1];
  const yourTurn = cur.pos.turn === you;
  const over = !!verdict;
  // The positions before each of your moves (indexes into the line).
  const mine = line.map((p, i) => (i < line.length - 1 && p.pos.turn === you ? i : -1)).filter((i) => i >= 0);
  const startPly = (start.fullmoves - 1) * 2 + (start.turn === 'black' ? 1 : 0);
  const strength = hideRatings && elo < BEST_DEFENSE ? 'Stockfish at your practical-endgame strength' : opponentText(elo).replace('Stockfish defends', 'it defends');

  // The move that let it slip, as a missed puzzle (back tomorrow).
  const keepSlip = async (ev: number[], hist: Ply[]) => {
    const k = slipIndex(startEvalRef.current, ev);
    const before = hist.map((p, i) => (i < hist.length - 1 && p.pos.turn === you ? i : -1)).filter((i) => i >= 0);
    if (k === undefined || before[k] === undefined) return;
    const at = before[k];
    const best = await bestMoveFor(makeFen(hist[at].pos.toSetup()), 1500);
    if (!best) return;
    const sans = [...startSans, ...hist.slice(1, at + 1).map((p) => p.san!)];
    const card = slipPuzzle(puzzle, sans, best.uci, startPly + at);
    const had = await db.tacticCards.get(cardId(card.puzzle.id));
    await db.tacticCards.put(missedCard(card, Date.now(), had));
    const san = hist[at + 1]?.san;
    setNote(`${moveNumberPrefix(startPly + at, true)}${san} let it slip: that position comes back tomorrow with your missed puzzles. Find the move that keeps it.`);
  };

  const finish = (v: PracticalVerdict, ev: number[], hist: Ply[]) => {
    setVerdict(v);
    setThinking(false);
    if (v.result === 'slipped') void keepSlip(ev, hist);
  };

  // After a move: the board, or the tablebase (7 pieces or fewer, on your move), may settle it.
  const settle = async (pos: Chess, hist: Ply[], ev: number[]): Promise<boolean> => {
    const b = boardEnd(pos, hist, you, 'win');
    if (b) {
      finish(b, ev, hist);
      return true;
    }
    if (pos.turn === you && pos.board.occupied.size() <= TB_PIECES) {
      try {
        const v = practicalByTablebase(outcomeOf((await probe(makeFen(pos.toSetup()))).category), 'win');
        if (v) {
          finish(v, ev, hist);
          return true;
        }
      } catch {
        // No answer: play on.
      }
    }
    return false;
  };

  // Stockfish's move. Its evaluation is of the position you left it: one per move of yours (at the start,
  // with it to move, the start's).
  useEffect(() => {
    if (over || yourTurn) return;
    let off = false;
    setThinking(true);
    opponentMove(makeFen(cur.pos.toSetup()), elo).then(async (r) => {
      if (off) return;
      if (!r) {
        setThinking(false);
        return setError('Stockfish didn’t answer.');
      }
      let ev = evals;
      if (r.eval) {
        const e = evalFor(r.eval, you);
        if (line.length === 1) startEvalRef.current = e;
        else ev = [...evals, e];
      }
      setEvals(ev);
      const v = finishVerdict(ev, mine.length, you);
      if (v) return finish(v, ev, line);
      const played = playUci(cur.pos, r.uci);
      if (!played) {
        setThinking(false);
        return setError('Stockfish’s move didn’t fit the board.');
      }
      const after = [...line, { pos: played.pos, uci: played.uci, san: played.san }];
      setLine(after);
      setThinking(false);
      await settle(played.pos, after, ev);
    });
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line.length, over, yourTurn]);

  const onMove = async (uci: string) => {
    if (over || !yourTurn || thinking) return;
    const played = playUci(cur.pos, uci);
    if (!played) return;
    setArrow(undefined);
    const after = [...line, { pos: played.pos, uci: played.uci, san: played.san }];
    setLine(after);
    await settle(played.pos, after, evals);
  };
  const showMove = async () => {
    setHelped(true);
    const r = await bestMoveFor(makeFen(cur.pos.toSetup()));
    if (r) setArrow(r.uci);
  };
  const giveUp = () => finish({ result: 'slipped', why: 'Given up.' }, evals, line);

  const sans = line.slice(1).map((p) => p.san!);
  const text = verdict
    ? `${verdict.why}${verdict.result === 'done' && helped ? ' (With help.)' : ''}`
    : thinking
      ? 'Stockfish is thinking…'
      : `Your move. ${mine.length} of ${FINISH.MOVES}.`;
  return (
    <div className="col finish-it" style={{ gap: 8 }}>
      <div className="finish-board">
        <Board pos={cur.pos} orientation={you} interactive={!over && yourTurn && !thinking} lastMove={cur.uci} onMove={(u) => void onMove(u)} arrows={arrow ? [{ uci: arrow, brush: 'green' }] : undefined} />
      </div>
      <div className="panel col" style={{ gap: 6 }}>
        <b>Finish it</b>
        <div className={`feedback ${verdict?.result === 'slipped' ? 'bad' : verdict ? 'good' : ''}`}>{text}</div>
        {note && <div className="note small">{note}</div>}
        {error && <div className="error small">{error}</div>}
        {sans.length > 0 && <div className="mono small">{formatLine(sans, startPly)}</div>}
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {!over && yourTurn && (
            <button className="small" onClick={() => void showMove()} disabled={thinking}>
              Show a move
            </button>
          )}
          {!over && (
            <button className="small ghost" onClick={giveUp}>
              Give up
            </button>
          )}
          <button className={`small ${over ? 'primary' : ''}`} onClick={onClose}>
            Back to the puzzle
          </button>
        </div>
        <div className="muted small">
          Play it on and convert: {strength}. Done at a forced mate, an overwhelming edge, or {FINISH.MOVES} moves still clearly better; slip, and the move where it went
          comes back as a missed puzzle.
        </div>
      </div>
    </div>
  );
}
