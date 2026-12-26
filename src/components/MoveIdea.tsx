/**
 * "See what Stockfish sees in a5" at a moment, once you've said yourself why its move is better (or skipped the question): what
 * happens if they take what it gives up, what it threatens, best play from there, and where your move leads
 * instead (lib/moveIdea). Worked out in the background from the moment you've answered, so the tap shows it at once.
 */
import { useEffect, useMemo, useState } from 'react';
import type { Position } from 'chessops/chess';
import { ideaAsks, ideaLines, laterTake, type IdeaAsk, type IdeaLine } from '../lib/moveIdea';
import { playUci } from '../lib/chess';
import type { NoteMove } from '../lib/noteMoves';
import { analyseInBackground, type EngineLine } from '../services/engine';
import { NoteText } from './NoteText';

const DEPTH = 16;

/** The lines behind `best`; undefined while they're worked out (`on`: not before you've answered). */
function useIdea(pos: Position, best: string, played: string, ply: number, on: boolean): IdeaLine[] | undefined {
  const [found, setFound] = useState<{ of: string; lines: IdeaLine[] }>();
  const of = `${ply}|${best}|${played}`;
  useEffect(() => {
    if (!on) return;
    let gone = false;
    void (async () => {
      const answers: { ask: IdeaAsk; line?: EngineLine }[] = [];
      const asks = ideaAsks(pos, best, played, ply);
      while (asks.length && !gone) {
        const ask = asks.shift()!;
        const line = (await analyseInBackground(ask.key, DEPTH, 1, ask.searchMoves))[0];
        answers.push({ ask, line });
        const later = ask.kind === 'best' && line && laterTake(ask, line.moves);
        if (later) asks.push(later);
      }
      if (!gone) setFound({ of, lines: ideaLines(pos, answers) });
    })();
    return () => {
      gone = true;
    };
    // `of` stands for the move and the position.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [of, on]);
  return found?.of === of ? found.lines : undefined;
}

/** Moments whose idea you've opened, this visit: it stays open when you come back to them. */
const opened = new Set<string>();

export function MoveIdea({
  id,
  pos,
  best,
  against,
  ply,
  ready,
  orientation,
  onShow,
}: {
  /** The moment (its game and ply). */
  id: string;
  pos: Position;
  /** Stockfish's move, and yours to set beside it (UCI). */
  best: string;
  against: string;
  ply: number;
  /** You've answered why it's better (or skipped it). */
  ready: boolean;
  orientation: 'white' | 'black';
  onShow?: (m: NoteMove) => void;
}) {
  const [open, setOpen] = useState(() => opened.has(id));
  const lines = useIdea(pos, best, against, ply, ready);
  const san = useMemo(() => playUci(pos, best)?.san, [pos, best]);
  if (!san || best === against) return null;
  if (!ready) return <div className="move-idea small faint" data-typing-hide>Answer first, then see what Stockfish sees in {san}</div>;
  if (!open)
    return (
      <div className="move-idea small" data-typing-hide>
        <button className="linklike" onClick={() => (opened.add(id), setOpen(true))}>
          See what Stockfish sees in {san}
        </button>
      </div>
    );
  return (
    <div className="move-idea small open" data-typing-hide>
      {!lines ? (
        <span className="muted">Looking at {san}…</span>
      ) : !lines.length ? (
        <span className="muted">Stockfish couldn't look at it just now.</span>
      ) : (
        lines.map((l) => <IdeaRow key={l.lead} l={l} orientation={orientation} onShow={onShow} />)
      )}
    </div>
  );
}

function IdeaRow({ l, orientation, onShow }: { l: IdeaLine; orientation: 'white' | 'black'; onShow?: (m: NoteMove) => void }) {
  const ctx = useMemo(() => ({ bases: [l.from], basePlies: [l.ply] }), [l]);
  return (
    <div className="idea-row">
      <span className="muted">{l.lead}:</span> {/* (A threat starts with their move passed over: a position the game's board can't go to, so it's only shown.) */}
      <NoteText text={l.text} ctx={ctx} orientation={orientation} onShow={l.kind === 'threat' ? undefined : onShow} /> <span className="muted idea-result">({l.result})</span>
    </div>
  );
}
