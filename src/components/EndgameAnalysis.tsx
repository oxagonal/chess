/**
 * The endgame analysis board: the drill's position with the moves played so far, where you move for
 * both sides and branch off wherever you like — in the same studio as the builder and the game review
 * (panes to arrange on a computer; on a phone the board with Stockfish above it and tabs under it), with
 * everything where the builder has it: Stockfish at the top, then the moves, and the tablebase in the
 * explorer's place.
 * The Tablebase panel sorts every move of the board's position by what it leads to (win, draw, lose)
 * and says what the last move did; Stockfish shows lines to see the idea. One line of "Show me how"
 * says what wins, not why the other moves don't: this is for that.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { DockviewApi } from 'dockview-react';
import type { Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { Board } from './Board';
import { EnginePanel } from './EnginePanel';
import { EvalBar } from './EvalBar';
import { MoveTreeView } from './MoveTreeView';
import { PANE_ICONS } from './paneIcons';
import { PhoneStudio } from './PhoneStudio';
import { FenButton, PositionButtons, PositionMenuItems } from './PositionTools';
import { BoardControls, StepButtons, TOUCH_QUERY, useBoardWidth } from './BoardControls';
import { BoardBar, useBoardLayout, type BoardAction } from './BoardButtons';
import { MaterialBalance } from './MaterialBalance';
import { MoveStrip, StripButton } from './MoveStrip';
import { BAR_ICONS } from './icons';
import { TablebasePanel } from './TablebasePanel';
import { MoreMenu } from './ui';
import type { StudioPanelDef } from './Studio';
import { Studio } from './LateStudio';
import { MoveTree, type NodeTag } from '../lib/moveTree';
import { playUci, type Color } from '../lib/chess';
import { markTitle, type MoveJudgement } from '../lib/judgeLine';
import { tryMarkTitle } from '../lib/endgameTries';
import { JUDGEMENT_GLYPH } from '../lib/review';
import { typingIn } from '../lib/typing';
import { holds, outcomeOf } from '../lib/endgame';
import { probe } from '../services/tablebase';
import { saveTryAnalysis } from '../services/endgameTries';
import { EndgameReview } from './EndgameReview';
import { useMoveMarks } from './useMoveMarks';
import { PHONE_QUERY, useMediaQuery } from '../hooks';

export interface SeedMove {
  uci: string;
  /** 'mine': your try; 'solution': the tablebase's moves ("Show me how"). */
  tag: NodeTag;
}

