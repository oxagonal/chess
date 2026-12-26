/**
 * A practical endgame: more pieces than the tablebase knows, played against Stockfish at your chosen
 * strength (a club player who fights back, not an engine that plays inhumanly or throws material away
 * once lost) and judged by the result, not move by move (lib/endgame practicalVerdict): converted once
 * it's clearly won or the tablebase confirms it at 7 pieces; held after 20 moves level; slipped once the
 * edge is gone (or it's lost). From your games' endgames you didn't convert or hold (Solon: replay them
 * against a strong engine until you can) and positions you added. Help (a move shown, the idea, a move
 * taken back) means it comes back tomorrow, like any drill.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Chess } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { Board } from './Board';
import { useBoardScale } from './BoardGrip';
import { EndgameAnalysis } from './EndgameAnalysis';
import { AskFirst, ClockFace, DrillNote, EndgameFrameSettings, LineQuiz, useDrillClock } from './EndgameParts';
import { EndgameMark, EndgameOnce } from './WonMarks';
import { FeedbackSheet, FrameBar, SheetMain, useExerciseBoard, type SheetKind } from './ExerciseFrame';
import { BoardBar, BoardMenu, BoardRow, useBoardLayout, type BoardAction } from './BoardButtons';
import { ACTION_ICONS, BAR_ICONS } from './icons';
import { goOn, TodayContinue, TodayNext, useTodayOn } from './TodayCard';
import { formatLine, keyOf, playUci, type Color } from '../lib/chess';
import { clockFor, evalFor, opponentText, whiteSide, outcomeOf, practicalByTablebase, practicalVerdict, TB_PIECES, timedNow, type EndgameProgress, type PracticalVerdict } from '../lib/endgame';
import { fmtSeconds } from '../lib/endgameGames';
import { useSettings } from '../db/settings';
import { PHONE_QUERY, useMediaQuery } from '../hooks';
import { href } from '../router';
import { PositionText } from './NoteText';
import { bestMoveFor, opponentMove } from '../services/engine';
import { recordTry, saveEndgameNote } from '../services/endgames';
import { saveTry } from '../services/endgameTries';
import { holdForReview } from '../services/backgroundReview';
import { probe } from '../services/tablebase';

export interface PracticalProps {
  drill: {
    id: string;
    title: string;
    fen: string;
    goal: 'win' | 'draw';
    hint?: string;
    game?: EndgameProgress['game'];
    progress?: EndgameProgress;
    url?: string;
    /** One you added: the moves shown with it (guessed through first). */
    line?: string[];
    /** One you added: change it. */
    editHref?: string;
  };
  onBack: () => void;
  onNext: () => void;
  hasNext: boolean;
  /**
   * Practice from elsewhere (Positional: your game's position played out): nothing recorded (no progress, no
   * try), nothing said about it coming back, and the way back named.
   */
  practice?: { backLabel: string; goalText?: string };
  /** The way back's name when it isn't Endgames (one of Win back's endgames: Win back). Recorded as usual. */
  backLabel?: string;
}

interface Ply {
  pos: Chess;
  uci?: string;
  san?: string;
}

const sideName = (c: Color) => (c === 'white' ? 'White' : 'Black');
const startOf = (fen: string): Chess | undefined => {
  const s = parseFen(fen);
  if (!s.isOk) return undefined;
  const p = Chess.fromSetup(s.value);
  return p.isOk && !p.value.isEnd() ? p.value : undefined;
};

