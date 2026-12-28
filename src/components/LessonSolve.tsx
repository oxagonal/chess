/**
 * One position of a video lesson, solved before its answer is watched (pages/Watch): whose move it is, when the video doesn't
 * say; the line written to the end, as in Win back (PuzzleSolver, the critical variations checked with it); then, after a
 * miss, the four questions, on the endgames' own analysis board (its Your tries tab). Each try is kept with its lines and
 * answers. The solution is worked out by Stockfish and the tablebase (services/lessons), not taken from the video.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Board } from './Board';
import { EndgameAnalysis } from './EndgameAnalysis';
import { FeedbackSheet, FrameBar, FrameSettings, useExerciseBoard, type FrameBack } from './ExerciseFrame';
import { LessonTag } from './LessonTag';
import { PuzzleSolver, type SolverSnapshot } from './PuzzleSolver';
import { fmtDate } from './ui';
import { PHONE_QUERY, useMediaQuery } from '../hooks';
import { keyOf, moveNumberPrefix, playUci, type Color } from '../lib/chess';
import { tryMoments, type EndgameTry } from '../lib/endgameTries';
import { lessonPos, tryDrill, turned, turnOf, type Stop } from '../lib/lessons';
import type { LessonPart, PartTag } from '../lib/lessonPart';
import type { LichessPuzzle } from '../lib/puzzle';
import { watchUrl } from '../lib/videoMatch';
import { formatTimestamp } from '../lib/videoText';
import { answerFor, judgeLessonMove, lessonTry, readyAnswer, saveLessonTry, type Answer } from '../services/lessons';
import { punishingLine } from '../services/tactics';

const sideName = (c: Color) => (c === 'white' ? 'White' : 'Black');

/* ---- a half-written line, kept while you're away from it (this tab) ---- */
const KEPT = 'tabiya:lessonSolve';
interface Kept {
  drillId: string;
  at: number;
  snap: SolverSnapshot;
  /** Its try, once it's over and kept. */
  tryId?: string;
}
function kept(drillId: string): Kept | undefined {
  try {
    const k = JSON.parse(sessionStorage.getItem(KEPT) ?? 'null') as Kept | null;
    return k?.drillId === drillId ? k : undefined;
  } catch {
    return undefined;
  }
}
function keep(k: Kept | null) {
  try {
    if (k) sessionStorage.setItem(KEPT, JSON.stringify(k));
    else sessionStorage.removeItem(KEPT);
  } catch {
    /* not kept across a reload */
  }
}

/** "Your tries: ✗ Dec 20, ✓ Dec 27" */
function TriesNote({ tries }: { tries: readonly EndgameTry[] }) {
  if (!tries.length) return null;
  return (
    <span className="muted small">
      Your tries before:{' '}
      {tries.slice(-5).map((t, i) => (
        <span key={t.id}>
          {i > 0 && ', '}
          <span className={t.result === 'done' ? 'good-text' : 'bad-text'}>{t.result === 'done' ? '✓' : '✗'}</span> {fmtDate(t.at)}
        </span>
      ))}
    </span>
  );
}

interface LessonSolveProps {
  video: string;
  title: string;
  stop: Stop;
  /** "Position 3 of 9". */
  place: string;
  /** This position's tries before this one (oldest first). */
  tries: readonly EndgameTry[];
  /** Opened from the video as it played: done, it goes on. */
  playing: boolean;
  /** Opened by itself, from the list of positions missed before. */
  alone?: boolean;
  /** Its tag, shown once it's over. */
  tag: PartTag;
  onTag: (p: LessonPart | undefined) => void;
  /** An answer was given (right or not): the lesson's time counts now, under this part. */
  onAnswered: (p: LessonPart) => void;
  onSide: (turn: 'w' | 'b') => void;
  /** Not one to solve: the video doesn't stop here again. */
  onRemove: () => void;
  /** Left before it's done. */
  onBack: () => void;
  /** Done: on with the video. */
  onDone: () => void;
}

