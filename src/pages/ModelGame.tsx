import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { PageProps } from '../App';
import { db } from '../db/db';
import { saveStudy, updateModelGame, useModelGame } from '../db/modelGames';
import { Board, type Arrow } from '../components/Board';
import { useBoardScale } from '../components/BoardGrip';
import { SIDE_BUTTONS_COL, SIDE_WHEEL } from '../components/PhoneStudio';
import { BoardBar, useBoardLayout } from '../components/BoardButtons';
import { BoardControls, StepButtons } from '../components/BoardControls';
import { modelGameNotesHref, modelGamesHref } from '../components/ModelGames';
import { ModelGameNotesPage } from './ModelGameNotes';
import { Empty } from '../components/ui';
import { MoveStrip, StripButton, useStripBeside } from '../components/MoveStrip';
import { San } from '../components/PieceIcon';
import { BAR_ICONS } from '../components/icons';
import { useSettings } from '../db/settings';
import { PHONE_QUERY, useActivityClock, useColorGraph, useMediaQuery } from '../hooks';
import { isStructureChapter, structureOfChapter } from '../lib/structurePractice';
import { saveNote, useStructureNote } from '../db/structureNotes';
import { appendPlan, planIdeas, planOf } from '../lib/modelGames';
import { checkGuess, engineLine, StopAsk, StopReveal, useStops } from '../components/ModelStops';
import { EVAL_GUESSES, evalWords, type StopNote } from '../lib/modelStudy';
import { saveStop } from '../db/modelGames';
import { formatEvalShort } from '../lib/review';
import { href } from '../router';
import { IdeasFields } from '../components/ModelGameIdeas';
import { GameNoteText, PositionText } from '../components/NoteText';
import type { Color } from '../lib/chess';
import { compactLine, moveNumberPrefix, playUci, positionsOf } from '../lib/chess';
import { RepGraph } from '../lib/graph';
import {
  countGuesses,
  followLines,
  gameUcis,
  guessAt,
  isYourPly,
  leavesOnYourMove,
  lichessGameUrl,
  positionAt,
  resultLabel,
  reveal,
  studyStart,
  type Marks,
  type ModelGame,
} from '../lib/modelGames';
import { typingIn } from '../lib/typing';
import type { Repertoire, RepMove } from '../lib/types';
import { scopeHref } from '../router';

/** "Carlsen, Magnus" → "Carlsen" (the masters database writes surname first). */
const shortName = (name: string) => name.split(',')[0].trim() || name;
const colorName = (c: ModelGame['color']) => (c === 'white' ? 'White' : 'Black');

/** #/model/<id>: playing a model game through, guessing your side's moves. */
export function ModelGamePage({ route }: PageProps) {
  const id = route.path[1];
  // #/model/<id>/notes: its moves, notes and variations.
  if (route.path[2] === 'notes') return <ModelGameNotesPage id={id} />;
  return <ModelGameStudyPage id={id} />;
}

function ModelGameStudyPage({ id }: { id: string }) {
  const game = useModelGame(id);
  const chapterId = game?.chapterId;
  // The chapter's lines: where the game leaves them, and whether a line of yours ends there.
  const chapter = useLiveQuery(async () => {
    if (!chapterId) return undefined;
    const rep = await db.repertoires.get(chapterId);
    const moves = rep ? await db.moves.where('repId').equals(rep.id).toArray() : [];
    return { chapterId, rep, moves };
  }, [chapterId]);
  const graph = useMemo(() => (chapter?.rep ? new RepGraph(chapter.rep.color, chapter.moves) : undefined), [chapter]);
  // Your moves in every chapter of this color (trained ones): a game can transpose into another
  // chapter's opening, and where it stops playing your moves is what counts.
  const allLines = useColorGraph(game?.color);
  if (game === null)
    return (
      <Empty>
        This model game isn't here any more.{' '}
        {isStructureChapter(id.split('|')[0]) ? <a href={href('positional')}>Back to Positional</a> : <a href={scopeHref()}>Back to your repertoire</a>}
      </Empty>
    );
  if (!game || chapter?.chapterId !== game.chapterId || !allLines) return <div className="muted">Loading…</div>;
  return <Study key={game.id} game={game} rep={chapter.rep} graph={graph} allLines={allLines} />;
}

