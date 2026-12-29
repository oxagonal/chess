/**
 * Lichess's tablebase on the board's position (7 pieces or fewer): who wins with best play, what the
 * last move did (kept the win, let it slip), and every legal move in a table like the explorer's (whose
 * place it takes in an endgame, as on Lichess), grouped into the ones that win, draw and lose for the
 * side to move (tap one to play it). Generic: the endgame analysis board and the game review use it.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Position } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { opposite, playUci, type Color } from '../lib/chess';
import { makeSquare } from 'chessops/util';
import { mateIn, moveEffect, movesByOutcome, outcomeOf, pieceCount, rankByDistance, TB_PIECES, type Outcome, type TbAnswer, type TbMove } from '../lib/endgame';
import { HowCounted } from './HowCounted';
import { TableWrap } from './ui';
import { useStepPause } from './useStepPause';
import { probe, TablebaseError } from '../services/tablebase';
import { friendlyError } from '../lib/friendlyError';

const sideName = (c: Color) => (c === 'white' ? 'White' : 'Black');

/** Who wins (or that it's a draw) with best play, in words: "Black wins with best play (mate in 12)." */
export function verdictText(pos: Position, tb: TbAnswer | undefined): string | undefined {
  const side = pos.turn;
  if (pos.isCheckmate()) return `Checkmate: ${sideName(opposite(side))} wins.`;
  if (pos.isStalemate()) return 'Stalemate: a draw.';
  if (pos.isInsufficientMaterial()) return 'A draw: not enough left to mate.';
  if (!tb) return undefined;
  const o = outcomeOf(tb.category);
  const mate = mateIn(tb.dtm);
  if (o === 'win') return `${sideName(side)} wins with best play${mate ? ` (mate in ${mate})` : ''}.`;
  if (o === 'loss') return `${sideName(opposite(side))} wins with best play${mate ? ` (mate in ${mate})` : ''}.`;
  if (tb.category === 'cursed-win') return `A draw: ${sideName(side)} could mate, but not before the 50-move rule ends it.`;
  if (tb.category === 'blessed-loss') return `A draw: ${sideName(opposite(side))} could mate, but not before the 50-move rule ends it.`;
  if (o === 'draw') return 'A draw with best play.';
  return 'The tablebase can’t say.';
}

/** What a move did to the result, in words (undefined: it kept it, and wasn't the only one that did). */
export function effectText(san: string, before: TbAnswer, uci: string): { good: boolean; text: string } | undefined {
  const effect = moveEffect(before, uci);
  if (!effect) return undefined;
  const { was, now, only } = effect;
  if (now === was) return only && was !== 'loss' ? { good: true, text: `${san} was the only move that kept the ${was}.` } : undefined;
  const text = was === 'win' ? (now === 'draw' ? `${san} let the win slip: it’s a draw now.` : `${san} threw the win away: it loses now.`) : `${san} let the draw slip: it loses now.`;
  return { good: false, text };
}

const fenOf = (p: Position) => makeFen(p.toSetup());

/**
 * One piece over the tablebase's 7: its captures each leave 7, so what they lead to is known (as on Lichess); the
 * other moves aren't. Each capture with the position it leaves (a pawn reaching the last rank becomes a queen).
 */
export function capturesIntoTablebase(pos: Position): { uci: string; san: string; fen: string }[] {
  const out: { uci: string; san: string; fen: string }[] = [];
  for (const [from, tos] of pos.allDests()) {
    const piece = pos.board.get(from);
    for (const to of tos) {
      const takes = pos.board.get(to);
      const enPassant = piece?.role === 'pawn' && pos.epSquare === to;
      if ((!takes || takes.color === pos.turn) && !enPassant) continue;
      const lastRank = piece?.role === 'pawn' && (to >> 3 === 7 || to >> 3 === 0);
      const uci = `${makeSquare(from)}${makeSquare(to)}${lastRank ? 'q' : ''}`;
      const r = playUci(pos, uci);
      if (r && pieceCount(r.pos) <= TB_PIECES) out.push({ uci, san: r.san, fen: fenOf(r.pos) });
    }
  }
  return out;
}

/** Where a game's positions get down to the tablebase's 7 pieces (the first such position's index), if they do. */
export function tablebaseFrom(positions: readonly Position[]): number | undefined {
  const i = positions.findIndex((p) => pieceCount(p) <= TB_PIECES);
  return i >= 0 ? i : undefined;
}

/**
 * The tablebase's answers for a game's positions from `from` on, by index: asked one at a time in the
 * background (Lichess asks for one question at a time; a drill being played goes first), at most
 * `max` of them, and drawn in batches rather than one by one.
 */