/** How the board itself ended it, if it did: mate, stalemate, not enough to mate, a third repetition, 50 moves. */
function boardEnd(pos: Chess, hist: Ply[], you: Color, goal: 'win' | 'draw'): PracticalVerdict | undefined {
  if (pos.isCheckmate()) return pos.turn === you ? { result: 'slipped', why: 'Checkmate: you’re mated.' } : { result: 'done', why: 'Checkmate.' };
  const drawn = pos.isStalemate()
    ? 'Stalemate'
    : pos.isInsufficientMaterial()
      ? 'Not enough material left to mate'
      : hist.filter((p) => keyOf(p.pos) === keyOf(pos)).length >= 3
        ? 'The same position a third time'
        : pos.halfmoves >= 100
          ? 'Fifty moves without a capture or a pawn move'
          : undefined;
  if (!drawn) return undefined;
  return goal === 'draw' ? { result: 'done', why: `${drawn}: drawn. You held it.` } : { result: 'slipped', why: `${drawn}: it’s a draw, and the win is gone.` };
}

export function PracticalDrill({ drill, onBack, onNext, hasNext, practice, backLabel }: PracticalProps) {
  const settings = useSettings();
  const start = useMemo(() => startOf(drill.fen), [drill.fen]);
  const phone = useMediaQuery(PHONE_QUERY);
  const boardSize = useBoardScale('endgames');
  // (While you play, the background review of your games waits: one Stockfish at a time is enough.)
  useEffect(() => holdForReview(), []);
  const [quizDone, setQuizDone] = useState(!drill.line?.length);
  if (!start)
    return (
      <div className="col" style={{ gap: 10 }}>
        <button className="small" onClick={onBack} style={{ alignSelf: 'flex-start' }}>
          ← {practice?.backLabel ?? backLabel ?? 'Endgames'}
        </button>
        <div className="panel">This position can’t be played: it isn’t a legal position that’s still going.</div>
      </div>
    );
  if (!quizDone) return <LineQuiz start={start} line={drill.line!} title={drill.title} onDone={() => setQuizDone(true)} onSkip={() => setQuizDone(true)} />;
  return <Practical key={drill.fen} start={start} drill={drill} elo={settings.endgameElo} timedOn={settings.endgameClock} phone={phone} boardSize={boardSize} onBack={onBack} onNext={onNext} hasNext={hasNext} practice={practice} backLabel={backLabel} />;
}

