import { useEffect, useRef, useState } from 'react';
import { ACTION_ICONS, BAR_ICONS, ChessableMark, LichessMark } from './icons';
import type { Position } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import type { Color } from '../lib/chess';

/**
 * The position's full FEN. Positions are often rebuilt from a 4-field key (no move counters), so the
 * move number comes from `ply` (moves played to get here) when it's known.
 */
export function fullFen(pos: Position, ply?: number): string {
  const setup = pos.toSetup();
  return makeFen(ply === undefined ? setup : { ...setup, fullmoves: Math.floor(ply / 2) + 1 });
}

export function lichessAnalysisUrl(fen: string, orientation: Color): string {
  return `https://lichess.org/analysis/standard/${fen.replace(/ /g, '_')}?color=${orientation}`;
}

/**
 * Chessable's opening explorer. Its address takes no position (none is documented), so opening it
 * from here copies the FEN first: paste it into the explorer's FEN box.
 */
export const CHESSABLE_EXPLORER = 'https://www.chessable.com/explorer/';

/** Copy text: the clipboard API where allowed, else select the shown text and use the copy command. */
export async function copyText(text: string, shown: HTMLElement | null): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    if (!shown) return false;
    const range = document.createRange();
    range.selectNodeContents(shown);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    try {
      return document.execCommand('copy');
    } catch {
      return false; // it's selected: the button says to copy it by hand
    }
  }
}

/**
 * Under a board: "Analyze on Lichess", Chessable's explorer (the FEN copied as it opens), and the
 * position's FEN with a Copy button.
 */
export function PositionTools({ pos, ply, orientation }: { pos: Position; ply?: number; orientation: Color }) {
  const fen = fullFen(pos, ply);
  const field = useRef<HTMLSpanElement>(null);
  const [copied, setCopied] = useState<'yes' | 'no' | 'chessable' | null>(null);
  useEffect(() => setCopied(null), [fen]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <div className="row position-tools">
      <a className="btn small" href={lichessAnalysisUrl(fen, orientation)} target="_blank" rel="noreferrer" title="Open this position on the Lichess analysis board (new tab)">
        <span className="hide-sm">Analyze on </span>Lichess ↗
      </a>
      {/* Copies the FEN as it opens (the copy starts within the tap, as browsers require). */}
      <a
        className={`btn small ${copied === 'chessable' ? 'copied' : ''}`}
        href={CHESSABLE_EXPLORER}
        target="_blank"
        rel="noreferrer"
        title="Copy this position's FEN and open Chessable's opening explorer (new tab): paste it into its FEN box"
        onClick={() => void copyText(fen, field.current).then((ok) => setCopied(ok ? 'chessable' : 'no'))}
      >
        {copied === 'chessable' ? 'FEN copied: paste it' : 'Chessable ↗'}
      </a>
      {/* Text, not a field: a tap selects all of it, and iPhones don't zoom in as they do for small fields. */}
      <span ref={field} className="fen-field mono" title={fen} aria-label="FEN of this position">
        {fen}
      </span>
      <button
        className={`small ${copied === 'yes' ? 'copied' : ''}`}
        title="Copy the FEN — e.g. to paste into Chessable's search"
        onClick={async () => setCopied((await copyText(fen, field.current)) ? 'yes' : 'no')}
      >
        {copied === 'yes' ? (
          'Copied ✓'
        ) : copied === 'no' ? (
          'Select & copy'
        ) : (
          <>
            Copy<span className="hide-sm"> FEN</span>
          </>
        )}
      </button>
    </div>
  );
}

/**
 * The same as menu items (the phone's ⋯ menus): Analyze on Lichess, and Copy FEN — which stays open
 * to say it copied. `play`: the position played out (pages/PlayOut), where the board has it.
 */
