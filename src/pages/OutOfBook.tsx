/**
 * Out of book (Exercises): positions from your own openings right after an opponent's rare reply — a
 * move your lines don't have, rarer than your goal (Lichess games at your rating). Read it by the
 * five factors (lib/outOfBook), then play a move: within half a pawn of the engine's best is good.
 * Five a set; nothing goes into your file and nothing is scheduled. Counts as study (openings).
 */
import { useEffect, useMemo, useState } from 'react';
import { Board, type Arrow } from '../components/Board';
import { engineMoves, FactorRead } from '../components/WorkItOut';
import { useActivityClock } from '../hooks';
import { compactLine, playUci, posFromFen } from '../lib/chess';
import { forYou, verdictOf, type Read, type Verdict } from '../lib/outOfBook';
import type { EngineLine } from '../services/engine';
import { bestMoves, findOutOfBook, moveScore, type OutOfBookPosition } from '../services/outOfBook';
import { href } from '../router';

/** Positions in a set. */
const SET = 5;

const VERDICT_TEXT: Record<Verdict, string> = { good: '✓ Good', playable: 'Playable', mistake: '✗ A mistake' };

interface Answer {
  san: string;
  uci: string;
  verdict: Verdict;
  /** Pawns given up next to the best move (your side). */
  lost: number;
}

