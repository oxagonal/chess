/**
 * Out of book (Study → Openings): positions from your own openings right after an opponent's rare reply — a
 * move your lines don't have, rarer than your goal (Lichess games at your rating). Read it by the
 * five factors (lib/outOfBook), then play a move: within half a pawn of the engine's best is good.
 * Five a set; nothing is scheduled. After each, a move can go into your file if you want it there
 * (the engine's best when yours wasn't, or yours), with your read as its note: the one-move rule.
 * A rare position's move isn't drilled (Learn takes moves as common as your goal). Build opens the
 * builder at the position (like Train's Edit line) and comes back; the set ends with a card for each
 * position. Counts as study (openings).
 */
import { useEffect, useMemo, useState } from 'react';
import { Board, type Arrow } from '../components/Board';
import { MiniBoard } from '../components/MiniBoard';
import { addToFile, engineMoves, FactorRead } from '../components/WorkItOut';
import { gapTarget } from '../db/repertoire';
import { useActivityClock } from '../hooks';
import { compactLine, playUci, posFromFen } from '../lib/chess';
import { forYou, readText, verdictOf, type Read, type Verdict } from '../lib/outOfBook';
import type { EngineLine } from '../services/engine';
import { bestMoves, findOutOfBook, moveScore, type OutOfBookPosition } from '../services/outOfBook';
import { href } from '../router';
import { PageHeader } from '../components/ui';
import { Builder } from './Repertoire';
import { friendlyError } from '../lib/friendlyError';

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

/** A position played this set: what you played, the engine's moves, your read, and what you added. */
interface Round {
  p: OutOfBookPosition;
  answer: Answer;
  shown: ReturnType<typeof engineMoves>;
  read: Read;
  added?: string;
}

/** What can go into your file: the engine's best when yours wasn't good (and yours too, if it was playable), else yours. */
function offersFor(answer: Answer, shown: Round['shown']): { san: string; label: string }[] {
  if (answer.verdict === 'good') return [{ san: answer.san, label: '' }];
  const out = shown[0] ? [{ san: shown[0].san, label: ' (the best)' }] : [];
  if (answer.verdict === 'playable' && answer.san !== shown[0]?.san) out.push({ san: answer.san, label: ' (yours)' });
  return out;
}