export const PLAY_TITLE = 'Play on from this position, against Maia or Stockfish';
export function PositionMenuItems({ pos, ply, orientation, chessable = true, play }: { pos: Position; ply?: number; orientation: Color; chessable?: boolean; play?: string }) {
  const fen = fullFen(pos, ply);
  const [copied, setCopied] = useState(false);
  return (
    <>
      {play && !pos.isEnd() && (
        <button onClick={() => (window.location.hash = play)} title={PLAY_TITLE}>
          Play it out
        </button>
      )}
      <button onClick={() => window.open(lichessAnalysisUrl(fen, orientation), '_blank', 'noreferrer')}>Analyze on Lichess ↗</button>
      {chessable && <ChessableMenuItem pos={pos} ply={ply} />}
      <button
        title={fen}
        onClick={async (e) => {
          e.stopPropagation();
          setCopied(await copyText(fen, null));
        }}
      >
        {copied ? 'Copied ✓' : 'Copy FEN'}
      </button>
    </>
  );
}

/** A menu's Chessable explorer: it copies the position's FEN as it opens (paste it into its FEN box). */
export function ChessableMenuItem({ pos, ply }: { pos: Position; ply?: number }) {
  return (
    <button
      title="Copies this position's FEN and opens Chessable's opening explorer: paste it into its FEN box"
      onClick={() => {
        void copyText(fullFen(pos, ply), null);
        window.open(CHESSABLE_EXPLORER, '_blank', 'noreferrer');
        markChessableOpen();
      }}
    >
      Chessable explorer ↗ (copies the FEN)
    </button>
  );
}

/**
 * Under a studio's board on a computer or iPad: Lichess's analysis board, Chessable's explorer (it copies the
 * FEN as it opens: paste it there) and Copy FEN, as three small buttons side by side, each with its word when
 * there's room (the phone's slim buttons, in a row). Each one does one thing, so none of them hides another.
 * `play`: the position played out (pages/PlayOut), first.
 */
export function PositionButtons({ pos, ply, orientation, className = '', play }: { pos: Position; ply?: number; orientation: Color; className?: string; play?: string }) {
  const fen = fullFen(pos, ply);
  const [copied, setCopied] = useState<'fen' | 'chessable' | 'no' | null>(null);
  useEffect(() => setCopied(null), [fen]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <span className={`pos-btns ${className}`}>
      {play && !pos.isEnd() && (
        <a className="pos-btn" href={play} title={PLAY_TITLE} aria-label="Play it out">
          {ACTION_ICONS.play}
          <span className="pos-btn-word">Play</span>
        </a>
      )}
      <a className="pos-btn lichess" href={lichessAnalysisUrl(fen, orientation)} target="_blank" rel="noreferrer" title="Analyze this position on Lichess (new tab)" aria-label="Analyze on Lichess">
        <LichessMark size={19} />
        <span className="pos-btn-word">Lichess</span>
      </a>
      {/* (The copy starts within the click, as browsers require, before the new tab takes over.) */}
      <a
        className={`pos-btn chessable ${copied === 'chessable' ? 'done' : ''}`}
        href={CHESSABLE_EXPLORER}
        target="_blank"
        rel="noreferrer"
        title="Copy this position's FEN and open Chessable's opening explorer (new tab): paste it into its FEN box"
        aria-label="Chessable (copies the FEN)"
        onClick={() => {
          void copyText(fen, null).then((ok) => setCopied(ok ? 'chessable' : 'no'));
          markChessableOpen();
        }}
      >
        <ChessableMark size={20} />
        <span className="pos-btn-word">{copied === 'chessable' ? 'FEN copied' : 'Chessable'}</span>
      </a>
      <button
        type="button"
        className={`pos-btn ${copied === 'fen' ? 'done' : ''}`}
        onClick={() => void copyText(fen, null).then((ok) => setCopied(ok ? 'fen' : 'no'))}
        title={copied === 'no' ? "Couldn't copy: your browser blocked it" : `Copy FEN (${fen})`}
        aria-label="Copy FEN"
      >
        {copied === 'fen' ? <span className="pos-btn-check">✓</span> : BAR_ICONS.copy}
        <span className="pos-btn-word">{copied === 'fen' ? 'Copied' : 'FEN'}</span>
      </button>
    </span>
  );
}