export function LessonSolve(p: LessonSolveProps) {
  const { stop } = p;
  const [answer, setAnswer] = useState<Answer | undefined>(() => readyAnswer(stop.key));
  const [failed, setFailed] = useState(false);
  const work = useCallback(() => {
    let off = false;
    setFailed(false);
    answerFor(stop.key).then(
      (a) => !off && setAnswer(a),
      () => !off && setFailed(true),
    );
    return () => {
      off = true;
    };
  }, [stop.key]);
  useEffect(() => {
    setAnswer(readyAnswer(stop.key));
    return work();
  }, [stop.key, work]);
  const you = turnOf(stop.key) ?? 'white';
  const other = turned(stop.key);
  // Whose move it is: asked when the video doesn't say, and when the side that would be to move is lost anyway (the
  // more likely mistake), once, before anything is written.
  const doubt = !stop.sure && other ? 'unsaid' : answer?.lost && other && !stop.told ? 'lost' : undefined;
  const [asking, setAsking] = useState(doubt === 'unsaid');
  const [written, setWritten] = useState(false);
  const ask = asking || (doubt === 'lost' && !written && !p.tries.length);

  const back: FrameBack = p.alone
    ? { label: 'Lessons', onClick: p.onBack, title: 'Back to your lessons (what you wrote is kept)' }
    : { label: 'The video', onClick: p.onBack, title: 'Back to the video (what you wrote is kept)' };
  const bar = (
    <FrameBar
      part="study"
      back={back}
      title={p.place}
      detail={p.title}
      settings={
        <FrameSettings label="This position">
          {other && (
            <button
              className="small"
              onClick={() => {
                setAsking(false);
                p.onSide(you === 'white' ? 'b' : 'w');
              }}
            >
              {sideName(you === 'white' ? 'black' : 'white')} to move instead
            </button>
          )}
          <button className="small" onClick={p.onRemove}>
            Don’t stop here
          </button>
          <span className="muted small">The video doesn’t stop at it any more. You can put it back in the video’s list of positions.</span>
        </FrameSettings>
      }
    />
  );
  if (ask)
    return (
      <SideAsk
        bar={bar}
        stop={stop}
        lost={doubt === 'lost'}
        onSide={(t) => {
          setAsking(false);
          p.onSide(t);
        }}
      />
    );
  return <Solve key={stop.key} {...p} bar={bar} answer={answer} failed={failed} onAgain={work} onWritten={() => setWritten(true)} />;
}

/** An exercise screen's outside, on a phone or a computer. */
function Frame({ bar, children }: { bar: ReactNode; children: ReactNode }) {
  const phone = useMediaQuery(PHONE_QUERY);
  if (phone)
    return (
      <div className="col puzzles phone">
        <div className="pz-live">
          <div className="col pz-session">
            {bar}
            {children}
          </div>
        </div>
      </div>
    );
  return (
    <div className="col puzzles">
      <div className="col pz-session lesson-solve">
        {bar}
        {children}
      </div>
    </div>
  );
}

function SideAsk({ bar, stop, lost, onSide }: { bar: ReactNode; stop: Stop; lost: boolean; onSide: (t: 'w' | 'b') => void }) {
  const phone = useMediaQuery(PHONE_QUERY);
  const exerciseBoard = useExerciseBoard();
  const pos = useMemo(() => lessonPos(stop.key)!, [stop.key]);
  const board = <Board pos={pos} orientation="white" interactive={false} />;
  const side = sideName(turnOf(stop.key) ?? 'white');
  const sheet = (
    <FeedbackSheet
      kind="info"
      say={<b>Whose move is it?</b>}
      bodyClass={phone ? 'pp-info' : ''}
      main={
        <>
          <button onClick={() => onSide('w')}>White</button>
          <button onClick={() => onSide('b')}>Black</button>
        </>
      }
    >
      <span className="small muted">{lost ? `With ${side} to move, ${side} is lost whatever they play, so it may be the other side’s move.` : 'A position set up on the board doesn’t say. It’s kept for next time.'}</span>
    </FeedbackSheet>
  );
  return (
    <Frame bar={bar}>
      {phone ? (
        <div className="puzzle-phone bb-compact">
          <div className="pp-board" style={{ '--board-scale': 1 } as CSSProperties}>
            {board}
          </div>
          {sheet}
        </div>
      ) : (
        <div className="board-layout ex-layout" ref={exerciseBoard}>
          <div className="board-col col">{board}</div>
          <div className="col frame-side">{sheet}</div>
        </div>
      )}
    </Frame>
  );
}

