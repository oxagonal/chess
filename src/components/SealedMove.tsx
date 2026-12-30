/**
 * The sealed move on screen: the envelope your better move goes into (a review's "Find a better move first"), its
 * card while it's sealed, and the two moves side by side once it's open. What it does: services/sealedMoves.
 */
import { useEffect, useId, type ReactNode, type RefObject } from 'react';
import type { Color } from '../lib/chess';
import type { NoteContext } from '../lib/noteMoves';
import { formatEvalShort, type Score } from '../lib/review';
import type { OpenedMove, SealedMove } from '../services/sealedMoves';
import { NoteInput } from './NoteInput';

/** The flap's edge and the signature across it, one pen line. (Fischer signed the flap in 1972, as a security check.) */
const PEN =
  'M1 2.2C9 9 21 17 25.5 24C29.5 30.5 28.5 39 31.7 39C35.8 39 43 23.5 40.2 19.2C37.5 16 34 27.5 37 34.5C39 39.5 43 36 45 32C47 28 49 30 48 33C47 37 51 37 53 33C55 29 57 31 56 33.5C56 36.5 60.3 32 63.3 27C68 19 75 9.5 83 2.2';
/** Where it's cut open: along the top, so the signature stays whole. */
const CUT = 'M2 7L5 5.5L14 7.5L19 6L31 8L35 6.5L46 8.5L53 7L61 8L70 5.5L74 7L82 6';

/** `open`: cut along the top with your move (`san`) coming out over its top, so nothing below moves. `still`: already signed (no pen moving). */
export function Envelope({ open = false, still = false, san = '' }: { open?: boolean; still?: boolean; san?: string }) {
  const clip = useId();
  if (!open)
    return (
      <svg className={`envelope ${still ? 'still' : ''}`} viewBox="0 0 84 60" aria-hidden>
        <clipPath id={clip}>
          <rect x="2" y="2" width="80" height="56" rx="2" />
        </clipPath>
        <rect x="2" y="2" width="80" height="56" rx="2" className="env-paper" />
        <g clipPath={`url(#${clip})`}>
          <path d={`${PEN}V0H1Z`} className="env-flap" />
          <path d={PEN} pathLength={1} className="env-ink" />
        </g>
      </svg>
    );
  return (
    <svg className="envelope open still" viewBox="0 0 84 60" aria-hidden>
      <path d="M2 0L6 -1.5L13 0L25 -2.5L31 -1L40 -2L52 0L57 -1.5L66 0L72 -2L78 -.5L82 -1V20H2Z" className="env-back" />
      <g className="env-slip">
        <path d="M15 -13H69V30H15Z" />
        {/* (A long move, exd8=Q+, still fits the slip.) */}
        <text x="42" y="2" textAnchor="middle" fontSize={san.length <= 5 ? 13 : san.length === 6 ? 12 : 11}>
          {san}
        </text>
      </g>
      <clipPath id={clip}>
        <path d={`${CUT}V56Q82 58 80 58H4Q2 58 2 56Z`} />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        <path d="M0 0H84V60H0Z" className="env-paper" />
        <path d={`${PEN}V0H1Z`} className="env-flap" />
        <path d={CUT} className="env-cut" />
        <path d={PEN} pathLength={1} className="env-ink" />
      </g>
    </svg>
  );
}

/** The card while it's sealed: the envelope, your idea if you want to write it, and Open it. */
export function SealedCard({
  cardRef,
  head,
  sealed,
  opening,
  failed,
  ctx,
  orientation,
  onWhy,
  onOpen,
  onTakeBack,
}: {
  cardRef: RefObject<HTMLDivElement | null>;
  head: ReactNode;
  sealed: SealedMove;
  opening: boolean;
  /** Stockfish didn't answer: still sealed, to try again. */
  failed: boolean;
  ctx?: NoteContext;
  orientation: Color;
  onWhy: (why: string) => void;
  onOpen: () => void;
  onTakeBack: () => void;
}) {
  // Sealed with the card scrolled out of its pane: it comes into view.
  // (In braces: newer Chromes answer scrollIntoView with a promise, and an effect mustn't return one.)
  useEffect(() => {
    cardRef.current?.scrollIntoView({ block: 'nearest' });
  }, [cardRef]);
  return (
    <div className="whys col sealed-card" ref={cardRef} data-typing-with>
      {head}
      <div className="sealed-row" role="status">
        <Envelope open={opening} san={sealed.san} />
        <div className="col sealed-says">
          <b>{opening ? 'Opening it…' : 'Your move is sealed'}</b>
          <span className="muted small">{opening ? 'Stockfish is looking at your move.' : failed ? "Stockfish didn't answer. Open it again." : "Stockfish hasn't seen it yet."}</span>
        </div>
      </div>
      <NoteInput
        ctx={ctx}
        orientation={orientation}
        className="whys-box"
        rows={1}
        value={sealed.why}
        readOnly={opening}
        onChange={(e) => onWhy(e.target.value)}
        placeholder="What's the idea? (optional)"
        aria-label="The idea behind your move"
        enterKeyHint="go"
        onKeyDown={(e) => {
          if (e.key === 'Escape') return e.currentTarget.blur();
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (!opening) onOpen();
        }}
      />
      <div className="row small whys-foot">
        <button className="small ghost" onClick={onTakeBack} disabled={opening}>
          Take it back
        </button>
        <span className="spacer" />
        {/* (The box keeps the cursor until it's pressed: a phone's keyboard closing would move the button away.) */}
        <button className="small primary next-step" onMouseDown={(e) => e.preventDefault()} onClick={onOpen} disabled={opening}>
          {opening ? 'Opening…' : 'Open it'}
        </button>
      </div>
    </div>
  );
}

const slipEval = (e: Score | undefined) => e && <span className="slip-eval">{formatEvalShort(e)}</span>;

/**
 * Opened: your move and Stockfish's side by side, over the moment's questions. `took`: the game's move and how long
 * you took over it, where the line that says so has no room under them (a phone).
 */
export function OpenedSlips({ opened: o, number, best, took, again }: { opened: OpenedMove; number: string; best?: string; took?: { san: string; time: string }; again?: ReactNode }) {
  return (
    <div className="slips-box">
      <div className="slips">
        <div className="slip yours">
          <span className="slip-who">You sealed</span>
          <b className="slip-move">
            {number}
            {o.san}
          </b>
          {slipEval(o.mine)}
          {o.why.trim() && <span className="slip-why">{o.why.trim()}</span>}
        </div>
        {!o.same && best && (
          <div className="slip">
            <span className="slip-who">Stockfish</span>
            <b className="slip-move">
              {number}
              {best}
            </b>
            {slipEval(o.ref)}
          </div>
        )}
      </div>
      <div className="small">
        {o.ok ? (
          <b className="good-text">{o.same ? 'The same move Stockfish picks.' : 'Yours holds too.'}</b>
        ) : (
          <span className="muted">
            {/* (One line on a phone, the time in it.) */}
            {o.again && (took ? `Your move from the game (${took.time}). ` : "That's your move from the game. ")}
            {best ?? "Stockfish's move"} was stronger.
          </span>
        )}
        {took && !o.again && (
          <span className="muted">
            {' '}
            {took.san} took you {took.time}.
          </span>
        )}
      </div>
      {again}
    </div>
  );
}
