import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useBoardScale } from './BoardGrip';
import { Board, type Arrow, type SquareLabel } from './Board';
import { EnginePanel } from './EnginePanel';
import { MaterialBalance } from './MaterialBalance';
import { MoveTreeView } from './MoveTreeView';
import { MoveStrip, useStripBeside } from './MoveStrip';
import { closedBy, SIDE_BUTTONS_COL, SIDE_WHEEL, SideEvalBar } from './PhoneStudio';
import { BoardBar, SlimButtons, useBoardLayout, type BoardAction } from './BoardButtons';
import { BoardControls, StepButtons } from './BoardControls';
import { ACTION_ICONS, BAR_ICONS } from './icons';
import { compactLine, illegalForTheKing, isPromotion, legalDests, moveNumberPrefix, opposite, playUci, type Color } from '../lib/chess';
import { updateSettings, useSettings } from '../db/settings';
import { answerEnd, gradeLines, lastWritten, type LinesGrade, MoveTree, openChoice, type Picks, restoreTree, rewriteLast, sameAnswer, snapshotTree, toAnswer, type TreeSnapshot } from '../lib/moveTree';
import { judgeMove, type LichessPuzzle } from '../lib/puzzle';
import { sideArrow, trailStep } from '../lib/lineTrail';
import { formatEvalShort, type Score } from '../lib/review';
import { tokenizeMoveText } from '../lib/pgn';
import { clock as fmtClock } from '../lib/quickReview';
import { firstMoveVerdict, MISS_REASONS, type MissReason } from '../lib/tacticCards';
import { shownPunishment } from '../lib/lineGain';
import type { Chess } from 'chessops/chess';
import { parseSquare } from 'chessops/util';
import { PHONE_QUERY, useMediaQuery } from '../hooks';
import { onControl, typingIn } from '../lib/typing';
import { FeedbackSheet, useExerciseBoard } from './ExerciseFrame';
import { playSound } from '../services/boardSound';
import { AHEAD_PV, lookAhead, onlyMoveIn, PUNISH_MIN_PLIES, type MoveJudged } from '../services/tactics';

const LICHESS = 'https://lichess.org';

type Feedback = { kind: 'good' | 'bad' | 'info' | 'hint'; text: ReactNode } | null;

/**
 * What you'd done on a puzzle, to pick it up again where you left it (services/exercises keeps it with
 * the block): your lines and anything else added to the game's moves, where you were, and how far it got.
 */
export interface SolverSnapshot {
  tree: TreeSnapshot;
  cursor: string;
  phase: 'solve' | 'done';
  /** Done: solved or not (a blunder's card: its first part). */
  won?: boolean;
  soft?: boolean;
  /** Move by move: a wrong move was played (it counts as missed). */
  failed?: boolean;
  wrong?: string;
  relearned?: boolean;
  reason?: MissReason;
}

/**
 * The long "how to write your line" is for the first puzzle of a sitting; after that, a line with ⓘ. A sitting
 * is kept on the device (a phone reloads a page it put away, which mustn't bring the how-to back mid-run), and
 * once you've checked WRITE_HOW_TO_UNTIL written lines it's never long again.
 */
export const WRITE_HOW_TO_UNTIL = 20;
const TOLD_KEY = 'tabiya:toldHowToWrite';
const SITTING_MS = 6 * 3600_000;
let toldHowToWrite = false;
function toldThisSitting(): boolean {
  if (toldHowToWrite) return true;
  try {
    return Date.now() - Number(localStorage.getItem(TOLD_KEY) || 0) < SITTING_MS;
  } catch {
    return false;
  }
}
function markTold() {
  toldHowToWrite = true;
  try {
    localStorage.setItem(TOLD_KEY, String(Date.now()));
  } catch {
    /* private mode: this page's memory only */
  }
}

/**
 * The how-to once you've had it: one line, the rest behind ⓘ (`lead`: what the line starts with, else whose move it is;
 * `below`: the rest is on the screen already, under the buttons).
 */
function HowToLine({ side, lead, below }: { side: string; lead?: ReactNode; below?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {lead ?? <b>{side} to play</b>} · write your whole line, then check it{' '}
      {!below && (
        <button className="how-to-i" onClick={() => setOpen((o) => !o)} aria-expanded={open} title="How writing your line works">
          ⓘ
        </button>
      )}
      {open && (
        <div className="small how-to-more">
          Tap or drag each move as things stand in your line: the board stays on the puzzle. Write your moves and their best replies until the
          outcome is clear; other replies are optional. Not sure between two moves? Write both: Check asks which one is your answer. A slip: tap that piece again, then where
          it goes instead. Nothing is checked until you say so.
        </div>
      )}
    </>
  );
}

/** The puzzle's game as a tree, up to the opponent's move that sets it up; or just the position it starts from (`from`). */
function buildTree(p: LichessPuzzle, from?: Chess) {
  if (from) {
    const tree = new MoveTree(from, from.turn === 'white' ? 0 : 1);
    return { tree, startId: tree.root, beforeId: tree.root, you: from.turn };
  }
  const tree = new MoveTree();
  let id = tree.root;
  for (const san of tokenizeMoveText(p.game.pgn).slice(0, p.puzzle.initialPly + 1)) {
    const next = tree.addSan(id, san, 'game');
    if (!next) break;
    id = next;
  }
  return { tree, startId: id, beforeId: tree.get(id).parent ?? tree.root, you: tree.get(id).pos.turn };
}

/**
 * Picked up again: as far as the solution's moves on the board go and, solving move by move, their
 * reply if you'd left before it came.
 */
function restoredTip(tree: MoveTree, startId: string, solution: readonly string[] | undefined, you: Color): string {
  let id = startId;
  for (let next = tree.children(id).find((k) => k.tags.includes('solution')); next; next = tree.children(id).find((k) => k.tags.includes('solution'))) id = next.id;
  const at = tree.get(id);
  if (solution && at.pos.turn !== you) {
    const step = at.ply - tree.get(startId).ply;
    const reply = step < solution.length ? tree.add(id, solution[step], 'solution') : undefined;
    if (reply) id = reply;
  }
  return id;
}

/** "21.Qxd3, 21.gxf4 and 21.cxd3" */
const listed = (names: readonly string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : (names[0] ?? ''));

/**
 * One puzzle, worked through like a study. "Write" mode: before anything is checked you write your
 * line to the end — your moves and their best replies (Studer: "any solution not written down until
 * the end is not correct"); other replies are optional branches. Then it's checked against the
 * solution, and a reply of theirs you didn't write is played for you to answer on the spot. "Play"
 * mode: the moves are judged as you play them, as on Lichess. Either way it ends on an analysis board: the game from move 1 with the players,
 * your lines and the solution in one tree, Stockfish, and any move you want to try.
 */