function Solve({
  video,
  title,
  stop,
  tries,
  playing,
  alone,
  tag,
  onTag,
  onAnswered,
  onDone,
  bar,
  answer,
  failed,
  onAgain,
  onWritten,
}: LessonSolveProps & { bar: ReactNode; answer?: Answer; failed: boolean; onAgain: () => void; onWritten: () => void }) {
  const drillId = tryDrill(video, stop);
  const from = useMemo(() => lessonPos(stop.key)!, [stop.key]);
  const you = turnOf(stop.key) ?? 'white';
  const [start] = useState(() => kept(drillId));
  // (The tries before this one: this one's own joins them once it's over.)
  const [before] = useState(() => tries.filter((t) => t.id !== start?.tryId));
  const puzzle = useMemo<LichessPuzzle>(
    () => ({ game: { id: drillId, pgn: '', players: [{ color: 'white', name: 'White' }, { color: 'black', name: 'Black' }] }, puzzle: { id: drillId, rating: 0, solution: [], themes: [], initialPly: 0 } }),
    [drillId],
  );
  const [saved, setSaved] = useState<EndgameTry | undefined>(() => tries.find((t) => t.id === start?.tryId));
  const saving = useRef(!!start?.tryId);
  const last = useRef<Kept | undefined>(start);
  // Over and left: nothing to pick up again.
  useEffect(
    () => () => {
      if (last.current?.snap.phase === 'done') keep(null);
    },
    [],
  );
  // What each move of yours came to, as it was judged: kept with the try.
  const verdicts = useRef(new Map<string, Awaited<ReturnType<typeof judgeLessonMove>>>());
  const judgeAlt = useCallback(async (key: string, uci: string, expected?: string) => {
    const v = await judgeLessonMove(key, uci, expected ?? (key === stop.key ? readyAnswer(key)?.solution[0] : undefined));
    verdicts.current.set(`${key}|${uci}`, v);
    return v;
  }, [stop.key]);

  const saveTry = async (snap: SolverSnapshot) => {
    const at = Date.now();
    const wrong = snap.won ? undefined : snap.wrong?.split(' ').slice(1);
    let mark = undefined;
    if (wrong?.length) {
      let pos = from;
      for (const uci of wrong.slice(0, -1)) pos = (playUci(pos, uci)?.pos as typeof from | undefined) ?? pos;
      const key = keyOf(pos);
      const uci = wrong[wrong.length - 1];
      // (Not judged by itself: a move that let the line slip further on.)
      const v = verdicts.current.get(`${key}|${uci}`) ?? (await judgeLessonMove(key, uci, undefined).catch(() => undefined));
      mark = v && { ...v.mark, judgement: v.mark.judgement ?? ('mistake' as const) };
    }
    const t = lessonTry({ drillId, title: `${title} · ${formatTimestamp(stop.sec)}`, key: stop.key, goal: answer?.goal ?? 'draw', at, snap, mark });
    await saveLessonTry(t);
    if (t.result !== 'given up') onAnswered(answer?.part ?? 'positional');
    if (last.current) keep((last.current = { ...last.current, tryId: t.id }));
    setSaved(t);
  };
  const onKeep = (snap: SolverSnapshot) => {
    if (snap.tree.some(([, tags]) => tags.includes('mine'))) onWritten();
    keep((last.current = { drillId, at: Date.now(), snap, tryId: last.current?.tryId }));
    if (snap.phase === 'done' && !saving.current) {
      saving.current = true;
      void saveTry(snap);
    }
  };

  // The four questions, after a miss with a move to ask about.
  const [questions, setQuestions] = useState(false);
  const toAsk = saved && tryMoments(saved).length > 0;
  const done = () => {
    keep(null);
    last.current = undefined;
    onDone();
  };
  const goOn = alone ? 'Back to your lessons' : playing ? 'On with the video' : 'Back to the video';
  if (questions && saved) {
    const n = saved.moves.length;
    return (
      <EndgameAnalysis
        title={saved.title}
        start={from}
        moves={saved.moves.map((uci) => ({ uci, tag: 'mine' as const }))}
        orientation={you}
        startPly={you === 'white' ? 0 : 1}
        slip={n > 0}
        backLabel={goOn}
        onClose={done}
        review={{
          drillId,
          tryId: saved.id,
          open: true,
          front: true,
          finish: (close) => (
            <button className="small primary" onClick={close}>
              {goOn} →
            </button>
          ),
        }}
      />
    );
  }
  return (
    <Frame bar={bar}>
      <PuzzleSolver
        puzzle={puzzle}
        mode="write"
        report={false}
        review
        hideRating
        from={from}
        answer={answer?.solution ?? null}
        variations={answer?.variations}
        judgeAlt={judgeAlt}
        punish={punishingLine}
        prompt={<b>{sideName(you)} to move</b>}
        error={
          failed
            ? 'Stockfish couldn’t work this position out just now.'
            : undefined
        }
        kicker={
          failed ? (
            <button className="small" onClick={onAgain}>
              Try again
            </button>
          ) : (
            <span className="badge">{formatTimestamp(stop.sec)}</span>
          )
        }
        gameNote={
          <>
            {answer && answer.solution[0] && <SolutionWorth answer={answer} from={from} say={alone ? undefined : 'The video goes on to say why.'} />}
            {alone && (
              <a href={watchUrl(video, Math.floor(stop.sec))} target="_blank" rel="noreferrer">
                The video says why, from {formatTimestamp(stop.sec)}
              </a>
            )}
            <TriesNote tries={before} />
            <div className="row lesson-tag-row">
              <span className="muted">Counts as</span>
              <LessonTag tag={tag} onPick={onTag} />
            </div>
          </>
        }
        about="Checked by Stockfish and, with 7 pieces or fewer, the tablebase, not by what the video says next. Any move that holds counts."
        onResult={() => undefined}
        onNext={() => (toAsk ? setQuestions(true) : done())}
        nextLabel={toAsk ? 'The four questions →' : `${goOn} →`}
        saved={start?.snap}
        onKeep={onKeep}
      />
    </Frame>
  );
}

/** Above this many pieces nothing is only held or lost: a move is best. */
const ENDGAME_PIECES = 14;

/** "1.Kd6 wins." */
function SolutionWorth({ answer, from, say }: { answer: Answer; from: NonNullable<ReturnType<typeof lessonPos>>; say?: string }) {
  const san = playUci(from, answer.solution[0])?.san;
  if (!san) return null;
  return (
    <div>
      <b>
        {moveNumberPrefix(from.turn === 'white' ? 0 : 1, true)}
        {san}
      </b>{' '}
      {answer.goal === 'win' ? 'wins' : answer.lost ? 'holds out longest' : from.board.occupied.size() > ENDGAME_PIECES ? 'is best' : 'holds'}. {say}
    </div>
  );
}
