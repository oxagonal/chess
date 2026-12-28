import { useHideRatings, useSettings } from '../db/settings';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QuickReview, type PrepSummary } from '../components/QuickReview';
import { useLiveQuery } from 'dexie-react-hooks';
import type { DockviewApi, DockviewPanelApi } from 'dockview-react';
import type { Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { db } from '../db/db';
import { deleteUnionMove, gapTarget, markForgotten } from '../db/repertoire';
import { sourcesOf } from '../lib/chapters';
import { saveAnnotation, saveLines } from '../db/annotations';
import { gameNoteLines } from '../lib/gameNoteLines';
import { uid } from '../db/db';
import { PHONE_QUERY, useActivityClock, useAllGraphs, useMediaQuery } from '../hooks';
import { addedSince, analyzeAsPlayed, PREP_LABEL, prepThere, strayInPrep, type AddedSince, type PrepResult } from '../lib/prep';
import { HowOften, NO_DRAFT, PrepStep, type PrepDraft } from '../components/PrepStep';
import { countBelow, type RepGraph } from '../lib/graph';
import { keyOf, moveNumberPrefix, opposite, PASS, playSan, playTried, playUci, startPos } from '../lib/chess';
import { sideArrow, sideArrows } from '../lib/lineTrail';
import { moveShares } from '../lib/variationPicker';
import { biggestSwingsFor, formatEvalShort, JUDGEMENT_GLYPH, swings, withLiveEvals, type LiveEval } from '../lib/review';
import { LINE_KEPT, onEngineLines } from '../services/engine';
import {
  canPromote,
  deleteFromMove,
  deleteLosesNotes,
  glyphClass,
  glyphName,
  lineTree,
  moveGlyph,
  otherGlyphs,
  promoteLine,
  withSharedLineNote,
  type LineTreeNode,
  type SavedLine,
} from '../lib/annotations';
import { clocksAt, formatClock, formatMoveTime, moveTimes } from '../lib/clocks';
import { MaterialBalance } from '../components/MaterialBalance';
import { Board, type Arrow } from '../components/Board';
import { choosePhoneTab, PhoneStudio } from '../components/PhoneStudio';
import { EvalBar } from '../components/EvalBar';
import { PLAY_TITLE, PositionButtons, PositionMenuItems } from '../components/PositionTools';
import { PANE_ICONS } from '../components/paneIcons';
import { BoardControls, PaneButton, StepButtons, useBoardWidth } from '../components/BoardControls';
import { BoardBar, SlimButtons, useBoardLayout, type BoardAction } from '../components/BoardButtons';
import { MoveStrip } from '../components/MoveStrip';
import { BAR_ICONS, STEP_ICONS } from '../components/icons';
import { divide } from '../lib/divider';
import { MoveNote } from '../components/MoveNote';
import { NoteText } from '../components/NoteText';
import { insteadContext, noteLineView, type NoteContext, type NoteLineView, type NoteMove } from '../lib/noteMoves';
import { MoveList, type SideNode } from '../components/MoveList';
import { EnginePanel } from '../components/EnginePanel';
import { effectText, tablebaseFrom, TablebasePanel, useTablebaseAlong, verdictText } from '../components/TablebasePanel';
import { ExplorerPanel } from '../components/ExplorerPanel';
import { ChaptersPanel } from '../components/ChaptersPanel';
import { GameReviewPanel, useComputerReview } from '../components/GameReviewPanel';
import { OpeningName } from '../components/OpeningName';
import { useOpeningIndex } from '../components/ChapterTree';
import { useNicknames } from '../db/nicknames';
import { setFold, useFolded } from '../db/folds';
import { afterMove, gameFoldId } from '../lib/folds';
import { openingAlong, openingLabel } from '../lib/openingNames';
import { RematchCard } from '../components/RematchCard';
import { DoneReviewing, TakeawaysPanel } from '../components/TakeawaysPanel';
import { AnnotationMenu, type AnnotationTarget } from '../components/AnnotationMenu';
import { annotateProps } from '../components/NotePopover';
import { Empty, MoreMenu, fmtDate } from '../components/ui';
import type { StudioPanelDef } from '../components/Studio';
import { SimilarGames } from '../components/SimilarGames';
import { href, navigate, replaceHash } from '../router';
import { FrameBar } from '../components/ExerciseFrame';
import { noteFromToday, openedFromToday } from '../services/fromToday';
import { momentPath, type MomentBack } from '../lib/momentLink';
import { SameMistake, SameMistakeAhead } from '../components/SameMistake';
import { VideoMoment } from '../components/VideoMoment';
import type { GameSource, StoredGame } from '../lib/types';
import { markFound, saveThought, ThreeWhys } from '../components/ThreeWhys';
import { lookAhead, sideBySide } from '../services/tactics';
import { openedThought, openMove, sealMove, unseal, useSealedMoves, writeIdea, type OpenedMove } from '../services/sealedMoves';
import { OpenedSlips, SealedCard } from '../components/SealedMove';
import { isDone, pickMoments, thoughtText, type Moment } from '../lib/threeWhys';
import { typingIn } from '../lib/typing';
import { keepPrepCard, prepCardOff } from '../lib/prepCard';
import { gamesListHref } from './gamesPlace';
import { PointsLine, useWonBack } from './WinBack';
import { SlipMark } from '../components/SlipMark';

/** Outline piece symbols for the material balance (text presentation, never emoji). */

const Studio = lazy(() => import('../components/Studio').then((m) => ({ default: m.Studio })));

/** The Stockfish box's evaluations are kept with the game from this depth on (shallower ones say little). */
const LIVE_MIN_DEPTH = 12;

/** An envelope takes at least this long to open (its slip slides out), however fast Stockfish answers. */
const OPENING_MS = 600;

/** What you'd worked out where each game left your lines, this session, till it's in your file. */
const prepDrafts = new Map<string, PrepDraft>();
/** Where each game's review was left this session (move, side line, board flipped). */
const reviewPlaces = new Map<string, { cursor: number | null; flipped: boolean; sel: { id: string; at: number } | null }>();

function sourceName(source: GameSource): string {
  return source === 'lichess' ? 'Lichess' : source === 'chesscom' ? 'Chess.com' : 'Over the board';
}

/**
 * Reviewing one of your games: the studio (board, Stockfish, the game, its moves as a scoresheet,
 * the computer review, explorers), or one column on phones. The moves are always the game itself —
 * nothing you click changes them — and right-click (long-press on touch) annotates a move.
 */
/** The phone's third tab: what the position calls for. */
type Look = 'explorer' | 'similar' | 'tablebase';
const LOOKS: Look[] = ['explorer', 'similar', 'tablebase'];
const LOOK_LABEL: Record<Look, string> = { explorer: 'Explorer', similar: 'Similar games', tablebase: 'Tablebase' };

/**
 * One game, on its board. `initialPly`: opened at a position; `initialLine`: in a line tried there. `fresh`: at that
 * very place, not where you last left it (a position you folded, opened from Home). `backTo`: the review whose moment
 * linked here ("4th time in a month"): the way back is to it.
 */
export function GameReview({ id, initialPly, initialLine, fresh, backTo }: { id: string; initialPly?: number; initialLine?: { id: string; at: number }; fresh?: boolean; backTo?: MomentBack }) {
  // (null: no such game here, an old link or one deleted on another device.)
  const found = useLiveQuery(async () => (await db.games.get(id)) ?? null, [id]);
  const game = found ?? undefined;
  const graphs = useAllGraphs();
  // Reviewing your games: the games third (the Plan tab), per game — for its review timer too, which
  // adds the time of earlier visits to this one.
  const reviewClock = useActivityClock({ third: 'games', what: 'review', refId: id });
  const wonBack = useWonBack(game);
  const earlierReviews = useLiveQuery(() => db.activity.where('refId').equals(id).toArray(), [id]);
  const reviewTime = { clock: reviewClock, earlierMs: (earlierReviews ?? []).filter((a) => a.id !== reviewClock?.id).reduce((t, a) => t + a.ms, 0) };
  // The game's positions you've been to this visit (for the quick review's ticks).
  const visitedRef = useRef<{ id: string; plies: Set<number> }>({ id, plies: new Set() });
  if (visitedRef.current.id !== id) visitedRef.current = { id, plies: new Set() };
  const phone = useMediaQuery(PHONE_QUERY);
  // Opened from Home's Today (its row, its button, the end of the part before): one of the day's exercises, so its
  // top bar is the frame's, with the day's parts and the way back to Today. (Opened anywhere else, the studio's own.)
  const [fromToday] = useState(() => openedFromToday(`#/games/${encodeURIComponent(id)}`));
  // The way back from it: the review it was linked from (which is Today's again, if it was), else your games.
  const linkedFrom = backTo && momentPath(backTo.gameId, backTo.ply);
  const backTitle = linkedFrom ? 'Back to the game you were reviewing' : 'Back to your games';
  const wayBack = {
    href: linkedFrom ? href(linkedFrom.path, linkedFrom.query) : gamesListHref(),
    title: backTitle,
    'aria-label': backTitle,
    onClick: linkedFrom && backTo.today ? () => noteFromToday(`#/${linkedFrom.path}`) : undefined,
  };
  // The buttons around the board (Settings → Board): an iPad has the move strip under the board in the compact
  // layout, the arrows in the others; a phone, the bar at the foot in the bottom-bar layouts.
  const layout = useBoardLayout();
  const touch = useMediaQuery('(pointer: coarse)') && layout === 'compact';
  const hideRatings = useHideRatings();
  const boardWidth = useBoardWidth();
  // Coming back to a game (e.g. from the builder) finds it where you left it.
  const place = `${id}|${initialPly ?? ''}`;
  const left = fresh ? undefined : reviewPlaces.get(place);
  /** When this visit began: a move added here isn't one the game is checked against until the next. */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const openedAt = useMemo(() => Date.now(), [id]);
  // (Only as it opens: from then on, coming back finds it where you leave it.)
  useEffect(() => {
    if (fresh) replaceHash(href(`games/${encodeURIComponent(id)}`, { ply: initialPly === undefined ? undefined : String(initialPly) }));
  }, [fresh, id, initialPly]);
  const [cursor, setCursor] = useState<number | null>(left ? left.cursor : (initialPly ?? null));
  const [flipped, setFlipped] = useState(left?.flipped ?? false);
  /** The phone's third tab (explorer, similar games or tablebase, by the game's stage): one picked by hand, for that stage. */
  const [lookPick, setLookPick] = useState<{ stage: Look; pick: Look }>();
  const [menu, setMenu] = useState<AnnotationTarget | null>(null);
  /** Phones: the card about your prep; closed with its ✕, it stays closed (lib/prepCard). */
  const [prepClosed, setPrepClosed] = useState(prepCardOff);
  const showPrepCard = (on: boolean) => {
    setPrepClosed(!on);
    keepPrepCard(on);
  };
  /** Phones: the three whys at a moment, likewise. */
  const [whysClosed, setWhysClosed] = useState<number | undefined>(undefined);
  /** The moment whose questions you asked to answer with Stockfish's lines on screen (they're hidden till then). */
  const [engineAt, setEngineAt] = useState<number | undefined>(undefined);
  /** Where the game left your lines: your read and your move there, not in your file yet. */
  const [prepDraft, setDraft] = useState<PrepDraft>(prepDrafts.get(id) ?? NO_DRAFT);
  const setPrepDraft = (d: PrepDraft) => {
    prepDrafts.set(id, d);
    setDraft(d);
  };
  /** Your one try at a better move at a moment, while it's being checked. */
  const [checking, setChecking] = useState<number | undefined>(undefined);
  // A better move first, at each mistake (Settings → Training turns it off).
  const findFirstOn = useSettings().findBetterFirst !== false;
  /** The better move you played at a moment, sealed until you open it; and the ones opened this visit, by moment. */
  const sealedMoves = useSealedMoves();
  const [opened, setOpened] = useState<Record<number, OpenedMove>>({});
  /** The move just added to your file where this game left your lines, to take back. */
  const [justAdded, setJustAdded] = useState<{ gameId: string; san: string; undo: () => Promise<void> }>();
  const [openFailed, setOpenFailed] = useState<number | undefined>(undefined);
  /** The card that asks for the better move (a move on the board is only a try while it's on screen). */
  const findCard = useRef<HTMLDivElement>(null);
  const hasMouse = useMediaQuery('(pointer: fine)');
  const [layoutVersion, setLayoutVersion] = useState(0);
  /** Where the board is in a side line (`at` = moves into it), or null when it's on the game itself. */
  const [sel, setSel] = useState<{ id: string; at: number } | null>(left ? left.sel : (initialLine ?? null));
  // A line from your notes shown on the board (not the game's moves): ← → step through it, Esc (or going to
  // another move) goes back to the game.
  const [noteView, setNoteView] = useState<NoteLineView>();
  const showNote = (m: NoteMove) => setNoteView(noteLineView(m));
  useEffect(() => setNoteView(undefined), [cursor, sel]);
  /** Where each move's note reads its moves from (after the move, before it, the game by move numbers). */
  const noteCtxs = useRef<{ of?: unknown; byPly: Map<number | string, NoteContext> }>({ byPly: new Map() });
  useEffect(() => {
    reviewPlaces.set(place, { cursor, flipped, sel });
  }, [place, cursor, flipped, sel]);
  /** Side lines as just changed here, until the saved copy of the game catches up. */
  const [localLines, setLocalLines] = useState<SavedLine[] | null>(null);
  useEffect(() => {
    if (localLines && JSON.stringify(game?.lines ?? []) === JSON.stringify(localLines)) setLocalLines(null);
  }, [game?.lines, localLines]);
  const nav = useRef({ back: () => {}, forward: () => {}, start: () => {}, end: () => {}, escape: () => false as boolean, pass: () => {} });
  const closeMenu = useCallback(() => setMenu(null), []);
  /**
   * Each moment's better move as it was when you first opened it: a deeper search finding another
   * mustn't change "Why is Qd2 better?" while you answer it (once you've written something, it's kept
   * with your answers).
   */
  const openedBest = useRef(new Map<number, string>());

  // Redone when the game's moves (or your repertoire) change — not when its notes, side lines or
  // computer review are saved, which happens as you go.
  const movesKey = game ? `${game.id}|${game.userColor}|${game.sans.join(' ')}` : '';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  // Against your lines as they were when you played it: a move you've added since (the answer to the
  // move that took you out of your prep) isn't one you forgot.
  const result = useMemo(() => (game && graphs ? analyzeAsPlayed(game, graphs, { rejoins: true, now: openedAt }) : undefined), [movesKey, graphs, game?.prepOnPurpose, openedAt]);
  const replay = useMemo(() => {
    if (!game) return undefined;
    let pos: Chess = startPos();
    const positions: Chess[] = [pos];
    const ucis: string[] = [];
    const sans: string[] = [];
    for (const s of game.sans) {
      const r = playSan(pos, s);
      if (!r) break;
      positions.push(r.pos);
      ucis.push(r.uci);
      sans.push(r.san);
      pos = r.pos;
    }
    return { positions, ucis, sans, division: divide(positions.map((p) => p.board)) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [movesKey]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Not with Ctrl / ⌘ / Alt: those are the browser's (Ctrl+F finds, Alt+← goes back).
      if (!replay || e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return;
      if (e.key === 'ArrowLeft') nav.current.back();
      else if (e.key === 'ArrowRight') nav.current.forward();
      else if (e.key === 'Home') nav.current.start();
      else if (e.key === 'End') nav.current.end();
      else if (e.key === 'Escape' && nav.current.escape()) {
        /* back to the game from a note's line */
      }
      else if (e.key === 'x' || e.key === 'X') setFlipped((f) => !f);
      else if (e.key === 'p' || e.key === 'P') e.repeat || nav.current.pass();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [replay]);

  // What the Stockfish box finds in the game's positions is kept with the game, where it searched deeper
  // than the computer review (or there isn't one): the move list's evaluations, the judgments and your
  // mistakes then match what it shows — and fill in as you go through a game you haven't analyzed.
  const gameId = game?.id;
  useEffect(() => {
    if (!gameId || !replay) return;
    const byKey = new Map<string, number[]>();
    replay.positions.forEach((p, i) => byKey.set(keyOf(p), [...(byKey.get(keyOf(p)) ?? []), i]));
    const pending: Record<string, LiveEval> = {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = async () => {
      timer = undefined;
      const batch = Object.entries(pending);
      if (!batch.length) return;
      for (const [k] of batch) delete pending[k];
      const g = await db.games.get(gameId);
      if (!g) return;
      const live = { ...(g.liveEvals ?? {}) };
      let changed = false;
      for (const [i, e] of batch) {
        const reviewDepth = g.review?.evals[Number(i)] ? g.review.depth : 0;
        if ((live[i] && live[i].depth >= e.depth) || reviewDepth >= e.depth) continue;
        live[i] = e;
        changed = true;
      }
      if (changed) await db.games.update(gameId, { liveEvals: live });
    };
    const off = onEngineLines((key, lines) => {
      const at = byKey.get(key);
      const top = lines[0];
      if (!at || !top || top.eval.depth < LIVE_MIN_DEPTH) return;
      const two = lines[1]?.eval;
      const e: LiveEval = {
        depth: top.eval.depth,
        ...(top.eval.mate !== undefined ? { mate: top.eval.mate } : { cp: top.eval.cp ?? 0 }),
        ...(top.moves[0] ? { best: top.moves[0], line: top.moves.slice(0, LINE_KEPT) } : {}),
        ...(two ? { second: two.mate !== undefined ? { mate: two.mate } : { cp: two.cp ?? 0 } } : {}),
      };
      for (const i of at) if (!pending[i] || pending[i].depth < e.depth) pending[i] = e;
      timer ??= setTimeout(() => void flush(), 2000);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
      void flush();
    };
  }, [gameId, replay]);

  // Stockfish goes through a game you open by itself (and carries on with one it didn't finish).
  const reviewRun = useComputerReview(game, replay?.positions);
  // Where the game gets down to 7 pieces, and from there what Lichess's tablebase says about each
  // position (asked one at a time in the background): noted in the moves.
  const tbFrom = useMemo(() => (replay ? tablebaseFrom(replay.positions) : undefined), [replay]);
  const tbAlong = useTablebaseAlong(replay?.positions, tbFrom);
  // The game's positions by key, for its opening's name (the book's, and yours).
  const gameKeys = useMemo(() => replay?.positions.map(keyOf) ?? [], [replay]);
  const openingIndex = useOpeningIndex();
  const nicknames = useNicknames();
  const folded = useFolded();

  if (found === null)
    return (
      <Empty>
        This game isn't here any more. <a href={href('games')}>Your games</a>
      </Empty>
    );
  if (!game || !graphs || !replay) return <div className="muted">Loading…</div>;

  const r = result!;
  const devPly = r.ply;
  // Where your opening knowledge ended: where you left your prep, or where it ran out.
  const prepEndPly = devPly ?? (r.kind === 'end-of-prep' ? r.bookPlies : undefined);
  const last = replay.positions.length - 1;
  const graph = r.repId ? graphs.find((x) => x.rep.id === r.repId)?.graph : undefined;
  // Where it left your lines, the move you've added there since the game.
  const since = graph ? addedSince(game, graph, r) : undefined;
  // Where they took you out of your lines (or your line ended): your move there, to work out.
  const yourPly =
    r.ply !== undefined && (r.kind === 'opponent-deviated' || r.kind === 'end-of-prep')
      ? (r.ply % 2 === 0) === (game.userColor === 'white')
        ? r.ply
        : r.ply + 1
      : undefined;
  const outPly = since ? undefined : yourPly;
  // The review opens there: at your move, to work out or added since (so adding it doesn't move the board), else at
  // the move that left your lines.
  const leftPly = yourPly !== undefined && yourPly <= last ? yourPly : devPly;
  const cur = Math.min(cursor ?? leftPly ?? Math.min(r.bookPlies, last), last);
  // The game's phases, as Lichess divides a game for its review (lib/divider), with the middlegame never before
  // your prep is over (a game that left your prep early, on a 1-in-100 move, is still in the opening until the
  // position says otherwise). One line of ⋯ follows the phase: your prep in the builder, the structure in
  // Positional, the position in Endgames to practice.
  const endStart = replay.division.end ?? Infinity;
  const middleStart = Math.max(replay.division.middle ?? endStart, prepEndPly ?? 0);
  const phase = cur >= endStart ? 'endgame' : cur >= middleStart ? 'middlegame' : 'opening';
  const inPhase: { label: string; title?: string; go: () => void } =
    phase === 'opening'
      ? {
          label: 'Open this position in the builder',
          go: () => {
            const sans = replay.sans.slice(0, cur);
            choosePhoneTab('builder', 'explorer');
            void gapTarget(game.userColor, sans).then(({ id, line }) => navigate(`repertoire/${id}`, { line: line.join(' ') }));
          },
        }
      : phase === 'middlegame'
        ? { label: 'Pawn structures in your games', title: 'The ones they reach, and their plans (Positional)', go: () => navigate('positional') }
        : {
            label: 'Practice this endgame',
            title: 'Add it to your endgame positions',
            go: () => navigate('endgames', { add: '1', fen: makeFen(replay.positions[cur].toSetup()) }),
          };
  // Pressed too rarely for a place on the screen (never, in 77, 62 and 30 visits): in the page's ⋯.
  const rarely = (
    <>
      <button onClick={inPhase.go} title={inPhase.title}>
        {inPhase.label}
      </button>
      {game.review && game.review.complete !== false && !reviewRun.progress && (
        <button onClick={() => reviewRun.redo(game.review!.depth)} title="Throw this review away and go through the game again">
          Re-analyze the game
        </button>
      )}
    </>
  );
  const pageMenu = (
    <MoreMenu label="More">
      {rarely}
      <button onClick={() => setLayoutVersion((v) => v + 1)} title="Back to the standard arrangement of panels">
        Reset layout
      </button>
    </MoreMenu>
  );
  /** Go to a move of the game itself (side lines stay in the scoresheet). */
  const goTo = (ply: number) => {
    setCursor(Math.max(0, Math.min(last, ply)));
    setSel(null);
  };
  const sinceText = since && (
    <>
      You've added <b>{since.moves.map((m) => moveNumber(since.ply) + m).join(' or ')}</b> since
      {since.played && !since.moves.includes(since.played) ? (
        <>
          ; in the game you played <b>{since.played}</b>
        </>
      ) : null}
      .
    </>
  );

  // Saved side lines (each leaves the game after `from` moves); the one the board is in, replayed.
  const lines = (localLines ?? game.lines ?? []).filter((l) => l.from <= last);
  const writeLines = (next: SavedLine[]) => {
    setLocalLines(next);
    void saveLines(game.id, next);
  };
  const selLine = sel ? lines.find((l) => l.id === sel.id) : undefined;
  const tried = selLine ? replayLine(replay.positions[selLine.from], selLine.sans) : undefined;
  const inLine = !!sel && !!selLine && !!tried && sel.at > 0;
  const at = inLine ? Math.min(sel.at, tried.positions.length - 1) : 0;
  const pos = inLine ? tried.positions[at] : replay.positions[cur];
  const lastMove = inLine ? tried.ucis[at - 1] : cur > 0 ? replay.ucis[cur - 1] : undefined;
  /** Moves played to reach the board's position (for move numbers). */
  const plyHere = inLine ? selLine.from + at : cur;
  // The position on the board, a line you're trying included, played out against Maia or Stockfish.
  const playHere = href('playout', { game: game.id, ply: String(inLine ? selLine.from : cur), line: inLine && at ? selLine.sans.slice(0, at).join(' ') : undefined });

  /**
   * A move made on the board (or picked from Stockfish / the explorer), or several (a move further along
   * a Stockfish line). The game's own moves step forward; moves a side line already has follow it; at a
   * line's end the line goes on; anything else becomes a new side line (sharing the moves before it) —
   * nothing is ever thrown away.
   */
  const playLine = (moves: string[]) => {
    // One move at a time, exactly as if each were played on the board.
    let ls = lines;
    let place = { cur, sel: inLine ? { id: selLine.id, at } : null };
    let p = pos;
    for (const m of moves) {
      const r = playTried(p, m);
      if (!r) break;
      p = r.pos;
      const san = r.san;
      const line = place.sel && place.sel.at > 0 ? ls.find((l) => l.id === place.sel!.id) : undefined;
      const at = line ? place.sel!.at : 0;
      let from: number;
      let prefix: string[];
      if (!line) {
        if (replay.sans[place.cur] === san) {
          place = { cur: place.cur + 1, sel: null };
          continue;
        }
        from = place.cur;
        prefix = [];
      } else {
        if (line.sans[at] === san) {
          place = { ...place, sel: { id: line.id, at: at + 1 } };
          continue;
        }
        if (at === line.sans.length) {
          ls = ls.map((l) => (l.id === line.id ? { ...l, sans: [...l.sans, san] } : l));
          place = { ...place, sel: { id: line.id, at: at + 1 } };
          continue;
        }
        from = line.from;
        prefix = line.sans.slice(0, at);
      }
      const want = [...prefix, san];
      const existing = ls.find((l) => l.from === from && want.every((x, k) => l.sans[k] === x));
      if (existing) {
        place = { cur: from, sel: { id: existing.id, at: want.length } };
        continue;
      }
      // The shared moves keep their annotations in the new line.
      const notes = line ? Object.fromEntries(Object.entries(line.notes ?? {}).filter(([k]) => Number(k) < prefix.length)) : {};
      const added: SavedLine = { id: uid(), from, sans: want, ...(Object.keys(notes).length ? { notes } : {}) };
      ls = [...ls, added];
      place = { cur: from, sel: { id: added.id, at: want.length } };
    }
    if (ls !== lines) writeLines(ls);
    if (place.sel) {
      setCursor(place.cur);
      setSel(place.sel);
    } else goTo(place.cur);
  };
  const play = (move: { uci?: string; san?: string }) => {
    const played = move.uci ? playUci(pos, move.uci) : move.san ? playSan(pos, move.san) : undefined;
    if (!played) return;
    // Your try at a better move goes in its envelope, not on the board. (With the review's pane closed or behind
    // another tab, nobody asked for one: it's an ordinary line.)
    if (finding && activeMoment && !inLine && cur === activeMoment.ply && findCard.current?.getClientRects().length) {
      if (checking !== undefined) return;
      setOpenFailed(undefined);
      sealMove({ gameId: game.id, ply: activeMoment.ply, uci: played.uci, san: played.san });
      // On a computer the cursor goes to the idea: play it, type, Enter. (After this click, which would take it away.)
      if (hasMouse) setTimeout(() => findCard.current?.querySelector('textarea')?.focus({ preventScroll: true }));
      return;
    }
    playLine([played.san]);
  };
  /**
   * Skip the side to move's turn, to show what the other side threatens ("35.-- Rh3+ 36.Kg1 Rg2#"): a move of a line
   * tried like any other. Right after a pass it's taken back instead (nothing needs two in a row).
   */
  const passedHere = inLine && selLine.sans[at - 1] === PASS;
  const canPass = passedHere || !!playTried(pos, PASS);
  const pass = () => {
    if (noteView) return;
    if (!passedHere) return playLine([PASS]);
    // (Moves after it, or a note on it: only a step back.)
    if (at === selLine.sans.length && !deleteLosesNotes(lines, selLine, at - 1)) {
      const { lines: next, keep } = deleteFromMove(lines, selLine, at - 1);
      writeLines(next);
      setSel(keep && at > 1 ? { id: keep.id, at: at - 1 } : null);
    } else setSel({ id: selLine.id, at: at - 1 });
  };
  const passTitle = passedHere ? 'Take back the pass' : canPass ? 'Pass: skip this move, to show what’s threatened' : pos.isCheck() ? 'No passing while in check' : 'The game is over here';
  const passAction: BoardAction = { id: 'pass', label: passTitle, short: 'Pass', icon: BAR_ICONS.pass, onClick: pass, disabled: !canPass || !!noteView, side: true };
  /** Opens the envelope: your move judged against the engine's, both shown side by side over the moment's questions. */
  const openSealed = async () => {
    if (!sealedHere || !activeBest || checking !== undefined) return;
    const { ply, uci, san } = sealedHere;
    const key = keyOf(replay.positions[ply]);
    // (A phone's keyboard closes: the answer needs its room.)
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setChecking(ply);
    setOpenFailed(undefined);
    // Your try is one of the game's side lines, as a move played there is.
    if (san !== replay.sans[ply] && !lines.some((l) => l.from === ply && l.sans[0] === san)) writeLines([...lines, { id: uid(), from: ply, sans: [san] }]);
    const shown = new Promise((done) => setTimeout(done, OPENING_MS));
    try {
      const o = await openMove(sealedHere, { key, you: game.userColor, best: activeBest, bestEval: review?.evals[ply] ?? undefined, played: replay.ucis[ply], playedEval: review?.evals[ply + 1] ?? undefined });
      await shown;
      setOpened((all) => ({ ...all, [ply]: o }));
      if (o.ok) await saveThought(game.id, ply, openedThought(o));
      else await markFound(game.id, ply, false);
      unseal(game.id, ply);
      // Told it doesn't hold without its number (not among the best few): that number, a moment later.
      if (!o.mine && !o.san.includes('#')) {
        const both = await sideBySide(key, uci, activeBest).catch(() => undefined);
        if (both) setOpened((all) => ({ ...all, [ply]: { ...o, mine: both.mine, ref: both.best } }));
      }
    } catch {
      setOpenFailed(ply);
    } finally {
      setChecking(undefined);
    }
  };
  // A note's line on the board: the arrows step through it (back past its first move: the game again).
  const stepNote = (to: number) => setNoteView((v) => (v ? (to < 0 ? undefined : { ...v, at: Math.min(v.sans.length, to) }) : v));
  nav.current = noteView
    ? {
        back: () => stepNote(noteView.at - 1),
        forward: () => stepNote(noteView.at + 1),
        start: () => stepNote(0),
        end: () => stepNote(noteView.sans.length),
        escape: () => (setNoteView(undefined), true),
        pass,
      }
    : {
        back: () => (inLine ? setSel({ id: selLine.id, at: at - 1 }) : goTo(cur - 1)),
        forward: () => (inLine ? at < selLine.sans.length && setSel({ id: selLine.id, at: at + 1 }) : goTo(cur + 1)),
        start: () => goTo(0),
        end: () => goTo(last),
        escape: () => false,
        pass,
      };
  const key = keyOf(pos);
  const opp = game.userColor === 'white' ? game.black : game.white;
  // The line to the board's position (through a side line you're trying), and the game's opening.
  const lineKeys = inLine ? [...gameKeys.slice(0, selLine.from + 1), ...tried.positions.slice(1, at + 1).map(keyOf)] : gameKeys.slice(0, cur + 1);
  const gameOpening = openingLabel(openingAlong(gameKeys, openingIndex, nicknames)) ?? game.opening;
  const orientation = flipped ? opposite(game.userColor) : game.userColor;

  // Arrows: where you left your prep (your prepared moves vs what was played), and at the computer's
  // swings the move played (red) vs the engine's choice (green).
  // The computer review with what the live engine found deeper (or instead of one).
  const review = withLiveEvals(game.review, game.liveEvals, replay.positions.length, replay.ucis, game.bestLines);
  if (!inLine) visitedRef.current.plies.add(cur);
  const allSwings = review ? swings(review) : [];
  // The 3×3 review: the moments (every mistake of yours, or ones you pick), three whys at each. The board
  // at one — or in a line tried from it — brings up its questions.
  const doneReview = review?.complete !== false ? review : undefined;
  const moments = pickMoments(doneReview, game.userColor, game.thinking);
  const momentAt = inLine ? selLine.from : cur;
  const activeMoment = moments.find((m) => m.ply === momentAt);
  const fixedBest = (mo: Moment) => {
    if (game.thinking?.[String(mo.ply)]?.better) return mo.best;
    if (mo.best && !openedBest.current.has(mo.ply)) openedBest.current.set(mo.ply, mo.best);
    return openedBest.current.get(mo.ply) ?? mo.best;
  };
  const activeBest = activeMoment && fixedBest(activeMoment);
  // At a mistake not looked at yet, one try at a better move before it's shown (unless it's turned off in
  // Settings). A miss doesn't hold you up: the move is shown and the mistake comes first when it's due as a card.
  const activeThought = activeMoment ? game.thinking?.[String(activeMoment.ply)] : undefined;
  const toFind = (mo: Moment | undefined) => {
    const best = mo && fixedBest(mo);
    const th = mo && game.thinking?.[String(mo.ply)];
    return (
      findFirstOn &&
      !!mo &&
      !!best &&
      best !== replay.ucis[mo.ply] &&
      th?.found === undefined &&
      !th?.skipped &&
      !(['note', 'wrong', 'works', 'next'] as const).some((f) => th?.[f]?.trim())
    );
  };
  const finding = !!activeMoment && toFind(activeMoment);
  // Its envelope, sealed; or just opened, until the game's saved answer brings up the questions.
  const openedHere = activeMoment && opened[activeMoment.ply];
  const sealedHere = finding ? (sealedMoves.find((s) => s.gameId === game.id && s.ply === activeMoment.ply) ?? openedHere) : undefined;
  const judged = new Map(allSwings.filter((s) => s.judgement).map((s) => [s.ply, s]));
  const top = new Set(review ? [...biggestSwingsFor(review, game.userColor), ...biggestSwingsFor(review, opposite(game.userColor))].map((s) => s.ply) : []);
  const arrows: Arrow[] = [];
  if (inLine) {
    // (no game arrows while you try a line)
  } else if (devPly !== undefined && cur === devPly && graph && r.key) {
    const prep = graph.childrenOf(r.key).filter((m) => m.san !== r.played);
    // (Forgotten: your prep is the right move, green beside the red as at a mistake.)
    if (r.kind === 'you-deviated') arrows.push(...prep.map((m) => ({ uci: m.uci, brush: 'green' as const })));
    else arrows.push(...sideArrows(prep, moveShares(prep, r.key, undefined)));
    if (r.playedUci) arrows.push({ uci: r.playedUci, brush: 'red' });
  } else {
    const swingHere = judged.get(cur) ?? (top.has(cur) ? allSwings.find((s) => s.ply === cur) : undefined);
    if (swingHere && cur < replay.ucis.length) {
      arrows.push({ uci: replay.ucis[cur], brush: 'red' });
      // At a moment you're answering, the better move its questions are about.
      const best = activeMoment?.ply === cur ? activeBest : swingHere.best;
      if (best && best !== replay.ucis[cur] && !(finding && activeMoment?.ply === cur)) arrows.push({ uci: best, brush: 'green' });
      if (sealedHere?.ply === cur) arrows.push({ uci: sealedHere.uci, paint: sideArrow(true) });
    }
  }

  const annotation = (ply: number) => game.annotations?.[String(ply)];
  // (the better move your answers at a moment were about, if you wrote any)
  const bestSanAt = (i: number) => {
    const uci = game.thinking?.[String(i)]?.better ?? review?.best[i];
    return uci ? playUci(replay.positions[i], uci)?.san : undefined;
  };
  // Correspondence games (days per move) have no use for a clock.
  const clocks = game.clocks?.length && game.timeClass !== 'correspondence' ? game.clocks : undefined;
  const shownClocks = clocksAt(clocks, cur);
  // How long each move took, shown at the end of its row with a bar (longest move = full bar), like Chess.com.
  const times = moveTimes(clocks);
  const longest = Math.max(0, ...times.map((t) => t ?? 0));
  const timeAside = (i: number) => {
    if (!clocks) return undefined;
    const t = times[i];
    if (t === undefined) return null;
    return (
      <span className={`ml-time ${i % 2 ? 'black' : 'white'}`}>
        <span className="ml-time-bar" style={{ width: 2 + (longest ? (26 * t) / longest : 0) }} />
        {formatMoveTime(t)}
      </span>
    );
  };
  // The engine's eval of the position after each move, beside the move like Lichess.
  const evalAfter = (i: number) => {
    const e = review?.evals[i + 1];
    return e && !replay.sans[i].endsWith('#') ? formatEvalShort(e) : undefined;
  };
  // The tablebase in the moves: where the game gets down to 7 pieces (and who wins from there), and
  // after that every move that changed the result.
  const tbNotice = (i: number) => {
    if (tbFrom === undefined || i < tbFrom - 1) return undefined;
    if (i === tbFrom - 1) {
      const v = verdictText(replay.positions[tbFrom], tbAlong.get(tbFrom));
      return (
        <>
          <span className="tb-chip">Tablebase</span> Down to 7 pieces{v ? `: ${v.charAt(0).toLowerCase()}${v.slice(1)}` : '.'}
        </>
      );
    }
    const a = tbAlong.get(i);
    const e = a && effectText(replay.sans[i], a, replay.ucis[i]);
    return e && !e.good ? (
      <>
        <span className="tb-chip slip">Tablebase</span> {e.text}
      </>
    ) : undefined;
  };
  const strip = (color: 'white' | 'black') => (
    <div className={`player-strip ${pos.turn === color && cur < last ? 'to-move' : ''}`}>
      <span className={`strip-dot ${color}`} />
      <span className="keep-case strip-name">{color === 'white' ? game.white : game.black}</span>
      {!hideRatings && (color === 'white' ? game.whiteElo : game.blackElo) ? <span className="muted small">{color === 'white' ? game.whiteElo : game.blackElo}</span> : null}
      {/* Like Lichess: the pieces each side is up, and +points for the side ahead. */}
      <MaterialBalance pos={pos} color={color} />
      <span className="spacer" />
      {noteView && color !== orientation && (
        <button
          className="small note-back"
          title={`From your note: ${noteView.sans.join(' ')}. ← → step through it; Esc or ✕: back to the game`}
          onClick={() => setNoteView(undefined)}
        >
          From your note: {noteView.sans.slice(0, noteView.at).join(' ') || 'its start'} ✕
        </button>
      )}
      {shownClocks[color] !== undefined && <span className="strip-clock">{formatClock(shownClocks[color]!)}</span>}
    </div>
  );

  /* ------------------------------------------------------------ panels */

  // The board's corner, folded on a position to come back to it (Home lists them): of the game, or of a line tried.
  const foldId = inLine ? gameFoldId(game.id, selLine.from, { id: selLine.id, at }) : gameFoldId(game.id, cur);
  const fold =
    cur > 0 || inLine
      ? {
          on: folded.has(foldId),
          toggle: () => {
            const sans = inLine ? [...replay.sans.slice(0, selLine.from), ...selLine.sans.slice(0, at)] : replay.sans.slice(0, cur);
            const where = { id: game.id, ply: inLine ? selLine.from : cur, line: inLine ? { id: selLine.id, at } : undefined, opening: gameOpening };
            void setFold(foldId, folded.has(foldId) ? undefined : { fen: keyOf(pos), orientation, lastMove, after: afterMove(sans), game: where });
          },
        }
      : undefined;

  const board = (
    <Board
      pos={noteView ? noteView.positions[noteView.at] : pos}
      orientation={orientation}
      you={game.userColor}
      interactive={!noteView}
      lastMove={noteView ? noteView.ucis[noteView.at - 1] : lastMove}
      onMove={(uci) => play({ uci })}
      arrows={noteView ? [] : arrows}
      fold={noteView ? undefined : fold}
    />
  );
  const noteCtx = (i: number): NoteContext => {
    const c = noteCtxs.current;
    if (c.of !== replay) noteCtxs.current = { of: replay, byPly: new Map() };
    let ctx = noteCtxs.current.byPly.get(i);
    if (!ctx) noteCtxs.current.byPly.set(i, (ctx = { bases: [replay.positions[i + 1], replay.positions[i]].filter(Boolean), basePlies: replay.positions[i + 1] ? [i + 1, i] : [i], game: replay.positions }));
    return ctx;
  };
  /** Words about another move there (a sealed one, a better one): read from after it, instead of the game's move. */
  const insteadCtx = (ply: number, uci: string | undefined): NoteContext => {
    const usual = noteCtx(ply);
    const { byPly } = noteCtxs.current;
    const id = `${ply}|${uci}`;
    if (!byPly.has(id)) byPly.set(id, insteadContext(replay.positions[ply], uci, ply, replay.positions) ?? usual);
    return byPly.get(id)!;
  };
  /** A note under a move, its moves as links that show on the board. */
  const noteText = (i: number, text: string | undefined) =>
    text ? <NoteText text={text} ctx={noteCtx(i)} orientation={orientation} onShow={showNote} /> : undefined;
  /** A note on move `i` of a line you tried: read from that line (its numbered moves too, as if it were the game). */
  const lineNoteCtx = (ln: SavedLine, i: number): NoteContext => {
    const t = replayLine(replay.positions[ln.from], ln.sans);
    return { bases: [t.positions[i + 1], t.positions[i]].filter(Boolean), basePlies: [ln.from + i + 1, ln.from + i], game: [...replay.positions.slice(0, ln.from), ...t.positions] };
  };
  /**
   * Turn into lines: the moves written in the note on a move (and, on a move of the game, in your answers at
   * it) as lines tried in the game, each move with the note's words after it (src/lib/gameNoteLines.ts).
   */
  const noteLinesFor = (target: AnnotationTarget) => {
    const ln = target.lineId ? lines.find((l) => l.id === target.lineId) : undefined;
    if (ln && target.index !== undefined) {
      const note = ln.notes?.[String(target.index)];
      const found = gameNoteLines({ positions: replay.positions, sans: replay.sans, ply: ln.from + target.index, line: ln, lines, newId: uid }, [
        { text: note?.comment ?? '', ctx: lineNoteCtx(ln, target.index), words: true },
      ]);
      return found && { found, note, line: ln };
    }
    if (target.lineId) return undefined;
    const note = annotation(target.ply);
    const th = game.thinking?.[String(target.ply)];
    // (Your answers as you wrote them: the labels around them name the move played, which isn't a line.)
    const answers = th && !th.dropped ? [th.note, th.wrong, th.next].filter((x) => x?.trim()).join('\n') : '';
    const found = gameNoteLines({ positions: replay.positions, sans: replay.sans, ply: target.ply, lines, newId: uid }, [
      { text: note?.comment ?? '', ctx: noteCtx(target.ply), words: true },
      { text: answers, ctx: noteCtx(target.ply), words: false },
      // (Why the better move is better: from after that one.)
      { text: (!th?.dropped && th?.works) || '', ctx: insteadCtx(target.ply, th?.better ?? review?.best[target.ply] ?? undefined), words: false },
    ]);
    return found && { found, note, line: undefined };
  };
  // The game's moves (or the line you tried, from where it left the game) as the move strip: beside or under the
  // board on a phone, under it on a touch screen.
  const reviewStrip = (vertical: boolean, className?: string) => (
    <MoveStrip
      vertical={vertical}
      className={className}
      moves={(inLine ? [...replay.sans.slice(0, selLine.from), ...selLine.sans] : replay.sans).map((san, i) => ({
        san,
        className: inLine && i >= selLine.from ? 'out' : undefined,
        title: inLine && i >= selLine.from ? (san === PASS ? PASS_TITLE : 'A line you tried') : undefined,
      }))}
      current={plyHere}
      onSelect={(n) => (inLine && n > selLine.from ? setSel({ id: selLine.id, at: n - selLine.from }) : goTo(n))}
      onBack={() => nav.current.back()}
      onForward={() => nav.current.forward()}
      canForward={inLine ? at < selLine.sans.length : cur < last}
    />
  );
  const boardPane = (
    <>
      <div className="board-fit" ref={boardWidth}>
        <div className="board-stack">
          {strip(opposite(orientation))}
          {board}
          {strip(orientation)}
        </div>
      </div>
      <BoardControls
        moves={
          touch ? (
            reviewStrip(false, 'bp-strip')
          ) : (
            <StepButtons
              first={() => goTo(0)}
              back={() => nav.current.back()}
              forward={() => nav.current.forward()}
              last={() => goTo(last)}
              atStart={plyHere === 0}
              atEnd={inLine ? at >= selLine.sans.length : cur >= last}
              lastTitle="End (End)"
            />
          )
        }
      >
        <PaneButton icon={BAR_ICONS.flip} title="Flip the board (x)" onClick={() => setFlipped(!flipped)} />
        <PaneButton icon={BAR_ICONS.pass} title={`${passTitle}${canPass ? ' (p)' : ''}`} onClick={pass} disabled={passAction.disabled} />
        <PaneButton icon={STEP_ICONS.fit} title="Fit: snap this pane to the board, no spare space around it" onClick={(e) => fitBoard(e.currentTarget)} />
        {leftPly !== undefined && (
          <button className="small bp-text" onClick={() => goTo(leftPly)}>
            Where you left prep
          </button>
        )}
        <span className="spacer" />
        <PositionButtons pos={pos} ply={plyHere} orientation={orientation} play={playHere} />
      </BoardControls>
    </>
  );

  const movesPanel = (
    <div className="panel moves-panel review-moves">
      <div className="row moves-head">
        <h3 style={{ margin: 0 }}>Moves</h3>
        <span className="spacer" />
        <span className="muted small">Play on the board to try a line · {touch ? 'long-press' : 'right-click'} a move to annotate it</span>
      </div>
      <OpeningName keys={lineKeys} after={plyHere ? afterMove(inLine ? [...replay.sans.slice(0, selLine.from), ...selLine.sans.slice(0, at)] : replay.sans.slice(0, cur)) : undefined} />
      <div className="moves-body">
        <MoveList
          moves={replay.sans.map((san, i) => {
            const a = annotation(i);
            const mine = moveGlyph(a);
            const computer = judged.get(i)?.judgement;
            // Won back: a green ! in place of the ?? (unless you gave the move a better symbol of your own).
            const won = wonBack.has(i) && (mine ? mine === '??' || mine === '?' || mine === '?!' : !!computer);
            const shown = won ? undefined : (mine ?? (computer ? JUDGEMENT_GLYPH[computer] : undefined));
            const others = otherGlyphs(a);
            // Back in prep after a transposition: the move that rejoined it, and the moves played in it.
            const rj = r.rejoins?.find((x) => i >= x.ply && i <= x.ply + x.inBook);
            const leftAgain = r.rejoins?.find((x) => x.left?.kind === 'you-deviated' && x.left.ply === i);
            const titles = [
              i === devPly || leftAgain
                ? 'You left your prep here'
                : i < r.bookPlies
                  ? 'In your repertoire'
                  : rj?.ply === i
                    ? 'Back in your prep — the game transposed into it'
                    : rj
                      ? 'In your repertoire (back in prep)'
                      : '',
              won ? `Won back (it was ${mine ?? JUDGEMENT_GLYPH[computer!]})` : mine ? glyphName(mine) : computer ? `Computer: ${computer}` : '',
              ...others.map(glyphName),
              clocks?.[i] !== undefined ? `${formatClock(clocks[i])} left${times[i] !== undefined ? ` · took ${formatMoveTime(times[i]!)}` : ''}` : '',
            ].filter(Boolean);
            return {
              san: `${san}${shown ?? ''}${others.length ? ` ${others.join(' ')}` : ''}`,
              className: [
                i === devPly || leftAgain ? 'deviation' : i < r.bookPlies || rj ? 'book' : '',
                rj?.ply === i ? 'rejoin' : '',
                won ? '' : mine ? glyphClass(mine) : computer ? `${glyphClass(JUDGEMENT_GLYPH[computer])} computer` : '',
              ].join(' '),
              mark: won ? <SlipMark won judgement={computer} /> : undefined,
              title: titles.join(' · ') || undefined,
              folded: folded.has(gameFoldId(game.id, i + 1)),
              name: nicknames?.get(gameKeys[i + 1]),
              // Your note, and what you wrote here in Think first (why you played it, why it's wrong, why the better move works).
              comment: noteText(i, [a?.comment, thoughtText(game.thinking?.[String(i)], san, bestSanAt(i))].filter(Boolean).join('\n') || undefined),
              extra: evalAfter(i),
              aside: timeAside(i),
              notice: tbNotice(i),
              menu: annotateProps((x, y) => setMenu({ ply: i, san, x, y })),
            };
          })}
          current={inLine ? -1 : cur}
          onSelect={goTo}
          // Lines tried here, as inline notation: each alternative in ( … ), later branches nested
          // where they split off. The board is on a move when the line you're in goes through it.
          sideTree={(i) => {
            const toNode = (n: LineTreeNode, from?: (typeof replay.positions)[number]): SideNode => {
              // (Positions are only played out when you have names to look up.)
              const after = from && playTried(from, n.san);
              const onIt = inLine && !!sel && n.through.includes(sel.id);
              const a = n.line.notes?.[String(n.index)];
              const mg = moveGlyph(a);
              const others = otherGlyphs(a);
              return {
                san: `${n.san}${mg ?? ''}${others.length ? ` ${others.join(' ')}` : ''}`,
                className: glyphClass(mg),
                current: onIt && n.index === at - 1,
                title: [n.san === PASS ? PASS_TITLE : '', mg ? glyphName(mg) : '', ...others.map(glyphName)].filter(Boolean).join(' · ') || undefined,
                comment: a?.comment ? <NoteText text={a.comment} ctx={lineNoteCtx(n.line, n.index)} orientation={orientation} onShow={showNote} /> : undefined,
                menu: annotateProps((x, y) => setMenu({ ply: n.line.from + n.index, san: n.san, x, y, lineId: n.line.id, index: n.index })),
                onSelect: () => {
                  setCursor(n.line.from);
                  // Stay in the line you're in where it goes through this move.
                  setSel({ id: onIt ? sel!.id : n.line.id, at: n.index + 1 });
                },
                name: after && nicknames?.get(after.key),
                next: n.next.map((x) => toNode(x, after?.pos)),
              };
            };
            return lineTree(lines.filter((l) => l.from === i)).map((n) => toNode(n, nicknames?.size ? replay.positions[i] : undefined));
          }}
        />
      </div>
    </div>
  );

  // Where the game came back into your prep after leaving it, and what happened from there.
  const rejoinNotes = r.rejoins?.map((x) => (
    <div key={x.ply} className="rejoin-note">
      <b>Back in your prep</b> after {moveNumber(x.ply)} {replay.sans[x.ply]} — the game transposed into it.{' '}
      {x.left?.kind === 'you-deviated' && (
        <>
          Then on move {moveNumber(x.left.ply)} you played <b>{x.left.played}</b>, but your repertoire says <b>{x.left.expected?.join(' or ')}</b>.
        </>
      )}
      {x.left?.kind === 'opponent-deviated' && (
        <>
          Then on move {moveNumber(x.left.ply)} {opp} played <b>{x.left.played}</b>, which your repertoire doesn't cover.
        </>
      )}
      {x.left?.kind === 'end-of-prep' && <>Your prep from there ran {Math.ceil(x.inBook / 2)} more move{x.inBook > 2 ? 's' : ''}.</>}
      {!x.left && <>It stayed in your prep to the end.</>}{' '}
      <button className="small ghost" onClick={() => goTo(x.ply + 1)}>
        Go there
      </button>
    </div>
  ));
  // The moments still to do, and the next of them.
  const notDone = moments.filter((m) => m.ply !== activeMoment?.ply && !isDone(game.thinking?.[String(m.ply)]));
  const nextMoment = (activeMoment && notDone.find((m) => m.ply > activeMoment.ply)) ?? notDone[0];
  // Your move where they took you out of your lines (or your line ended): worked out and added right here.
  const outMoment = moments.find((m) => m.ply === outPly);
  const outBad = outMoment?.judgement === 'mistake' || outMoment?.judgement === 'blunder';
  const outThought = outPly !== undefined ? game.thinking?.[String(outPly)] : undefined;
  const outHere = outPly !== undefined && outPly < replay.positions.length && graph ? outPly : undefined;
  const outBest = outHere !== undefined && outBad ? playUci(replay.positions[outHere], outThought?.better ?? review?.best[outHere] ?? '') : undefined;
  // Your own thinking first there too: Stockfish's lines wait for your move (or until you ask for them). Not in a game
  // you've reviewed, or with the phone's card closed.
  const prepAsking = outHere !== undefined && !prepDraft.move && !outBad && !game.reviewedAt && engineAt !== outHere && !(phone && prepClosed);
  const prepStep = outHere !== undefined && (
    <PrepStep
      key={`${game.id}|${outHere}`}
      color={game.userColor}
      positions={replay.positions}
      sans={replay.sans.slice(0, outHere)}
      tried={inLine && selLine.from === outHere && selLine.sans[0] !== PASS ? { san: selLine.sans[0], uci: tried!.ucis[0] } : undefined}
      // (A move that was a mistake isn't one to prepare.)
      played={!outBad && replay.sans[outHere] ? { san: replay.sans[outHere], uci: replay.ucis[outHere] } : undefined}
      review={{
        best: review?.best[outHere] && review.evals[outHere] ? { uci: review.best[outHere]!, score: review.evals[outHere]! } : undefined,
        played: replay.ucis[outHere] && review?.evals[outHere + 1] ? { uci: replay.ucis[outHere], score: review.evals[outHere + 1]! } : undefined,
      }}
      toFind={outBad && toFind(outMoment)}
      found={outBad && (outThought?.found !== undefined || isDone(outThought)) ? outBest : undefined}
      draft={prepDraft}
      onDraft={setPrepDraft}
      onHere={() => (inLine || cur !== outHere) && goTo(outHere)}
      onAdded={(a) => setJustAdded({ ...a, gameId: game.id })}
      engine={
        prepAsking &&
        cur === outHere && (
          <button className="linklike small whys-engine" onClick={() => setEngineAt(outHere)}>
            Show Stockfish's lines
          </button>
        )
      }
    />
  );
  const howOften = (before?: string) => outHere !== undefined && <HowOften color={game.userColor} positions={replay.positions} sans={replay.sans.slice(0, outHere)} graph={graph} before={before} />;
  // (The phone's card covers the quick review's own list of them.)
  const onToMistakes = nextMoment && nextMoment.ply !== outPly && (
    <button className="small prep-next" onClick={() => goTo(nextMoment.ply)}>
      On to your mistakes: {moveNumberPrefix(nextMoment.ply, true)}
      {replay.sans[nextMoment.ply]} →
    </button>
  );
  // Where the game left your prep (or your prep ended), and the note on your prepared move: on a phone, popping up
  // when the board reaches that move, until you close it (the quick review's first step has it too).
  const prepOutcome = (popup = false) => prepStep ? (
    <>
      <div className="small prep-step-head">
        <b>{PREP_LABEL[r.kind]}</b>{' '}
        <span className="muted">
          {r.kind === 'opponent-deviated' ? (
            <>
              with {moveNumberPrefix(devPly!, true)}
              {r.played}
            </>
          ) : (
            `after ${Math.ceil(r.bookPlies / 2)} moves`
          )}
          {howOften(' · ')}
        </span>
      </div>
      {rejoinNotes}
      {prepStep}
      {r.key && <VideoMoment fen={r.key} ply={outPly ?? 0} />}
      {onToMistakes}
    </>
  ) : (
    <>
      <div className={`feedback ${r.kind === 'you-deviated' ? 'bad' : r.kind === 'opponent-deviated' ? 'hint' : 'good'}`}>
        <b>{r.onPurpose ? 'On purpose' : PREP_LABEL[r.kind]}</b>
        <div style={{ marginTop: 4 }}>
          {r.kind === 'you-deviated' && (
            <>
              On move {moveNumber(devPly!)} you played <b>{r.played}</b>, but your repertoire says <b>{r.expected?.join(' or ')}</b>.
            </>
          )}
          {r.kind === 'opponent-deviated' && (
            <>
              On move {moveNumber(devPly!)} {opp} played <b>{r.played}</b>, which your repertoire didn't cover then.
            </>
          )}
          {r.kind === 'end-of-prep' && <>You stayed in book for {Math.ceil(r.bookPlies / 2)} moves until your prepared line ended.</>}
          {sinceText && <div style={{ marginTop: 4 }}>{sinceText}</div>}
          {r.kind === 'still-in-book' && <>The whole game stayed inside your repertoire.</>}
          {r.kind === 'other-opening' &&
            (r.onPurpose ? (
              <>
                On move {moveNumber(devPly!)} you played <b>{r.played}</b> on purpose (your repertoire says <b>{r.expected?.join(' or ')}</b>): trying another opening, not forgotten prep.
              </>
            ) : (
              <>You chose an opening that isn't in your repertoire ({r.played}).</>
            ))}
          {r.kind === 'no-repertoire' && (
            <>
              You have no {game.userColor} repertoire yet. <a href={href('repertoire')}>Create one</a>.
            </>
          )}
        </div>
        {rejoinNotes}
        <PrepActions game={game} r={r} graph={graph} since={since} added={justAdded?.gameId === game.id ? justAdded : undefined} onUndo={() => setJustAdded(undefined)} />
      </div>
      {r.kind === 'you-deviated' &&
        r.key &&
        graph &&
        prepThere(graph, r.key, [r.played])
          // In the phone's pop-up the box doesn't grab the cursor: that would bring up the keyboard
          // every time the board passes the move.
          .map((m) => <MoveNote key={m.id} id={sourcesOf(m)[0]} san={m.san} label="(your prep)" compact prompt autoFocus={popup ? false : undefined} />)}
      {/* The card covers the quick review's own list of them. */}
      {popup && onToMistakes}
    </>
  );
  // The same, in one line for the quick review — what to do about it shows when the board is there.
  const prepSummary = (): PrepSummary => {
    const tone = r.kind === 'you-deviated' ? 'bad' : r.kind === 'opponent-deviated' ? 'hint' : 'good';
    const text =
      r.kind === 'you-deviated' ? (
        <>
          you played <b>{r.played}</b>; your prep says <b>{r.expected?.join(' or ')}</b>
        </>
      ) : r.kind === 'opponent-deviated' ? (
        <>
          {opp} played <b>{r.played}</b>, which your prep didn't cover then
        </>
      ) : r.kind === 'end-of-prep' ? (
        <>your prep ran out after {Math.ceil(r.bookPlies / 2)} moves</>
      ) : r.kind === 'still-in-book' ? (
        <>the whole game stayed in your prep</>
      ) : r.kind === 'other-opening' ? (
        r.onPurpose ? (
          <>
            you played <b>{r.played}</b> on purpose instead of <b>{r.expected?.join(' or ')}</b>
          </>
        ) : (
          <>an opening that isn't in your repertoire ({r.played})</>
        )
      ) : (
        <>
          no {game.userColor} repertoire yet — <a href={href('repertoire')}>create one</a>
        </>
      );
    const detail = (
      <>
        {sinceText && <div className="small">{sinceText}</div>}
        {r.key && <VideoMoment fen={r.key} ply={outPly ?? 0} />}
        {rejoinNotes}
        {prepStep ? (
          <>
            <div className="small muted prep-often">{howOften()}</div>
            {prepStep}
          </>
        ) : (
          <PrepActions game={game} r={r} graph={graph} since={since} added={justAdded?.gameId === game.id ? justAdded : undefined} onUndo={() => setJustAdded(undefined)} />
        )}
        {r.kind === 'you-deviated' &&
          r.key &&
          graph &&
          prepThere(graph, r.key, [r.played])
            .map((m) => <MoveNote key={m.id} id={sourcesOf(m)[0]} san={m.san} label="(your prep)" compact prompt autoFocus={false} />)}
      </>
    );
    return { label: r.onPurpose ? 'On purpose' : PREP_LABEL[r.kind], tone, text: <>{text}{r.rejoins?.length ? ' — then it transposed back into your prep' : ''}</>, detail };
  };
  // The board is where the game left your prep: at that move, on your move after it, or in a line tried from there (a
  // move you play on the board there is your answer).
  const atPrepHere = prepEndPly !== undefined && (inLine ? selLine.from === yourPly : cur === prepEndPly || cur === yourPly);
  // On a phone that pops up over the Review tab, until you close it or your move is in your prep (the quick review's
  // first step, under it, then says so), or a moment's questions do.
  const prepCardUp = phone && atPrepHere && !prepClosed && !since && !(activeMoment && whysClosed !== activeMoment.ply);
  // The end of the review: "Done reviewing", then the next game to review. (The green one, unless the computer's
  // review is still to start or carry on: that's the next step then.)
  const reviewWaits = !doneReview && !reviewRun.progress;
  // (Where the game left your prep, with your move picked: adding it is the next step.)
  const prepLead = !!prepStep && !!prepDraft.move && !outBad && atPrepHere;
  const finish = <DoneReviewing game={game} plain={reviewWaits} />;
  // The quick review's copy is plain while a moment's questions have the green one ("Next question", or this same
  // button after the last moment), or a sealed move has it ("Open it").
  const whysLead = !!activeMoment && (!finding || !!sealedHere) && whysClosed !== activeMoment.ply && (phone || !nextMoment || !!sealedHere);
  const momentHead = activeMoment && (
    <div className="small whys-head">
      <b>
        {moveNumberPrefix(activeMoment.ply, true)}
        {replay.sans[activeMoment.ply]}
        {activeMoment.judgement && !wonBack.has(activeMoment.ply) ? JUDGEMENT_GLYPH[activeMoment.judgement] : ''}
      </b>
      {wonBack.has(activeMoment.ply) && (
        <>
          {' '}
          <SlipMark won judgement={activeMoment.judgement} />
        </>
      )}
      {times[activeMoment.ply] !== undefined && <span className="muted"> · you took {formatMoveTime(times[activeMoment.ply]!)}</span>}
    </div>
  );
  const findFirst = finding && activeMoment && (
    <>
      <LookAhead at={keyOf(replay.positions[activeMoment.ply])} />
      <SameMistakeAhead game={game} ply={activeMoment.ply} />
      {sealedHere ? (
        <SealedCard
          cardRef={findCard}
          head={momentHead}
          sealed={sealedHere}
          opening={!!openedHere || checking === activeMoment.ply}
          failed={openFailed === activeMoment.ply}
          // (Your idea is about the move you sealed, not the one the game went on with.)
          ctx={insteadCtx(activeMoment.ply, sealedHere.uci)}
          orientation={orientation}
          onWhy={(why) => writeIdea(game.id, activeMoment.ply, why)}
          onOpen={() => void openSealed()}
          onTakeBack={() => unseal(game.id, activeMoment.ply)}
        />
      ) : (
        <div className="whys col find-first" ref={findCard}>
          {momentHead}
          <div className="small">
            <b>Find a better move</b> first: play it on the board. It's sealed until you open it next to Stockfish's. You have one try.
          </div>
          <div className="row small whys-foot">
            <span className="spacer" />
            <button className="small" onClick={() => void markFound(game.id, activeMoment.ply, false)}>
              Show it
            </button>
          </div>
        </div>
      )}
    </>
  );
  // Before you've answered anything at a moment, your own thinking first: Stockfish's lines wait (or until you
  // ask for them), as they do while you look for a better move. Once you've answered (tried for the better move,
  // or written an answer) the better move is out anyway, so they show. Not with the questions closed (a phone's
  // ✕): the button that shows them went with them.
  const answeredHere =
    activeThought?.found !== undefined ||
    isDone(activeThought) ||
    (['note', 'wrong', 'works', 'next'] as const).some((f) => activeThought?.[f]?.trim()) ||
    !!activeThought?.reason;
  const answering =
    !finding &&
    !!activeMoment &&
    !inLine &&
    cur === activeMoment.ply &&
    whysClosed !== activeMoment.ply &&
    !answeredHere &&
    engineAt !== activeMoment.ply;
  const showEngine = answering && (
    <button className="linklike small whys-engine" onClick={() => setEngineAt(activeMoment!.ply)}>
      Show Stockfish's lines
    </button>
  );
  const stockfishBest = openedHere?.best ?? (activeMoment && review?.best[activeMoment.ply]);
  const stockfishToo = activeThought?.found && stockfishBest && activeBest && stockfishBest !== activeBest ? { best: stockfishBest, against: activeBest } : undefined;
  // A mistake you keep making: said with the answer (beside your sealed move and Stockfish's, when they're out).
  const again = activeMoment && !findFirst && (
    <SameMistake game={game} ply={activeMoment.ply} today={fromToday} move={openedHere ? replay.sans[activeMoment.ply] : undefined} onGo={goTo} />
  );
  const whys = activeMoment && (findFirst || (
    <ThreeWhys
      key={activeMoment.ply}
      game={game}
      m={activeMoment}
      best={activeBest}
      // (Your sealed move held: what Stockfish's has over that one.)
      stockfish={stockfishToo}
      pos={replay.positions[activeMoment.ply]}
      played={replay.sans[activeMoment.ply]}
      took={times[activeMoment.ply]}
      wonBack={wonBack.has(activeMoment.ply)}
      // (The review's number there is its own best move's: never beside another, such as the better move you found.)
      bestEval={(openedHere?.ok ? openedHere.mine : undefined) ?? activeThought?.betterEval ?? (activeBest === review?.best[activeMoment.ply] ? (review?.evals[activeMoment.ply] ?? undefined) : undefined)}
      playedEval={review?.evals[activeMoment.ply + 1] ?? undefined}
      next={nextMoment && { ply: nextMoment.ply, label: `${moveNumberPrefix(nextMoment.ply, true)}${replay.sans[nextMoment.ply]}` }}
      onNext={goTo}
      finish={finish}
      compared={!!openedHere}
      again={openedHere ? undefined : again}
      stepped={phone}
      positions={replay.positions}
      orientation={orientation}
      onShowMove={showNote}
    />
  ));
  const whysShown = whys && (
    <>
      {openedHere && !findFirst && (
        <OpenedSlips
          opened={openedHere}
          number={moveNumberPrefix(openedHere.ply, true)}
          best={playUci(replay.positions[openedHere.ply], openedHere.best)?.san}
          took={phone && times[openedHere.ply] !== undefined ? { san: replay.sans[openedHere.ply], time: formatMoveTime(times[openedHere.ply]!) } : undefined}
          again={again}
        />
      )}
      {whys}
      {!findFirst && showEngine}
      {!findFirst && !answering && activeMoment && <VideoMoment fen={keyOf(replay.positions[activeMoment.ply])} ply={activeMoment.ply} />}
    </>
  );
  const quick = (
    <QuickReview
      timeClass={game.timeClass}
      time={reviewTime}
      sans={replay.sans}
      prep={prepSummary()}
      prepPly={prepEndPly}
      // (Not twice: the phone's card over it has the same.)
      atPrep={atPrepHere && !prepCardUp}
      moments={
        doneReview
          ? moments.map((m) => ({
              ply: m.ply,
              label: `${moveNumberPrefix(m.ply, true)}${replay.sans[m.ply]}${m.judgement && !wonBack.has(m.ply) ? JUDGEMENT_GLYPH[m.judgement] : ''}`,
              mark: wonBack.has(m.ply) ? <SlipMark won judgement={m.judgement} /> : undefined,
              done: isDone(game.thinking?.[String(m.ply)]),
              active: m.ply === activeMoment?.ply,
            }))
          : undefined
      }
      pick={
        doneReview && !inLine && cur < last && replay.positions[cur].turn === game.userColor && !activeMoment
          ? () => void saveThought(game.id, cur, { picked: true, dropped: undefined })
          : undefined
      }
      whys={phone ? undefined : whysShown}
      visited={visitedRef.current.plies}
      done={!!game.reviewedAt}
      // (On a computer the last moment's questions, right above, end with the button on.)
      finish={<DoneReviewing game={game} plain={reviewWaits || whysLead || prepLead} next={phone || !whysLead || finding || !!nextMoment} />}
      after={<RematchCard game={game} />}
      onGo={goTo}
    />
  );
  const gamePanel = (
    <div className="panel col review-game" style={{ gap: 10 }}>
      <div className="row review-game-head">
        <div className="col review-game-title">
        <div className="keep-case review-players">
          <b>{game.white}</b> {!hideRatings && game.whiteElo ? <span className="muted">({game.whiteElo})</span> : null} – <b>{game.black}</b>{' '}
          {!hideRatings && game.blackElo ? <span className="muted">({game.blackElo})</span> : null}
        </div>
        <div className="muted small">
          {fmtDate(game.playedAt)} · {sourceName(game.source)} {game.timeClass}
          {game.event ? ` · ${game.event}` : ''} · {game.result}
          {gameOpening ? ` · ${gameOpening}` : ''}{' '}
          {game.url && (
            <a href={game.url} target="_blank" rel="noreferrer">
              open on site ↗
            </a>
          )}
        </div>
        </div>
        <span className="spacer" />
        {game.source === 'otb' && (
          <MoreMenu label="Game">
            <button onClick={() => navigate(`games/edit/${encodeURIComponent(game.id)}`)}>Edit game</button>
            <button
              className="danger"
              onClick={async () => {
                if (!confirm('Delete this game?')) return;
                await db.games.delete(game.id);
                navigate('games');
              }}
            >
              Delete…
            </button>
          </MoreMenu>
        )}
      </div>
      {quick}
    </div>
  );

  const reviewPanel = (
    <GameReviewPanel
      game={game}
      positions={replay.positions}
      sans={replay.sans}
      cursor={cur}
      onJump={goTo}
      userColor={game.userColor}
      prepPly={devPly}
      merged={review}
      run={reviewRun}
    />
  );
  // (Out of sight while you look for a better move at a mistake: your one try.)
  const engineHidden = finding && !inLine && cur === activeMoment?.ply ? 'Hidden while you look for a better move' : answering ? 'Hidden while you answer' : prepAsking && !inLine && cur === outPly ? 'Hidden while you work it out' : undefined;
  // (The positions on the way here, for what people play: the game's, then the line's.)
  const pathHere = (inLine ? [...replay.positions.slice(0, selLine.from), ...tried.positions.slice(0, at)] : replay.positions.slice(0, cur)).slice(-7).map(keyOf);
  const engine = <EnginePanel fenKey={key} path={pathHere} ply={plyHere} onPlay={(san) => play({ san })} onJump={playLine} orientation={orientation} hidden={engineHidden} />;
  // The tablebase on the board's position (the game's, or a line you're trying), with the game's move marked.
  const tbBefore = passedHere
    ? undefined
    : inLine
      ? { pos: tried.positions[at - 1], uci: tried.ucis[at - 1], san: selLine.sans[at - 1] }
      : cur > 0
        ? { pos: replay.positions[cur - 1], uci: replay.ucis[cur - 1], san: replay.sans[cur - 1] }
        : undefined;
  // The game's stage here, for the phone's third tab: 7 pieces or fewer is the tablebase's (at 8 it's a tap away);
  // else the opening
  // (Lichess's division of the game; a game it never divides, its first 12 moves) is the explorer's; the rest
  // is strong games with these pawns. Picked by hand, it stays for the stage it was picked in.
  const pieces = key.split(' ')[0].replace(/[^a-zA-Z]/g, '').length;
  const openingUntil = replay.division.middle ?? replay.division.end ?? 24;
  const stage: Look = pieces <= 7 ? 'tablebase' : plyHere < openingUntil ? 'explorer' : 'similar';
  // (The tablebase is a choice from 8 pieces, where it knows the captures; picked there, it gives way above 8.)
  const picked = lookPick && lookPick.stage === stage ? lookPick.pick : undefined;
  const look: Look = picked && (picked !== 'tablebase' || pieces <= 8) ? picked : stage;
  const tablebase = (
    <TablebasePanel
      pos={pos}
      before={tbBefore}
      mark={!inLine && cur < last ? { san: replay.sans[cur], label: 'the game' } : undefined}
      onPlay={(uci) => play({ uci })}
      far={
        tbFrom !== undefined ? (
          <div className="small">
            The game gets down to 7 pieces with {moveNumberPrefix(tbFrom - 1, true)}
            {replay.sans[tbFrom - 1]}.{' '}
            <button className="small" onClick={() => goTo(tbFrom)}>
              Go there
            </button>
          </div>
        ) : (
          <div className="muted small">This game never gets down to 7 pieces.</div>
        )
      }
    />
  );
  // The explorer shows what's played here; picking a move plays it like a move on the board.
  const explorerIn = (remember: string) => <ExplorerPanel remember={remember} fenKey={key} ply={lineKeys.length - 1} color={game.userColor} onPlay={(san) => play({ san })} />;
  const menuLine = menu?.lineId ? lines.find((l) => l.id === menu.lineId) : undefined;
  const annotationMenu = menu && (!menu.lineId || menuLine) && (
    <AnnotationMenu
      key={`${menu.lineId ?? 'game'}:${menu.ply}`}
      target={menu}
      annotation={menuLine ? menuLine.notes?.[String(menu.index)] : annotation(menu.ply)}
      ctx={menuLine ? lineNoteCtx(menuLine, menu.index!) : noteCtx(menu.ply)}
      orientation={orientation}
      onChange={(next) =>
        menuLine
          ? // A move several lines share reads the same in all of them.
            writeLines(withSharedLineNote(lines, menuLine, menu.index!, next))
          : void saveAnnotation(game.id, menu.ply, next)
      }
      extra={
        <div className="row anno-actions">
          {menuLine && canPromote(lines, menuLine, menu.index!) && (
            <button
              className="small"
              title="List this variation first among the moves tried here (the game's own move stays the main line)"
              onClick={() => {
                writeLines(promoteLine(lines, menuLine, menu.index!));
                closeMenu();
              }}
            >
              ↑ Promote variation
            </button>
          )}
          {menuLine && (
            <button
              className="small danger"
              title="Delete this move and everything after it in the lines you tried (the game itself isn't changed)"
              onClick={() => {
                const i = menu.index!;
                if (deleteLosesNotes(lines, menuLine, i) && !confirm(`Delete ${menu.san} and what follows? Notes on those moves go too.`)) return;
                const r = deleteFromMove(lines, menuLine, i);
                writeLines(r.lines);
                // The board stays where the deleted move was played from.
                if (r.keep && i > 0) setSel({ id: r.keep.id, at: i });
                else {
                  setSel(null);
                  setCursor(menuLine.from);
                }
                closeMenu();
              }}
            >
              🗑 Delete from here
            </button>
          )}
          {(() => {
            const t = noteLinesFor(menu);
            if (!t) return null;
            const { found, note, line } = t;
            const keeps = found.lead;
            const changesNote = keeps !== undefined && keeps !== (note?.comment ?? '').trim();
            if (!found.added && !changesNote) return null;
            const n = found.added === 1 ? '1 line' : `${found.added} lines`;
            return (
              <button
                className="small"
                title="Add the moves written in this note to the lines tried in this game, each with the words after it as its comment; the note keeps the words before its first move. (Moves in your answers to a moment's questions come too, without their words: the answers stay.)"
                onClick={() => {
                  const ask =
                    keeps !== undefined
                      ? `Add ${found.added ? n : 'the words'} from this note to the lines tried in this game, each move with the words after it as its comment? The note keeps only "${keeps || '(nothing)'}".`
                      : `Add ${n} from your note to the lines tried in this game? The note stays as it is.`;
                  if (!confirm(ask)) return;
                  let next = found.lines;
                  if (keeps !== undefined) {
                    const kept = { ...note, comment: keeps };
                    const self = line && next.find((l) => l.id === line.id);
                    if (self) next = withSharedLineNote(next, self, menu.index!, kept);
                    else void saveAnnotation(game.id, menu.ply, kept);
                  }
                  writeLines(next);
                  closeMenu();
                }}
              >
                ↳ Turn the note's moves into lines{found.added ? ` (${found.added})` : ''}
              </button>
            );
          })()}
          {/* The position after this move in your whole repertoire of this color, ready to add moves. (Not after a pass:
              no line of yours gets there.) */}
          {!menuLine?.sans.slice(0, menu.index! + 1).includes(PASS) && (
            <button
              className="small"
              title={`Open the position after this move with all your ${game.userColor === 'white' ? 'White' : 'Black'} chapters, to add your prep there`}
              onClick={() => {
                const sans = menuLine ? [...replay.sans.slice(0, menuLine.from), ...menuLine.sans.slice(0, menu.index! + 1)] : replay.sans.slice(0, menu.ply + 1);
                closeMenu();
                navigate(`repertoire/${game.userColor}`, { line: sans.join(' ') });
              }}
            >
              Open in all {game.userColor === 'white' ? 'White' : 'Black'}
            </button>
          )}
        </div>
      }
      onClose={closeMenu}
    />
  );

  // What the game says to work on, filled in from its mistakes, and when you reviewed it.
  const takeaways = <TakeawaysPanel key={game.id} game={game} sans={replay.sans} onGo={goTo} />;
  // The studio's one review pane: the game and the quick review, the computer review, your takeaways.
  // The game's points, one line at the top of the review's own content: what's left to win back, and what's next.
  const pointsLine = <PointsLine game={game} onGo={goTo} />;
  const reviewPane = (
    <div className="col review-pane">
      {pointsLine}
      {gamePanel}
      {reviewPanel}
      {takeaways}
    </div>
  );
  // Your chapters of this color — those with the game's position first — to open in the builder.
  const chapters = <ChaptersPanel color={game.userColor} line={replay.sans.slice(0, cur)} />;

  // Phones: the players and the board stay on screen; the moves, computer review, Stockfish,
  // explorer, your takeaways and the game's prep are tabs under it, the move buttons at the bottom.
  if (phone) {
    // What the game did with your prep matters at one move — where it left your prep (or your prep
    // ran out) — so instead of a tab it pops up over the Review tab (the quick review's first step)
    // when the board gets there. A game opens there, so not over the other tabs: they'd be hidden.
    const prepPly = prepEndPly;
    // Closed once, it stays closed: the quick review's first step, under it, has the same words and buttons.
    // At one of the moments (or in a line tried from it): its three whys pop up. (Closed for this visit only:
    // on a phone the questions are nowhere else.)
    if (whysClosed !== undefined && whysClosed !== activeMoment?.ply) setWhysClosed(undefined);
    const whysCard = activeMoment && whysClosed !== activeMoment.ply && (
      <>
        <button className="ghost small ps-popup-close" onClick={() => setWhysClosed(activeMoment.ply)} aria-label="Close the questions" title="Close (it comes back when you return to this move)">
          ✕
        </button>
        <div className="ps-popup-body">{whysShown}</div>
      </>
    );
    const prepCard = prepCardUp && (
      <>
        <button className="ghost small ps-popup-close" onClick={() => showPrepCard(false)} aria-label="Close your prep's card" title="Close, for the next games too: the quick review's first step says the same (the game's ⋯ brings the card back)">
          ✕
        </button>
        <div className="ps-popup-body">{prepOutcome(true)}</div>
      </>
    );
    // The game's menu: when and where it was played, its links, and the position elsewhere.
    const gameMenu = (
      <>
        {!pos.isEnd() && (
          <button onClick={() => (window.location.hash = playHere)} title={PLAY_TITLE}>
            Play it out
          </button>
        )}
        <button onClick={() => setFlipped(!flipped)}>Flip the board</button>
        {rarely}
        {prepClosed && prepPly !== undefined && (
          <button
            onClick={() => {
              showPrepCard(true);
              goTo(prepPly);
              choosePhoneTab('review', 'review');
            }}
          >
            Show the card where your prep ended
          </button>
        )}
        <div className="menu-note muted small keep-case">
          {fmtDate(game.playedAt)} · {sourceName(game.source)} {game.timeClass}
          {game.event ? ` · ${game.event}` : ''} · {game.result}
          {gameOpening ? ` · ${gameOpening}` : ''}
        </div>
        {game.url && <button onClick={() => window.open(game.url, '_blank', 'noreferrer')}>Open on {sourceName(game.source)} ↗</button>}
        {game.source === 'otb' && (
          <>
            <button onClick={() => navigate(`games/edit/${encodeURIComponent(game.id)}`)}>Edit game</button>
            <button
              className="danger"
              onClick={async () => {
                if (!confirm('Delete this game?')) return;
                await db.games.delete(game.id);
                navigate('games');
              }}
            >
              Delete game…
            </button>
          </>
        )}
        <PositionMenuItems pos={pos} ply={plyHere} orientation={orientation} />
      </>
    );
    return (
      <>
        <PhoneStudio
          page="review"
          className="review-phone"
          // (Until you've picked a tab yourself: a game not reviewed yet opens on its review.)
          initialTab={game.reviewedAt ? undefined : 'review'}
          // The way back at the top-left, as in the builder (full screen: no tab bar).
          head={
            fromToday ? (
              <FrameBar
                part="games"
                className="review-frame"
                back={{ href: href(''), label: 'Today', title: 'Back to Today' }}
                title={<span className="keep-case">Review · vs {game.userColor === 'white' ? game.black : game.white}</span>}
                extras={<span className="muted small review-head-meta">{[game.result, game.timeClass, new Date(game.playedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })].filter(Boolean).join(' · ')}</span>}
              />
            ) : (
              <div className="builder-head review-head">
                <a className="small ghost back-btn top-back" {...wayBack}>
                  ‹
                </a>
                <b className="keep-case review-head-name">vs {game.userColor === 'white' ? game.black : game.white}</b>
                <span className="muted small review-head-meta">
                  {[game.result, game.timeClass, new Date(game.playedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })].filter(Boolean).join(' · ')}
                </span>
              </div>
            )
          }
          top={strip(opposite(orientation))}
          board={board}
          bottom={strip(orientation)}
          // (the computer review's evaluation of a game position until Stockfish has one)
          evalBar={<EvalBar fenKey={key} orientation={orientation} fallback={inLine ? undefined : (review?.evals[cur] ?? undefined)} />}
          // Stockfish at the top, like Chess.com
          engine={<EnginePanel top fenKey={key} path={pathHere} ply={plyHere} onPlay={(san) => play({ san })} onJump={playLine} orientation={orientation} hidden={engineHidden} />}
          // The builder's tabs' look: each with its icon and color.
          tabs={[
            { id: 'moves', label: 'Moves', kind: 'moves', icon: PANE_ICONS.moves, content: movesPanel },
            {
              // The quick review, then your notes (takeaways), then the computer's: one place to review the game.
              id: 'review',
              label: 'Review',
              kind: 'review',
              icon: PANE_ICONS.review,
              mark: game.reviewedAt ? <span className="ps-mark" title="Reviewed">✓</span> : undefined,
              content: (
                <>
                  {pointsLine}
                  {quick}
                  {takeaways}
                  {reviewPanel}
                </>
              ),
            },
            // One tab for what the position calls for: the explorer in the opening, strong games with these pawns
            // (position search) after it, the tablebase at 7 pieces or fewer; the other two a tap away inside it.
            // (Its id stays "explorer", the tab a game used to open on.)
            {
              id: 'explorer',
              label: LOOK_LABEL[look],
              kind: look,
              icon: PANE_ICONS[look],
              // (Similar games are worked out only while they're shown.)
              lazy: look === 'similar',
              content: (
                <>
                  <div className="segmented look-pick" role="group" aria-label="Explorer, similar games or tablebase">
                    {LOOKS.filter((l) => l !== 'tablebase' || pieces <= 8).map((l) => (
                      <button key={l} className={`small ${look === l ? 'active' : ''}`} aria-pressed={look === l} onClick={() => setLookPick({ stage, pick: l })}>
                        {LOOK_LABEL[l]}
                      </button>
                    ))}
                  </div>
                  {look === 'explorer' ? (
                    explorerIn('review')
                  ) : look === 'similar' ? (
                    <div className="videos-pane">
                      <SimilarGames fenKey={key} you={game.userColor} />
                    </div>
                  ) : (
                    tablebase
                  )}
                </>
              ),
            },
          ]}
          popup={whysCard || prepCard || undefined}
          // The three whys over the review and the moves (the ways you go through the game); where
          // you left your prep only over the review.
          popupTabs={whysCard ? ['review', 'moves'] : ['review']}
          // Answering takes room: a smaller board while a moment is open, smaller still while you type
          // (the keyboard takes half the screen). The size you chose comes back after.
          // The game's moves (or, in a line you tried, the game up to it and then the line), like the builder's:
          // a wheel the board follows, upright beside a smaller board, else sideways under it.
          strip={(vertical) => reviewStrip(vertical)}
          // One slim button above the strip (out of the thumb's way): the game's menu, with the position in Lichess /
          // Chessable / as a FEN; in the bottom-bar layouts, ⋯ in the bar with the arrows. (Back to your games is at
          // the top, in the opponent's bar.)
          controls={null}
          bar={
            layout !== 'compact' && (
              <BoardBar
                layout={layout}
                steps={{
                  first: () => goTo(0),
                  back: () => nav.current.back(),
                  forward: () => nav.current.forward(),
                  last: () => goTo(last),
                  canBack: plyHere > 0,
                  canForward: inLine ? at < selLine.sans.length : cur < last,
                }}
                actions={[passAction]}
                menu={gameMenu}
              />
            )
          }
          extras={
            // The game itself: when and where it was played, and its links.
            layout === 'compact' && (
              <>
                <SlimButtons actions={[passAction]} />
                <MoreMenu label="Game" triggerClass="strip-btn">
                  {gameMenu}
                </MoreMenu>
              </>
            )
          }
        />
        {annotationMenu}
      </>
    );
  }

  const panels: StudioPanelDef[] = [
    { type: 'board', title: 'Board', render: () => <div className="board-pane">{boardPane}</div> },
    { type: 'stockfish', title: 'Engine', fitHeight: true, render: () => engine },
    // The game, the computer review and your takeaways, once three panes of their own.
    { type: 'review', title: 'Review', absorbs: ['game', 'takeaways'], render: () => reviewPane },
    { type: 'moves', title: 'Moves', render: () => movesPanel },
    { type: 'explorer', title: 'Explorer', multiple: true, render: (api) => explorerIn(`review:${api.id}`) },
    // Strong games with the pawn structure on the board, from any opening (position search), added from the + menu.
    {
      type: 'similar',
      title: 'Similar games',
      render: () => (
        <div className="videos-pane">
          <SimilarGames fenKey={key} you={game.userColor} />
        </div>
      ),
    },
    // Lichess's tablebase (7 pieces or fewer): a tab beside the moves, in the right column where the builder has its
    // explorer (added once to layouts saved before it).
    { type: 'tablebase', title: 'Tablebase', joins: ['moves', 'review'], render: () => tablebase },
    // Your chapters of this color — those with the game's position first — to open in the builder.
    { type: 'chapters', title: 'Chapters', render: () => chapters },
  ];
  return (
    <div className="builder studio review-studio">
      {fromToday ? (
        <FrameBar
          part="games"
          className="review-frame"
          back={{ href: href(''), label: 'Today', title: 'Back to Today' }}
          title={
            <span className="keep-case">
              Review · {game.white} – {game.black}
            </span>
          }
          detail={fmtDate(game.playedAt)}
          tools={pageMenu}
        />
      ) : (
        <div className="builder-head">
          <a {...wayBack} className="btn small">
            ← {backTo ? 'Your review' : 'Games'}
          </a>
          <h1 className="keep-case">
            {game.white} – {game.black}
          </h1>
          <span className="muted small">{fmtDate(game.playedAt)}</span>
          <span className="spacer" />
          {pageMenu}
        </div>
      )}
      <div className="studio-wrap">
        <Suspense fallback={<div className="muted small">Loading the studio…</div>}>
          <Studio storageKey="review-studio-v2" panels={panels} defaultLayout={defaultReviewLayout} resetSignal={layoutVersion} />
        </Suspense>
      </div>
      {annotationMenu}
    </div>
  );
}

function moveNumber(ply: number): string {
  return `${Math.floor(ply / 2) + 1}${ply % 2 ? '…' : '.'}`;
}

/** While you look for a better move, Stockfish already looks at the position, so your try is judged as you play it. */
function LookAhead({ at }: { at: string }) {
  useEffect(() => lookAhead(at), [at]);
  return null;
}

function PrepActions({
  game,
  r,
  graph,
  since,
  added,
  onUndo,
}: {
  game: StoredGame;
  r: PrepResult;
  graph: RepGraph | undefined;
  since?: AddedSince;
  /** The one of them you added just now, here. */
  added?: { san: string; undo: () => Promise<void> };
  onUndo: () => void;
}) {
  // The move you forgot, opened where it belongs: the chapter whose opening the line goes through, or all your chapters
  // of the color when that's unclear. (On a phone, the studio opens on the explorer.)
  const open = async (sans: string[]) => {
    choosePhoneTab('builder', 'explorer');
    const { id, line } = await gapTarget(game.userColor, sans);
    navigate(`repertoire/${id}`, { line: line.join(' ') });
  };
  const chapter = !!graph;
  const stray = graph && strayInPrep(graph, r);
  const takeOut = async () => {
    const more = countBelow(graph!, stray!.id) - 1;
    if (!confirm(`Take ${stray!.san} out of your file${more ? `, and the ${more === 1 ? 'move' : `${more} moves`} only it leads to` : ''}?`)) return;
    await deleteUnionMove(stray!);
  };
  return (
    <div className="row" style={{ marginTop: 8 }}>
      {stray && (
        <div className="stray-move small">
          <span>
            <b className="keep-case">{stray.san}</b> is in your file now, added after this game, so it counts as your prep.
          </span>
          <button className="small" onClick={() => void takeOut()}>
            Take {stray.san} out
          </button>
        </div>
      )}
      {r.kind === 'you-deviated' && r.repId && r.key && graph && (
        <button
          className="small"
          onClick={async () => {
            // A drill (not a review) so a move you never learned is included too; learned ones count as forgotten.
            await markForgotten(prepThere(graph, r.key!, [r.played]).map((m) => m.id), game.id);
            navigate('train', { rep: r.repId, mode: 'drill', at: r.key, t: String(Date.now()) });
          }}
        >
          Drill this move now
        </button>
      )}
      {since && r.repId && (
        <button className="small" onClick={() => navigate('train', { rep: r.repId, mode: 'drill', at: since.key, t: String(Date.now()) })}>
          Drill {since.moves.join(' / ')}
        </button>
      )}
      {since && added && since.moves.includes(added.san) && (
        <button className="small ghost" title={`Take ${added.san} out of your file again`} onClick={() => void added.undo().then(onUndo)}>
          Undo
        </button>
      )}
      {r.kind === 'you-deviated' && chapter && (
        <button className="small" onClick={() => void open(game.sans.slice(0, r.ply ?? 0))}>
          Open position in repertoire
        </button>
      )}
      {r.kind === 'you-deviated' && (
        <button
          className="small ghost"
          title="You were trying another opening: count it as a different opening, not forgotten prep (no drill, not in the Forgot prep counts)"
          onClick={() => void db.games.update(game.id, { prepOnPurpose: true })}
        >
          I played it on purpose
        </button>
      )}
      {r.onPurpose && (
        <button className="small ghost" title="Count it as forgotten prep after all" onClick={() => void db.games.update(game.id, { prepOnPurpose: false })}>
          No, I forgot it
        </button>
      )}
    </div>
  );
}

/**
 * Like a Lichess study: the board in a full-height middle column, as big as the height allows; the
 * review (the game, the computer review, your takeaways) on the left; Stockfish, the moves and the explorer (the
 * tablebase a tab beside it) on the right, as in the builder. In a narrow window: the board on the left as big as fits beside a 320px column of Stockfish,
 * the moves and the review — or, when there's room under the board, the review along the bottom.
 */
function defaultReviewLayout(api: DockviewApi, narrow: boolean) {
  const add = (type: string, title: string, position?: Parameters<DockviewApi['addPanel']>[0]['position']) =>
    api.addPanel({ id: type, component: 'panel', title, params: { type }, ...(position ? { position } : {}) });
  // A tab added behind another: the tablebase in the explorer's slot (there for a game that gets down to 7 pieces),
  // and in a narrow window the explorer beside the moves.
  const addBehind = (type: string, title: string, referencePanel: string) =>
    api.addPanel({ id: type, component: 'panel', title, params: { type }, position: { referencePanel, direction: 'within' }, inactive: true });
  if (narrow) {
    // The board's pane: two player bars, the buttons, the position tools and the tab bar take ~210px.
    const board = Math.max(280, Math.min(api.height - 210, api.width - 320 - 16));
    const under = api.height - (board + 210) >= 260;
    add('board', 'Board');
    add('stockfish', 'Engine', { referencePanel: 'board', direction: 'right' });
    add('moves', 'Moves', { referencePanel: 'stockfish', direction: 'below' });
    add('review', 'Review', under ? { direction: 'below' } : { referencePanel: 'moves', direction: 'below' });
    addBehind('explorer', 'Explorer', 'moves');
    addBehind('tablebase', 'Tablebase', 'moves');
    api.getPanel('board')?.group.api.setSize({ width: board + 16 });
    if (under) api.getPanel('review')?.group.api.setSize({ height: api.height - (board + 210) });
    api.getPanel('stockfish')?.group.api.setSize({ height: 160 });
    if (!under) api.getPanel('moves')?.group.api.setSize({ height: Math.round((api.height - 160) * 0.42) });
    return;
  }
  add('board', 'Board');
  add('review', 'Review', { referencePanel: 'board', direction: 'left' });
  add('stockfish', 'Engine', { referencePanel: 'board', direction: 'right' });
  add('moves', 'Moves', { referencePanel: 'stockfish', direction: 'below' });
  // The explorer under the moves, as in the builder.
  add('explorer', 'Explorer', { referencePanel: 'moves', direction: 'below' });
  addBehind('tablebase', 'Tablebase', 'explorer');
  // The board's pane: as wide as the board can be tall (tab bar, two player bars and the buttons
  // take ~130px), leaving at least 280px on each side.
  const board = Math.max(320, Math.min(api.height - 130, api.width - 2 * 280 - 16));
  const sides = api.width - (board + 16);
  api.getPanel('board')?.group.api.setSize({ width: board + 16 });
  api.getPanel('review')?.group.api.setSize({ width: Math.round(sides * 0.42) });
  api.getPanel('stockfish')?.group.api.setSize({ height: 160 });
  api.getPanel('moves')?.group.api.setSize({ height: Math.round((api.height - 160) * 0.5) });
}

/** Snap the board's pane to the board (see the builder's Fit button). */
function fitBoard(from: HTMLElement) {
  const fit = from.closest('.studio-body')?.querySelector('.board-fit') as HTMLElement | null;
  const api = (from.closest('.studio-body') as (HTMLElement & { __dvPanelApi?: DockviewPanelApi }) | null)?.__dvPanelApi;
  if (!fit || !api) return;
  const { clientWidth: w, clientHeight: h } = fit;
  // The players' strips above and below the board take some of the height.
  const stack = fit.querySelector('.board-stack')?.getBoundingClientRect().height ?? 0;
  const square = fit.querySelector('.board-wrap')?.getBoundingClientRect().height ?? 0;
  const want = h - (stack && square ? stack - square : 0);
  if (Math.abs(w - want) > 2) api.group.api.setSize({ width: api.group.api.width + (want - w) });
}

/** What a pass in a line tried is, pointed at. */
const PASS_TITLE = 'A pass: this move is skipped, to show what’s threatened';

/** A side line's positions and moves, from where it leaves the game (stops at an illegal move). */
function replayLine(start: Chess, sans: string[]): { positions: Chess[]; ucis: string[] } {
  const positions: Chess[] = [start];
  const ucis: string[] = [];
  for (const san of sans) {
    const p = playTried(positions[positions.length - 1], san);
    if (!p) break;
    positions.push(p.pos);
    ucis.push(p.uci);
  }
  return { positions, ucis };
}