export function OutOfBookPage() {
  useActivityClock({ third: 'study', topic: 'openings', what: 'out-of-book' });
  const [round, setRound] = useState(0);
  const [history, setHistory] = useState<Round[]>([]);
  const [cur, setCur] = useState<OutOfBookPosition | 'finding' | 'none'>('finding');
  const [lines, setLines] = useState<EngineLine[] | undefined>();
  const [read, setRead] = useState<Read>({});
  const [answer, setAnswer] = useState<Answer | 'checking'>();
  const [attempt, setAttempt] = useState(0);
  const [addError, setAddError] = useState<string>();
  // The builder open at a position (its chapter, or all of the color's), over the exercise.
  const [building, setBuilding] = useState<{ repId: string; line: string }>();

  // A position for this round, and the engine's best moves for it (asked at once, so they're ready).
  useEffect(() => {
    if (round >= SET) return;
    const c = new AbortController();
    setCur('finding');
    setLines(undefined);
    setRead({});
    setAnswer(undefined);
    setAddError(undefined);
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
    const moves = engineMoves(pos, l, p.color);
    const best = moves[0]?.score;
    const mine = await moveScore(p.key, r.uci, l).catch(() => undefined);
    const yours = mine === undefined ? undefined : forYou(mine, p.color);
    const lost = best !== undefined && yours !== undefined ? Math.max(0, best - yours) : 0;
    const verdict = best === undefined || yours === undefined ? 'playable' : verdictOf(lost);
    const a: Answer = { san: r.san, uci: r.uci, verdict, lost: lost / 100 };
    setAnswer(a);
    setHistory((h) => [...h, { p, answer: a, shown: moves, read }]);
  };

  // Add a move of a round's position to your file (with your read then as its note).
  const add = async (i: number, san: string) => {
    const r = history[i];
    if (!r) return;
    setAddError(undefined);
    try {
      if ((await addToFile(r.p.color, r.p.sans, r.p.key, san, readText(r.read, ''))).where === 'added') setHistory((h) => h.map((x, k) => (k === i ? { ...x, added: san } : x)));
    } catch (e) {
      setAddError(friendlyError(e, 'your openings'));
    }
  };
  // The builder at a position: in the chapter whose lines lead there (or all of the color's chapters).
  const build = async (q: OutOfBookPosition) => {
    const t = await gapTarget(q.color, q.sans);
    setBuilding({ repId: t.id, line: t.line.join(' ') });
  };

  if (building) return <Builder key={building.line} repId={building.repId} initialLine={building.line} onDone={() => setBuilding(undefined)} doneLabel="Back to Out of book →" />;

  const done = round >= SET;
  const now = answer && answer !== 'checking' ? history[history.length - 1] : undefined;
  const shown = now?.shown ?? [];
  const arrows: Arrow[] =
    answer && answer !== 'checking'
      ? [{ uci: answer.uci, brush: answer.verdict === 'mistake' ? 'red' : answer.verdict === 'good' ? 'green' : 'yellow' }, ...(shown[0] && shown[0].uci !== answer.uci ? [{ uci: shown[0].uci, brush: 'blue' as const }] : [])]
      : [];
  const lineText = p ? compactLine(p.sans, 0) : '';
  const count = (v: Verdict) => history.filter((h) => h.answer.verdict === v).length;
  const addedCount = history.filter((h) => h.added).length;
  const buildButton = (q: OutOfBookPosition, primary = false) => (
    <button className={`small ${primary ? '' : 'ghost'}`} onClick={() => void build(q)} title="Open the builder at this position (then come back here)">
      Build
    </button>
  );

  return (
    <div className="col oob-page" style={{ gap: 12 }}>
      <PageHeader
        back={{ href: href('repertoire'), label: 'Openings' }}
        title="Out of book"
        // (Not while there's no position to count.)
        action={(done || cur !== 'none') && <span className="muted small">{done ? `${SET} of ${SET}` : `${round + 1} of ${SET}`}</span>}
      />
      {done ? (
        <div className="col" style={{ gap: 12 }}>
          <div className="panel col" style={{ gap: 10 }}>
            <h2 style={{ margin: 0 }}>
              {count('good')} of {SET} good
            </h2>
            <div className="muted small">
              {count('playable')} playable, {count('mistake')} {count('mistake') === 1 ? 'mistake' : 'mistakes'}.{' '}
              {addedCount ? `${addedCount} added to your file (a rare position's move stays there without being drilled).` : 'Nothing added to your file yet: you can below.'}
            </div>
            <div className="row" style={{ gap: 8 }}>
              <button
                className="primary"
                onClick={() => {
                  setHistory([]);
                  setRound(0);
                }}
              >
                Another five
              </button>
              <a className="btn" href={href('repertoire')}>
                Back to Openings
              </a>
            </div>
          </div>
          {addError && <div className="warn-text small">{addError}</div>}
          <div className="miss-cards oob-cards">
            {history.map((r, i) => (
              <RoundCard key={`${r.p.key}|${i}`} r={r} onAdd={(san) => void add(i, san)} build={buildButton(r.p)} />
            ))}
          </div>
        </div>
      ) : cur === 'finding' ? (
        <div className="panel muted">Finding a rare reply in your openings…</div>
      ) : cur === 'none' ? (
        <div className="panel col" style={{ gap: 8 }}>
          <div>No position found. This needs chapters with lines and a Coverage run (it runs by itself), and Lichess's explorer.</div>
          <button className="small" style={{ alignSelf: 'flex-start' }} onClick={() => setAttempt((a) => a + 1)}>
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
                <div className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
                  <div className="mono small" style={{ flex: 1, minWidth: 0 }}>
                    {lineText}
                  </div>
                  {buildButton(p)}
                </div>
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
              {answer && answer !== 'checking' && now && (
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
                  <div className="row" style={{ marginTop: 8, gap: 6, flexWrap: 'wrap' }}>
                    <button className="primary small" onClick={() => setRound((r) => r + 1)}>
                      {round + 1 >= SET ? 'See how it went' : 'Next'}
                    </button>
                    {!now.added &&
                      offersFor(answer, shown).map((o) => (
                        <button key={o.san} className="small" onClick={() => void add(history.length - 1, o.san)} title="Into the chapter whose lines lead here, with your read as its note">
                          Add {o.san}
                          {o.label} to your file
                        </button>
                      ))}
                  </div>
                  {now.added && (
                    <div className="good-text small" style={{ marginTop: 6 }}>
                      ✓ {now.added} is in your file{readText(now.read, '') ? ', with your read as its note' : ''}.
                    </div>
                  )}
                  {addError && (
                    <div className="warn-text small" style={{ marginTop: 6 }}>
                      {addError}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )
      )}
    </div>
  );
}

/** A position of the set, as a card: the board, how you got there, your move, the engine's, and what you can do with it. */
function RoundCard({ r, onAdd, build }: { r: Round; onAdd: (san: string) => void; build: React.ReactNode }) {
  const pos = useMemo(() => posFromFen(r.p.key), [r.p.key]);
  const from = Math.max(0, r.p.sans.length - 4);
  const best = r.shown[0];
  return (
    <div className="miss-card">
      {pos && <MiniBoard pos={pos} orientation={r.p.color} lastMove={r.p.reply.move.uci} size={116} />}
      <div className="col miss-text">
        <div className="mono muted">
          {from > 0 ? '… ' : ''}
          {compactLine(r.p.sans.slice(from), from)}
        </div>
        <div>
          <b className={r.answer.verdict === 'mistake' ? 'bad-text' : r.answer.verdict === 'good' ? 'good-text' : 'warn-text'}>
            {VERDICT_TEXT[r.answer.verdict]}: {r.answer.san}
          </b>
          {r.answer.verdict !== 'good' && r.answer.lost > 0 && <span className="muted"> ({r.answer.lost.toFixed(1)} worse)</span>}
        </div>
        {best && (
          <div>
            <span className="muted">Engine:</span> <b>{best.san}</b> {best.text}
          </div>
        )}
        <div className="miss-links row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {r.added ? (
            <span className="good-text">✓ {r.added} in your file</span>
          ) : (
            offersFor(r.answer, r.shown).map((o) => (
              <button key={o.san} className="small" onClick={() => onAdd(o.san)} title="Into the chapter whose lines lead here, with your read as its note">
                Add {o.san}
                {o.label}
              </button>
            ))
          )}
          {build}
        </div>
      </div>
    </div>
  );
}