const CHESSABLE_OPENED = 'chess-prep:chessableOpened';
/** How long Chessable's tab counts as still open after it was opened from here. */
const CHESSABLE_FRESH_MS = 3 * 60 * 60 * 1000;
function chessableOpen(): boolean {
  try {
    return Date.now() - Number(sessionStorage.getItem(CHESSABLE_OPENED) ?? 0) < CHESSABLE_FRESH_MS;
  } catch {
    return false;
  }
}
function markChessableOpen() {
  try {
    sessionStorage.setItem(CHESSABLE_OPENED, String(Date.now()));
  } catch {
    /* storage unavailable: it offers Chessable again next time */
  }
}

/**
 * One tap for the FEN, in Chessable's explorer: the first time in a sitting it copies the FEN and opens
 * Chessable's explorer (paste it there); after that, Chessable's tab is open, so it just copies the FEN —
 * with a small Chessable button beside it that opens Chessable again. `slim`: icon buttons for beside the
 * phone's move strip (Chessable's rook, then a copy icon with a small rook under it).
 */
export function FenButton({ pos, ply, className = '', slim = false }: { pos: Position; ply?: number; className?: string; slim?: boolean }) {
  const fen = fullFen(pos, ply);
  const [opened, setOpened] = useState(chessableOpen);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  useEffect(() => setCopied(null), [fen]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  const toChessable = () => {
    // (The copy starts within the tap, as browsers require, before the new tab takes over.)
    void copyText(fen, null).then((ok) => setCopied(ok ? 'yes' : 'no'));
    window.open(CHESSABLE_EXPLORER, '_blank', 'noreferrer');
    markChessableOpen();
    setOpened(true);
  };
  const copy = () => void copyText(fen, null).then((ok) => setCopied(ok ? 'yes' : 'no'));
  const again = "Open Chessable's opening explorer again (copies the FEN)";
  const first = "Copy this position's FEN and open Chessable's opening explorer (new tab): paste it into its FEN box";
  if (slim)
    return (
      <span className={`fen-btn slim ${opened ? 'opened' : ''} ${className}`}>
        {opened ? (
          <button type="button" className={`strip-btn ${copied === 'yes' ? 'done' : ''}`} onClick={copy} title={`Copy FEN (${fen})`} aria-label="Copy FEN">
            {copied === 'yes' ? '✓' : BAR_ICONS.copy}
          </button>
        ) : (
          <button type="button" className="strip-btn chessable" onClick={toChessable} title={first} aria-label="Chessable (copies the FEN)">
            <ChessableMark />
          </button>
        )}
        {opened && (
          <button type="button" className="strip-btn mini chessable" onClick={toChessable} title={again} aria-label="Open Chessable's explorer">
            <ChessableMark size={16} />
          </button>
        )}
      </span>
    );
  return (
    <span className={`fen-btn ${className}`}>
      {opened ? (
        <button type="button" className={`small ${copied === 'yes' ? 'copied' : ''}`} onClick={copy} title={`Copy this position's FEN (${fen})`}>
          {copied === 'yes' ? 'Copied ✓' : copied === 'no' ? 'Copy failed' : 'Copy FEN'}
        </button>
      ) : (
        <button type="button" className={`small ${copied === 'yes' ? 'copied' : ''}`} onClick={toChessable} title={first}>
          <ChessableMark size={16} /> {copied === 'yes' ? 'FEN copied' : 'Chessable ↗'}
        </button>
      )}
      {opened && (
        <button type="button" className="small fen-chessable" onClick={toChessable} title={again} aria-label="Open Chessable's explorer">
          <ChessableMark size={16} />
        </button>
      )}
    </span>
  );
}