export function PuzzleSolver({
  puzzle,
  mode,
  report,
  result,
  error,
  onResult,
  onNext,
  hideRating = false,
  review = false,
  onReason,
  nextLabel = 'Next puzzle →',
  timer,
  variations,
  judgeAlt,
  played,
  punish,
  prompt,
  gameNote,
  reviewNotes,
  orientation,
  theirs = false,
  saved,
  onKeep,
  kicker,
  from,
  answer,
  about,
  extra,
  whyThis,
}: {
  puzzle: LichessPuzzle;
  mode: 'write' | 'play';
  /** Counted toward your Lichess puzzle rating. */
  report: boolean;
  result?: { ratingDiff?: number; rated: boolean };
  error?: string;
  /** The result: solved or not — `soft` when solved by finding a reply you hadn't written, on the spot. */
  onResult: (win: boolean, soft?: boolean) => void;
  onNext: () => void;
  /** During a block: your rating change waits for the end of it (play for learning, not rating). */
  hideRating?: boolean;
  /** A puzzle you missed before, solved again (a card): not sent to Lichess. */
  review?: boolean;
  /** Why this one was picked, said once it's done (before, it would give the idea away). */
  whyThis?: string;
  /** Missed: why (the tap afterwards). */
  onReason?: (r: MissReason) => void;
  nextLabel?: string;
  /** The time on this puzzle (while the app is on screen) and your budget per puzzle. */
  timer?: { elapsed: () => number; budgetMs: number };
  /**
   * The solution's other lines (a position from your game): replies of theirs you must have seen besides the
   * solution's own, each whole from your first move (none: Stockfish looked and there are no others). Checked like
   * it, and shown with it once it's over.
   */
  variations?: readonly (readonly string[])[];
  /**
   * A position from your game: whether a move of yours that isn't the engine's holds up too (your games
   * aren't curated puzzles — another good move counts), with the evaluations and its line: the first move,
   * or one further on (`expected`: the solution's move there). Throws when Stockfish didn't answer: then
   * nothing is scored for a first move, and you try again.
   */
  judgeAlt?: (fromKey: string, uci: string, expected?: string) => Promise<MoveJudged>;
  /** Your move in the game there (standard UCI): playing it again is a miss, without asking. */
  played?: string;
  /** Their best line after a first move that doesn't hold, from their reply on: named after a miss, and in the move list to step through. */
  punish?: (fromKey: string, uci: string) => Promise<string[]>;
  /** What the first line says, instead of whose turn it is ("Your move, as in your game vs …"). */
  prompt?: ReactNode;
  /** Shown once it's over: what you played in the game. */
  gameNote?: ReactNode;
  /** What you wrote about the move when you reviewed the game: shown once it's all over (it could give the answer away). */
  reviewNotes?: ReactNode;
  /** The board's side and the "you" badge, when you solve the other side's move. */
  orientation?: Color;
  /** Their tactic after your move in the game, found from their side: said that way (their move "works", it doesn't "hold"). */
  theirs?: boolean;
  /** Where you were on this puzzle (it opens there), and a way to keep that as you go. */
  saved?: SolverSnapshot;
  onKeep?: (s: SolverSnapshot) => void;
  /** Over what to do: where the puzzle is from (one you missed, your game), or a run's level. */
  kicker?: ReactNode;
  /** The position it starts from, when it's a position and not a game's (one from a video). The same object while it's open. */
  from?: Chess;
  /** The solution, when it's worked out while you solve (with `from`): null until it's there. Your line waits for it. */
  answer?: readonly string[] | null;
  /** The small print under it, for a position that isn't a puzzle or a game's: where it's from and how it's judged. */
  about?: ReactNode;
  /**
   * Lichess's puzzle, gone on with: lines Lichess's solution leaves out (lib/puzzleExtend), each whole from your first
   * move. Asked on the board once the puzzle is solved, and never part of its result; in the move list in a paler green.
   * Null while they're worked out (not in by the verdict: they're only shown, when they come).
   */
  extra?: readonly (readonly string[])[] | null;
}) {
  // (What it was opened with: later snapshots are only for keeping.)
  const [restored] = useState(() => saved);
  const built = useMemo(() => {
    const b = buildTree(puzzle, from);
    if (restored) restoreTree(b.tree, restored.tree);
    return b;
  }, [puzzle, restored, from]);
  const { tree, startId, you } = built;
  const solution = answer ?? puzzle.puzzle.solution;
  /** Still being worked out: what you asked for meanwhile (your line checked, the solution) comes when it's there. */
  const pending = answer === null;
  const [waiting, setWaiting] = useState<{ picks?: Picks }>();
  /** Every line your answer is checked against: the solution, and a game's position's other replies you must have seen. */
  const lines: readonly (readonly string[])[] = variations?.length ? [solution, ...variations] : [solution];
  const [version, setVersion] = useState(0);
  const bump = () => setVersion((v) => v + 1);
  const [cursor, setCursor] = useState(() => {
    if (!restored) return built.beforeId;
    if (mode === 'play' && restored.phase === 'solve') return restoredTip(tree, startId, solution, you);
    return restored.cursor !== built.beforeId && tree.has(restored.cursor) ? restored.cursor : startId;
  });
  /**
   * Go to a move (the list, ◀ ▶). While you write, that's only where your next move goes: the board
   * stays on the puzzle (your line up to there is drawn as arrows); afterwards the board shows it.
   */
  const go = (id: string) => setCursor(id);
  // Writing (or playing), then — when your lines missed one of their replies — Lichess's line played
  // through to it, for you to answer on the spot; then the study.
  const [phase, setPhase] = useState<'solve' | 'replay' | 'done'>(restored?.phase ?? 'solve');
  /** The replay has reached the reply you didn't write: your move. */
  const [replayReady, setReplayReady] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [flash, setFlash] = useState<'good' | 'bad' | null>(null);
  const [wrong, setWrong] = useState<string | undefined>(restored?.wrong);
  // Play mode: where the solution has got to, and whether a wrong move was played.
  const [tip, setTip] = useState(() => (restored ? restoredTip(tree, startId, mode === 'play' && restored.phase === 'solve' ? solution : undefined, you) : startId));
  const failed = useRef(!!restored?.failed);
  // Writing: the board stays on the puzzle's position. A square you picked, a promotion to choose,
  // a word about a move that isn't legal, and what you're typing.
  const settings = useSettings();
  const phone = useMediaQuery(PHONE_QUERY);
  const layout = useBoardLayout();
  // Phones: the board's size, chosen with the grip under it; made small enough, the move strip stands
  // upright beside it on your thumb's side (and with room, the buttons in a column on the other side), as
  // in the builder and training. (Soft stops where each just fits.)
  const phoneBox = useRef<HTMLDivElement>(null);
  const boardSize = useBoardScale(
    'puzzles',
    () => {
      const w = phoneBox.current?.clientWidth;
      return w ? [w - 8 - SIDE_WHEEL, w - 8 - SIDE_WHEEL - 8 - SIDE_BUTTONS_COL] : [];
    },
    () => phoneBox.current?.clientWidth,
  );

  const [picked, setPicked] = useState<string>();
  const [promoAsk, setPromoAsk] = useState<{ from: string; to: string }>();
  const [notice, setNotice] = useState<string>();
  const [info, setInfo] = useState<string>();
  useEffect(() => {
    setPicked(undefined);
    setPromoAsk(undefined);
    setInfo(undefined);
  }, [cursor]);
  // After a miss: why (one tap), then you replay the solution yourself — your moves, their replies
  // played for you — before the next puzzle. Doing it beats watching it.
  const [won, setWon] = useState<boolean | undefined>(restored?.won);
  const [relearn, setRelearn] = useState<'todo' | 'active' | 'done'>(restored?.relearned ? 'done' : 'todo');
  const [hint, setHint] = useState<string>();
  const [reason, setReason] = useState<MissReason | undefined>(restored?.reason);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const later = (f: () => void, ms: number) => timers.current.push(setTimeout(f, ms));
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  // The whole how-to the first time; after that, a line (ⓘ for the rest). How many lines you've checked is read
  // when the instructions come up (settings are still loading on the first render).
  // (Whether you've had it this sitting is read once, at the first render, before anything marks it.)
  const [told] = useState(toldThisSitting);
  const linesDone = useRef(0);
  linesDone.current = settings.writeLinesDone ?? 0;
  const side = you === 'white' ? 'White' : 'Black';
  /**
   * Once it's over, playing on: where the side that solved has only one good move (Stockfish's best, every
   * other move far worse), the board stops there and asks for it before Stockfish's lines show — the move a
   * tactic hangs on (19.gxf5 Nxf5 20.Qxb4!) is worth finding, not reading. Per position, so it asks once.
   */
  const [only, setOnly] = useState<
    | { id: string; key: string; status: 'checking' }
    | { id: string; key: string; status: 'ask' | 'found' | 'shown'; uci: string; san: string; best: Score; second: Score; tried?: string }
    | null
  >(null);
  const onlyAsked = useRef(new Map<string, Awaited<ReturnType<typeof onlyMoveIn>> | null>());
  const askOnlyMove = (id: string) => {
    const n = tree.get(id);
    if (n.pos.turn !== you || n.pos.isEnd() || n.tags.includes('solution')) return;
    const seen = onlyAsked.current.get(n.key);
    if (seen === null) return; // looked: none here
    const ask = (r: NonNullable<Awaited<ReturnType<typeof onlyMoveIn>>>) => {
      const san = playUci(n.pos, r.uci)?.san;
      setOnly(san ? { id, key: n.key, status: 'ask', uci: r.uci, san, best: r.best, second: r.second } : null);
    };
    if (seen) return ask(seen);
    setOnly({ id, key: n.key, status: 'checking' });
    void onlyMoveIn(n.pos)
      .catch(() => undefined)
      .then((r) => {
        onlyAsked.current.set(n.key, r ?? null);
        setOnly((o) => {
          if (o?.id !== id) return o;
          const san = r && playUci(n.pos, r.uci)?.san;
          return r && san ? { id, key: n.key, status: 'ask', uci: r.uci, san, best: r.best, second: r.second } : null;
        });
      });
  };

  // The opponent's move that sets it up, then your turn. (Picked up again: straight where you were.)
  useEffect(() => {
    if (mode === 'write') markTold();
    if (restored && restored.phase === 'done') return setFeedback(doneFeedback());
    const t = setTimeout(
      () => {
        const howTo = !told && linesDone.current < WRITE_HOW_TO_UNTIL;
        if (!restored) setCursor((c) => (c === built.beforeId ? startId : c));
        // (A position from your game says only that: your move, as it was. Never what kind of mistake it was.)
        const lead = prompt ? <>{prompt}.</> : <>Your turn ({side}).</>;
        setFeedback({
          kind: failed.current ? 'bad' : 'info',
          text:
            mode === 'write' && (!howTo || !phone) ? (
              <HowToLine side={side} lead={prompt} below={howTo} />
            ) : mode === 'write' ? (
              <>
                {lead} <b>Write your line to the end</b> — tap or drag each move as things stand in your line (the board stays put).
              </>
            ) : failed.current ? (
              'That’s not it — the puzzle counts as missed. Try again, or show the solution.'
            ) : prompt ? (
              lead
            ) : (
              <>Your turn — find the best move for {side}.</>
            ),
        });
      },
      restored ? 0 : 450,
    );
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startId, mode, you, phone]);
  const solutionDone = <>✓ That's the solution.{about ? null : ' It comes back tomorrow, to solve again from scratch.'}</>;
  /** What to say on a puzzle picked up again after it was done. */
  function doneFeedback(): Feedback {
    if (restored?.relearned) return { kind: 'good', text: solutionDone };
    if (restored?.won) return { kind: 'good', text: restored.soft ? '✓ Solved (a soft pass).' : '✓ Solved.' };
    return { kind: 'hint', text: phone ? 'Missed. The solution is in green.' : 'Missed. The solution is in green — step through it, try other moves, ask Stockfish.' };
  }

  const node = tree.get(cursor);
  const flashFor = (f: 'good' | 'bad') => {
    setFlash(f);
    later(() => setFlash(null), 550);
  };
  /** The solution (all its lines), added to the tree (from the puzzle's start). */
  const addSolution = () => {
    for (const line of lines) {
      let id: string | undefined = startId;
      for (const uci of line) id = id && tree.add(id, uci, 'solution');
    }
    bump();
  };
  /** Solved as a soft pass (kept with the snapshot). */
  const softPass = useRef(!!restored?.soft);
  /**
   * One result per puzzle: over once it's scored (or shown), and gone once you leave it. A verdict Stockfish gives after
   * that is let go: it scored the puzzle a second time (Show solution while it checked, or left and checked again).
   */
  const over = useRef(restored?.phase === 'done');
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const tooLate = () => over.current || !here.current;
  /**
   * The lines Lichess leaves out, once it's solved: `line[i]` is the move of yours asked for at the position `at` (`ready`:
   * the board has got there), and `tried` the last one that wasn't it. Next is there all along: none of it is scored.
   */
  const [more, setMore] = useState<{ line: readonly string[]; i: number; at: string; ready: boolean; tried?: string }>();
  /** They've been asked, or shown. */
  const extraDone = useRef(false);
  /** Which of your moves was your answer, where you wrote several (as you said when it was checked). */
  const pickedLines = useRef<Picks>(new Map());
  const showExtra = () => {
    extraDone.current = true;
    for (const line of extra ?? []) {
      let id: string | undefined = startId;
      for (const uci of line) id = id && tree.add(id, uci, 'extra');
    }
    bump();
  };
  /** The next of `lines` you don't have yet, asked on the board; false: you have them all. */
  const askMore = (lines: readonly (readonly string[])[], wait: number): boolean => {
    for (const line of lines) {
      const i = toAnswer(tree, startId, line, pickedLines.current);
      if (i === undefined) continue;
      const at = [startId, ...line.slice(0, i)].join(' ');
      const q = { line, i, at, ready: false };
      setMore(q);
      // (Their reply is seen being played, from the position before it.)
      later(() => {
        let id: string | undefined = startId;
        for (const uci of line.slice(0, i)) id = id && tree.add(id, uci, 'extra');
        bump();
        go(tree.get(at).parent!);
      }, wait);
      later(() => {
        go(at);
        setMore({ ...q, ready: true });
        setFeedback(moreQuestion(q));
      }, wait + 600);
      return true;
    }
    setMore(undefined);
    showExtra();
    return false;
  };
  const moreQuestion = ({ line, i, at, tried }: { line: readonly string[]; i: number; at: string; tried?: string }): Feedback => {
    const reply = tree.get(at);
    const name = <b>{numbered(reply.ply - 1, reply.san)}</b>;
    // (Lichess's own line, gone on with; or another reply of theirs in it.)
    const goesOn = tree.children(tree.get(reply.parent!).id).every((k) => !k.tags.includes('solution')) && tree.get(reply.parent!).tags.includes('solution');
    const other = tree.children(at).find((k) => k.tags.includes('mine') && k.uci !== line[i]);
    return {
      kind: tried ? 'hint' : 'good',
      text: (
        <>
          {tried ? (
            <>✗ Not {tried}. After {name}, what else? </>
          ) : goesOn ? (
            <>✓ Solved. Lichess stops here, but after {name} there's one more move to find. </>
          ) : other ? (
            <>✓ Solved. One more they could try: {name}. You wrote {other.san} there, but there's better. </>
          ) : (
            <>✓ Solved. One more they could try: {name}. What do you play? </>
          )}
          <button className="linklike" onClick={showMore}>
            Show it
          </button>
        </>
      ),
    };
  };
  const showMore = () => {
    // (Asked where it's pressed, the question on the board then.)
    const q = moreRef.current;
    if (!q) return;
    showExtra();
    setMore(undefined);
    const id = tree.add(q.at, q.line[q.i], 'extra');
    if (!id) return;
    go(id);
    setFeedback({ kind: 'hint', text: <>It's <b>{numbered(tree.get(id).ply - 1, tree.get(id).san)}</b>. The puzzle still counts as solved.</> });
  };
  const moreRef = useRef(more);
  moreRef.current = more;
  const moreMove = (uci: string) => {
    if (!more) return;
    const verdict = judgeMove(node.pos, more.line, more.i, uci);
    if (verdict === 'wrong') {
      const q = { ...more, tried: playUci(node.pos, uci)?.san };
      setMore(q);
      setFeedback(moreQuestion(q));
      return flashFor('bad');
    }
    tree.add(cursor, uci, 'extra');
    const id = tree.add(cursor, uci, 'mine')!;
    go(id);
    bump();
    flashFor('good');
    // (Another mate than the line's: that line is done.)
    const left = (extra ?? []).filter((l) => verdict !== 'solved' || l !== more.line);
    const found = <b>{numbered(tree.get(id).ply - 1, tree.get(id).san)}</b>;
    const on = askMore(left, 900);
    setFeedback({ kind: 'good', text: on ? <>✓ Right: {found}.</> : <>✓ Right: {found}. That's everything here.</> });
  };
  // (Worked out only after the verdict, or a puzzle opened again once it was over: they're just in the move list.)
  useEffect(() => {
    if (over.current && extra?.length && !extraDone.current) showExtra();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extra]);
  const finish = (win: boolean, soft = false) => {
    if (over.current) return;
    over.current = true;
    setChecking(false);
    setPhase('done');
    setWon(win);
    softPass.current = soft;
    if (!win) addSolution();
    if (extra?.length) {
      extraDone.current = true;
      if (!win) showExtra();
      else if (!askMore(extra, 1100)) later(() => setFeedback({ kind: 'good', text: <>✓ Right, and you had what Lichess leaves out too (in light green).</> }), 0);
    }
    onResult(win, soft);
  };
  // For the first move of a position from your game, where another good move counts too, Stockfish already looks
  // at the position while you think, so your try is judged as you play it.
  const lookAtKey = judgeAlt && phase === 'solve' && cursor === startId ? tree.get(startId).key : undefined;
  useEffect(() => {
    if (lookAtKey) lookAhead(lookAtKey);
  }, [lookAtKey]);

  /* ---- writing ---- */
  const writtenMain = tree.mainline(startId).filter((n) => n.tags.includes('mine'));
  const [checking, setChecking] = useState(false);
  // "Show solution" asks first: it ends the puzzle as a miss, and it sits next to the arrows.
  const [confirmGiveUp, setConfirmGiveUp] = useState(false);
  useEffect(() => setConfirmGiveUp(false), [cursor]);
  // Checked with more than one move of yours somewhere: which one is your answer? (Going anywhere else is going on writing.)
  const [choosing, setChoosing] = useState<{ at: string; picks: Picks }>();
  useEffect(() => setChoosing((c) => (c && c.at !== cursor ? undefined : c)), [cursor]);
  /** Stockfish didn't answer about a move of yours (offline, or it didn't load): nothing is scored, and you try again. */
  const notJudged = (san: string) =>
    setFeedback({
      kind: 'hint',
      text: (
        <>
          Stockfish couldn't judge {san} just now, so nothing is scored yet. {mode === 'write' && phase === 'solve' ? 'Check your line again, or change it.' : 'Play it again, or another move.'}
        </>
      ),
    });
  /**
   * Your game's position: a first move that isn't the engine's. The one you played in the game is a miss, no need to
   * ask; another is checked with Stockfish. good or bad, the puzzle is over (a miss says what they'd answer);
   * unknown (Stockfish didn't answer) scores nothing, and you try again.
   */
  const judgeFirst = async (uci: string, san: string): Promise<'good' | 'bad' | 'unknown'> => {
    if (!judgeAlt) return 'bad';
    const start = tree.get(startId);
    if (firstMoveVerdict(uci, { engine: solution[0], played }) === 'played') {
      void missFirst(uci, undefined, true);
      return 'bad';
    }
    setChecking(true);
    setFeedback({ kind: 'info', text: <>Checking {san} with Stockfish…</> });
    const verdict = await judgeAlt(start.key, uci).catch(() => undefined);
    if (tooLate()) return 'unknown';
    setChecking(false);
    if (!verdict) {
      notJudged(san);
      return 'unknown';
    }
    if (!verdict.ok) {
      void missFirst(uci, verdict);
      return 'bad';
    }
    const best = playUci(start.pos, solution[0]);
    addSolution();
    // (Compared with another move than the card's, the search rating that one higher now: both are named.)
    const other = !!verdict.refMove && verdict.refMove !== solution[0];
    setFeedback({
      kind: 'good',
      text: (
        <>
          ✓ {san} {theirs ? 'works' : 'holds'}
          {verdict.refMove === uci && verdict.mine ? ` (${formatEvalShort(verdict.mine)}, Stockfish's best here)` : numbers(san, verdict)}.{' '}
          {other ? "The review's pick was" : "Stockfish's pick was"} <b>{best?.san}</b>.
        </>
      ),
    });
    flashFor('good');
    return 'good';
  };
  /** The move a verdict compared yours with ("Nf3"), or best play. */
  const refName = (v: MoveJudged | undefined) => (v?.refMove && playUci(tree.get(startId).pos, v.refMove)?.san) || 'best play';
  /** The evaluations a verdict went by (White's view): " (Rd1 −0.2, Nf3 −0.1)". */
  const numbers = (san: string, v: MoveJudged | undefined) => (v?.mine && v.ref ? ` (${san} ${formatEvalShort(v.mine)}, ${refName(v)} ${formatEvalShort(v.ref)})` : '');
  /**
   * A first move that doesn't hold, on a position from your game: a miss. The board stays on your move, and the words
   * say what they'd have done: their line (as far as it wins something, a few moves at most), in the move list to
   * step through, with the solution in green beside it. Nothing plays by itself: a line flying past taught nothing.
   */
  const missFirst = async (uci: string, verdict: MoveJudged | undefined, asPlayed = false) => {
    const start = tree.get(startId);
    const mine = playUci(start.pos, uci);
    const mineId = tree.add(startId, uci, 'mine');
    if (!mine || !mineId) return;
    const best = playUci(start.pos, solution[0])?.san;
    const yours = `${moveNumberPrefix(start.ply, true)}${mine.san}`;
    const miss = theirs ? "isn't the punishment" : "doesn't hold";
    // (Judged from the search ahead without a look at your move itself: every one of its best few moves was clearly better.)
    const why = asPlayed ? (
      <>✗ {yours} is what you played in the game.</>
    ) : verdict?.ref && !verdict.mine ? (
      <>
        ✗ {yours} {miss}: Stockfish has {['no', 'one', 'two', 'three', 'four', 'five'][AHEAD_PV] ?? AHEAD_PV} clearly better moves ({refName(verdict)} {formatEvalShort(verdict.ref)}).
      </>
    ) : (
      <>
        ✗ {yours} {miss}{verdict?.why ? `: ${verdict.why}` : numbers(mine.san, verdict)}.
      </>
    );
    setWrong(mineId);
    flashFor('bad');
    finish(false);
    setCursor(mineId);
    setTip(mineId);
    bump();
    /** What's said, with their line once it's known (`sans`: undefined while it's looked up). */
    const say = (sans: readonly string[] | undefined): Feedback => ({
      kind: 'bad',
      text: (
        <>
          {why}{' '}
          {!sans || sans.length ? (
            <>
              They'd answer{sans ? <> <b>{compactLine([...sans], start.ply + 1)}</b>.</> : '…'}{' '}
            </>
          ) : null}
          {best ? (
            <>
              The better move was <b>{moveNumberPrefix(start.ply, true)}{best}</b> (in green).
            </>
          ) : null}
        </>
      ),
    });
    const waiting = say(punish ? undefined : []);
    setFeedback(waiting);
    const known = verdict?.line && verdict.line[0] === mine.uci && verdict.line.length > PUNISH_MIN_PLIES ? verdict.line.slice(1) : undefined;
    const line = known ?? (punish ? await punish(start.key, mine.uci).catch(() => []) : []);
    const sans: string[] = [];
    let id = mineId;
    for (const u of shownPunishment(mine.pos, line)) {
      const next = tree.add(id, u, 'explore');
      if (!next) break;
      sans.push(tree.get(next).san);
      id = next;
    }
    bump();
    // (Solving it again by now: what that says stays.)
    setFeedback((f) => (f === waiting ? say(sans) : f));
  };
  /** Check your lines: first which move is your answer, wherever you wrote several, then only those are graded. */
  const check = () => settle(new Map());
  const settle = (picks: Picks) => {
    const at = openChoice(tree, startId, picks);
    setChoosing(at ? { at, picks } : undefined);
    if (at) return go(at);
    if (picks.size) go(answerEnd(tree, startId, picks));
    void grade(picks);
  };
  /**
   * A move further on in your line that isn't the solution's, on a position from your game: does it hold as well?
   * Undefined: Stockfish didn't answer (said so: nothing is scored), or the puzzle was over by the time it did.
   */
  const judgeLater = async (at: string, uci: string, expected: string): Promise<MoveJudged | undefined> => {
    const n = tree.get(at);
    const san = playUci(n.pos, uci)?.san;
    if (!judgeAlt || !san) return { ok: false };
    setChecking(true);
    setFeedback({ kind: 'info', text: <>Checking {numbered(n.ply, san)} with Stockfish…</> });
    const verdict = await judgeAlt(n.key, uci, expected).catch(() => undefined);
    if (tooLate()) return undefined;
    setChecking(false);
    if (!verdict) notJudged(numbered(n.ply, san));
    return verdict;
  };
  const grade = async (picks: Picks) => {
    if (pending) return wait({ picks });
    pickedLines.current = picks;
    // (Counted toward keeping the how-to short for good.)
    const done = settings.writeLinesDone ?? 0;
    if (done < WRITE_HOW_TO_UNTIL) void updateSettings({ writeLinesDone: done + 1 });
    // A position from your game: a move that holds is never wrong, wherever it is in your line.
    const holds = new Set<string>();
    const regrade = () => gradeLines(tree, startId, lines, picks, { holds, more: !!judgeAlt });
    let g = regrade();
    if (g.wrong?.nodeId === startId && judgeAlt) {
      const first = tree.children(startId).find((k) => k.tags.includes('mine') && (!picks.has(startId) || k.id === picks.get(startId)));
      if (first) {
        const v = await judgeFirst(first.uci, first.san);
        if (v === 'good') finish(true);
        return;
      }
    }
    let judged: MoveJudged | undefined;
    while (g.wrong?.mine && judgeAlt) {
      const mine = g.wrong.mine;
      judged = await judgeLater(g.wrong.nodeId, tree.get(mine).uci, g.wrong.expected);
      if (!judged) return;
      if (!judged.ok) break;
      holds.add(mine);
      g = regrade();
    }
    heldToo.current = [...holds].filter((id) => tree.has(id));
    if (g.win) {
      addSolution();
      setFeedback({ kind: 'good', text: theirs ? <>✓ Right — that's what they had.</> : judgeAlt ? rightText([]) : <>✓ Right — your lines have the solution, their best defense included.</> });
      flashFor('good');
      return finish(true);
    }
    // Replies of theirs you didn't write: their line played through to each, for you to answer here.
    if (!g.wrong) {
      toAsk.current = g.missing.slice(1);
      askedHere.current = [];
      return replayTo(g.missing[0]);
    }
    // (Written, but not the one you said: worth knowing.)
    const { nodeId, expected } = g.wrong;
    const passedOver = picks.has(nodeId) && tree.children(nodeId).some((k) => k.tags.includes('mine') && k.uci === expected);
    addSolution();
    const at = tree.get(nodeId);
    const exp = playUci(at.pos, expected);
    const where = at.id === startId ? 'At the start' : `After ${numbered(at.ply - 1, at.san)}`;
    const wrongChild = tree.children(at.id).find((k) => (picks.has(at.id) ? k.id === picks.get(at.id) : k.tags.includes('mine') && !k.tags.includes('solution')));
    setWrong(wrongChild?.id);
    setFeedback({
      kind: 'bad',
      text: (
        <>
          ✗ {where} the solution is <b>{exp?.san}</b>
          {exp && wrongChild && judged?.mine && judged.ref ? ` (${wrongChild.san} ${formatEvalShort(judged.mine)}, ${exp.san} ${formatEvalShort(judged.ref)})` : judged?.why && wrongChild ? ` (after ${wrongChild.san}, ${judged.why})` : ''}.
          {passedOver && wrongChild ? <> You'd written it too, but your answer was {wrongChild.san}.</> : null}
        </>
      ),
    });
    setCursor(at.id);
    flashFor('bad');
    finish(false);
  };
  /** "20...Bxd3": a move by its number, from the plies before it. */
  const numbered = (plyBefore: number, san: string) => `${moveNumberPrefix(plyBefore, true)}${san}`;
  /** Moves of yours that hold though the solution has another (node ids). */
  const heldToo = useRef<string[]>([]);
  /**
   * What a right answer on a position from your game had checked: the move, and each reply the solution has an answer
   * to; `here`: those you hadn't written and answered on the board.
   */
  const rightText = (here: readonly string[]) => {
    const start = tree.get(startId);
    const best = playUci(start.pos, solution[0]);
    const name = (id: string) => numbered(tree.get(id).ply - 1, tree.get(id).san);
    // (A line is checked as far as your answers are its own: after another move that holds, or mates, there's nothing more to it.)
    const elsewhere = (id: string, uci: string) => tree.children(id).some((k) => k.uci !== uci && (heldToo.current.includes(k.id) || (k.tags.includes('mine') && k.pos.isCheckmate())));
    const replies: string[] = [];
    for (const line of lines) {
      let id = startId;
      for (const [i, uci] of line.entries()) {
        if (i % 2 === 0 && elsewhere(id, uci)) break;
        id = `${id} ${uci}`;
        if (!tree.has(id)) break;
        if (i % 2 && !replies.includes(name(id))) replies.push(name(id));
      }
    }
    const written = replies.filter((r) => !here.includes(r));
    const held = heldToo.current.map(name);
    const also = held.length ? <> {listed(held)} {held.length > 1 ? "aren't Stockfish's moves, but they hold" : "isn't Stockfish's move, but it holds"} too.</> : null;
    if (here.length)
      return (
        <>
          ✓ Solved. You hadn't answered <b>{listed(here)}</b>, but you found {here.length > 1 ? 'the answers' : 'the answer'} here, so it counts (a soft pass).
          {written.length ? ` Your ${written.length > 1 ? 'answers' : 'answer'} to ${listed(written)} ${written.length > 1 ? 'were' : 'was'} right.` : ''}
          {also}
        </>
      );
    return replies.length ? (
      <>
        ✓ Right: <b>{best && numbered(start.ply, best.san)}</b>, and your {replies.length > 1 ? 'answers' : 'answer'} to <b>{listed(replies)}</b>.{also}
      </>
    ) : (
      <>
        ✓ Right: <b>{best && numbered(start.ply, best.san)}</b>. {variations ? 'Stockfish found no reply to it that sets a problem, so only' : 'Only'} this move was checked.
      </>
    );
  };

  /* ---- the line through to a reply you didn't write ---- */
  /** The line being played through, the ones still to ask after it, and the replies answered on the board so far. */
  const replaying = useRef<readonly string[]>(solution);
  const toAsk = useRef<LinesGrade['missing']>([]);
  const askedHere = useRef<string[]>([]);
  const replayTo = ({ line, nodeId: missedAt, stopped }: LinesGrade['missing'][number]) => {
    replaying.current = line;
    setPhase('replay');
    setReplayReady(false);
    setFeedback({ kind: 'info', text: judgeAlt ? <>Stockfish's line…</> : <>Lichess's line…</> });
    const steps: string[] = [];
    let id = startId;
    for (const uci of line) {
      const before = id;
      const next = tree.add(id, uci, 'solution');
      if (!next) break;
      steps.push(next);
      id = next;
      if (before === missedAt) break;
    }
    bump();
    setCursor(startId);
    steps.forEach((step, i) => later(() => go(step), 500 * (i + 1)));
    const reply = tree.get(id);
    askedHere.current.push(numbered(reply.ply - 1, reply.san));
    later(() => {
      setTip(id);
      setReplayReady(true);
      setFeedback({
        kind: 'hint',
        text: (
          <>
            {stopped ? 'Your line stops at' : "You didn't write"} {moveNumberPrefix(reply.ply - 1, true)}
            <b>{reply.san}</b>. What do you play? Find it here and it still counts — a soft pass.
          </>
        ),
      });
    }, 500 * steps.length + 300);
  };
  const replayMove = async (uci: string) => {
    const line = replaying.current;
    const step = node.ply - tree.get(startId).ply;
    let verdict = judgeMove(node.pos, line, step, uci);
    let judged: MoveJudged | undefined;
    if (verdict === 'wrong' && judgeAlt) {
      const mine = playUci(node.pos, uci);
      judged = await judgeLater(node.id, uci, line[step]);
      if (!judged) return;
      if (judged.ok && mine) {
        // (It holds, and the solution has nothing to say after it: this line is done.)
        heldToo.current.push(`${node.id} ${mine.uci}`);
        verdict = 'solved';
      }
    }
    if (verdict === 'wrong') {
      const exp = playUci(node.pos, line[step]);
      const mine = playUci(node.pos, uci);
      const mineId = judgeAlt && tree.add(cursor, uci, 'mine');
      if (mineId) setWrong(mineId);
      addSolution();
      setFeedback({
        kind: 'bad',
        text: (
          <>
            ✗ Here the solution is <b>{exp?.san}</b>
            {exp && mine && judged?.mine && judged.ref ? ` (${mine.san} ${formatEvalShort(judged.mine)}, ${exp.san} ${formatEvalShort(judged.ref)})` : judged?.why && mine ? ` (after ${mine.san}, ${judged.why})` : ''} — that reply needed answering.
          </>
        ),
      });
      flashFor('bad');
      return finish(false);
    }
    const id = tree.add(cursor, uci, judged ? 'mine' : 'solution')!;
    go(id);
    setTip(id);
    bump();
    flashFor('good');
    if (verdict === 'solved') {
      const next = toAsk.current.shift();
      if (next) {
        setReplayReady(false);
        setFeedback({ kind: 'good', text: '✓ Right.' });
        return later(() => replayTo(next), 900);
      }
      if (judgeAlt) addSolution();
      setFeedback({
        kind: 'good',
        // (A game's position: what was checked, by name.)
        text: judgeAlt ? rightText(askedHere.current) : <>✓ Solved — you hadn't written their reply, but you found the answer here, so it counts (a soft pass).</>,
      });
      return finish(true, true);
    }
    setFeedback({ kind: 'good', text: '✓ Right — keep going.' });
    setReplayReady(false);
    later(() => {
      const reply = tree.add(id, line[step + 1], 'solution');
      if (!reply) return;
      go(reply);
      setTip(reply);
      bump();
      setReplayReady(true);
    }, 400);
  };

  /* ---- writing without moving the pieces ---- */
  const blind = mode === 'write' && phase === 'solve' && tree.isUnder(cursor, startId);
  // The move you wrote last, put right without Take back: tap (or drag) its piece again on the square it moved
  // from, then where it goes instead. (Nothing is checked, and only a slip's extra press is saved.)
  const last = blind ? lastWritten(tree, cursor) : undefined;
  const correcting = (from: string) => !!last && from === last.from;
  /** The position a move from this square is made in: your line's, or the one before the move you're putting right. */
  const posFor = (from: string) => (correcting(from) ? last!.before.pos : node.pos);
  const write = (uci: string) => {
    const id = correcting(uci.slice(0, 2)) ? rewriteLast(tree, cursor, uci) : tree.add(cursor, uci, 'mine');
    if (id) {
      // (The board stays still while you write, so it can't tell. Always the plain sound: a capture or a check in your
      // line is for you to see.)
      playSound('move', 'theirs');
      setCursor(id);
      bump();
    }
  };
  const sideName = (c: Color) => (c === 'white' ? 'White' : 'Black');
  /** A move from one square to another, as things stand in your line (false: not legal there). */
  const tryMove = (from: string, to: string): boolean => {
    const pos = posFor(from);
    if (!legalDests(pos).get(from)?.includes(to)) return false;
    setPicked(undefined);
    setInfo(undefined);
    if (isPromotion(pos, from, to)) setPromoAsk({ from, to });
    else write(from + to);
    return true;
  };
  /**
   * Why a move isn't legal in your line: only the kind of mistake when it's the king that stops it (it would leave
   * the king in check, or the king is in check), never which piece pins or checks: finding that is the point.
   */
  const notLegal = (from: string, to: string) => {
    const pos = posFor(from);
    const why = illegalForTheKing(pos, from, to);
    const side = sideName(pos.turn);
    return why === 'exposes'
      ? `${from}–${to} isn't legal as things stand in your line: it would leave ${side}'s king in check.`
      : why === 'check'
        ? `${from}–${to} isn't legal as things stand in your line: ${side}'s king is in check there.`
        : `${from}–${to} isn't legal as things stand in your line (${side} to play).`;
  };
  /** Dragged on the board (like drawing an arrow): that move. */
  const drag = (from: string, to: string) => {
    setNotice(undefined);
    if (!tryMove(from, to)) setNotice(notLegal(from, to));
  };
  /** A tap on a square: pick a piece (as it stands in your line), then where it goes. */
  const tap = (sq: string) => {
    setNotice(undefined);
    const pos = node.pos;
    const dests = legalDests(pos);
    setInfo(undefined);
    if (picked && sq === picked) return setPicked(undefined);
    if (picked && tryMove(picked, sq)) return;
    if (dests.has(sq)) return setPicked(sq);
    if (!picked && correcting(sq)) {
      setPicked(sq);
      setInfo(`Changing ${moveNumberPrefix(last!.before.ply, true)}${node.san}: tap where the piece goes instead.`);
      return;
    }
    setNotice(
      picked
        ? notLegal(picked, sq)
        : `No ${sideName(pos.turn)} piece on ${sq} can move, as things stand in your line (${sideName(pos.turn)} to play).`,
    );
    setPicked(undefined);
  };
  // Your line so far as arrows on the still board — yours amber, theirs blue — each numbered in the
  // corner of the square it lands on. A trail: each move a step along a gradient, the latest at its bright end and the thickest (lib/lineTrail).
  const linePath = blind ? tree.path(cursor).filter((n) => n.id !== startId && tree.isUnder(n.id, startId)) : [];
  const lineSteps = linePath.map((n, i) => trailStep(i, linePath.length, n.pos.turn === you ? 'theirs' : 'mine'));
  const lineArrows: Arrow[] = linePath.map((n, i) => ({ uci: n.uci, paint: lineSteps[i].arrow }));
  const lineLabels: SquareLabel[] = [];
  linePath.forEach((n, i) => {
    const square = n.uci.slice(2, 4);
    const color = lineSteps[i].label;
    const same = lineLabels.find((l) => l.square === square);
    if (same) {
      same.text += `·${i + 1}`;
      same.color = color;
    } else lineLabels.push({ square, text: String(i + 1), color });
  });
  const shown = blind ? tree.get(startId) : node;

  // "Same answer to…": at your answer to one of their moves, write it against their other moves too.
  const theirMove = blind && node.tags.includes('mine') && node.pos.turn !== you && node.parent ? tree.get(node.parent) : undefined;
  const answerable = !!theirMove?.parent && tree.isUnder(theirMove.parent, startId);
  const movedPiece = theirMove && answerable ? tree.get(theirMove.parent!).pos.board.get(parseSquare(theirMove.uci.slice(0, 2))!)?.role : undefined;
  const writeSameAnswer = (scope: 'piece' | 'all') => {
    const { added, skipped } = sameAnswer(tree, cursor, scope);
    bump();
    setNotice(undefined);
    const what = scope === 'piece' ? `${movedPiece} move${added.length === 1 ? '' : 's'}` : `repl${added.length === 1 ? 'y' : 'ies'}`;
    setInfo(
      `${node.san} against ${added.length ? `${added.length} more ${what}` : `no other ${scope === 'piece' ? `${movedPiece} moves` : 'replies'}`}` +
        (skipped.length ? `. Not possible after ${skipped.join(', ')} — think about ${skipped.length === 1 ? 'that one' : 'those'}.` : '.'),
    );
  };
  const giveUp = () => {
    setConfirmGiveUp(false);
    if (pending) return wait({});
    addSolution();
    setFeedback({ kind: 'hint', text: phone ? 'The solution is in green.' : 'The solution is in green — step through it, try other moves, ask Stockfish.' });
    setCursor(startId);
    finish(false);
  };

  const wait = (what: { picks?: Picks }) => {
    setWaiting(what);
    setChecking(true);
    setFeedback({ kind: 'info', text: <>Stockfish is still working this position out…</> });
  };
  useEffect(() => {
    if (pending || !waiting) return;
    setWaiting(undefined);
    setChecking(false);
    if (waiting.picks) void grade(waiting.picks);
    else giveUp();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, waiting]);

  /* ---- playing it out (play mode) ---- */
  const playMove = async (uci: string) => {
    const step = node.ply - tree.get(startId).ply;
    const verdict = judgeMove(node.pos, solution, step, uci);
    // A position from your game: another first move is judged by Stockfish; one that doesn't hold ends it.
    if (verdict === 'wrong' && step === 0 && judgeAlt && !failed.current) {
      const try_ = playUci(node.pos, uci);
      if (!try_) return;
      const v = await judgeFirst(uci, try_.san);
      if (v !== 'good') return;
      const id = tree.add(cursor, uci, 'mine')!;
      setCursor(id);
      setTip(id);
      bump();
      return finish(true);
    }
    if (verdict === 'wrong') {
      flashFor('bad');
      failed.current = true;
      setFeedback({ kind: 'bad', text: 'That’s not it — the puzzle counts as missed. Try again, or show the solution.' });
      return;
    }
    const id = tree.add(cursor, uci, 'solution')!;
    setCursor(id);
    setTip(id);
    bump();
    flashFor('good');
    if (verdict === 'solved') {
      if (variations?.length) addSolution();
      setFeedback(failed.current ? { kind: 'hint', text: 'Solved — but after a miss, so it counts as missed.' } : { kind: 'good', text: '✓ Solved!' });
      finish(!failed.current);
      return;
    }
    setFeedback({ kind: 'good', text: '✓ Best move — keep going.' });
    later(() => {
      const reply = tree.add(id, solution[step + 1], 'solution');
      if (!reply) return;
      setCursor(reply);
      setTip(reply);
      bump();
    }, 350);
  };

  /* ---- after a miss: replaying the solution yourself ---- */
  /** The line being replayed: the solution, then each of its other lines from where it branches off. */
  const [relearnAt, setRelearnAt] = useState(0);
  const relearnLine = lines[relearnAt] ?? solution;
  const startRelearn = () => {
    setRelearn('active');
    setRelearnAt(0);
    setHint(undefined);
    setCursor(startId);
    setTip(startId);
    setFeedback({ kind: 'info', text: <>Play the solution — your moves; their replies come by themselves.</> });
  };
  const relearnMove = (uci: string) => {
    const step = node.ply - tree.get(startId).ply;
    const verdict = judgeMove(node.pos, relearnLine, step, uci);
    if (verdict === 'wrong') {
      const exp = playUci(node.pos, relearnLine[step]);
      setHint(relearnLine[step]);
      flashFor('bad');
      setFeedback({
        kind: 'bad',
        text: (
          <>
            Not that one — it's <b>{exp?.san}</b>. Play it.
          </>
        ),
      });
      return;
    }
    const id = tree.add(cursor, uci, 'solution')!;
    setCursor(id);
    setTip(id);
    setHint(undefined);
    bump();
    flashFor('good');
    const on = (reply: string | undefined) => {
      if (!reply) return;
      setCursor(reply);
      setTip(reply);
      bump();
    };
    if (verdict === 'solved' || step + 1 >= relearnLine.length) {
      // The solution's next line, from the reply it branches off with.
      const next = lines[relearnAt + 1];
      const shared = next ? Math.max(...lines.slice(0, relearnAt + 1).map((l) => next.findIndex((u, i) => u !== l[i]))) : -1;
      const branch = next && shared > 0 ? next.slice(0, shared + 1).reduce<string | undefined>((at, u) => at && tree.add(at, u, 'solution'), startId) : undefined;
      if (branch) {
        const reply = tree.get(branch);
        setRelearnAt(relearnAt + 1);
        setFeedback({ kind: 'good', text: <>✓ Right. And after <b>{numbered(reply.ply - 1, reply.san)}</b>?</> });
        later(() => on(branch), 700);
        return;
      }
      setRelearn('done');
      setFeedback({ kind: 'good', text: solutionDone });
      return;
    }
    setFeedback({ kind: 'good', text: '✓ Right — on.' });
    later(() => on(tree.add(id, relearnLine[step + 1], 'solution')), 400);
  };

  /* ---- the board ---- */
  const onMove = (uci: string) => {
    if (phase === 'done' && relearn === 'active') return relearnMove(uci);
    if (more?.ready && cursor === more.at) return moreMove(uci);
    if (phase === 'done') {
      // Asked for the only move here: it, or try again.
      if (only?.status === 'ask' && only.id === cursor) {
        const move = playUci(node.pos, uci);
        if (!move) return;
        if (move.uci !== only.uci) {
          setOnly({ ...only, tried: move.san });
          flashFor('bad');
          return;
        }
        flashFor('good');
        setOnly({ ...only, status: 'found', tried: undefined });
      }
      const id = tree.add(cursor, uci, 'explore');
      if (id) {
        setCursor(id);
        bump();
        askOnlyMove(id);
      }
      return;
    }
    if (phase === 'replay') return replayMove(uci);
    if (mode === 'play') return playMove(uci);
    const id = tree.add(cursor, uci, 'mine');
    if (id) {
      setCursor(id);
      bump();
    }
  };
  const relearning = phase === 'done' && relearn === 'active';
  const solvingNow =
    phase === 'replay'
      ? replayReady && cursor === tip && node.pos.turn === you
      : mode === 'write'
        ? tree.isUnder(cursor, startId)
        : cursor === tip && node.pos.turn === you && cursor !== built.beforeId;
  const interactive =
    !checking && (!more || more.ready) && (phase === 'done' ? !relearning || (cursor === tip && node.pos.turn === you) : solvingNow);

  /* ---- moving around ---- */
  const back = () => node.parent && go(node.parent);
  // Once it's over, ▶ follows the solution where there's a choice.
  const forward = () => {
    const kids = tree.children(cursor);
    const next = (phase === 'done' && kids.find((k) => k.tags.includes('solution'))) || kids[0];
    if (next) go(next.id);
  };
  const takeBackMove = () => {
    if (checking) return;
    if (mode !== 'write' || phase !== 'solve' || !node.tags.includes('mine') || !node.parent) return;
    const parent = node.parent;
    tree.remove(cursor);
    setCursor(parent);
    bump();
  };
  // The keys every board screen shares (lib/boardKeys, ? lists them). Enter, Home, End and s are set further
  // down, once what they press is known.
  const nav = useRef({ back, forward, takeBack: takeBackMove, first: () => {}, last: () => {}, enter: () => {}, solution: () => {} });
  nav.current = { ...nav.current, back, forward, takeBack: takeBackMove };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return;
      if (e.key === 'ArrowLeft') nav.current.back();
      else if (e.key === 'ArrowRight') nav.current.forward();
      else if (e.key === 'Backspace' || e.key === 'Delete') nav.current.takeBack();
      else if (e.key === 'Home') nav.current.first();
      else if (e.key === 'End') nav.current.last();
      else if (e.key === 'Enter' && !onControl(e.target)) nav.current.enter();
      else if (e.key === 's' || e.key === 'S') nav.current.solution();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Kept as you go, so leaving and coming back opens it where you were. Halfway through Lichess's line
  // to a reply you didn't write, it's kept as written (you check it again); their line stays out of sight.
  useEffect(() => {
    if (!onKeep) return;
    const replaying = phase === 'replay';
    onKeep({
      tree: snapshotTree(tree, built.beforeId, (n) => n.tags.filter((t) => t !== 'game' && !(replaying && t === 'solution'))),
      cursor: replaying ? startId : cursor,
      phase: replaying ? 'solve' : phase,
      won,
      soft: softPass.current || undefined,
      failed: failed.current || undefined,
      wrong,
      relearned: relearn === 'done' || undefined,
      reason,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, cursor, phase, won, relearn, reason, wrong, feedback]);

  // A phone's box under the board: each new step (checked, missed, replaying the solution) starts at its top,
  // where it says what to do.
  const infoRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (infoRef.current) infoRef.current.scrollTop = 0;
  }, [phase, relearn, replayReady]);

  // The players, as on Lichess: name, title, rating — and which side you are.
  const strip = (c: Color, extra?: ReactNode) => {
    const pl = puzzle.game.players?.find((x) => x.color === c);
    return (
      <div className={`player-strip ${node.pos.turn === c ? 'to-move' : ''}`}>
        <span className={`strip-dot ${c}`} />
        <span className="strip-name keep-case">
          {pl?.title && <span className="title-badge">{pl.title}</span>}
          {pl?.name ?? (c === 'white' ? 'White' : 'Black')}
        </span>
        {pl?.rating && !settings.hideRatings && <span className="muted small">{pl.rating}</span>}
        {c === (orientation ?? you) && <span className="badge">you</span>}
        <MaterialBalance pos={node.pos} color={c} />
        {extra}
      </div>
    );
  };

  const p = puzzle.puzzle;
  // A miss: the next puzzle waits until you've replayed the solution.
  const locked = phase === 'done' && won === false && relearn !== 'done';
  const hasMine = node.tags.includes('mine');

  /* ---- the pieces, laid out for a computer or a phone below ---- */
  const clockEl = timer && <PuzzleClock timer={timer} running={phase !== 'done'} compact={phone} />;
  const boardEl = (
    <Board
      pos={shown.pos}
      orientation={orientation ?? you}
      you={you}
      interactive={interactive && !blind}
      lastMove={shown.uci || undefined}
      onMove={onMove}
      flash={flash}
      arrows={blind && settings.puzzleArrows ? lineArrows : relearning && hint ? [{ uci: hint, brush: 'green' }] : undefined}
      squareLabels={blind && settings.puzzleArrows ? lineLabels : undefined}
      circles={blind && picked ? [{ square: picked, brush: 'yellow' }] : undefined}
      onSquareClick={blind && !checking ? tap : undefined}
      onSquareDrag={blind && !checking ? drag : undefined}
      dragPaint={sideArrow(node.pos.turn === you)}
      // A promotion in your line: the pieces to choose from on the board, where you're looking.
      promotion={
        blind && promoAsk
          ? {
              square: promoAsk.to,
              color: posFor(promoAsk.from).turn,
              onChoose: (r) => (setPromoAsk(undefined), write(promoAsk.from + promoAsk.to + r)),
              onCancel: () => setPromoAsk(undefined),
            }
          : undefined
      }
    />
  );
  // Once it's done: your game, your notes on it, the puzzle's rating and what it did to yours. (On a
  // phone after the verdict, your line and why you missed it: the box under the board is small.)
  const doneDetails = phase === 'done' && (
    <>
          {!!extra?.length && !more && (
            <div className="small line-key">
              <span className="mt-solution">Lichess's line</span> <span className="muted">·</span> <span className="mt-extra">what it leaves out</span>
            </div>
          )}
          {gameNote && <div className="small" style={{ marginTop: 6 }}>{gameNote}</div>}
          {reviewNotes}
          {!gameNote && (
            <div className="small" style={{ marginTop: 6 }}>
              {/* (Ratings hidden: the themes alone.) */}
              {!settings.hideRatings && (
                <>
                  Puzzle rated <b>{p.rating}</b>
                </>
              )}
              {p.themes.length > 0 && <span className="muted puzzle-themes">{settings.hideRatings ? 'Themes: ' : ' · '}{p.themes.slice(0, 4).join(', ')}</span>}
              {whyThis && <span className="muted"> · {whyThis}</span>}
              {!hideRating && !settings.hideRatings && result?.rated && result.ratingDiff !== undefined && (
                <>
                  {' '}
                  · your Lichess rating{' '}
                  <b className={result.ratingDiff >= 0 ? 'good-text' : 'warn-text'}>
                    {result.ratingDiff >= 0 ? '+' : ''}
                    {result.ratingDiff}
                  </b>
                </>
              )}
              {hideRating && !settings.hideRatings && result?.rated && <span className="muted"> · rating change at the end of the block</span>}
              {/* (Not when the note under it says so anyway.) */}
              {!review && result && !result.rated && (report || about) && <span className="muted"> · kept here only</span>}
              {review && <span className="muted"> · a puzzle you missed before (not rated)</span>}
            </div>
          )}
    </>
  );
  // What to do now, and how it went: the frame's feedback sheet says it (below), the same on every exercise.
  // While you write a line on a phone, the instructions step aside: room for your line.
  const writingLine = mode === 'write' && phase === 'solve' && writtenMain.length > 0 && feedback?.kind === 'info';
  // (Arrows on or off: in ⚙ on the frame's bar, with the puzzle's other settings.)
  const writeTools = mode === 'write' && phase === 'solve' && (
    <>
              {theirMove && answerable && (
                <div className="row same-answer">
                  <span className="small muted">Same answer ({node.san}) to</span>
                  {movedPiece && (
                    <button className="small" onClick={() => writeSameAnswer('piece')} title={`Write ${node.san} against every other ${movedPiece} move too`}>
                      every {movedPiece} move
                    </button>
                  )}
                  <button className="small" onClick={() => writeSameAnswer('all')} title={`Write ${node.san} against every other legal reply too`}>
                    every other reply
                  </button>
                </div>
              )}
              {notice && <div className="small warn-text">{notice}</div>}
              {info && !notice && <div className="small muted">{info}</div>}
    </>
  );
  // Take back: always in its place while you write (grayed out on a move that isn't yours to take back),
  // so the row doesn't jump; Backspace does it too.
  const takeBack = mode === 'write' && phase === 'solve' && (
    <button className="take-back" disabled={!hasMine || checking} onClick={() => nav.current.takeBack()} title="Take back this move and what follows (Backspace)">
      ↶ Take back
    </button>
  );
  // Which one is your answer? In Check's place, a plain button for each move you wrote there, in the order you wrote them.
  const asked = phase === 'solve' && choosing && choosing.at === cursor ? choosing : undefined;
  const pickAnswer = asked && (
    <div className="pick-answer" role="group" aria-label="Which one is your answer?">
      <div>
        <b>{asked.at === startId ? 'Which one is your answer?' : `After ${moveNumberPrefix(node.ply - 1, true)}${node.san}, which one is your answer?`}</b>{' '}
        <span className="small muted">Only that one is scored. The others stay in your analysis.</span>
      </div>
      <div className="pick-answer-moves">
        {tree
          .children(asked.at)
          .filter((k) => k.tags.includes('mine'))
          .map((k) => (
            <button key={k.id} data-count="Pick your answer" onClick={() => settle(new Map(asked.picks).set(asked.at, k.id))}>
              {moveNumberPrefix(node.ply, true)}
              {k.san}
            </button>
          ))}
        <button className="ghost" onClick={() => setChoosing(undefined)}>
          Keep writing
        </button>
      </div>
    </div>
  );
  const checkBtn = mode === 'write' && phase === 'solve' && (
    <button className="primary" disabled={!writtenMain.length || checking} onClick={check} title="When you've written your line to the end (Enter)">
      {phone ? 'Check' : 'Check my line'}
    </button>
  );
  const showSolutionBtn = phase === 'solve' && !confirmGiveUp && (
    <button className="small ghost" onClick={() => setConfirmGiveUp(true)} title="Show the solution (it counts as a miss)">
      {phone ? 'Solution' : 'Show solution'}
    </button>
  );
  const giveUpConfirm = phase === 'solve' && confirmGiveUp && (
    <div className="row give-up-confirm">
      <span className="small">Show the solution? It counts as a miss.</span>
      <span className="spacer" />
      <button className="small" onClick={() => setConfirmGiveUp(false)} autoFocus>
        Keep trying
      </button>
      <button className="small danger-ghost" onClick={giveUp}>
        Yes, show it
      </button>
    </div>
  );
  // Replaying the solution and stuck: the move, as an arrow (as after a wrong one).
  const showMoveBtn = relearning && cursor === tip && node.pos.turn === you && !hint && (
    <button onClick={() => setHint(relearnLine[node.ply - tree.get(startId).ply])} title="An arrow for the solution's move here">
      Show the move
    </button>
  );
  const replayBtn = phase === 'done' && won === false && relearn === 'todo' && (
    <button className="primary" onClick={startRelearn} title="You play your moves, their replies come by themselves — doing it sticks better than watching (Enter)">
      Replay the solution
    </button>
  );
  const nextBtn = phase === 'done' && (
    <button className="primary" onClick={onNext} disabled={locked} title={locked ? 'Replay the solution first' : 'Enter'}>
      {nextLabel}
    </button>
  );
  // The same buttons for a phone's layout (Settings → Board): named in a bar at the foot, the main one under your thumb
  // (Check, then Next or Replay), take back beside it, Solution at the far end. In Compact the main one is the sheet's
  // full-width button and nowhere else (it was a ✓ by the strip too, pressed by accident while turning the wheel);
  // the others are small icons at the strip's end.
  const phoneActions: (BoardAction | false | undefined)[] = [
    !!checkBtn && { id: 'check', label: "Check your line (when you've written it to the end)", short: 'Check', icon: ACTION_ICONS.check, primary: true, disabled: !writtenMain.length || checking || !!asked, onClick: check },
    replayBtn
      ? { id: 'replay', label: 'Replay the solution: you play your moves, their replies come by themselves', short: 'Replay', icon: ACTION_ICONS.restart, primary: true, onClick: startRelearn }
      : showMoveBtn
      ? { id: 'show', label: 'Show the move: an arrow for the solution’s move here', short: 'Show move', icon: BAR_ICONS.hint, onClick: () => setHint(relearnLine[node.ply - tree.get(startId).ply]) }
      : !relearning && !!nextBtn
      ? { id: 'next', label: locked ? 'Replay the solution first' : nextLabel.replace(/\s*[→▸]$/, ''), short: /^next/i.test(nextLabel) ? 'Next' : /^done/i.test(nextLabel) ? 'Done' : /tactic/i.test(nextLabel) ? 'Their tactic' : /question/i.test(nextLabel) ? 'Questions' : /video/i.test(nextLabel) ? 'The video' : 'Finish', icon: BAR_ICONS.next, primary: true, disabled: locked, onClick: onNext }
      : undefined,
    // (Once it's over these two keep their places, grayed out: the strip beside them doesn't move at the verdict.)
    mode === 'write' && { id: 'takeback', label: 'Take back this move and what follows (Backspace)', short: 'Take back', icon: ACTION_ICONS.takeBack, disabled: !takeBack || !hasMine || checking, onClick: () => nav.current.takeBack() },
    { id: 'solution', label: 'Show the solution (it counts as a miss)', short: 'Solution', icon: ACTION_ICONS.solution, side: true, disabled: phase !== 'solve', onClick: () => setConfirmGiveUp(true) },
  ];
  // Enter presses the main button of the moment, as the phone's bar has it: Check, then Replay or Next.
  nav.current.enter = () => {
    const main = phoneActions.find((a): a is BoardAction => !!a && !!a.primary);
    if (main && !main.disabled) main.onClick?.();
  };
  nav.current.solution = () => showSolutionBtn && setConfirmGiveUp(true);
  // (While solving, Home is the puzzle's position: the game's start would leave End nowhere to go back to.)
  nav.current.first = () => go(phase === 'done' ? tree.root : startId);
  nav.current.last = () => {
    if (stripLine.length) go(stripLine[stripLine.length - 1].id);
  };
  // (Only a Lichess puzzle is on Lichess: not a position from your game.)
  const lichessLink = /^[A-Za-z0-9]{5}$/.test(p.id) && (
    <a className="btn small" href={`${LICHESS}/training/${p.id}`} target="_blank" rel="noreferrer">
      On Lichess ↗
    </a>
  );
  const missReview =
    phase === 'done' && won === false && (
          <div className="panel col miss-review" style={{ gap: 8 }}>
            {onReason && (
              <div className="row reason-chips">
                <span className="small">Why did you miss it?</span>
                {MISS_REASONS.map((r) => (
                  <button
                    key={r.key}
                    className={`small chip ${reason === r.key ? 'active' : ''}`}
                    title={r.tip}
                    onClick={() => {
                      setReason(r.key);
                      onReason(r.key);
                    }}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            )}
            {/* (Replay the solution is the sheet's main button. One line either way, so picking a reason moves nothing.) */}
            {reason ? (
              <div className="small muted">{MISS_REASONS.find((r) => r.key === reason)!.tip}</div>
            ) : (
              relearn === 'todo' && !phone && <span className="muted small">Replaying the solution, you play your moves and their replies come by themselves. Doing it sticks better than watching.</span>
            )}
          </div>
        );
  // Stockfish once it's all over — not while the board asks for an only move (its lines would give it away).
  const onlyHere = only && (only.id === cursor || ((only.status === 'found' || only.status === 'shown') && tree.get(cursor).parent === only.id)) ? only : undefined;
  const asking = onlyHere?.status === 'checking' || onlyHere?.status === 'ask';
  const mover = node.pos.turn === 'white' ? 'White' : 'Black';
  const onlyEl =
    phase === 'done' &&
    onlyHere &&
    (onlyHere.status === 'checking' ? (
      <div className="only-move muted small">Stockfish is looking at this position…</div>
    ) : onlyHere.status === 'ask' ? (
      <div className="only-move ask">
        <div>
          <b>Only move.</b> {mover} has one move here that holds ({formatEvalShort(onlyHere.best)}; the next best is {formatEvalShort(onlyHere.second)}). Find it.
        </div>
        {onlyHere.tried && <div className="bad-text small">✗ Not {onlyHere.tried}. Try again.</div>}
        <div className="row">
          <button
            className="small"
            onClick={() => {
              const id = tree.add(onlyHere.id, onlyHere.uci, 'explore');
              setOnly({ ...onlyHere, status: 'shown', tried: undefined });
              if (id) {
                setCursor(id);
                bump();
              }
            }}
          >
            Show it
          </button>
        </div>
      </div>
    ) : (
      <div className={`only-move ${onlyHere.status === 'found' ? 'found' : ''}`}>
        {onlyHere.status === 'found' ? '✓ ' : ''}
        <b>{onlyHere.san}</b> was the only move: {formatEvalShort(onlyHere.best)}, and the next best {formatEvalShort(onlyHere.second)}.
      </div>
    ));
  // Stockfish at the top, where every board has it (a phone: above the board; a computer: first in the column beside
  // it). Its box is there from the start, its lines hidden while there's something to find. A phone's closes to one line
  // meanwhile: the board is as big as it'll be with them, only higher, and the sheet under it has their room.
  const engineHidden = asking ? 'Hidden while you find the only move' : relearning ? 'Hidden while you replay it' : phase !== 'done' || more ? 'Hidden while you solve' : undefined;
  // (The positions on the way here, for what people play: Maia guesses better with them.)
  const pathHere: string[] = [];
  for (let id = node.parent; id && pathHere.length < 7; id = tree.get(id).parent) pathHere.unshift(tree.get(id).key);
  const engineEl = (
    <EnginePanel top={phone} fenKey={node.key} path={pathHere} ply={node.ply} onPlay={(san) => onSan([san])} onJump={(sans) => onSan(sans)} orientation={orientation ?? you} hidden={engineHidden} asleep={!!engineHidden} />
  );
  // On a phone its height comes out of the board's allowance (styles.css, .pp-board). Not its ⚙'s row: while that's
  // open the sheet under the board gives up the room.
  const engineRow = useRef<HTMLDivElement>(null);
  const [engineH, setEngineH] = useState(0);
  useLayoutEffect(() => {
    const el = engineRow.current;
    if (!el) return;
    const measure = () => {
      const passing = el.querySelector('[data-passing]');
      setEngineH(Math.ceil(el.getBoundingClientRect().height + closedBy(el) - (passing ? passing.getBoundingClientRect().height + 2 : 0)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [phone]);
  const stripBeside = useStripBeside(phoneBox, boardSize.boardRef);
  // The whole how-to, on a computer's first puzzle: under the buttons, so they're where they'll be after the verdict.
  const howToBelow = !phone && mode === 'write' && phase === 'solve' && !told && linesDone.current < WRITE_HOW_TO_UNTIL && (
    <div className="small">
      <b>Write your line to the end without moving the pieces</b>: tap a piece's square, then where it goes, as things stand in your line (the
      board stays on the puzzle). Your moves and their best replies, until the outcome is clear; other replies are optional. Nothing is checked
      until you say so.
    </div>
  );
  const treeEl = <MoveTreeView tree={tree} cursor={cursor} onSelect={go} wrong={wrong} from={phone ? built.beforeId : undefined} />;
  const exerciseBoard = useExerciseBoard();

  // A phone's move strip (the builder's wheel): the line to the board's position and on from it, as in the
  // builder and training: the moves you've played or written ahead stay on it, dimmed, so the wheel turns
  // through them; once it's over, the solution on from it (never before: it would give it away).
  const stripLine = (() => {
    const upTo = (id: string) => {
      const path: (typeof node)[] = [];
      for (let n = tree.get(id); n.parent; n = tree.get(n.parent)) path.unshift(n);
      return path;
    };
    // (Stepped back while solving: the moves played on to where you'd got stay on it.)
    const toTip = phase !== 'done' ? upTo(tip) : [];
    const out = toTip.some((n) => n.id === cursor) ? toTip : upTo(cursor);
    // On from there: the line you wrote (writing it first), or the solution once the puzzle is over.
    let end = out.length ? out[out.length - 1].id : tree.root;
    for (let kids = tree.children(end); kids.length; kids = tree.children(end)) {
      const next =
        phase === 'done' ? (kids.find((k) => k.tags.includes('solution')) ?? kids[0]) : mode === 'write' ? kids.find((k) => k.tags.includes('mine')) : undefined;
      if (!next) break;
      out.push(next);
      end = next.id;
    }
    return out;
  })();
  const stripAt = node.ply - tree.get(tree.root).ply;
  const phoneStrip = (vertical: boolean) => (
    <MoveStrip
      vertical={vertical}
      moves={stripLine.map((n, i) => ({ san: n.san, className: n.id === wrong ? 'out' : i >= stripAt ? 'later' : undefined }))}
      startPly={tree.get(tree.root).ply}
      current={stripAt}
      stop={tree.get(startId).ply - tree.get(tree.root).ply}
      onSelect={(k) => go(k === 0 ? tree.root : stripLine[k - 1].id)}
      onBack={back}
      onForward={forward}
      canBack={!!node.parent}
      canForward={tree.children(cursor).length > 0}
    />
  );

  // Phones: one screen between the header and the tab bar, like training — the board as big as the
  // screen allows (players above and below, your clock in your strip), the move strip under it, what to
  // do and your line in a box that scrolls on its own. The buttons as everywhere (Settings → Board): small
  // icons at the strip's end on your thumb's side (compact), or named in a bar at the foot with the arrows.
  // "Show the solution?" takes their place while it asks.
  if (phone) {
    const list = phoneActions.filter((a): a is BoardAction => !!a);
    const compact = layout === 'compact';
    const { beside, wide } = stripBeside;
    // By the strip only what the sheet's full-width button isn't.
    // (Show the move, while you replay the solution, has Take back's place: that one is grayed out by then.)
    const slim = list.filter((a) => !a.primary && !(a.id === 'takeback' && showMoveBtn));
    const extras = (
      <div className="ps-strip-buttons ps-extras">
        <SlimButtons actions={slim.filter((a) => a.side)} />
      </div>
    );
    const mains = (
      <div className="ps-strip-buttons ps-main">
        <SlimButtons actions={slim.filter((a) => !a.side)} />
      </div>
    );
    return (
      <div className={`puzzle-phone bb-${layout}`} ref={phoneBox} style={{ '--pp-engine': `${engineH}px` } as CSSProperties}>
        {/* (Its slim rows, without a bar of its own: each line has its evaluation.) */}
        <div className="pp-engine" ref={engineRow}>
          <SideEvalBar.Provider value>{engineEl}</SideEvalBar.Provider>
        </div>
        <div className={`tp-board-row ${beside ? (settings.thumbRight ? 'right' : 'left') : ''}`}>
          {beside && wide && compact && <div className="tp-far-buttons">{extras}{mains}</div>}
          <div className="pp-board" ref={boardSize.boardRef} style={{ '--board-scale': boardSize.scale } as CSSProperties}>
            {strip(opposite(orientation ?? you))}
            {boardEl}
            {strip(orientation ?? you, clockEl)}
          </div>
          {beside && (
            <div className="tp-side-strip">
              {!wide && compact && extras}
              {!wide && compact && mains}
              {phoneStrip(true)}
            </div>
          )}
        </div>
        {boardSize.grip}
        {compact && giveUpConfirm
          ? giveUpConfirm
          : !beside && (
              <div className={`pp-strip ${settings.thumbRight ? 'right' : 'left'}`}>
                {phoneStrip(false)}
                {compact && extras}
                {compact && mains}
              </div>
            )}
        {/* The frame's feedback sheet: what to do and how it went, your line, why you missed it; the instructions step
            aside once you've started writing (room for your line). In Compact the main button of the moment (Check my
            line, then Next or Replay) is at its foot, full width under your thumb, and only there. */}
        <FeedbackSheet
          kind={feedback?.kind}
          // (Once it's over, room for how it went.)
          kicker={!writingLine && phase !== 'done' && kicker}
          say={writingLine ? undefined : (feedback?.text ?? '…')}
          bodyClass="pp-info"
          bodyRef={infoRef}
          main={compact && !(confirmGiveUp && phase === 'solve') && (pickAnswer || <SheetMain actions={list} check={checkBtn ? check : undefined} />)}
        >
          {error && <div className="error small">{error}</div>}
          {onlyEl}
          {/* (Replaying the solution: room for what to do; why you missed it comes back after.) */}
          {!relearning && missReview}
          <div className="pp-tree">{treeEl}</div>
          {writeTools}
          {doneDetails && <div className="pp-details">{doneDetails}</div>}
          {phase === 'done' && lichessLink && (
            <div className="row" style={{ gap: 6 }}>
              {lichessLink}
            </div>
          )}
        </FeedbackSheet>
        {layout !== 'compact' &&
          (giveUpConfirm || pickAnswer || (
            <BoardBar
              layout={layout}
              steps={{ first: () => go(tree.root), back, forward, last: () => stripLine.length && go(stripLine[stripLine.length - 1].id), canBack: !!node.parent, canForward: tree.children(cursor).length > 0, firstTitle: from ? 'The position' : 'Start of the game' }}
              actions={list}
            />
          ))}
      </div>
    );
  }

  // A computer: the board as big as the window allows, the column right beside it: the clock, Stockfish, the moves with the studio's move buttons under them (then the puzzle's position), and the frame's
  // feedback sheet right under those.
  return (
    <div className="board-layout puzzle-layout ex-layout" ref={exerciseBoard}>
      <div className="board-col col puzzle-board">
        {strip(opposite(orientation ?? you))}
        {boardEl}
        {strip(orientation ?? you)}
      </div>
      <div className="col puzzle-side frame-side" style={{ gap: 10 }}>
        {/* (As tall as the player's strip above the board, clock or not: the first box starts where the board does.) */}
        <div className="puzzle-side-top">{clockEl}</div>
        {engineEl}
        <div className="panel col puzzle-tree" style={{ gap: 8 }}>
          {treeEl}
          {writeTools}
        </div>
        <BoardControls
          moves={
            <StepButtons
              first={() => go(tree.root)}
              back={back}
              forward={forward}
              last={() => stripLine.length && go(stripLine[stripLine.length - 1].id)}
              atStart={!node.parent}
              atEnd={!tree.children(cursor).length}
              firstTitle={from ? 'The position' : 'Start of the game'}
              lastTitle="End of the line"
            />
          }
        >
          <button className="small bp-text" onClick={() => go(startId)} disabled={cursor === startId} title={from ? 'The position to solve' : "The puzzle's position"}>
            {from ? 'Position' : 'Puzzle'}
          </button>
        </BoardControls>
        {/* The frame's feedback sheet: what to do and how it went, the buttons of the moment right under it, the main one
            first (Next is where Check was), then the rest: why you missed it, your notes. */}
        <FeedbackSheet
          kind={feedback?.kind}
          kicker={kicker}
          say={feedback?.text ?? '…'}
          main={
            phase === 'solve' ? (
              giveUpConfirm || pickAnswer || (
                <>
                  {checkBtn}
                  {takeBack}
                  <span className="spacer" />
                  {showSolutionBtn}
                </>
              )
            ) : (
              <>
                {replayBtn || (relearning && showMoveBtn)}
                {!replayBtn && nextBtn}
                <span className="spacer" />
                {lichessLink}
              </>
            )
          }
          more={
            <>
              {howToBelow}
              {doneDetails}
              {missReview}
              <p className="muted small puzzle-note" style={{ margin: 0 }}>
                {about ??
                  (theirs
                  ? 'What they had after your move in the game. It isn’t scored: the better move you found is what counts.'
                  : review && judgeAlt
                  ? 'A position from one of your games (not rated): your move, as it was. Any move that holds counts, not just Stockfish’s; Stockfish judges it. Get it right twice in a row in time and it’s retired.'
                  : review
                  ? 'A puzzle you missed before, to solve again cold: it stays here (not rated). Solved within your time, it’s done.'
                  : report
                  ? 'Counted toward your Lichess puzzle rating — the first time you play a puzzle, as on Lichess.'
                  : 'Kept here only (with the time it took) — your Lichess rating isn’t touched.')}
              </p>
            </>
          }
        >
          {error && <div className="error small">{error}</div>}
        </FeedbackSheet>
        {onlyEl}
      </div>
    </div>
  );

  function onSan(sans: string[]) {
    let id: string | undefined = cursor;
    for (const san of sans) id = id && tree.addSan(id, san, 'explore');
    if (id) {
      setCursor(id);
      bump();
      askOnlyMove(id);
    }
  }
}

/**
 * The time on a puzzle against your budget: quiet while you're within it, a nudge past it (commit to
 * your best line, or see the solution) — never a penalty. Stops when the puzzle is done.
 */
function PuzzleClock({ timer, running, compact = false }: { timer: { elapsed: () => number; budgetMs: number }; running: boolean; compact?: boolean }) {
  const { elapsed, budgetMs } = timer;
  const [ms, setMs] = useState(() => elapsed());
  useEffect(() => {
    setMs(elapsed());
    if (!running) return;
    const t = setInterval(() => setMs(elapsed()), 1000);
    return () => clearInterval(t);
  }, [elapsed, running]);
  const over = ms > budgetMs;
  // A phone: just the time, in your player strip like a game clock (amber past your budget).
  if (compact)
    return (
      <span className={`puzzle-clock compact ${over ? 'over' : ''}`} title={over ? 'Over your time — commit to your best line, or see the solution' : `Your time per puzzle: ${fmtClock(budgetMs)}`}>
        <span>{fmtClock(ms)}</span>
      </span>
    );
  return (
    <div className={`puzzle-clock ${over ? 'over' : ''}`} title="Time on this puzzle while the app is on screen — your time per puzzle is set above">
      <span>
        ⏱ {fmtClock(ms)} <span className="muted">/ {fmtClock(budgetMs)}</span>
      </span>
      {over && running && <span className="small">Over your time: commit to your best line.</span>}
    </div>
  );
}

/**
 * The feedback sheet's main button on a phone in Compact: the main button of the moment, full width at the sheet's
 * foot, and only there (the small icons by the strip are the other ones). Check shows once your line has a move; a main
 * button that can't be pressed yet (Next, until the solution is replayed) isn't shown: the one to press is.
 */
function SheetMain({ actions, check }: { actions: BoardAction[]; check?: () => void }) {
  const main = actions.find((a) => a.primary);
  if (!main || main.disabled) return null;
  if (main.id === 'check')
    return (
      <button className="primary pp-check" onClick={check} title="When you've written your line to the end (Enter)">
        Check my line ✓
      </button>
    );
  return (
    <button className="primary" onClick={main.onClick} title={main.label}>
      {main.id === 'next' ? `${main.label} →` : main.id === 'replay' ? 'Replay the solution' : main.short ?? main.label}
    </button>
  );
}
