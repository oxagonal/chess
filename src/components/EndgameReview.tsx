/**
 * An endgame drill's tries, reviewed (the analysis board's Review tab): each try apart, your moves
 * marked (inaccuracy ?!, mistake ?, blunder ??: a slip you took back in a drill, or a practical drill's
 * moves judged afterwards by the tablebase or Stockfish), and the four questions at every mistake and
 * blunder, as in a game's review. Tapping a move shows its position on the analysis board.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { db } from '../db/db';
import { moveNumberPrefix, playUci, type Color } from '../lib/chess';
import { judgedMoves, marksText, tryMoments, type EndgameTry, type TryMoment } from '../lib/endgameTries';
import { becameText } from '../lib/lessonAnswer';
import { formatEvalShort, JUDGEMENT_GLYPH } from '../lib/review';
import { isDone } from '../lib/threeWhys';
import { judgeTry, knowTry, saveTryThought, wantsJudging } from '../services/endgameTries';
import { ThreeWhys } from './ThreeWhys';

const RESULT: Record<EndgameTry['result'], string> = { done: 'Done', slipped: 'Slipped', 'given up': 'Given up' };
/** Tries shown to pick from (the newest). */
const SHOWN = 12;
/** Answered (or skipped, or set aside). */
const done = (th: Parameters<typeof isDone>[0]) => isDone(th) || !!th?.dropped;

/** The positions before each of a try's moves (and after the last). */
function positionsOf(t: EndgameTry): Chess[] {
  const setup = parseFen(t.fen);
  const start = setup.isOk ? Chess.fromSetup(setup.value) : undefined;
  if (!start?.isOk) return [];
  const out = [start.value];
  for (const uci of t.moves) {
    const p = playUci(out[out.length - 1], uci);
    if (!p) break;
    out.push(p.pos as Chess);
  }
  return out;
}

