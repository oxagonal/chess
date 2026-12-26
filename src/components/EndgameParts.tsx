/**
 * Pieces of an endgame drill (pages/Endgames, components/PracticalDrill):
 * - the clock, once you know a drill (lib/endgame clockFor): the failure a club player actually has is
 *   knowing the Philidor and still missing it with seconds left (Studer);
 * - "What's the result, and how?" before your first move on a drill you've played before: knowing the
 *   verdict and the method is what lets you stop calculating (Naroditsky), and predicting before you
 *   look is what worked in the endgame experiments (De Bruin);
 * - your note after a position from your game: what went wrong, and the plan (de la Villa, Toth: ask why);
 * - going through the moves shown in a video before you play it out (guess your side's moves).
 */
import { useEffect, useRef, useState } from 'react';
import type { Chess } from 'chessops/chess';
import { Board } from './Board';
import { formatLine, playUci, type Color } from '../lib/chess';
import { BEST_DEFENSE, fmtClock, type DrillClock } from '../lib/endgame';
import { updateSettings, useSettings } from '../db/settings';
import { PHONE_QUERY, useMediaQuery } from '../hooks';
import { FrameSettings } from './ExerciseFrame';
import { ThumbChoice } from './ThumbChoice';
import { parseSan } from 'chessops/san';
import { makeUci } from 'chessops/util';

/* ------------------------------------------------------------------ clock */

export interface ClockState {
  on: boolean;
  /** Milliseconds left. */
  left: number;
  /** Ran out. */
  out: boolean;
  /** After each of your moves. */
  add: () => void;
  reset: () => void;
}

/** A clock that runs while `running` (your move), from `c.base` seconds, `c.inc` added after each move. */
export function useDrillClock(on: boolean, running: boolean, c: DrillClock): ClockState {
  const [left, setLeft] = useState(c.base * 1000);
  const [out, setOut] = useState(false);
  const leftRef = useRef(left);
  leftRef.current = left;
  useEffect(() => {
    if (!on || !running || out) return;
    let last = Date.now();
    const t = setInterval(() => {
      const now = Date.now();
      const next = Math.max(0, leftRef.current - (now - last));
      last = now;
      setLeft(next);
      if (next <= 0) setOut(true);
    }, 200);
    return () => clearInterval(t);
  }, [on, running, out]);
  return {
    on,
    left,
    out,
    add: () => !out && setLeft((l) => l + c.inc * 1000),
    reset: () => {
      setLeft(c.base * 1000);
      setOut(false);
    },
  };
}

export function ClockFace({ clock, running }: { clock: ClockState; running: boolean }) {
  if (!clock.on) return null;
  const low = clock.left < 10_000;
  return (
    <span className={`eg-clock ${running ? 'running' : ''} ${low ? 'low' : ''} ${clock.out ? 'out' : ''}`} role="timer" aria-label={`${fmtClock(clock.left)} left`}>
      {clock.out ? 'Time' : fmtClock(clock.left)}
    </span>
  );
}

/* ---------------------------------------------------- result and method first */

export interface AskAnswer {
  ok: boolean;
  /** What to say about it ("Right: a win, by building a bridge."). */
  text: string;
}

/**
 * Before your first move on a drill you've played before: what should the side to move get, and (a
 * classic) which method. A wrong answer means the try isn't clean (it comes back tomorrow), but you
 * still play it.
 */