export function OutOfBookPage() {
  useActivityClock({ third: 'study', topic: 'openings', what: 'out-of-book' });
  const [round, setRound] = useState(0);
  const [results, setResults] = useState<Verdict[]>([]);
  const [cur, setCur] = useState<OutOfBookPosition | 'finding' | 'none'>('finding');
  const [lines, setLines] = useState<EngineLine[] | undefined>();
  const [read, setRead] = useState<Read>({});
  const [answer, setAnswer] = useState<Answer | 'checking'>();
  const [attempt, setAttempt] = useState(0);

  // A position for this round, and the engine's best moves for it (asked at once, so they're ready).
  useEffect(() => {
    if (round >= SET) return;
    const c = new AbortController();
    setCur('finding');
    setLines(undefined);
    setRead({});
    setAnswer(undefined);
    void findOutOfBook(c.signal).then((p) => {
      if (c.signal.aborted) return;
      setCur(p ?? 'none');
      if (p) void bestMoves(p.key, 3, c.signal).then((l) => !c.signal.aborted && setLines(l), () => undefined);
    });
    return () => c.abort();
  }, [round, attempt]);

  const pos = useMemo(() => (cur !== 'finding' && cur !== 'none' ? posFromFen(cur.key) : undefined), [cur]);
  const p = cur !== 'finding' && cur !== 'none' ? cur : undefined;

  const onMove = async (uci: string) => {
    if (!p || !pos || answer) return;
    const r = playUci(pos, uci);
    if (!r) return;
    setAnswer('checking');
    const l = lines ?? (await bestMoves(p.key, 3).catch(() => []));
    if (!lines) setLines(l);
    const best = engineMoves(pos, l, p.color)[0]?.score;
    const mine = await moveScore(p.key, r.uci, l).catch(() => undefined);
    const yours = mine === undefined ? undefined : forYou(mine, p.color);
    const lost = best !== undefined && yours !== undefined ? Math.max(0, best - yours) : 0;
    const verdict = best === undefined || yours === undefined ? 'playable' : verdictOf(lost);
    setAnswer({ san: r.san, uci: r.uci, verdict, lost: lost / 100 });
    setResults((x) => [...x, verdict]);
  };

  const done = round >= SET;
  const shown = answer && answer !== 'checking' && pos && lines ? engineMoves(pos, lines, p!.color) : [];
  const arrows: Arrow[] = answer && answer !== 'checking' ? [{ uci: answer.uci, brush: answer.verdict === 'mistake' ? 'red' : answer.verdict === 'good' ? 'green' : 'yellow' }, ...(shown[0] && shown[0].uci !== answer.uci ? [{ uci: shown[0].uci, brush: 'blue' as const }] : [])] : [];
  const lineText = p ? compactLine(p.sans, 0) : '';
  const good = results.filter((v) => v === 'good').length;

  return (
    <div className="col oob-page" style={{ gap: 12 }}>
      <div className="row">
        <a className="btn small" href={href('puzzles')}>
          ‹ Exercises
        </a>
        <h1 style={{ margin: 0, fontSize: 20 }}>Out of book</h1>
        <span className="spacer" />
        <span className="muted small">{done ? `${SET} of ${SET}` : `${round + 1} of ${SET}`}</span>
      </div>
      {done ? (
        <div className="panel col" style={{ gap: 10 }}>
          <h2 style={{ margin: 0 }}>
            {good} of {SET} good
          </h2>
          <div className="muted small">
            {results.filter((v) => v === 'playable').length} playable, {results.filter((v) => v === 'mistake').length} mistakes. Nothing was added to your file:
            these are for reading positions, not for learning lines.
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button
              className="primary"
              onClick={() => {
                setResults([]);
                setRound(0);
              }}
            >
              Another five
            </button>
            <a className="btn" href={href('puzzles')}>
              Back to Exercises
            </a>
          </div>
        </div>
      ) : cur === 'finding' ? (
        <div className="panel muted">Finding a rare reply in your openings…</div>
      ) : cur === 'none' ? (
        <div className="panel col" style={{ gap: 8 }}>
          <div>No position found. This needs chapters with lines and a Coverage run (it runs by itself), and Lichess's explorer.</div>
          <button className="small" onClick={() => setAttempt((a) => a + 1)}>
            Try again
          </button>
        </div>
      ) : (
        p &&
        pos && (
          <div className="oob-layout">
            <div className="oob-board">
              <Board pos={pos} orientation={p.color} interactive={!answer} lastMove={p.reply.move.uci} onMove={(u) => void onMove(u)} arrows={arrows} />
            </div>
            <div className="col" style={{ gap: 10 }}>
              <div className="panel col" style={{ gap: 6 }}>
                <div className="mono small">{lineText}</div>
                <div className="small">
                  <b>{p.reply.move.san}</b> takes you out of your lines: {Math.round(p.reply.share * 1000) / 10}% of games here, about 1 in{' '}
                  {Math.round(1 / Math.max(p.reply.reach, 1e-6)).toLocaleString()} overall. Your move.
                </div>
              </div>
              {!answer && (
                <div className="panel col" style={{ gap: 8 }}>
                  <div className="small muted">Read it first: who has the better of each? Then play the move that attacks what they have or builds on what you have.</div>
                  <FactorRead read={read} onChange={setRead} />
                </div>
              )}
              {answer === 'checking' && <div className="panel muted small">Asking the engine…</div>}
              {answer && answer !== 'checking' && (
                <div className={`feedback ${answer.verdict === 'mistake' ? 'bad' : answer.verdict === 'good' ? 'good' : 'hint'}`}>
                  <b>
                    {VERDICT_TEXT[answer.verdict]}: {answer.san}
                  </b>
                  {answer.verdict !== 'good' && answer.lost > 0 && <span> — {answer.lost.toFixed(1)} pawns worse than the best.</span>}
                  {shown.length > 0 && (
                    <div className="small" style={{ marginTop: 4 }}>
                      Engine:{' '}
                      {shown.map((m, i) => (
                        <span key={m.uci}>
                          {i ? ' · ' : ''}
                          <b>{m.san}</b> {m.text}
                        </span>
                      ))}
                    </div>
                  )}
                  <div style={{ marginTop: 8 }}>
                    <button className="primary small" onClick={() => setRound((r) => r + 1)}>
                      {round + 1 >= SET ? 'See how it went' : 'Next'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )
      )}
    </div>
  );
}
