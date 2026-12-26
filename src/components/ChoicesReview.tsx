import { useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../db/db';
import { deleteUnionMove, setShare } from '../db/repertoire';
import { choicePositions, evenSplit, movesWith, shareChange, sharesSettled, type ChoicePosition } from '../lib/choices';
import { myShares, oneIn, pct } from '../lib/coverage';
import { formatLine, moveNumberPrefix } from '../lib/chess';
import { sanWithGlyphs } from '../lib/annotations';
import { isNew } from '../lib/srs';
import type { RepGraph } from '../lib/graph';
import type { RepMove, ReviewCard } from '../lib/types';
import type { Color } from '../lib/chess';
import { useSettings } from '../db/settings';
import { SavedText } from './NoteText';
import { lichessParams } from '../services/coverage';
import { paramsLabel } from '../services/explorer';
import { HowCounted } from './HowCounted';
import { useWeights, useYourResults, WeighLine } from './Weigh';
import { Chip } from './ui';

/** The choices for how often you play a move, as in its menu (1 in N of your games there). */
const HOW_OFTEN = [3, 5, 10, 20];

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const added = (at: number) => {
  const d = new Date(at);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
};

/**
 * Your choices, one position at a time: where you play more than one move (a chapter's alternatives,
 * or a different move in each of two chapters, which reach the same position), each
 * move with the chapters it's in, whether you've learned it, when it was added and its notes. Keep
 * the ones you'll play, drop the rest (with the lines only they lead to), or keep several and say how
 * often you play each. It sits in the builder of all a color's chapters, so the board, the explorers,
 * Stockfish and coverage are all there for the position.
 */
export function ChoicesReview({
  graph,
  chapterName,
  chapter,
  probs,
  threshold,
  cardOf,
  boardKey,
  show,
  onClose,
}: {
  /** All the color's chapters, as the builder shows them. */
  graph: RepGraph;
  chapterName: (id: string) => string;
  /** Started from a chapter: its positions first (and only, until you say all). */
  chapter?: string;
  /** How often each position comes up (the color's coverage run): the likeliest first. */
  probs?: Readonly<Record<string, number>>;
  /** Your coverage goal (1 in N games), for what there is to know under each move. */
  threshold: number;
  cardOf: (m: RepMove) => ReviewCard | undefined;
  /** The position on the board. */
  boardKey: string;
  /** Put a line (from the start) on the board. */
  show: (sans: string[]) => void;
  onClose: () => void;
}) {
  const [only, setOnly] = useState(chapter);
  const [at, setAt] = useState<string | null>();
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [history, setHistory] = useState<string[]>([]);
  const [note, setNote] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Each position from the top (the panel scrolls on its own in the studio).
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (box.current) box.current.scrollTop = 0;
  }, [at]);
  const list = useMemo(() => choicePositions(graph, { chapter: only, probs }), [graph, only, probs]);
  // The order you go through them in is the one they had when you started (or changed which): a
  // coverage run finishing after you say how often you play something doesn't reshuffle them.
  const [order, setOrder] = useState<ReadonlyMap<string, number>>();
  useEffect(() => {
    if (!order && list.length) setOrder(new Map(list.map((c, i) => [c.key, i])));
  }, [order, list]);
  const rank = (c: ChoicePosition) => order?.get(c.key) ?? Infinity;
  const left = list.filter((c) => !c.settled && !skipped.has(c.key) && c.key !== at).sort((a, b) => rank(a) - rank(b) || a.path.length - b.path.length);
  const cur = at ? list.find((c) => c.key === at) : undefined;
  const sansOf = (c: ChoicePosition) => c.path.map((m) => m.san);
  const go = (c: ChoicePosition | undefined, back = false) => {
    if (at && !back) setHistory((h) => [...h, at]);
    setAt(c ? c.key : null);
    if (c) show(sansOf(c));
  };
  // Start at the first; and once a position has only one move left (you dropped the others), on to the next.
  useEffect(() => {
    if (at === undefined && order) go(left[0]);
    else if (at && !cur && order) go(left[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, cur, order]);

  const pick = (id: string | undefined) => {
    setOnly(id);
    setOrder(undefined);
    setAt(undefined);
    setHistory([]);
    setNote(undefined);
  };
  const moves = cur?.options.map((o) => o.move) ?? [];
  const shares = myShares(moves);
  const even = evenSplit(shares);
  const write = async (next: (number | undefined)[]) => {
    setBusy(true);
    try {
      for (let j = 0; j < moves.length; j++) if (next[j] !== moves[j].share) await setShare(moves[j], next[j]);
    } finally {
      setBusy(false);
    }
  };
  const drop = async (m: RepMove) => {
    const n = movesWith(graph, m.id);
    const where = cur!.options.find((o) => o.move === m)!.chapters.map((id) => `“${chapterName(id)}”`).join(' and ');
    if (n > 1 && !confirm(`Drop ${m.san} and the ${plural(n - 1, 'move')} only it leads to, from ${where}? Your progress on moves other chapters have stays.`)) return;
    setBusy(true);
    try {
      await deleteUnionMove(m);
      setNote(`Dropped ${m.san}${n > 1 ? ` and ${plural(n - 1, 'move')} after it` : ''}.`);
    } finally {
      setBusy(false);
    }
  };
  const keepAll = async () => {
    if (!cur) return;
    // Kept as they are, evenly unless you've said: written out, so it doesn't come up again. (As saved:
    // a "1 in 10" picked a moment ago may not have reached the board's graph yet.)
    const saved = await db.moves.where('fromKey').equals(cur.key).filter((m) => m.mine && !m.noTrain).toArray();
    const settled = sharesSettled(moves.map((m) => saved.find((x) => x.san === m.san) ?? m));
    if (!settled) await write(shareChange(moves, 0, 'even'));
    setNote(undefined);
    go(left[0]);
  };

  const scope = chapter && (
    <div className="segmented choices-scope" role="group" aria-label="Which chapters">
      <button className={`small ${only ? 'active' : ''}`} onClick={() => pick(chapter)}>
        “{chapterName(chapter)}”
      </button>
      <button className={`small ${only ? '' : 'active'}`} onClick={() => pick(undefined)}>
        All chapters
      </button>
    </div>
  );
  const prob = cur ? probs?.[cur.key] : undefined;
  // Each move weighed against the others: at your level, by the engine, to learn, in your games.
  const color: Color = graph.color;
  const settings = useSettings();
  const { weights, loading, error } = useWeights({
    graph,
    fenKey: cur?.key ?? '',
    sans: moves.map((m) => m.san),
    color,
    reach: prob,
    threshold,
    isLearned: (m) => {
      const c = cardOf(m);
      return !!c && !isNew(c);
    },
    enabled: !!cur,
  });
  const yours = useYourResults(color, cur?.key ?? '');
  const level = paramsLabel(lichessParams(settings));

  return (
    <div className="panel choices-panel" ref={box}>
      <div className="row">
        <h3 style={{ margin: 0 }}>Your choices</h3>
        {cur && <span className="muted small">{left.length ? `${plural(left.length, 'more position')} after this` : 'the last one'}</span>}
        <span className="spacer" />
        <button className="small" onClick={onClose}>
          Done
        </button>
      </div>
      {scope}
      {note && <div className="muted small">{note}</div>}
      {!order && list.length === 0 ? (
        <div className="small">
          <b>Nothing to choose.</b>{' '}
          <span className="muted">You play one move in every position{only ? ` of “${chapterName(only)}”` : ''}, or you've said how often you play each.</span>
        </div>
      ) : !cur ? (
        at === null ? (
          <div className="small">
            <b>That's all of them.</b>{' '}
            <span className="muted">Every position where you play more than one move{only ? ` in “${chapterName(only)}”` : ''} is settled{skipped.size ? `, apart from ${plural(skipped.size, 'one')} you skipped` : ''}.</span>{' '}
            {skipped.size > 0 && (
              <button
                className="linklike"
                onClick={() => {
                  const first = list.find((c) => skipped.has(c.key));
                  setSkipped(new Set());
                  go(first);
                }}
              >
                Go through those
              </button>
            )}
          </div>
        ) : (
          <div className="muted small">…</div>
        )
      ) : (
        <>
          <div className="small choices-where">
            {cur.path.length ? <span className="mono">{formatLine(sansOf(cur))}</span> : <span>The starting position</span>}
            {prob !== undefined && prob > 0 && <span className="muted"> · comes up {prob >= 1 / 1.05 ? 'every game' : `in ${oneIn(prob)} games`}</span>}
            {boardKey !== cur.key && (
              <>
                {' '}
                <button className="linklike" onClick={() => show(sansOf(cur))}>
                  Back to it
                </button>
              </>
            )}
          </div>
          <div className="muted small" title="The board, the explorers and Stockfish are all on this position: tap a move to look at the line after it">
            You play {moves.length} moves here{new Set(cur.options.flatMap((o) => o.chapters)).size > 1 ? ', from different chapters' : ''}. Keep the ones you'll play.
          </div>
          <ul className="choice-options">
            {cur.options.map((o, i) => {
              const m = o.move;
              const card = cardOf(m);
              const after = movesWith(graph, m.id) - 1;
              const n = m.share !== undefined && !even ? Math.round(1 / m.share) : undefined;
              const others = cur.options.some((x, j) => j !== i && x.move.share !== undefined);
              return (
                <li key={m.id} className="choice-option">
                  <div className="row choice-head">
                    <button className="linklike choice-san" title="Look at the line after it" onClick={() => show([...sansOf(cur), m.san])}>
                      {moveNumberPrefix(cur.path.length, true)}
                      {sanWithGlyphs(m.san, m.glyphs)}
                    </button>
                    <span className="small">{pct(shares[i], shares[i] < 0.1 ? 1 : 0)}</span>
                    <span className="spacer" />
                    <select
                      className="small"
                      value={n && HOW_OFTEN.includes(n) ? String(n) : n ? 'other' : ''}
                      disabled={busy}
                      aria-label={`How often you play ${m.san} here`}
                      title="How often you play it here: coverage counts your games in this position between your moves by it"
                      onChange={(e) => void write(shareChange(moves, i, e.target.value === '' ? undefined : 1 / Number(e.target.value)))}
                    >
                      <option value="">{others ? 'The rest' : 'Evenly'}</option>
                      {n && !HOW_OFTEN.includes(n) && <option value="other">1 in {n}</option>}
                      {HOW_OFTEN.map((c) => (
                        <option key={c} value={c}>
                          1 in {c}
                        </option>
                      ))}
                    </select>
                    <button className="small ghost danger" disabled={busy} onClick={() => void drop(m)} title="Delete it, and the moves only it leads to, from every chapter it's in">
                      Drop
                    </button>
                  </div>
                  <div className="muted small choice-meta">
                    {o.chapters.map((id) => (
                      <Chip key={id}>{chapterName(id)}</Chip>
                    ))}{' '}
                    {card ? (isNew(card) ? 'not learned yet' : 'learned') : ''} · added {added(m.createdAt)}
                    {after > 0 && ` · ${plural(after, 'move')} after it`}
                  </div>
                  <WeighLine move={m} weight={weights.get(m.san)} you={yours?.get(m.san)} loading={loading} params={level} />
                  {m.comment?.trim() && <div className="small choice-note"><SavedText text={m.comment} move={m} orientation={color} /></div>}
                  {m.plan?.trim() && (
                    <div className="small choice-note">
                      <b>Plan:</b> <SavedText text={m.plan} move={m} orientation={color} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {error && <div className="muted small">{error}</div>}
          <div className="how-row">
            <HowCounted label="How are these weighed?">
              <b>At your level</b>: your expected score with the move against {level} (Settings → Training: your rating and speeds). For your own moves it follows your
              lines after it: your moves as often as you play each, their replies as often as the database has them, and the database's result where your
              lines end or get rarer than your goal. A result from few games is pulled toward the position's average, so a move tried four times can't
              look like a sure win. <b>Engine</b>: how much the move gives up against the engine's best here, by Lichess's cloud analysis (a tenth of a
              pawn counts as equal; +5 and +7 count the same). A gambit or a practical choice can be worth it: mark it <i>on purpose</i> and it stops
              being pointed out. <b>To know</b>: your moves under it that come up in at least 1 in your goal's games, as if you always played it here, and
              how many of them you've learned; <i>open</i> counts the replies still without an answer. <b>Your games</b>: how you've scored with it here
              (the My games tab's period).
            </HowCounted>
          </div>
          <div className="row">
            <button className="small ghost" disabled={!history.some((k) => list.some((c) => c.key === k))} onClick={() => {
              const h = [...history];
              let prev: ChoicePosition | undefined;
              while (h.length && !prev) prev = list.find((c) => c.key === h.pop());
              setHistory(h);
              if (prev) {
                setSkipped((s) => new Set([...s].filter((k) => k !== prev!.key)));
                go(prev, true);
              }
            }}>
              ← Back
            </button>
            <button
              className="small ghost"
              onClick={() => {
                setSkipped((s) => new Set(s).add(cur.key));
                setNote(undefined);
                go(left[0]);
              }}
            >
              Skip for now
            </button>
            <span className="spacer" />
            <button className="primary small" disabled={busy} onClick={() => void keepAll()}>
              {cur.settled ? 'Next →' : `Keep ${moves.length === 2 ? 'both' : `all ${moves.length}`}${even ? ', evenly' : ''} →`}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
