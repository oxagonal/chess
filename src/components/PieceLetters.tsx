import { useEffect, useState } from 'react';
import { moveNumberPrefix } from '../lib/chess';
import { loadOpeningIndex } from '../lib/openingNames';
import type { PastedLine } from '../lib/pasteLine';

export interface PieceLetters {
  /** What you said a move is, by its place in the game, for readPastedLine. */
  fixed: ReadonlyMap<number, string>;
  /** Opening books' positions, once a paste needs them. */
  book?: ReadonlySet<string>;
  pick: (ply: number, san: string, all: string[]) => void;
  /** The choices shown for moves you've picked (a picked move isn't open any more). */
  asked: ReadonlyMap<number, string[]>;
  clear: () => void;
}

/**
 * For a paste whose moves have no piece letters: the pieces you've picked for the moves it couldn't settle, and the
 * opening books' positions it reads with.
 */
export function usePieceLetters(text: string): PieceLetters {
  const [fixed, setFixed] = useState<ReadonlyMap<number, string>>(new Map());
  const [asked, setAsked] = useState<ReadonlyMap<number, string[]>>(new Map());
  const [book, setBook] = useState<ReadonlySet<string>>();
  const some = !!text.trim();
  useEffect(() => {
    if (!some || book) return;
    let off = false;
    void loadOpeningIndex().then((i) => !off && setBook(i.through));
    return () => {
      off = true;
    };
  }, [some, book]);
  return {
    fixed,
    book,
    asked,
    pick: (ply, san, all) => {
      setFixed((m) => new Map(m).set(ply, san));
      setAsked((m) => (m.has(ply) ? m : new Map(m).set(ply, all)));
    },
    clear: () => {
      setFixed(new Map());
      setAsked(new Map());
    },
  };
}

/** What was worked out, and the moves to check: a button for each piece it could be, the one taken lit. */
export function WorkedOutPieces({ p, letters }: { p: PastedLine; letters: PieceLetters }) {
  if (!p.unsure) return null;
  const open = new Map(p.unsure.map((u) => [u.ply, [p.moves[u.ply - p.start].san, ...u.or]]));
  const rows = [...new Set([...open.keys(), ...letters.asked.keys()])]
    .sort((a, b) => a - b)
    .flatMap((ply) => {
      const san = p.moves[ply - p.start]?.san;
      const all = letters.asked.get(ply) ?? open.get(ply)!;
      return san ? [{ ply, san, all: all.includes(san) ? all : [san, ...all] }] : [];
    });
  return (
    <div className="paste-pieces small">
      <span className="muted">
        This copy has no piece letters, so they were worked out from the moves around them.
        {rows.length > 0 && <> Check {rows.length === 1 ? 'this one' : `these ${rows.length}`} against your course:</>}
      </span>
      {rows.length > 0 && (
        <div className="paste-piece-rows">
          {rows.map((r) => (
            <span key={r.ply} className="paste-piece">
              <span className="muted">{moveNumberPrefix(r.ply, true)}</span>
              <span className="segmented">
                {r.all.map((san) => (
                  <button key={san} className={`small ${san === r.san ? 'active' : ''}`} aria-pressed={san === r.san} onClick={() => letters.pick(r.ply, san, r.all)}>
                    {san}
                  </button>
                ))}
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Said under a copy that has the numbers and notes only. */
export const LEARN_TAB = 'Chessable’s Learn tab copies the moves too: copy from there and there’s nothing to play first.';
