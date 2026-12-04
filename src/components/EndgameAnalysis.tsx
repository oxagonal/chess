/**
 * The endgame analysis board: the drill's position with the moves played so far, where you move for
 * both sides and branch off wherever you like. For the position on the board, Lichess's tablebase
 * sorts every move by what it leads to (win, draw, lose) and says what the last move did (kept the
 * win, let it slip); Stockfish shows lines to see the idea. One line of "Show me how" says what wins,
 * not why the other moves don't: this is for that.
 */
import { useEffect, useMemo, useState } from 'react';
import type { Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { Board } from './Board';
import { EnginePanel } from './EnginePanel';
import { MoveTreeView } from './MoveTreeView';
import { PositionTools } from './PositionTools';
import { MoveTree, type NodeTag, type TreeNode } from '../lib/moveTree';
import { opposite, type Color } from '../lib/chess';
import { mateIn, moveEffect, movesByOutcome, outcomeOf, type Outcome, type TbAnswer, type TbMove } from '../lib/endgame';
import { probe, TablebaseError } from '../services/tablebase';

const sideName = (c: Color) => (c === 'white' ? 'White' : 'Black');

export interface SeedMove {
  uci: string;
  /** 'mine': your try; 'solution': the tablebase's moves ("Show me how"). */
  tag: NodeTag;
}

export function EndgameAnalysis({
  start,
  moves,
  orientation,
  startPly,
  gameMove,
  slip,
  backLabel,
  onClose,
}: {
  start: Chess;
  /** The moves on the drill's board, from its start: the main line (the board opens after the last). */
  moves: SeedMove[];
  orientation: Color;
  /** Plies before the start position (for move numbers). */
  startPly: number;
  /** From your game: the move you played in the start position (marked in the tablebase's list). */
  gameMove?: string;
  /** The last of `moves` let it slip (shown in red). */
  slip?: boolean;
  backLabel: string;
  onClose: () => void;
}) {
  // Built once: the tree is changed in place as you play (`bump` redraws).
  const seeded = useMemo(() => {
    const tree = new MoveTree(start);
    let id = tree.root;
    for (const m of moves) {
      const next = tree.add(id, m.uci, m.tag);
      if (!next) break;
      id = next;
    }
    return { tree, last: id };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const { tree } = seeded;
  const [cursor, setCursor] = useState(seeded.last);
  const [, setVersion] = useState(0);
  const node = tree.get(cursor);
  const parent = node.parent ? tree.get(node.parent) : undefined;

  const play = (uci: string) => {
    const id = tree.add(cursor, uci, 'explore');
    if (!id) return;
    setCursor(id);
    setVersion((v) => v + 1);
  };
  const playSans = (sans: string[]) => {
    let id: string | undefined = cursor;
    for (const san of sans) id = id && tree.addSan(id, san, 'explore');
    if (!id) return;
    setCursor(id);
    setVersion((v) => v + 1);
  };
  const back = () => node.parent && setCursor(node.parent);
  const forward = () => {
    const [next] = tree.children(cursor);
    if (next) setCursor(next.id);
  };
  const toEnd = () => {
    const line = tree.mainline(cursor);
    if (line.length) setCursor(line[line.length - 1].id);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.key === 'ArrowLeft') back();
      else if (e.key === 'ArrowRight') forward();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const wrong = slip && seeded.last !== tree.root ? seeded.last : undefined;
  const ply = startPly + node.ply;
  return (
    <div className="board-layout endgame-layout">
      <div className="board-col col">
        <Board pos={node.pos} orientation={orientation} interactive={!node.pos.isEnd()} lastMove={node.uci || undefined} onMove={play} />
        <div className="row puzzle-nav">
          <button onClick={() => setCursor(tree.root)} disabled={cursor === tree.root} aria-label="The drill's position" title="The drill's position">
            ⏮
          </button>
          <button onClick={back} disabled={!node.parent} aria-label="Back" title="Back (←)">
            ◀
          </button>
          <button onClick={forward} disabled={!node.children.length} aria-label="Forward" title="Forward (→)">
            ▶
          </button>
          <button onClick={toEnd} disabled={!node.children.length} aria-label="To the end of the line" title="To the end of the line">
            ⏭
          </button>
        </div>
      </div>
      <div className="col endgame-side" style={{ gap: 10 }}>
        <div className="row">
          <button className="small ghost" onClick={onClose}>
            ← {backLabel}
          </button>
        </div>
        <div className="panel col" style={{ gap: 8 }}>
          <h2 style={{ margin: 0 }}>Analysis board</h2>
          <div className="muted small">Move for both sides, or tap a move below: Lichess’s tablebase sorts them by where they lead.</div>
          <TablebaseBox node={node} parent={parent} gameMove={cursor === tree.root ? gameMove : undefined} onPlay={play} />
        </div>
        {tree.children(tree.root).length > 0 && (
          <div className="panel">
            <MoveTreeView tree={tree} cursor={cursor} onSelect={setCursor} wrong={wrong} plyOffset={startPly} />
          </div>
        )}
        <EnginePanel fenKey={node.key} ply={ply} onPlay={(san) => playSans([san])} onJump={playSans} orientation={orientation} />
        <PositionTools pos={node.pos} ply={ply} orientation={orientation} />
      </div>
    </div>
  );
}

const fenOf = (n: TreeNode) => makeFen(n.pos.toSetup());

/** What the tablebase says about the board's position: who wins, what the last move did, and every move. */
function TablebaseBox({ node, parent, gameMove, onPlay }: { node: TreeNode; parent?: TreeNode; gameMove?: string; onPlay: (uci: string) => void }) {
  const fen = useMemo(() => fenOf(node), [node]);
  const parentFen = useMemo(() => parent && fenOf(parent), [parent]);
  const [known, setKnown] = useState<Record<string, TbAnswer>>({});
  const [error, setError] = useState<{ message: string; retryAt?: number }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setError(undefined);
    const c = new AbortController();
    // A moment after you stop stepping: Lichess takes one question at a time.
    const t = setTimeout(async () => {
      try {
        for (const f of [node.pos.isEnd() ? undefined : fen, parentFen]) {
          if (!f) continue;
          const a = await probe(f, c.signal);
          setKnown((k) => (k[f] ? k : { ...k, [f]: a }));
        }
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
        setError({ message: (e as Error).message, retryAt: e instanceof TablebaseError ? e.retryAt : undefined });
      }
    }, 250);
    return () => {
      clearTimeout(t);
      c.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, parentFen, attempt]);
  // Lichess asked to wait: ask again once it's time.
  useEffect(() => {
    if (!error?.retryAt) return;
    const t = setTimeout(() => setAttempt((a) => a + 1), Math.max(0, error.retryAt - Date.now()));
    return () => clearTimeout(t);
  }, [error]);

  const tb = known[fen];
  const before = parentFen ? known[parentFen] : undefined;
  const side = node.pos.turn;
  const verdict = (() => {
    if (node.pos.isCheckmate()) return `Checkmate: ${sideName(opposite(side))} wins.`;
    if (node.pos.isStalemate()) return 'Stalemate: a draw.';
    if (node.pos.isInsufficientMaterial()) return 'A draw: not enough left to mate.';
    if (!tb) return undefined;
    const o = outcomeOf(tb.category);
    const mate = mateIn(tb.dtm);
    if (o === 'win') return `${sideName(side)} wins with best play${mate ? ` (mate in ${mate})` : ''}.`;
    if (o === 'loss') return `${sideName(opposite(side))} wins with best play${mate ? ` (mate in ${mate})` : ''}.`;
    if (tb.category === 'cursed-win') return `A draw: ${sideName(side)} could mate, but not before the 50-move rule ends it.`;
    if (tb.category === 'blessed-loss') return `A draw: ${sideName(opposite(side))} could mate, but not before the 50-move rule ends it.`;
    if (o === 'draw') return 'A draw with best play.';
    return 'The tablebase can’t say.';
  })();
  const effect = before && node.uci ? moveEffect(before, node.uci) : undefined;
  const lastMove = (() => {
    if (!effect) return undefined;
    const { was, now, only } = effect;
    if (now === was) return only && was !== 'loss' ? { good: true, text: `${node.san} was the only move that kept the ${was}.` } : undefined;
    const text =
      was === 'win' ? (now === 'draw' ? `${node.san} let the win slip: it’s a draw now.` : `${node.san} threw the win away: it loses now.`) : `${node.san} let the draw slip: it loses now.`;
    return { good: false, text };
  })();
  const groups = tb && !node.pos.isEnd() ? movesByOutcome(tb) : undefined;
  const rows: { o: Outcome; text: string }[] = [
    { o: 'win', text: 'wins with' },
    { o: 'draw', text: 'draws with' },
    { o: 'loss', text: 'loses with' },
  ];
  const chip = (m: TbMove, o: Outcome) => {
    const mate = o === 'win' ? mateIn(m.dtm) : undefined;
    return (
      <button key={m.uci} className={`small tb-move ${o}`} onClick={() => onPlay(m.uci)} title={o === 'win' ? 'Wins' : o === 'draw' ? 'Draws' : 'Loses'}>
        {m.san}
        {mate ? <span className="muted"> · mate in {mate}</span> : null}
        {gameMove === m.san ? <span className="tb-yours"> · your game</span> : null}
      </button>
    );
  };
  return (
    <div className="col tb-box" style={{ gap: 8 }}>
      {lastMove && <div className={`small ${lastMove.good ? 'good-text' : 'bad-text'}`}>{lastMove.text}</div>}
      {verdict ? <div className="tb-verdict">{verdict}</div> : !error && <div className="muted small">Asking Lichess’s tablebase…</div>}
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
        <div className="tb-moves">
          {rows
            .filter((r) => groups[r.o].length)
            .map((r) => (
              <div key={r.o} className="tb-row">
                <span className={`tb-label ${r.o}`}>
                  {sideName(side)} {r.text}
                </span>
                <span className="tb-list">{groups[r.o].map((m) => chip(m, r.o))}</span>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