function Practical({
  start,
  drill,
  elo,
  timedOn,
  phone,
  boardSize,
  onBack,
  onNext,
  hasNext,
  practice,
  backLabel: backName,
}: PracticalProps & { start: Chess; elo: number; timedOn: boolean; phone: boolean; boardSize: ReturnType<typeof useBoardScale> }) {
  const you = start.turn;
  const goalText = practice?.goalText ?? `${sideName(you)} to play and ${drill.goal}`;
  const backLabel = practice?.backLabel ?? backName ?? 'Endgames';
  const reviewing = (drill.progress?.tries ?? 0) > 0;
  // A computer: the board as big as the window allows, the side column right beside it.
  const exerciseBoard = useExerciseBoard();
  const [asked, setAsked] = useState(!reviewing);
  const [line, setLine] = useState<Ply[]>([{ pos: start }]);
  const [evals, setEvals] = useState<number[]>([]);
  // The try just kept (opened first in the analysis board's Review tab).
  const [lastTry, setLastTry] = useState<string>();
  const [verdict, setVerdict] = useState<PracticalVerdict>();
  const [feedback, setFeedback] = useState<{ kind: 'info' | 'good' | 'bad' | 'done'; text: string }>({ kind: 'info', text: `${goalText}. ${opponentText(elo)}.` });
  const [thinking, setThinking] = useState(false);
  const [arrow, setArrow] = useState<string>();
  const [hint, setHint] = useState(false);
  const [helped, setHelped] = useState(false);
  const [analysis, setAnalysis] = useState(false);
  const [error, setError] = useState<string>();
  const wrongAnswer = useRef(false);
  const late = useRef(false);
  const cur = line[line.length - 1];
  const yourTurn = cur.pos.turn === you;
  const over = !!verdict;
  const playing = asked && !over && !analysis;
  const timed = timedOn && timedNow(drill.progress);
  const clock = useDrillClock(timed, playing && yourTurn && !thinking, clockFor({ practical: true }));
  const yourMoves = line.filter((_, i) => i > 0 && line[i - 1].pos.turn === you).length;
  const startPly = (start.fullmoves - 1) * 2 + (start.turn === 'black' ? 1 : 0);
  const layout = useBoardLayout();
  // Today's study, for the hand-off once it's over: with the part done, on to today's next part (as at the end of
  // every exercise); else on to the next drill.
  // (An endgame from your own games belongs to your games' part of the day; the rest to study.)
  const part = drill.game ? 'games' : 'study';
  const today = useTodayOn(part);
  const handOn = over && !!today?.partDone;

  useEffect(() => {
    if (clock.out && !over) {
      late.current = true;
      setFeedback({ kind: 'bad', text: practice ? 'Out of time. Play on.' : 'Out of time. Play on, but it comes back tomorrow.' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clock.out]);

  const finish = (v: PracticalVerdict, opts: { gaveUp?: boolean; final?: Ply[] } = {}) => {
    setVerdict(v);
    setThinking(false);
    const clean = v.result === 'done' && !helped && !wrongAnswer.current && !late.current && !opts.gaveUp;
    if (practice) {
      setFeedback({ kind: v.result === 'done' ? 'done' : 'bad', text: `${v.why} ${v.result === 'done' ? 'Well played.' : 'Start again for another go, or go over it on the analysis board.'}` });
      return;
    }
    void recordTry(drill.id, clean, drill.progress);
    // Kept for its review, your moves judged afterwards (the tablebase, else Stockfish) in the background.
    void saveTry(
      {
        drillId: drill.id,
        title: drill.title,
        fen: makeFen(start.toSetup()),
        you,
        goal: drill.goal,
        moves: (opts.final ?? line).slice(1).map((p) => p.uci!),
        at: Date.now(),
        result: opts.gaveUp ? 'given up' : v.result,
      },
      { judge: true },
    ).then(setLastTry);
    const tail = clean
      ? 'Clean: it comes back in a while.'
      : v.result === 'done'
        ? `${helped ? 'You had help' : late.current ? 'You ran out of time' : 'You got the result wrong first'}, so it comes back tomorrow.`
        : 'It comes back tomorrow.';
    setFeedback({ kind: v.result === 'done' ? 'done' : 'bad', text: `${v.why} ${tail}` });
  };

  // After a move: did the board, or the tablebase (7 pieces or fewer, on your move), settle it?
  const settle = async (pos: Chess, hist: Ply[]): Promise<boolean> => {
    const b = boardEnd(pos, hist, you, drill.goal);
    if (b) {
      finish(b, { final: hist });
      return true;
    }
    if (pos.turn === you && pos.board.occupied.size() <= TB_PIECES) {
      try {
        const tb = await probe(makeFen(pos.toSetup()));
        const v = practicalByTablebase(outcomeOf(tb.category), drill.goal);
        if (v) {
          finish(v, { final: hist });
          return true;
        }
      } catch {
        // The tablebase didn't answer: play on.
      }
    }
    return false;
  };

  // Their move: Stockfish at your chosen strength. Its evaluation of the position you left it is the
  // verdict's measure.
  useEffect(() => {
    if (!playing || yourTurn) return;
    let off = false;
    setThinking(true);
    const fen = makeFen(cur.pos.toSetup());
    opponentMove(fen, elo).then(async (r) => {
      if (off) return;
      if (!r) {
        setThinking(false);
        return setError('Stockfish didn’t answer. Try again.');
      }
      const nextEvals = r.eval ? [...evals, evalFor(r.eval, you)] : evals;
      setEvals(nextEvals);
      const v = practicalVerdict(nextEvals, drill.goal, yourMoves, you);
      if (v) return finish(v);
      const played = playUci(cur.pos, r.uci);
      if (!played) {
        setThinking(false);
        return setError('Stockfish’s move didn’t fit the board.');
      }
      const after = [...line, { pos: played.pos, uci: played.uci, san: played.san }];
      setLine(after);
      setThinking(false);
      if (!(await settle(played.pos, after))) setFeedback({ kind: 'info', text: `${played.san}. Your move.` });
    });
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line.length, playing, yourTurn, error]);

  const onMove = async (uci: string) => {
    if (!playing || !yourTurn || thinking) return;
    const played = playUci(cur.pos, uci);
    if (!played) return;
    clock.add();
    setArrow(undefined);
    const after = [...line, { pos: played.pos, uci: played.uci, san: played.san }];
    setLine(after);
    setFeedback({ kind: 'info', text: `${played.san}. Stockfish is thinking…` });
    await settle(played.pos, after);
  };
  const showMove = async () => {
    setHelped(true);
    const r = await bestMoveFor(makeFen(cur.pos.toSetup()));
    if (r) setArrow(r.uci);
  };
  const takeBack = () => {
    // Back to your last move (and their reply).
    let i = line.length - 1;
    while (i > 0 && line[i - 1].pos.turn !== you) i--;
    if (i <= 0) return;
    setHelped(true);
    const kept = line.slice(0, i);
    setLine(kept);
    // One evaluation per reply of theirs: keep those to the moves still on the board.
    setEvals(evals.slice(0, kept.filter((_, j) => j > 0 && kept[j - 1].pos.turn === you).length));
    setArrow(undefined);
    setFeedback({ kind: 'info', text: 'Taken back (it won’t count as clean). Your move.' });
  };
  const restart = () => {
    setLine([{ pos: start }]);
    setEvals([]);
    setVerdict(undefined);
    setArrow(undefined);
    setError(undefined);
    late.current = false;
    clock.reset();
    setFeedback({ kind: 'info', text: `${goalText}. From the start again.` });
  };
  const giveUp = () => finish({ result: 'slipped', why: 'Given up.' }, { gaveUp: true });

  if (analysis)
    return (
      <EndgameAnalysis
        title={drill.title}
        start={start}
        moves={line.slice(1).map((p) => ({ uci: p.uci!, tag: 'mine' as const }))}
        slip={false}
        orientation={you}
        startPly={startPly}
        gameMove={drill.game?.played}
        backLabel="Back"
        onClose={() => setAnalysis(false)}
        review={practice ? undefined : { drillId: drill.id, tryId: lastTry, open: over }}
      />
    );

  const sans = line.slice(1).map((p) => p.san!);
  const fromGame = drill.game && (
    <>
      {drill.game.kind === 'hold' ? 'It was about level here and you lost the game' : 'You were clearly winning here and didn’t win the game'}
      {drill.game.clock !== undefined ? <> (you had {fmtSeconds(drill.game.clock)} on your clock)</> : null}. You played <span className="nowrap"><b>{drill.game.played}</b> <EndgameMark e={drill} /></span>
      {over && drill.game.best[0] ? <>; Stockfish preferred {drill.game.best[0]}</> : null}.{' '}
      <a href={href(`games/${encodeURIComponent(drill.game.id)}`, { ply: String(drill.game.ply) })}>Open the game</a>
    </>
  );
  const boardEl = (
    <Board pos={cur.pos} orientation={you} interactive={playing && yourTurn && !thinking} lastMove={cur.uci} onMove={(u) => void onMove(u)} arrows={arrow ? [{ uci: arrow, brush: 'green' }] : undefined} />
  );
  const lastEval = evals[evals.length - 1];
  // What to do and how it went, as the frame's feedback sheet says it: the result to say first, then how it's going.
  const sayKind: SheetKind = !asked ? 'info' : feedback.kind === 'bad' ? 'bad' : feedback.kind === 'done' || feedback.kind === 'good' ? 'good' : 'info';
  const say = !asked ? (
    <AskFirst
      side={you}
      goal={drill.goal}
      onDone={(a) => {
        wrongAnswer.current = !a.ok;
        setAsked(true);
        setFeedback({ kind: a.ok ? 'good' : 'bad', text: `${a.text} ${opponentText(elo)}.` });
      }}
    />
  ) : (
    feedback.text
  );
  const info = (
    <>
      {error && (
        <div className="error small row" style={{ gap: 8 }}>
          <span>{error}</span>
          <button className="small" onClick={() => setError(undefined)}>
            Try again
          </button>
        </div>
      )}
      {thinking && !over && <div className="muted small">Stockfish is thinking…</div>}
      {/* (On a phone the moves are under the board.) */}
      {!phone && sans.length > 0 && <div className="mono small">{formatLine(sans, startPly)}</div>}
      {over && lastEval !== undefined && Math.abs(lastEval) < 10_000 && <div className="muted small">Stockfish’s last evaluation: {whiteSide(you === 'white' ? lastEval : -lastEval)}.</div>}
      {hint && drill.hint && <div className="note small">{drill.hint}</div>}
      {drill.progress?.note && asked && <div className="note small">Your note: <PositionText text={drill.progress.note} pos={start} orientation={you} /></div>}
      {helped && !over && <div className="muted small">With help, this try won’t count as clean.</div>}
      {over && drill.game && !practice && <EndgameOnce e={drill} />}
      {over && drill.game && (
        <DrillNote initial={drill.progress?.note} prompt="What went wrong in the game, and what’s the plan here?" onSave={(t) => saveEndgameNote(drill.id, t)} />
      )}
      {over && (handOn ? <TodayNext after={part} panel button={false} className="pz-part-done" /> : <TodayNext after={part} className="small" />)}
    </>
  );
  const helpButtons = [
    playing && yourTurn && (
      <button key="move" className="small" onClick={() => void showMove()} disabled={thinking} title="Stockfish’s best move here (then it isn’t clean)">
        Show a move
      </button>
    ),
    drill.hint && !hint && (
      <button key="hint" className="small" onClick={() => setHint(true)}>
        Hint
      </button>
    ),
  ];
  // Take back: beside the main button, as on every board (then it isn't clean).
  const canTakeBack = playing && yourMoves > 0;
  const takeBackButton = canTakeBack && (
    <button key="back" className="small" onClick={takeBack} disabled={thinking} title="Take your last move back (then it isn’t clean)">
      Take back
    </button>
  );
  const moreButtons = [
    // (Once it's over, Next is the main button.)
    !over && hasNext && (
      <button key="skip" className="small ghost" onClick={onNext} title="Leave this one for now and play the next drill">
        Next drill
      </button>
    ),
    playing && (
      <button key="give-up" className="small ghost" onClick={giveUp}>
        Give up
      </button>
    ),
    <button key="restart" className="small ghost" onClick={restart}>
      Start again
    </button>,
    drill.editHref && (
      <a key="edit" className="btn small ghost" href={drill.editHref}>
        Edit the position
      </a>
    ),
  ];
  const goOver = over && (
    <button key="over" className={phone ? '' : 'small'} onClick={() => setAnalysis(true)}>
      Go over it
    </button>
  );

  // The same buttons for a phone's layout (Settings → Board): Next or Start again at the end, Go over it, take back,
  // Help (a menu) at the far end, and ⋯ for the rest.
  const phoneActions: (BoardAction | false | undefined)[] = [
    over && handOn
      ? { id: 'continue', label: `${today!.label}${today!.next ? ' →' : ''}`, short: today!.next ? 'Continue' : 'Home', icon: BAR_ICONS.next, primary: true, onClick: () => goOn(today!) }
      : over && hasNext
      ? { id: 'next', label: 'Next', icon: BAR_ICONS.next, primary: true, onClick: onNext }
      : over
      ? { id: 'restart', label: 'Start again', icon: ACTION_ICONS.restart, primary: true, onClick: restart }
      : undefined,
    over && { id: 'analysis', label: 'Go over it', icon: ACTION_ICONS.analysis, onClick: () => setAnalysis(true) },
    // (Handing on to today's next part: the next drill is still a tap away.)
    over && handOn && hasNext && { id: 'next', label: 'Next drill', icon: ACTION_ICONS.restart, side: true, onClick: onNext },
    canTakeBack && { id: 'takeback', label: 'Take your last move back (then it isn’t clean)', short: 'Take back', icon: ACTION_ICONS.takeBack, disabled: thinking, onClick: takeBack },
    helpButtons.some(Boolean) && {
      id: 'help',
      label: 'Help',
      icon: BAR_ICONS.hint,
      side: true,
      render: (style) => (
        <BoardMenu style={style} label="Help" icon={BAR_ICONS.hint}>
          {helpButtons}
        </BoardMenu>
      ),
    },
  ];

  // The frame's bar, the same on every exercise screen (Study lit: practice from Positional is study too).
  const frameBar = (
    <FrameBar
      part={part}
      back={{ label: backLabel, onClick: onBack }}
      title={`Endgame · ${drill.title}`}
      extras={<ClockFace clock={clock} running={playing && yourTurn} />}
      settings={<EndgameFrameSettings practical />}
    />
  );
  if (phone)
    return (
      <div className="col puzzles phone endgame-drill">
        <div className="pz-live">
          {frameBar}
          <div className={`puzzle-phone endgame-phone bb-${layout}`}>
            <div className="pp-board" ref={boardSize.boardRef} style={{ '--board-scale': boardSize.scale } as CSSProperties}>
              {boardEl}
            </div>
            {boardSize.grip}
            <BoardRow layout={layout} line={sans.length ? formatLine(sans, startPly) : <span className="muted">No moves yet</span>} actions={phoneActions} menu={moreButtons} />
            <FeedbackSheet kind={sayKind} say={say} bodyClass="pp-info" main={layout === 'compact' && <SheetMain actions={phoneActions} />}>
              {info}
              {fromGame && <div className="muted small">{fromGame}</div>}
            </FeedbackSheet>
            {layout !== 'compact' && <BoardBar layout={layout} actions={phoneActions} menu={moreButtons} />}
          </div>
        </div>
      </div>
    );

  return (
    <div className="col endgame-frame" style={{ gap: 8 }}>
      {frameBar}
    <div className="board-layout endgame-layout ex-layout" ref={exerciseBoard}>
      <div className="board-col col">{boardEl}</div>
      <div className="col endgame-side frame-side" style={{ gap: 10 }}>
        <div className="panel col" style={{ gap: 8 }}>
          <h2 style={{ margin: 0 }}>{drill.title}</h2>
          <div className="muted small">
            {goalText}. {opponentText(elo)}. Judged by the result: {drill.goal === 'win' ? 'get it clearly won (or down to a tablebase win)' : `hold it level for ${20} moves`}.
            {fromGame && <> {fromGame}</>}
            {drill.url && (
              <>
                {' '}
                <a href={drill.url} target="_blank" rel="noreferrer">
                  Where it’s from
                </a>
              </>
            )}
          </div>
        </div>
        {/* The frame's feedback sheet, right under it: what's happening, and the buttons of the moment. */}
        <FeedbackSheet
          kind={sayKind}
          say={say}
          main={
            <>
              {handOn && <TodayContinue after={part} className="btn primary small" />}
              {over && hasNext && (
                <button className={`small ${handOn ? '' : 'primary'}`} onClick={onNext}>
                  {handOn ? 'Next drill' : 'Next ▸'}
                </button>
              )}
              {goOver}
              {takeBackButton}
              {helpButtons}
              {moreButtons}
            </>
          }
        >
          {info}
        </FeedbackSheet>
      </div>
    </div>
    </div>
  );
}