export function AskFirst({ side, goal, method, onDone }: { side: Color; goal: 'win' | 'draw'; method?: { right: string; choices: string[] }; onDone: (a: AskAnswer) => void }) {
  const [verdict, setVerdict] = useState<'win' | 'draw'>();
  const sideName = side === 'white' ? 'White' : 'Black';
  const finish = (v: 'win' | 'draw', m?: string) => {
    const resultOk = v === goal;
    const methodOk = !method || m === method.right;
    const parts = [resultOk ? `Right: ${goal === 'win' ? 'a win' : 'a draw'}.` : `Not quite: it’s ${goal === 'win' ? 'a win' : 'a draw'}.`];
    if (method) parts.push(methodOk ? `And yes: ${method.right.charAt(0).toLowerCase()}${method.right.slice(1)}.` : `The method: ${method.right.charAt(0).toLowerCase()}${method.right.slice(1)}.`);
    if (!resultOk || !methodOk) parts.push('It comes back tomorrow, but play it out now.');
    onDone({ ok: resultOk && methodOk, text: parts.join(' ') });
  };
  return (
    <div className="eg-ask col" style={{ gap: 8 }}>
      {!verdict ? (
        <>
          <b>
            {sideName} to play. With best play, it’s…
          </b>
          <div className="row" style={{ gap: 8 }}>
            {(['win', 'draw'] as const).map((v) => (
              <button
                key={v}
                className="eg-choice"
                onClick={() => {
                  if (method) setVerdict(v);
                  else finish(v);
                }}
              >
                {v === 'win' ? `A win for ${sideName}` : 'A draw'}
              </button>
            ))}
          </div>
          <span className="muted small">Say it before you move: knowing the result is what lets you stop calculating.</span>
        </>
      ) : (
        <>
          <b>How?</b>
          <div className="col" style={{ gap: 6 }}>
            {method!.choices.map((m) => (
              <button key={m} className="eg-method" onClick={() => finish(verdict, m)}>
                {m}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- your note */

/** After a try: your words on what went wrong in the game and the plan (kept with the drill, shown next time). */
export function DrillNote({ initial, prompt, onSave }: { initial?: string; prompt: string; onSave: (text: string) => Promise<void> }) {
  const [text, setText] = useState(initial ?? '');
  const [saved, setSaved] = useState<string | undefined>(initial);
  const dirty = text.trim() !== (saved ?? '').trim();
  return (
    <div className="col eg-note-box" data-typing-with style={{ gap: 6 }}>
      <label className="small" htmlFor="eg-note">
        <b>{prompt}</b>
      </label>
      <textarea id="eg-note" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. I pushed the pawn too soon; first cut their king off, then push." />
      <div className="row" style={{ gap: 8 }}>
        <button
          className="small"
          disabled={!dirty}
          onClick={async () => {
            await onSave(text);
            setSaved(text);
          }}
        >
          {saved && !dirty ? 'Saved' : 'Save note'}
        </button>
        <span className="muted small">Shown before you play it next time.</span>
      </div>
    </div>
  );
}

/* --------------------------------------------- guess through the moves shown */

/**
 * The moves shown with a position (a video's line): you play your side's moves, the other side's are
 * played for you. A wrong move says so (try again, or see it); at the end, how many you found.
 */
export function LineQuiz({ start, line, title, onDone, onSkip }: { start: Chess; line: string[]; title: string; onDone: () => void; onSkip: () => void }) {
  const you: Color = start.turn;
  const [at, setAt] = useState(0);
  const [pos, setPos] = useState<Chess>(start);
  const [last, setLast] = useState<string>();
  const [flash, setFlash] = useState<'good' | 'bad' | null>(null);
  const [missed, setMissed] = useState(0);
  const [wrongHere, setWrongHere] = useState(0);
  const [shown, setShown] = useState<string>();
  const done = at >= line.length;
  const yourTurn = !done && pos.turn === you;
  const expected = !done ? parseSan(pos, line[at]) : undefined;
  const play = (uci: string) => {
    const r = playUci(pos, uci);
    if (!r) return;
    setPos(r.pos);
    setLast(r.uci);
    setAt((n) => n + 1);
    setWrongHere(0);
    setShown(undefined);
  };
  // Their moves, a moment after yours.
  useEffect(() => {
    if (done || yourTurn || !expected) return;
    const t = setTimeout(() => play(makeUci(expected)), 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, done, yourTurn]);
  const onMove = (uci: string) => {
    if (!yourTurn || !expected) return;
    if (uci === makeUci(expected) || uci.slice(0, 4) === makeUci(expected).slice(0, 4)) {
      setFlash('good');
      setTimeout(() => setFlash(null), 300);
      play(makeUci(expected));
    } else {
      setFlash('bad');
      setTimeout(() => setFlash(null), 400);
      if (!wrongHere) setMissed((m) => m + 1);
      setWrongHere((w) => w + 1);
    }
  };
  // (The line starts with your move: yours are every other one.)
  const yours = line.filter((_, i) => i % 2 === 0).length;
  const startPly = (start.fullmoves - 1) * 2 + (start.turn === 'black' ? 1 : 0);
  return (
    <div className="board-layout endgame-layout">
      <div className="board-col col">
        <Board pos={pos} orientation={you} interactive={yourTurn} lastMove={last} onMove={onMove} flash={flash} arrows={shown ? [{ uci: shown, brush: 'green' }] : undefined} />
      </div>
      <div className="col endgame-side" style={{ gap: 10 }}>
        <div className="row">
          <button className="small ghost" onClick={onSkip}>
            Skip to playing it
          </button>
        </div>
        <div className="panel col" style={{ gap: 8 }}>
          <h2 style={{ margin: 0 }}>{title}</h2>
          <div className="muted small">The moves shown with it: find your side’s, the others are played for you.</div>
          {done ? (
            <div className="feedback good">
              Found {yours - missed} of {yours} first time. Now play it out yourself, against best defense.
            </div>
          ) : (
            <div className={`feedback ${wrongHere ? 'bad' : ''}`}>
              {yourTurn ? (wrongHere ? 'Not the move shown. Try again, or see it.' : 'Your move: what was played here?') : 'Their move…'}
            </div>
          )}
          {at > 0 && <div className="mono small">{formatLine(line.slice(0, at), startPly)}</div>}
          <div className="row" style={{ gap: 6 }}>
            {done ? (
              <>
                <button className="primary small" onClick={onDone}>
                  Play it out
                </button>
                <button
                  className="small ghost"
                  onClick={() => {
                    setAt(0);
                    setPos(start);
                    setLast(undefined);
                    setMissed(0);
                  }}
                >
                  Go through it again
                </button>
              </>
            ) : (
              yourTurn &&
              wrongHere > 0 &&
              expected && (
                <button className="small" onClick={() => setShown(makeUci(expected))}>
                  Show it
                </button>
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * ⚙ on an endgame drill's bar: the clock for drills you know, how Stockfish defends a practical endgame
 * (`practical`), which thumb. The same as the Endgames page's settings, at hand while you play.
 */
export function EndgameFrameSettings({ practical = false }: { practical?: boolean }) {
  const s = useSettings();
  const phone = useMediaQuery(PHONE_QUERY);
  return (
    <FrameSettings label="Endgame settings">
      <b className="fb-pop-head">Endgame settings</b>
      <label className="check">
        <input type="checkbox" checked={s.endgameClock} onChange={(e) => void updateSettings({ endgameClock: e.target.checked })} />
        <span>
          <b>A clock for drills I know.</b> After 2 clean finishes in a row: a minute plus 3 seconds a move (more for the long ones). From the next drill.
        </span>
      </label>
      {practical && (
        <label className="field small">
          <span>How Stockfish defends (more than 7 pieces)</span>
          <select value={s.endgameElo >= BEST_DEFENSE ? BEST_DEFENSE : s.endgameElo} onChange={(e) => void updateSettings({ endgameElo: Number(e.target.value) })}>
            <option value={BEST_DEFENSE}>Its best moves (the most testing)</option>
            {[2400, 2200, 2000, 1800, 1600, 1400].map((e) => (
              <option key={e} value={e}>
                About {e} (small slips, never a hung piece)
              </option>
            ))}
          </select>
        </label>
      )}
      {phone && <ThumbChoice className="small" />}
    </FrameSettings>
  );
}