export function EndgameAnalysis({
  title,
  start,
  moves,
  orientation,
  startPly,
  gameMove,
  slip,
  backLabel,
  onClose,
  tryFrom,
  review,
  judged,
}: {
  /** The drill's name. */
  title: string;
  start: Chess;
  /** The moves on the drill's board, from its start: the main line (the board opens after the last). */
  moves: SeedMove[];
  orientation: Color;
  /** Plies before the start position (for move numbers). */
  startPly: number;
  /** From your game: the move you played in the start position (marked in the tablebase's list). */
  gameMove?: string;
  /**
   * The last of `moves` let it slip: shown in red, and the board opens on the position before it, your
   * move marked in the tablebase's list beside the ones that kept it.
   */
  slip?: boolean;
  backLabel: string;
  onClose: () => void;
  /**
   * Back to the drill from the position on the board (its moves from the start), offered on your
   * move where the goal still holds.
   */
  tryFrom?: { goal: 'win' | 'draw'; onTry: (moves: string[]) => void };
  /**
   * The drill's tries (the Review tab): the one just made opened first, and the board opening on that
   * tab when `open` (`front`: on a computer too, in front of the tablebase). The lines you try here are kept with that
   * try. `finish`: said at its last mistake, when there's somewhere to go on to.
   */
  review?: { drillId: string; tryId?: string; open?: boolean; front?: boolean; finish?: (close: () => void) => ReactNode };
  /**
   * Stockfish's verdict on each of `moves` (?!, ?, ??), where the page has them already; they may come in while the
   * board is open. Without them, and for every other move on the board, the board judges them itself (useMoveMarks).
   */
  judged?: readonly (MoveJudgement | undefined)[];
}) {
  const phone = useMediaQuery(PHONE_QUERY);
  // The buttons around the board (Settings → Board): the strip under an iPad's board in the compact layout.
  const layout = useBoardLayout();
  const touch = useMediaQuery(TOUCH_QUERY) && !phone && layout === 'compact';
  const boardWidth = useBoardWidth();
  const [layoutVersion, setLayoutVersion] = useState(0);
  // Built once: the tree is changed in place as you play (the version redraws).
  const seeded = useMemo(() => {
    const tree = new MoveTree(start);
    const at = new Map<string, number>();
    let id = tree.root;
    for (const m of moves) {
      const next = tree.add(id, m.uci, m.tag);
      if (!next) break;
      at.set(next, at.size);
      id = next;
    }
    return { tree, last: id, at };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const { tree } = seeded;
  const slipped = slip && seeded.last !== tree.root ? tree.get(seeded.last) : undefined;
  const [cursor, setCursor] = useState(slipped?.parent ?? seeded.last);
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
  // A try's position from the Review tab: its moves added to the tree (they share what's there), the ones after it too,
  // and a move taken back there shown beside it, in red.
  const [shownSlip, setShownSlip] = useState<{ parent: string; id: string; san: string }>();
  const showLine = (ucis: string[], rest: string[], slipUci?: string) => {
    let id = tree.root;
    for (const uci of ucis) id = tree.add(id, uci, 'mine') ?? id;
    let on: string | undefined = id;
    for (const uci of rest) on = on && tree.add(on, uci, 'mine');
    const slipId = slipUci ? tree.add(id, slipUci, 'mine') : undefined;
    setShownSlip(slipId ? { parent: id, id: slipId, san: tree.get(slipId).san } : undefined);
    setCursor(id);
    setVersion((v) => v + 1);
  };
  // Closing: the lines you tried here (your own moves off the try) kept with the try.
  const close = () => {
    if (review?.tryId) {
      const leaves = [...tree.nodes.values()].filter((n) => n.tags.includes('explore') && !n.children.some((c) => tree.get(c).tags.includes('explore')));
      const lines = leaves.map((n) => tree.path(n.id).map((x) => x.uci).join(' '));
      if (lines.length) void saveTryAnalysis(review.tryId, lines);
    }
    onClose();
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
      if (e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return;
      if (e.key === 'ArrowLeft') back();
      else if (e.key === 'ArrowRight') forward();
      else if (e.key === 'Home') setCursor(tree.root);
      else if (e.key === 'End') toEnd();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const wrong = shownSlip?.id ?? slipped?.id;
  const markHere = useMoveMarks(tree, review?.tryId, (n) => !!judged && seeded.at.has(n.id));
  const markOf = (id: string) => {
    const i = seeded.at.get(id);
    const before = tree.get(tree.get(id).parent!).pos;
    const san = (best?: string) => best && playUci(before, best)?.san;
    if (judged && i !== undefined) {
      const j = judged[i];
      return j && { glyph: JUDGEMENT_GLYPH[j.judgement], title: markTitle(j, 'Stockfish', san(j.before.best)) };
    }
    const m = markHere(id);
    return m?.judgement && { glyph: JUDGEMENT_GLYPH[m.judgement], title: tryMarkTitle(m, san(m.best))! };
  };
  const ply = startPly + node.ply;

  // Try from here: on your move, once the tablebase says the goal still holds (its answer is shared
  // with the Tablebase panel's, so it's asked once).
  const yourMove = !!tryFrom && node.pos.turn === orientation && !node.pos.isEnd();
  const [holding, setHolding] = useState<{ key: string; ok: boolean }>();
  useEffect(() => {
    if (!yourMove) return;
    let off = false;
    probe(makeFen(node.pos.toSetup())).then(
      (a) => !off && setHolding({ key: node.key, ok: holds(outcomeOf(a.category), tryFrom!.goal) }),
      () => undefined,
    );
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node.key, yourMove]);
  const canTry = yourMove && holding?.key === node.key && holding.ok;
  const pathTo = (id: string) => {
    const out: string[] = [];
    for (let n = tree.get(id); n.parent; n = tree.get(n.parent)) out.unshift(n.uci);
    return out;
  };
  const tryButton = tryFrom && (
    <button
      className="small primary next-step"
      disabled={!canTry}
      onClick={() => tryFrom.onTry(pathTo(cursor))}
      title={
        canTry
          ? `Carry on the drill from this position (it's still a ${tryFrom.goal})`
          : !yourMove
            ? 'On a position where it’s your move'
            : holding?.key === node.key
              ? `From here it isn't a ${tryFrom.goal} any more`
              : 'Asking the tablebase…'
      }
    >
      {phone ? '▶ Try' : '▶ Try from here'}
    </button>
  );

  /* ------------------------------------------------------------ panels */

  const board = <Board pos={node.pos} orientation={orientation} interactive={!node.pos.isEnd()} lastMove={node.uci || undefined} onMove={play} />;
  const tablebase = (
    <TablebasePanel
      pos={node.pos}
      before={parent && { pos: parent.pos, uci: node.uci, san: node.san }}
      mark={
        shownSlip && cursor === shownSlip.parent
          ? { san: shownSlip.san, label: 'your move' }
          : slipped && cursor === slipped.parent
            ? { san: slipped.san, label: 'your move' }
            : cursor === tree.root && gameMove
              ? { san: gameMove, label: 'your game' }
              : undefined
      }
      onPlay={play}
    />
  );
  const movesPanel = (
    <div className="panel moves-panel">
      <div className="row moves-head">
        <h3 style={{ margin: 0 }}>Moves</h3>
      </div>
      <div className="moves-body">
        {tree.children(tree.root).length ? (
          <MoveTreeView tree={tree} cursor={cursor} onSelect={setCursor} wrong={wrong} plyOffset={startPly} mark={markOf} />
        ) : (
          <div className="muted small">Play a move on the board, or tap one in the Tablebase list.</div>
        )}
      </div>
    </div>
  );
  // (The positions on the way here, for what people play.)
  const pathHere = [tree.get(tree.root)!, ...tree.path(cursor)].slice(0, -1).slice(-7).map((n) => n.key);
  const engine = <EnginePanel fenKey={node.key} path={pathHere} ply={ply} onPlay={(san) => playSans([san])} onJump={playSans} orientation={orientation} />;
  const reviewPanel = review && <EndgameReview drillId={review.drillId} current={review.tryId} startPly={startPly} orientation={orientation} stepped={phone} onShow={showLine} finish={review.finish?.(close)} />;

  // Phones: the board stays on screen with Stockfish above it; the tablebase and the moves are tabs
  // under it. The line is the builder's move strip (the moves to here, then the line on from here), with
  // slim buttons beside it.
  const stripLine = [...(() => {
    const out: (typeof node)[] = [];
    for (let n = node; n.parent; n = tree.get(n.parent)) out.unshift(n);
    return out;
  })(), ...tree.mainline(cursor)];
  const lineStrip = (vertical: boolean, className?: string) => (
    <MoveStrip
      vertical={vertical}
      className={className}
      moves={stripLine.map((n) => ({ san: n.san, className: n.id === wrong ? 'out' : undefined }))}
      startPly={startPly}
      current={node.ply}
      onSelect={(k) => setCursor(k === 0 ? tree.root : stripLine[k - 1].id)}
      onBack={back}
      onForward={forward}
      canForward={!!node.children.length}
    />
  );
  // Computers and iPads: the move buttons (the strip on a touch screen) and the position elsewhere, under the board.
  const boardPane = (
    <>
      <div className="board-fit" ref={boardWidth}>
        {board}
      </div>
      <BoardControls
        moves={
          touch ? (
            lineStrip(false, 'bp-strip')
          ) : (
            <StepButtons
              first={() => setCursor(tree.root)}
              back={back}
              forward={forward}
              last={toEnd}
              atStart={cursor === tree.root}
              atEnd={!node.children.length}
              firstTitle={review?.front ? 'The position (Home)' : "The drill's position (Home)"}
            />
          )
        }
      >
        <span className="spacer" />
        <PositionButtons pos={node.pos} ply={ply} orientation={orientation} />
      </BoardControls>
    </>
  );
  const tryAction: BoardAction | undefined = tryFrom && {
    id: 'try',
    label: canTry ? 'Try from here' : 'Try from here (on a position where it’s your move and still holds)',
    short: 'Try here',
    icon: BAR_ICONS.next,
    primary: canTry,
    disabled: !canTry,
    onClick: () => tryFrom.onTry(pathTo(cursor)),
  };
  if (phone)
    return (
      <PhoneStudio
        page="endgame-analysis"
        board={board}
        material={(where) =>
          where === 'bar'
            ? { top: <MaterialBalance compact vertical pos={node.pos} color={orientation === 'white' ? 'black' : 'white'} />, bottom: <MaterialBalance compact vertical pos={node.pos} color={orientation} /> }
            : { top: <MaterialBalance pos={node.pos} color={orientation === 'white' ? 'black' : 'white'} />, bottom: <MaterialBalance pos={node.pos} color={orientation} /> }
        }
        strip={(vertical) => lineStrip(vertical)}
        evalBar={<EvalBar fenKey={node.key} orientation={orientation} />}
        engine={<EnginePanel top fenKey={node.key} path={pathHere} ply={ply} onPlay={(san) => playSans([san])} onJump={playSans} orientation={orientation} />}
        // The builder's tabs: the moves first, and the tablebase where the builder has its explorer (whose place
        // it takes in an endgame). It opens on the tablebase.
        tabs={[
          { id: 'moves', label: 'Moves', kind: 'moves', icon: PANE_ICONS.moves, content: movesPanel },
          { id: 'tablebase', label: 'Tablebase', kind: 'tablebase', icon: PANE_ICONS.tablebase, content: tablebase },
          ...(reviewPanel ? [{ id: 'review', label: 'Your tries', kind: 'review', icon: PANE_ICONS.review, content: reviewPanel }] : []),
        ]}
        initialTab={review?.open ? 'review' : 'tablebase'}
        controls={layout === 'compact' && tryAction && <StripButton icon={tryAction.icon} label={tryAction.label} primary={tryAction.primary} disabled={tryAction.disabled} onClick={tryAction.onClick!} />}
        extras={
          layout === 'compact' && (
            <>
              <StripButton icon={BAR_ICONS.back} label={backLabel} onClick={close} />
              <FenButton slim pos={node.pos} ply={ply} />
              <MoreMenu label="Position" triggerClass="strip-btn">
                <PositionMenuItems pos={node.pos} ply={ply} orientation={orientation} />
              </MoreMenu>
            </>
          )
        }
        // The bottom-bar layouts: Try from here named, the way back at the far end, then ⋯ (the position) and the arrows.
        bar={
          layout !== 'compact' && (
            <BoardBar
              layout={layout}
              steps={{ first: () => setCursor(tree.root), back, forward, last: toEnd, canBack: cursor !== tree.root, canForward: !!node.children.length, firstTitle: review?.front ? 'The position' : "The drill's position" }}
              actions={[tryAction, { id: 'close', label: backLabel, short: backLabel === 'Try again' || review?.front ? backLabel : 'The drill', icon: BAR_ICONS.back, side: true, onClick: close }]}
              menu={<PositionMenuItems pos={node.pos} ply={ply} orientation={orientation} />}
            />
          )
        }
      />
    );

  const head = (
    <div className="builder-head">
      <button className="small" onClick={close}>
        ← {backLabel}
      </button>
      <h1>Analysis board</h1>
      <span className="muted small">{title}</span>
      <span className="spacer" />
      {tryButton}
      <button className="small ghost" onClick={() => setLayoutVersion((v) => v + 1)} title="Back to the standard arrangement of panels">
        Reset layout
      </button>
    </div>
  );

  const panels: StudioPanelDef[] = [
    { type: 'board', title: 'Board', render: () => <div className="board-pane">{boardPane}</div> },
    { type: 'stockfish', title: 'Engine', fitHeight: true, render: () => engine },
    { type: 'moves', title: 'Moves', render: () => movesPanel },
    { type: 'tablebase', title: 'Tablebase', render: () => tablebase },
    ...(reviewPanel ? [{ type: 'review', title: 'Your tries', joins: 'tablebase', render: () => reviewPanel }] : []),
  ];
  return (
    <div className="builder studio endgame-studio">
      {head}
      <div className="studio-wrap">
        {/* (Without tries: a layout of its own, first the drills' one without their tab.) */}
        <Studio {...(reviewPanel ? { storageKey: 'endgame-studio-v2' } : { storageKey: 'endgame-studio-plain', startFrom: 'endgame-studio-v2' })} panels={panels} defaultLayout={(api, narrow) => defaultLayout(api, narrow, !!reviewPanel)} resetSignal={layoutVersion} front={review?.front ? 'review' : undefined} />
      </div>
    </div>
  );
}

/**
 * Like the builder's: the board on the left; Stockfish, the moves and the tablebase stacked on the right
 * (the tablebase where the builder has its explorer). In a narrow window: the board on the left as big as
 * fits beside a 320px column of Stockfish, the moves and the tablebase, or, when there's room under the
 * board, the tablebase along the bottom.
 */
function defaultLayout(api: DockviewApi, narrow: boolean, withReview: boolean) {
  const add = (type: string, title: string, position?: Parameters<DockviewApi['addPanel']>[0]['position']) =>
    api.addPanel({ id: type, component: 'panel', title, params: { type }, ...(position ? { position } : {}) });
  // (The tries' review: a tab beside the tablebase, behind it.)
  const review = () => withReview && api.addPanel({ id: 'review', component: 'panel', title: 'Your tries', params: { type: 'review' }, inactive: true, position: { referencePanel: 'tablebase', direction: 'within' } });
  if (narrow) {
    // The board's pane: the buttons, the position tools and the tab bar take ~150px.
    const board = Math.max(280, Math.min(api.height - 150, api.width - 320 - 16));
    const under = api.height - (board + 150) >= 220;
    add('board', 'Board');
    add('stockfish', 'Engine', { referencePanel: 'board', direction: 'right' });
    add('moves', 'Moves', { referencePanel: 'stockfish', direction: 'below' });
    add('tablebase', 'Tablebase', under ? { direction: 'below' } : { referencePanel: 'moves', direction: 'below' });
    review();
    api.getPanel('board')?.group.api.setSize({ width: board + 16 });
    if (under) api.getPanel('tablebase')?.group.api.setSize({ height: api.height - (board + 150) });
    api.getPanel('stockfish')?.group.api.setSize({ height: 160 });
    if (!under) api.getPanel('moves')?.group.api.setSize({ height: Math.round((api.height - 160) * 0.35) });
    return;
  }
  add('board', 'Board');
  add('stockfish', 'Engine', { referencePanel: 'board', direction: 'right' });
  add('moves', 'Moves', { referencePanel: 'stockfish', direction: 'below' });
  add('tablebase', 'Tablebase', { referencePanel: 'moves', direction: 'below' });
  review();
  // The board's pane as wide as the board can be tall (tab bar and the buttons take ~110px), leaving the
  // column at least 360px.
  const board = Math.max(320, Math.min(api.height - 110, api.width - 360 - 16));
  api.getPanel('board')?.group.api.setSize({ width: board + 16 });
  api.getPanel('stockfish')?.group.api.setSize({ height: 160 });
  // (A drill's moves are few: the tablebase gets the larger share.)
  api.getPanel('moves')?.group.api.setSize({ height: Math.round((api.height - 160) * 0.3) });
}