export function useTablebaseAlong(positions: readonly Position[] | undefined, from: number | undefined, max = 120): ReadonlyMap<number, TbAnswer> {
  const [answers, setAnswers] = useState<ReadonlyMap<number, TbAnswer>>(new Map());
  useEffect(() => {
    setAnswers(new Map());
    if (!positions || from === undefined) return;
    const c = new AbortController();
    const got = new Map<number, TbAnswer>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      timer = undefined;
      if (!c.signal.aborted) setAnswers(new Map(got));
    };
    void (async () => {
      for (let i = from; i < Math.min(positions.length, from + max); i++) {
        if (positions[i].isEnd()) continue;
        try {
          got.set(i, await probe(fenOf(positions[i]), c.signal, { background: true }));
        } catch {
          break; // stopped, or the tablebase can't be reached: what's known so far stays
        }
        timer ??= setTimeout(flush, 400);
      }
      if (timer) clearTimeout(timer);
      flush();
    })();
    return () => {
      c.abort();
      if (timer) clearTimeout(timer);
    };
  }, [positions, from, max]);
  return answers;
}

export function TablebasePanel({
  pos,
  before,
  mark,
  onPlay,
  far,
}: {
  /** The board's position (with its halfmove clock: the 50-move rule counts). */
  pos: Position;
  /** The position before the board's last move, and that move: what it did. */
  before?: { pos: Position; uci: string; san: string };
  /** A move to mark in the list (e.g. the one played in the game). */
  mark?: { san: string; label: string };
  onPlay?: (uci: string) => void;
  /** Shown while the board has more than 7 pieces (e.g. where the game gets down to 7). */
  far?: ReactNode;
}) {
  const fen = useMemo(() => fenOf(pos), [pos]);
  const known = pieceCount(pos) <= TB_PIECES;
  // One piece more: the captures' positions are asked instead (each leaves 7), the rest is unknown.
  const captures = useMemo(() => (pieceCount(pos) === TB_PIECES + 1 ? capturesIntoTablebase(pos) : []), [pos]);
  const eight = captures.length > 0;
  const beforeFen = useMemo(() => (before && pieceCount(before.pos) <= TB_PIECES ? fenOf(before.pos) : undefined), [before?.pos]);
  const [answers, setAnswers] = useState<Record<string, TbAnswer>>({});
  const [error, setError] = useState<{ message: string; retryAt?: number }>();
  const [attempt, setAttempt] = useState(0);
  const pause = useStepPause(250);
  useEffect(() => {
    setError(undefined);
    if (!known && !eight) return;
    const c = new AbortController();
    // (While you step through moves, once you stop: Lichess takes one question at a time.)
    const t = setTimeout(async () => {
      try {
        for (const f of eight ? captures.map((x) => x.fen) : [pos.isEnd() ? undefined : fen, beforeFen]) {
          if (!f) continue;
          const a = await probe(f, c.signal);
          setAnswers((k) => (k[f] ? k : { ...k, [f]: a }));
        }
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
        setError({ message: friendlyError(e, 'Lichess’s tablebase'), retryAt: e instanceof TablebaseError ? e.retryAt : undefined });
      }
    }, pause());
    return () => {
      clearTimeout(t);
      c.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, beforeFen, attempt]);
  // Lichess asked to wait: ask again once it's time.
  useEffect(() => {
    if (!error?.retryAt) return;
    const t = setTimeout(() => setAttempt((a) => a + 1), Math.max(0, error.retryAt - Date.now()));
    return () => clearTimeout(t);
  }, [error]);

  if (!known && !eight)
    return (
      <div className="panel col tb-panel" style={{ gap: 8 }}>
        <div className="muted small">
          The tablebase knows every position with 7 pieces or fewer (kings and pawns count). There are {pieceCount(pos)} on the board.
        </div>
        {far}
      </div>
    );

  // At 8 pieces: an answer made of the captures' (each move's category is for the side to move after it, as the
  // tablebase gives it), with the position itself unknown.
  const tb: TbAnswer | undefined = eight
    ? {
        category: 'unknown',
        dtz: null,
        dtm: null,
        checkmate: false,
        stalemate: false,
        insufficient_material: false,
        moves: captures.flatMap((x) => {
          const a = answers[x.fen];
          return a ? [{ uci: x.uci, san: x.san, category: a.category, dtz: a.dtz, dtm: a.dtm, checkmate: a.checkmate, stalemate: a.stalemate }] : [];
        }),
      }
    : answers[fen];
  const side = pos.turn;
  const verdict = verdictText(pos, tb);
  const prior = beforeFen ? answers[beforeFen] : undefined;
  const lastMove = before && prior ? effectText(before.san, prior, before.uci) : undefined;
  const groups = tb && !pos.isEnd() ? movesByOutcome(tb) : undefined;
  const rows: { o: Outcome; text: string }[] = [
    { o: 'win', text: 'wins with' },
    { o: 'draw', text: 'draws with' },
    { o: 'loss', text: 'loses with' },
  ];
  // The distance columns, when any move has one (DTM up to 5 pieces, DTZ up to 7).
  const all = groups ? [...groups.win, ...groups.loss] : [];
  const showDtm = all.some((m) => m.dtm !== null);
  const showDtz = all.some((m) => m.dtz !== null);
  const hasDistances = showDtm || showDtz;
  const cols = 1 + (showDtm ? 1 : 0) + (showDtz ? 1 : 0);
  // Each move's distances as Lichess gives them (half-moves after the move), and the best of a group
  // starred: the fastest win, or the longest a lost position holds out. A row of a table like the
  // explorer's (the tablebase takes its place once there are 7 pieces or fewer): tap it to play the move.
  const row = (m: TbMove, o: Outcome, best: boolean, by?: 'dtm' | 'dtz') => {
    const dtm = o !== 'draw' && m.dtm !== null ? Math.abs(m.dtm) : undefined;
    const dtz = o !== 'draw' && m.dtz !== null ? Math.abs(m.dtz) : undefined;
    const title = [
      o === 'win' ? 'Wins' : o === 'draw' ? 'Draws' : 'Loses',
      best ? (o === 'win' ? (by === 'dtm' ? 'the fastest mate' : 'the lowest DTZ, the sure way to win') : 'holds out longest') : '',
      dtm !== undefined ? `DTM ${dtm}: mate ${dtm} half-moves after it` : '',
      dtz !== undefined ? `DTZ ${dtz}: ${dtz} half-moves to the next capture or pawn move` : '',
    ]
      .filter(Boolean)
      .join('. ');
    return (
      <tr key={m.uci} className={`tb-row ${o}${best ? ' best' : ''}${onPlay ? ' clickable' : ''}`} onClick={onPlay && (() => onPlay(m.uci))} title={title}>
        <td>
          {best && <span className="tb-best">★ </span>}
          <b className="san">{m.san}</b>
          {mark?.san === m.san ? <span className="tb-yours"> · {mark.label}</span> : null}
        </td>
        {showDtm && <td className="num">{dtm ?? <span className="muted">—</span>}</td>}
        {showDtz && <td className="num">{dtz ?? <span className="muted">—</span>}</td>}
      </tr>
    );
  };
  return (
    <div className="panel col tb-panel" style={{ gap: 8 }}>
      {lastMove && <div className={`small ${lastMove.good ? 'good-text' : 'bad-text'}`}>{lastMove.text}</div>}
      {eight ? (
        <div className="muted small">
          8 pieces: the tablebase knows the captures (each leaves 7). The other moves are unknown.
          {tb && tb.moves.length < captures.length && !error ? ' Asking about the captures…' : ''}
        </div>
      ) : verdict ? (
        <div className="tb-verdict">{verdict}</div>
      ) : (
        !error && <div className="muted small">Asking Lichess’s tablebase…</div>
      )}
      {error && (
        <div className="error small row" style={{ gap: 8 }}>
          <span>{error.retryAt ? 'Lichess’s tablebase asked to slow down. Trying again in a minute.' : error.message}</span>
          {!error.retryAt && (
            <button className="small" onClick={() => setAttempt((a) => a + 1)}>
              Try again
            </button>
          )}
        </div>
      )}
      {groups && (
        <TableWrap>
          <table className="data tb-table">
            <thead>
              <tr>
                <th>Move</th>
                {showDtm && (
                  <th className="num" title="Distance to mate, in half-moves after the move (5 pieces or fewer)">
                    DTM
                  </th>
                )}
                {showDtz && (
                  <th className="num" title="Distance to the next capture or pawn move, in half-moves after the move">
                    DTZ
                  </th>
                )}
              </tr>
            </thead>
            {rows
              .filter((r) => groups[r.o].length)
              .map((r) => {
                const ranked = rankByDistance(groups[r.o], r.o);
                // (One move alone in its group: nothing to tell apart.)
                const best = ranked.moves.length > 1 ? new Set(ranked.best.map((m) => m.uci)) : new Set<string>();
                return (
                  <tbody key={r.o}>
                    <tr className="tb-group">
                      <td colSpan={cols} className={`tb-label ${r.o}`}>
                        {sideName(side)} {r.text}
                      </td>
                    </tr>
                    {ranked.moves.map((m) => row(m, r.o, best.has(m.uci), ranked.by))}
                  </tbody>
                );
              })}
          </table>
        </TableWrap>
      )}
      {hasDistances && (
        <div className="how-row">
          <HowCounted label="What are DTM and DTZ?">
            Both count half-moves (one side's move) after the move, with best play from both sides. <b>DTM</b>, distance to mate: how
            far away mate is. The lowest mates fastest; when you're losing, the highest holds out longest. Lichess knows it for 5 pieces or
            fewer. <b>DTZ</b>, distance to zeroing: how far away the next capture or pawn move is (they restart the 50-move count), on the
            quickest way that keeps the result. Every position up to 7 pieces has it. It doesn't say how far mate is, but playing the lowest
            DTZ each move is sure to win before the 50-move rule draws it. ★ marks the best by DTM when every move has one, else by DTZ. Any
            winning move still wins, and drills count them all as right.
          </HowCounted>
        </div>
      )}
    </div>
  );
}