const when = (at: number) => {
  const d = new Date(at);
  const today = new Date().toDateString() === d.toDateString();
  return today ? `today ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

export function EndgameReview({
  drillId,
  current,
  startPly,
  orientation,
  stepped,
  onShow,
  finish,
}: {
  drillId: string;
  /** The try just made (opened first). */
  current?: string;
  /** Plies before the drill's start (for move numbers). */
  startPly: number;
  orientation: Color;
  /** One question at a time (a phone). */
  stepped?: boolean;
  /** Show a try's position on the analysis board: its moves from the start, the ones it went on with, and a move taken back there. */
  onShow: (moves: string[], rest: string[], slip?: string) => void;
  /** At the last mistake: what comes next, beside "That's every mistake". */
  finish?: ReactNode;
}) {
  const tries = useLiveQuery(() => db.endgameTries.where('drillId').equals(drillId).toArray(), [drillId]);
  const sorted = useMemo(() => (tries ?? []).slice().sort((a, b) => b.at - a.at), [tries]);
  const [picked, setPicked] = useState(current);
  const t = sorted.find((x) => x.id === picked) ?? sorted[0];
  // A practical drill's try not judged yet (the page closed while it was), or only at the old depth: now. Judged: the
  // move list marks its moves the same way.
  const [gaveUp, setGaveUp] = useState<string>();
  useEffect(() => {
    if (!t) return;
    if (!wantsJudging(t)) return knowTry(t);
    let off = false;
    const done = () => !off && setGaveUp(t.id);
    judgeTry(t.id).then(done, done);
    return () => {
      off = true;
    };
  }, [t]);
  const positions = useMemo(() => (t ? positionsOf(t) : []), [t?.id, t?.moves.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // (Being judged again: its old marks would change under you.)
  const shown = t && !(wantsJudging(t) && gaveUp !== t.id) ? t : undefined;
  const judged = shown ? judgedMoves(shown) : [];
  const ask = shown ? tryMoments(shown) : [];
  // The mistake whose questions are up (null: none, the last one was set aside).
  const [open, setOpen] = useState<string | null>();
  const firstOpen = ask.find((m) => !done(t?.thinking?.[m.key]))?.key;
  const activeKey = open === null ? undefined : (open ?? firstOpen);
  // (It stays open once it's up: three answers make it done, and the fourth question is still to come.)
  useEffect(() => {
    if (open === undefined && firstOpen) setOpen(firstOpen);
  }, [open, firstOpen]);
  const active = ask.find((m) => m.key === activeKey);
  if (!tries) return null;
  if (!t)
    return (
      <div className="panel endgame-review muted small">
        Your tries at this endgame show here once you've played one: each move that let it slip (or, in a practical endgame, every move judged afterwards), and the four questions at each mistake.
      </div>
    );
  const sanOf = (m: TryMoment) => (positions[m.at] ? playUci(positions[m.at], m.uci)?.san : undefined) ?? m.uci;
  const bestOf = (m: TryMoment) => (m.mark.best && positions[m.at] ? playUci(positions[m.at], m.mark.best)?.san : undefined);
  const show = (m: TryMoment) => onShow(t.moves.slice(0, m.at), t.moves.slice(m.at), m.slip ? m.uci : undefined);
  const judging = wantsJudging(t) && gaveUp !== t.id;
  const idx = active ? ask.indexOf(active) : -1;
  const next = idx >= 0 ? ask.slice(idx + 1).find((m) => !done(t.thinking?.[m.key])) : undefined;
  return (
    <div className="panel endgame-review col">
      {sorted.length > 1 && (
        <div className="eg-tries" role="tablist" aria-label="Your tries">
          {sorted.slice(0, SHOWN).map((x, i) => (
            <button
              key={x.id}
              role="tab"
              aria-selected={x.id === t.id}
              className={`eg-try ${x.id === t.id ? 'on' : ''}`}
              onClick={() => {
                setPicked(x.id);
                setOpen(undefined);
              }}
            >
              {i === 0 ? 'Latest' : when(x.at)}
            </button>
          ))}
        </div>
      )}
      <div className="small">
        <b>{RESULT[t.result]}</b>
        <span className="muted">
          {' '}
          · {when(t.at)} · {judging ? 'judging your moves…' : marksText(t)}
        </span>
      </div>
      {judged.length > 0 && (
        <div className="eg-marks">
          {judged.map((m) => {
            const best = bestOf(m);
            const why = m.mark.had && m.mark.left ? becameText(m.mark.had, m.mark.left) : m.mark.bestEval && m.mark.playedEval ? `${formatEvalShort(m.mark.bestEval)} to ${formatEvalShort(m.mark.playedEval)}` : '';
            return (
              <button key={m.key} className={`eg-mark ${m.mark.judgement} ${m.key === activeKey ? 'on' : ''}`} onClick={() => (show(m), setOpen(m.key))}>
                <span className="mono">
                  {moveNumberPrefix(startPly + m.at, true)}
                  {sanOf(m)}
                  {m.mark.judgement ? JUDGEMENT_GLYPH[m.mark.judgement] : ''}
                </span>
                <span className="muted small">
                  {m.slip ? ' taken back' : ''}
                  {why ? ` · ${why}` : ''}
                  {best ? ` · better: ${best}` : ''}
                </span>
                {done(t.thinking?.[m.key]) && <span className="good-text small"> ✓</span>}
              </button>
            );
          })}
        </div>
      )}
      {!judging && !judged.length && <div className="small muted">No inaccuracies, mistakes or blunders in this try.</div>}
      {active && positions[active.at] && (
        <ThreeWhys
          key={`${t.id}|${active.key}`}
          m={{ ply: startPly + active.at, judgement: active.mark.judgement, best: active.mark.best, loss: active.mark.loss }}
          best={active.mark.best}
          pos={positions[active.at]}
          played={sanOf(active)}
          bestEval={active.mark.bestEval}
          playedEval={active.mark.playedEval}
          thinking={t.thinking?.[active.key]}
          onSave={(patch) => {
            void saveTryThought(t.id, active.key, patch);
            if (patch.dropped) setOpen(next?.key ?? null);
          }}
          next={next && { ply: ask.indexOf(next), label: `${moveNumberPrefix(startPly + next.at, true)}${sanOf(next)}` }}
          onNext={(i) => {
            const m = ask[i];
            if (!m) return;
            show(m);
            setOpen(m.key);
          }}
          finish={
            <>
              <span className="small good-text">That's every mistake in this try.</span>
              {finish}
            </>
          }
          stepped={stepped}
          orientation={orientation}
        />
      )}
      {!active && !judging && finish && (
        <div className="row small">
          <span className="spacer" />
          {finish}
        </div>
      )}
    </div>
  );
}