type Feedback = { kind: 'good' | 'bad' | 'hint' | 'info'; text: ReactNode } | null;

function Study({ game, rep, graph, allLines }: { game: ModelGame; rep?: Repertoire; graph?: RepGraph; allLines: RepGraph }) {
  // (A strong game in one of your pawn structures, from Positional: positional study, and back there after.)
  const structure = structureOfChapter(game.chapterId);
  useActivityClock({ third: 'study', topic: structure ? 'positional' : 'openings', what: 'model-game', refId: game.id });
  const backName = structure ? 'Positional' : 'the chapter';
  const sans = game.sans;
  const len = sans.length;
  const follow = useMemo(() => (graph ? followLines(graph, sans) : { inLines: 0 }), [graph, sans]);
  // Where the game stops playing your moves (a game kept before they were checked, or your lines changed since).
  const off = useMemo(() => leavesOnYourMove(allLines, sans), [allLines, sans]);
  // Guessing starts past the opening you know: the branch it was found from and your lines (any
  // chapter's, after a transposition).
  const [start] = useState(() => studyStart(game, Math.max(follow.inLines, followLines(allLines, sans).inLines)));
  const ucis = useMemo(() => gameUcis(sans), [sans]);
  const [ply, setPly] = useState(start);
  const [marks, setMarks] = useState<Marks>({});
  const [ideasUnsaved, setIdeasUnsaved] = useState(false);
  // A move of yours the game played, shown with an arrow (after a wrong guess, or Show the move) and then made.
  const [shown, setShown] = useState<number | null>(null);
  const [view, setView] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(() =>
    start > 0
      ? {
          kind: 'info',
          text: structure ? (
            <>
              Played for you up to where your pawn structure appears, after {compactLine([sans[start - 1]], start - 1)}. Now guess {colorName(game.color)}'s moves: what's the plan here?
            </>
          ) : (
            <>The opening is played for you, up to {compactLine([sans[start - 1]], start - 1)}.</>
          ),
        }
      : null,
  );
  // The stops (lib/modelStudy): what you wrote at each this time, the ones answered or skipped, the one whose
  // move is being shown beside your words; and a wrong guess being checked by Stockfish.
  const stops = useStops(sans, start, game.color, game.engine?.evals, structure?.key);
  const stopAt = useMemo(() => new Map(stops.map((s) => [s.ply, s])), [stops]);
  const [stopNotes, setStopNotes] = useState<Record<number, Partial<StopNote>>>({});
  const notesRef = useRef(stopNotes);
  notesRef.current = stopNotes;
  const [asked, setAsked] = useState<ReadonlySet<number>>(new Set());
  const [revealAt, setRevealAt] = useState<number | null>(null);
  const revealAtRef = useRef(revealAt);
  revealAtRef.current = revealAt;
  const [checking, setChecking] = useState<number | null>(null);
  // A wrong guess, shown with an arrow beside the game's move.
  const [tried, setTried] = useState<{ ply: number; uci: string } | null>(null);
  const [flash, setFlash] = useState<'good' | 'bad' | 'hint' | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flashFor = (f: 'good' | 'bad' | 'hint') => {
    clearTimeout(flashTimer.current);
    setFlash(f);
    flashTimer.current = setTimeout(() => setFlash(null), 600);
  };
  useEffect(() => () => clearTimeout(flashTimer.current), []);

  const done = ply >= len;
  const yours = !done && isYourPly(ply, game.color);
  const looking = view !== null;
  const positions = useMemo(() => positionsOf(sans), [sans]);
  const pos = useMemo(() => positionAt(sans, ply), [sans, ply]);
  const viewPos = useMemo(() => (view === null ? undefined : positionAt(sans, view)), [sans, view]);
  const counts = countGuesses(marks);
  const you = shortName(game.color === 'white' ? game.white : game.black);
  const stop = yours && shown === null && !looking && !(ply in marks) && !asked.has(ply) ? stopAt.get(ply) : undefined;
  // At a stop: Stockfish's line there, found while you think (shown beside your words after the move; once a stop,
  // and kept when it comes in after you've moved on).
  const asking = useRef(new Set<number>());
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  useEffect(() => {
    if (!stop || asking.current.has(ply)) return;
    asking.current.add(ply);
    const at = ply;
    void engineLine(positionAt(sans, at)).then((r) => {
      if (!mounted.current || !r) return;
      const note = { ...notesRef.current[at], engine: r.eval, line: r.line };
      setStopNotes((n) => ({ ...n, [at]: { ...n[at], engine: r.eval, line: r.line } }));
      // Already answered and moved on: kept with what you wrote.
      const s = stopAt.get(at);
      if (s && (note.eval || note.plan) && revealAtRef.current !== at && asking.current.has(-at - 1)) void saveStop(game.id, at, { ...note, kind: s.kind, at: Date.now() });
    });
  }, [stop, ply, sans]);

  // The other side's moves play by themselves, and so does a move of yours once it's been shown. Not
  // while you look back.
  useEffect(() => {
    if (done || looking || revealAt !== null || checking !== null || (yours && shown !== ply)) return;
    const t = setTimeout(
      () => {
        setPly(ply + 1);
        setShown(null);
      },
      yours ? (marks[ply] === 'good' ? 2200 : 1300) : ply === start ? 450 : 650,
    );
    return () => clearTimeout(t);
  }, [ply, yours, shown, done, looking, start, revealAt, checking, marks]);

  const moveLabel = (p: number) => compactLine([sans[p]], p);
  const onMove = (uci: string) => {
    if (!yours || shown !== null || looking || stop || checking !== null) return;
    const r = playUci(pos, uci);
    if (!r) return;
    const g = guessAt(game, ply, r.san, marks);
    const atStop = stopAt.has(ply);
    if (g.right) {
      setMarks(g.marks);
      flashFor('good');
      setFeedback({ kind: 'good', text: <b>✓ {moveLabel(ply)}</b> });
      if (atStop) {
        setShown(ply);
        setRevealAt(ply);
      } else setPly(ply + 1);
      return;
    }
    // Not the game's move: Stockfish says whether it's about as good (lib/modelStudy GOOD_GUESS).
    const at = ply;
    setChecking(at);
    setTried({ ply: at, uci });
    setFeedback({ kind: 'info', text: <>Checking {r.san} with Stockfish…</> });
    void checkGuess(pos, uci, ucis[at]).then((v) => {
      setChecking(null);
      setMarks((m) => (at in m ? m : { ...m, [at]: v?.good ? 'good' : 'missed' }));
      flashFor(v?.good ? 'good' : 'bad');
      // (Both evaluations, White's view: yours, then the game's.)
      const evals = v ? ` (${r.san} ${formatEvalShort(v.guess)}, the game's ${formatEvalShort(v.game)})` : '';
      setFeedback(
        v?.good
          ? {
              kind: 'good',
              text: (
                <>
                  <b>✓ {r.san} is about as good</b> as the game's <b>{moveLabel(at)}</b>
                  {evals}.
                </>
              ),
            }
          : {
              kind: 'bad',
              text: (
                <>
                  <b>✗ {r.san}.</b> The game went <b>{moveLabel(at)}</b>
                  {evals || '.'}
                  {v ? '.' : ''}
                </>
              ),
            },
      );
      setShown(at);
      if (atStop) setRevealAt(at);
    });
  };
  const showMove = () => {
    if (!yours || shown !== null || looking || stop || checking !== null) return;
    setMarks((m) => reveal(m, ply));
    setShown(ply);
    if (stopAt.has(ply)) setRevealAt(ply);
    flashFor('hint');
    setFeedback({
      kind: 'hint',
      text: (
        <>
          The game went <b>{moveLabel(ply)}</b>.
        </>
      ),
    });
  };
  const skipToEnd = () => {
    setView(null);
    setShown(null);
    setRevealAt(null);
    setPly(len);
  };
  // A stop's questions answered (kept with the game as you go), or skipped.
  const stopDone = (skip = false) => {
    const s = stopAt.get(ply);
    if (!s) return;
    setAsked((a) => new Set(a).add(ply));
    if (!skip) void saveStop(game.id, ply, { ...stopNotes[ply], kind: s.kind, at: Date.now() });
  };
  const continueFromStop = () => {
    const at = revealAt;
    if (at === null) return;
    const note = stopNotes[at];
    const s = stopAt.get(at);
    if (s && note && (note.eval || note.plan)) void saveStop(game.id, at, { ...note, kind: s.kind, at: Date.now() });
    // (Stockfish's line, if it comes after this, is kept with it then: marked by -ply-1.)
    asking.current.add(-at - 1);
    setRevealAt(null);
    setShown(null);
    setTried(null);
    setPly(at + 1);
  };

  // The end: when you studied it and how many moves you guessed (once; the plan is saved with Save).
  const savedRef = useRef(false);
  useEffect(() => {
    if (!done || savedRef.current) return;
    savedRef.current = true;
    const c = countGuesses(marks);
    if (c.total) void updateModelGame(game.id, { studiedAt: Date.now(), guesses: { right: c.right, total: c.total, ...(c.good ? { good: c.good } : {}) } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);

  // Looking back through the moves: read-only; stepping forward to where you are takes you back to play.
  const stepBack = useCallback(() => setView((v) => Math.max(0, (v ?? ply) - 1)), [ply]);
  const stepForward = useCallback(() => setView((v) => (v === null || v + 1 >= ply ? null : v + 1)), [ply]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepBack();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepForward();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stepBack, stepForward]);

  const phone = useMediaQuery(PHONE_QUERY);
  // The buttons around the board (Settings → Board): at the strip's end (compact) or in a bar at the foot.
  const layout = useBoardLayout();
  const bars = layout !== 'compact';
  const boardSize = useBoardScale('model', () => {
    // (Soft stops where the move strip just fits beside the board: buttons under it, or in a column of their own.)
    const w = phoneBox.current?.clientWidth;
    return w ? [w - 8 - SIDE_WHEEL, ...(bars ? [] : [w - 8 - SIDE_WHEEL - 8 - SIDE_BUTTONS_COL])] : [];
  });
  // On a phone, the move strip beside the board when it's small enough (on your thumb's side), else under it.
  const phoneBox = useRef<HTMLDivElement>(null);
  const { beside, wide: besideWide } = useStripBeside(phoneBox, boardSize.boardRef);
  const thumbRight = useSettings().thumbRight;

  const arrows: Arrow[] =
    shown !== null && !looking && ucis[shown]
      ? [...(tried?.ply === shown && tried.uci !== ucis[shown] ? [{ uci: tried.uci, brush: marks[shown] === 'good' ? 'blue' : 'red' } as Arrow] : []), { uci: ucis[shown], brush: 'green' }]
      : [];
  const board = (
    <Board
      pos={viewPos ?? pos}
      orientation={game.color}
      interactive={yours && shown === null && !looking && !stop && checking === null}
      lastMove={(view ?? ply) > 0 ? ucis[(view ?? ply) - 1] : undefined}
      onMove={onMove}
      arrows={arrows}
      flash={looking ? undefined : flash}
    />
  );

  const back = modelGamesHref(game.chapterId);
  const result = resultLabel(game.result);
  const players = (short: boolean) => (
    <>
      <span className={`keep-case ${game.color === 'white' ? 'mg-you' : ''}`}>{short ? shortName(game.white) : game.white}</span>
      {!short && game.whiteElo ? <span className="mg-elo"> {game.whiteElo}</span> : null} –{' '}
      <span className={`keep-case ${game.color === 'black' ? 'mg-you' : ''}`}>{short ? shortName(game.black) : game.black}</span>
      {!short && game.blackElo ? <span className="mg-elo"> {game.blackElo}</span> : null}
    </>
  );
  const resultChip = <span className={`mg-result ${game.winner === game.color ? 'won' : game.winner ? 'lost' : ''}`}>{result}</span>;

  // The moves so far: yours green when guessed, red when missed; the opening played for you dimmed.
  const moveList = ply ? (
    sans.slice(0, ply).map((san, i) => {
      const n = moveNumberPrefix(i);
      const cls = [i < start ? 'mg-book' : '', marks[i] === 'right' ? 'mg-right' : marks[i] === 'good' ? 'mg-good' : marks[i] === 'missed' ? 'mg-missed' : '', view !== null && i >= view ? 'line-later' : '']
        .filter(Boolean)
        .join(' ');
      return (
        <span key={i} className={cls || undefined} onClick={() => setView(i + 1 >= ply ? null : i + 1)}>
          {i ? ' ' : ''}
          {n ? `${n} ` : ''}
          <San san={san} white={i % 2 === 0} />
        </span>
      );
    })
  ) : (
    <span className="muted">Starting position</span>
  );

  // Under the board on a computer: the studio's move buttons (start, back, forward, back to where you are).
  const navBar = (
    <>
      <BoardControls
        moves={
          <StepButtons
            first={() => setView(0)}
            back={stepBack}
            forward={stepForward}
            last={() => setView(null)}
            atStart={!ply || view === 0}
            atEnd={!looking}
            firstTitle="Start of the game"
            lastTitle="Back to where you are"
          />
        }
      />
      {looking && <span className="muted small">Looking back. ▶ or ⏭ to carry on.</span>}
    </>
  );

  // The note on the move just played (a course's pasted in, or yours): once it's on the board, never before. While
  // you guess your next move it waits behind a tap (a note can give the plan away).
  const notePly = (looking ? view! : ply) - 1;
  const note = notePly >= 0 ? game.notes?.[notePly] : notePly === -1 ? game.intro : undefined;
  const [noteOpen, setNoteOpen] = useState<number | null>(null);
  const noteWaits = yours && shown === null && !looking && noteOpen !== notePly;
  const stopBox = stop ? (
    <div className="feedback info">
      <StopAsk
        stop={stop}
        note={stopNotes[ply] ?? {}}
        before={pos}
        onChange={(n) => setStopNotes((all) => ({ ...all, [ply]: n }))}
        onDone={() => stopDone()}
        onSkip={() => stopDone(true)}
      />
    </div>
  ) : revealAt !== null && revealAt === ply ? (
    <div className={`feedback ${feedback?.kind ?? ''}`}>
      <StopReveal before={positions[revealAt]} you={game.color} note={stopNotes[revealAt] ?? {}} played={sans[revealAt]} ply={revealAt} verdict={feedback?.text} onContinue={continueFromStop} />
    </div>
  ) : null;
  const feedbackBox = stopBox ?? (
    <div className={`feedback ${feedback?.kind ?? ''}`}>
      {phone && looking && <div className="muted small">Looking back. Turn the moves to the last (or ⌄) to carry on.</div>}
      {feedback && <div style={{ marginBottom: 4 }}>{feedback.text}</div>}
      {note &&
        (noteWaits ? (
          <div>
            <button className="linklike small" onClick={() => setNoteOpen(notePly)}>
              Read the note on {notePly >= 0 ? moveLabel(notePly) : 'the game'}
            </button>
          </div>
        ) : (
          <div className="mg-study-note small">
            {notePly >= 0 && <b>{moveLabel(notePly)}</b>} <GameNoteText text={note} positions={positions} ply={notePly} orientation={game.color} />
          </div>
        ))}
      {yours && shown === null && !looking && checking === null && (
        <>
          <b>
            Your move: what did <span className="keep-case">{you}</span> play?
          </b>
          {off?.ply === ply && (
            <div className="small warn-text">
              Your lines play {off.yours.map((x) => compactLine([x], ply)).join(' or ')} here, so from this move on the game isn't your line.
            </div>
          )}
          {!counts.total && (
            <div className="muted small">
              Say the idea behind it to yourself, then make the move. A move Stockfish rates about as good as the game's counts too; at {stops.length} key moments the game stops for your
              evaluation and plan.
            </div>
          )}
          {asked.has(ply) && stopNotes[ply]?.plan && <div className="muted small">Your plan: <PositionText text={stopNotes[ply]!.plan!} pos={pos} orientation={game.color} /></div>}
        </>
      )}
      {!yours && !done && !feedback && <span className="muted">…</span>}
    </div>
  );
  const end = done && <EndOfGame onUnsaved={setIdeasUnsaved} game={game} guesses={counts} follow={follow} back={back} chapterName={structure ? 'Positional' : rep?.name} structure={structure} stopNotes={stopNotes} />;
  const actions = (
    <div className="row train-actions">
      {done ? (
        <a className={`btn ${ideasUnsaved ? '' : 'primary'}`} href={back}>
          Back to {backName}
        </a>
      ) : (
        <>
          <button onClick={showMove} disabled={!yours || shown !== null || looking || !!stop || checking !== null}>
            Show the move
          </button>
          <button className="small" onClick={skipToEnd} title="Play the rest of the game without guessing">
            Skip to end
          </button>
        </>
      )}
      <span className="spacer" />
      <span className="muted small nowrap" title="Your side's moves: guessed right · missed">
        ✓ {counts.right} · ✗ {counts.total - counts.right}
      </span>
      {phone && !done && (
        <a className="btn small" href={back}>
          End
        </a>
      )}
    </div>
  );

  // On a phone: the game's moves as the builder's strip (yours green when guessed, red when missed, the
  // opening played for you dimmed), with slim buttons beside it; no bottom bar.
  const phoneStrip = (vertical: boolean) => (
    <MoveStrip
      vertical={vertical}
      moves={sans.slice(0, ply).map((san, i) => ({
        san,
        className: [i < start ? 'mg-book' : '', marks[i] === 'right' ? 'mg-right' : marks[i] === 'good' ? 'mg-good' : marks[i] === 'missed' ? 'mg-missed' : '', view !== null && i >= view ? 'later' : ''].filter(Boolean).join(' ') || undefined,
      }))}
      current={view ?? ply}
      onSelect={(n) => setView(n >= ply ? null : n)}
      onBack={stepBack}
      onForward={stepForward}
      canBack={ply > 0 && view !== 0}
      canForward={looking}
    />
  );
  // (The main one under the strip, where the thumb comes from; the rest above it.)
  const phoneButtons = (
    <div className="ps-strip-buttons ps-main">
      {done ? (
        <a className={`strip-btn ${ideasUnsaved ? '' : 'primary'}`} href={back} title={`Back to ${backName}`} aria-label={`Back to ${backName}`}>
          {BAR_ICONS.next}
        </a>
      ) : (
        <StripButton icon={BAR_ICONS.hint} label="Show the move" onClick={showMove} disabled={!yours || shown !== null || looking || !!stop || checking !== null} />
      )}
    </div>
  );
  const phoneExtras = !done && (
    <div className="ps-strip-buttons ps-extras">
      <StripButton icon={BAR_ICONS.skip} label="Skip to end: play the rest of the game without guessing" onClick={skipToEnd} />
      <a className="strip-btn" href={back} title={`End: back to ${backName}`} aria-label="End">
        {BAR_ICONS.end}
      </a>
    </div>
  );
  // The bottom-bar layouts: the same buttons named, End in ⋯, and the arrows, in a bar at the foot.
  const bar = bars && (
    <BoardBar
      layout={layout}
      className="tp-bar"
      steps={{
        first: () => setView(0),
        back: stepBack,
        forward: stepForward,
        last: () => setView(null),
        canBack: ply > 0 && view !== 0,
        canForward: looking,
        firstTitle: 'Start of the game',
        lastTitle: 'Back to where you are',
      }}
      actions={
        done
          ? [{ id: 'back', label: `Back to ${backName}`, short: structure ? 'Positional' : 'The chapter', icon: BAR_ICONS.next, primary: !ideasUnsaved, href: back }]
          : [
              { id: 'show', label: 'Show the move', short: 'Show move', icon: BAR_ICONS.hint, onClick: showMove, disabled: !yours || shown !== null || looking || !!stop || checking !== null },
              { id: 'skip', label: 'Skip to end: play the rest of the game without guessing', short: 'Skip to end', icon: BAR_ICONS.skip, side: true, onClick: skipToEnd },
            ]
      }
      menu={!done && <button onClick={() => (window.location.href = back)}>End: back to the chapter</button>}
    />
  );
  if (phone)
    return (
      <div className={`train-phone mg-phone bb-${layout} ${done ? 'mg-done' : ''}`} ref={phoneBox}>
        <div className="tp-status">
          <div className="row">
            <a className="small ghost back-btn top-back" href={back} title={`Back to ${backName}`} aria-label={`Back to ${backName}`}>
              ‹
            </a>
            <b className="mg-title">{players(true)}</b>
            <span className="spacer" />
            <span className="muted small nowrap" title="Your side's moves: guessed right · missed">
              ✓ {counts.right} ✗ {counts.total - counts.right}
            </span>
            {resultChip}
            {game.year ? <span className="muted small">{game.year}</span> : null}
          </div>
        </div>
        <div className={`tp-board-row ${beside ? (thumbRight ? 'right' : 'left') : ''}`}>
          {/* Beside a smaller board: the move strip on your thumb's side, its buttons above it; with room for both, the
              buttons in a column on the board's other side, low down (the board nearer your thumb), as in the builder. */}
          {beside && besideWide && !bars && (
            <div className="tp-far-buttons">
              {phoneExtras}
              {phoneButtons}
            </div>
          )}
          <div className="tp-board" ref={boardSize.boardRef} style={{ '--board-scale': boardSize.scale } as CSSProperties}>
            {board}
          </div>
          {beside && (
            <div className="tp-side-strip">
              {!besideWide && !bars && phoneExtras}
              {!besideWide && !bars && phoneButtons}
              {phoneStrip(true)}
            </div>
          )}
        </div>
        {boardSize.grip}
        {!beside && (
          <div className="tp-strip">
            {phoneStrip(false)}
            {!bars && phoneExtras}
            {!bars && phoneButtons}
          </div>
        )}
        <div className="tp-info">
          {/* The moves played for you, whole. */}
          {!end && start > 0 && (
            <div className="mono small muted mg-opening">
              {compactLine(sans.slice(0, start), 0)}
            </div>
          )}
          {end || feedbackBox}
        </div>
        {bar}
      </div>
    );

  return (
    <div className="board-layout">
      <div className="board-col col">
        {board}
        {navBar}
      </div>
      <div className="col">
        <div className="panel">
          <div className="row">
            <h2 style={{ margin: 0, flex: '1 1 0', minWidth: 0 }}>{players(false)}</h2>
            <a className="btn small" href={modelGameNotesHref(game.id)} title="Its notes and variations: another move anywhere in the game, and what you make of it">
              Notes
            </a>
            <a className="btn small" href={back}>
              End
            </a>
          </div>
          <div className="mg-meta" style={{ marginTop: 6 }}>
            {resultChip}
            {game.year ? <span>{game.year}</span> : null}
            <span>Model game{rep ? ` for ${rep.name}` : ''}</span>
            <span>You guess {colorName(game.color)}'s moves</span>
          </div>
        </div>
        <div className="panel">
          <h3>Moves</h3>
          <div className="mono mg-moves">{moveList}</div>
        </div>
        {end || feedbackBox}
        {actions}
      </div>
    </div>
  );
}

/**
 * The end of the game: how many moves you guessed, what it teaches in two or three ideas (kept with the game as
 * its plan, one idea a line, and, when the game went to the end of one of your lines, on that line's end too),
 * and the game on Lichess for the engine check.
 */
function EndOfGame({
  game,
  onUnsaved,
  guesses,
  follow,
  back,
  chapterName,
  structure,
  stopNotes,
}: {
  game: ModelGame;
  /** Whether there are ideas written and not saved: Save has the screen's green then, not the way back. */
  onUnsaved: (unsaved: boolean) => void;
  guesses: { right: number; total: number; good?: number };
  /** What you wrote at the stops this time. */
  stopNotes: Record<number, Partial<StopNote>>;
  follow: { inLines: number; lineEnd?: RepMove };
  back: string;
  chapterName?: string;
  /** A strong game in one of your pawn structures: the plan can go to your plan for those pawns too. */
  structure?: { color: Color; key: string };
}) {
  const lineEnd = follow.lineEnd;
  const [ideas, setIdeas] = useState(() => planIdeas(game.plan));
  const plan = planOf(ideas) ?? '';
  // On by default where your line has no plan yet (a line end without one is on your to-do list).
  const [toLine, setToLine] = useState(() => !!lineEnd && !lineEnd.plan?.trim());
  const note = useStructureNote(structure?.color ?? 'white', structure?.key ?? '');
  const [toNote, setToNote] = useState(true);
  const [saved, setSaved] = useState(false);
  const unsaved = !saved && !!plan.trim();
  useEffect(() => onUnsaved(unsaved), [onUnsaved, unsaved]);
  const save = async (noLesson = false) => {
    if (noLesson) {
      await saveStudy(game.id, { plan: '', guesses });
      setSaved(true);
      return;
    }
    await saveStudy(game.id, { plan, guesses, lineEnd: toLine && lineEnd ? lineEnd.id : undefined });
    // Onto your plan for these pawns (after what it says), the one Positional asks you to recall.
    if (structure && toNote && plan.trim() && !note?.plan.includes(plan.trim())) await saveNote(structure.color, structure.key, appendPlan(note?.plan, plan.trim()) ?? plan.trim());
    setSaved(true);
  };
  const where = lineEnd ? compactLine([lineEnd.san], follow.inLines - 1) : '';
  return (
    <div className="feedback mg-end">
      <div>
        <b>Game over: {resultLabel(game.result)}.</b>{' '}
        {guesses.total
          ? `You found ${guesses.right} of ${guesses.total} of ${colorName(game.color)}'s moves${guesses.good ? ` (${guesses.good} of them another move about as good as the game's)` : ''}.`
          : ''}
      </div>
      <StopsRecap game={game} notes={stopNotes} />
      <div className="col" style={{ gap: 4 }}>
        <b className="small">What this game teaches, if anything: two or three ideas</b>
        <span className="muted small">
          How does it help you {structure ? 'with these pawns' : 'play this opening'}? A sentence each. Nothing clear? That's fine: a wrong lesson is worse than none.
        </span>
        <IdeasFields
          ideas={ideas}
          onChange={(next) => {
            setIdeas(next);
            setSaved(false);
          }}
        />
      </div>
      {structure && (
        <label className="check small">
          <input type="checkbox" checked={toNote} onChange={(e) => (setToNote(e.target.checked), setSaved(false))} />
          <span>
            Also add them to your plan for these pawns <span className="muted">(Positional{note?.plan ? ', after what it says' : ''}: it comes back to recall)</span>
          </span>
        </label>
      )}
      {lineEnd && (
        <label className="check small">
          <input type="checkbox" checked={toLine} onChange={(e) => (setToLine(e.target.checked), setSaved(false))} />
          <span>
            Also make them the plan at the end of your line <span className="muted">(after {where}{lineEnd.plan?.trim() ? ', after the plan it has' : ''})</span>
          </span>
        </label>
      )}
      <div className="row">
        <button className="primary small" onClick={() => void save()} disabled={saved || !plan.trim()}>
          {saved ? 'Saved ✓' : 'Save'}
        </button>
        {!saved && (
          <button className="small" onClick={() => void save(true)}>
            No clear lesson
          </button>
        )}
        <a className="small" href={lichessGameUrl(game)} target="_blank" rel="noreferrer" title="Check the game with the engine">
          Analyze on Lichess
        </a>
        {saved && (
          <a className="small" href={back}>
            Back to {chapterName ?? 'the chapter'}
          </a>
        )}
      </div>
    </div>
  );
}

/** The stops of this play-through: your evaluation and plan beside Stockfish's, and the move played. */
function StopsRecap({ game, notes }: { game: ModelGame; notes: Record<number, Partial<StopNote>> }) {
  const plies = Object.keys(notes)
    .map(Number)
    .filter((p) => notes[p].eval || notes[p].plan)
    .sort((a, b) => a - b);
  if (!plies.length) return null;
  const label = (k?: string) => EVAL_GUESSES.find((e) => e.key === k)?.label ?? '—';
  return (
    <div className="col" style={{ gap: 4 }}>
      <b className="small">Your stops</b>
      {plies.map((p) => {
        const n = notes[p];
        const sf = n.engine ? evalWords(n.engine) : undefined;
        return (
          <div key={p} className="small mg-stop-line">
            <b>{compactLine([game.sans[p]], p)}</b> · you: {label(n.eval)}
            {n.engine ? (
              <span className={sf === n.eval ? 'good-text' : 'muted'}>
                {' '}
                (Stockfish {formatEvalShort(n.engine)}
                {sf === n.eval ? ', the same' : ''})
              </span>
            ) : null}
            {n.plan ? <span className="muted"> · {n.plan}</span> : null}
          </div>
        );
      })}
      <a className="small" href={href('library')}>
        More model games
      </a>
    </div>
  );
}
