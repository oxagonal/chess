/**
 * Endgames (the study third): the endgames every player should be able to win or hold, and those from
 * your own games where you let one slip, played against perfect defence — Lichess's tablebase knows
 * every position with up to 7 pieces, so a move that lets the result slip is caught at once, with
 * the moves that would have kept it. Each drill comes back spaced: a clean finish waits longer, a
 * slip brings it back tomorrow. Time here counts as study (endgames) on the Plan tab.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Chess } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { db } from '../db/db';
import { useActivityClock, useNow } from '../hooks';
import { Board } from '../components/Board';
import { fmtDate } from '../components/ui';
import { ENDGAME_DRILLS, ENDGAME_GROUPS, type EndgameDrill } from '../data/endgames';
import { formatLine, keyOf, playUci, type Color } from '../lib/chess';
import { finished, isDue, judgeMove, outcomeOf, type EndgameProgress, type TbAnswer, type TbMove } from '../lib/endgame';
import { onScan, recordTry, scanGames, scanState, type ScanState } from '../services/endgames';
import { probe } from '../services/tablebase';
import { href } from '../router';

/** A drill to play: a classic one, or a position from your game. */
interface Playable {
  id: string;
  title: string;
  fen: string;
  goal: 'win' | 'draw';
  mate?: boolean;
  hint?: string;
  /** From your game: what you played there, and what kept it. */
  game?: NonNullable<EndgameProgress['game']>;
  progress?: EndgameProgress;
}

const sideName = (c: Color) => (c === 'white' ? 'White' : 'Black');
const turnOf = (fen: string): Color => (fen.split(' ')[1] === 'b' ? 'black' : 'white');
const goalText = (p: Pick<Playable, 'fen' | 'goal'>) => `${sideName(turnOf(p.fen))} to play and ${p.goal}`;

function fromDrill(d: EndgameDrill, progress?: EndgameProgress): Playable {
  return { id: d.id, title: d.title, fen: d.fen, goal: d.goal, mate: d.mate, hint: d.hint, progress };
}
function fromGame(p: EndgameProgress): Playable | undefined {
  if (!p.fen || !p.goal || !p.game) return undefined;
  return { id: p.id, title: `Against ${p.game.opponent}, ${fmtDate(p.game.playedAt)}`, fen: p.fen, goal: p.goal, game: p.game, progress: p };
}

export function EndgamesPage() {
  useActivityClock({ third: 'study', topic: 'endgames', what: 'endgames' });
  const rows = useLiveQuery(() => db.endgames.toArray(), []);
  const now = useNow();
  const [playing, setPlaying] = useState<Playable>();
  const scan = useScan();
  // Your new games' endgames are checked whenever you come here (each game once).
  useEffect(() => {
    void scanGames();
  }, []);
  const progress = useMemo(() => new Map((rows ?? []).map((r) => [r.id, r])), [rows]);
  const fromGames = useMemo(
    () => (rows ?? []).filter((r) => r.source === 'game' && r.fen).map(fromGame).filter((x): x is Playable => !!x).sort((a, b) => b.game!.playedAt - a.game!.playedAt),
    [rows],
  );
  const all = useMemo(() => [...fromGames, ...ENDGAME_DRILLS.map((d) => fromDrill(d, progress.get(d.id)))], [fromGames, progress]);
  // Next: what's due (your games' first), then the classics you haven't done, in order.
  const due = all.filter((p) => isDue(p.progress, now) || (p.game && !p.progress?.tries));
  const fresh = all.filter((p) => !p.game && !p.progress?.tries);
  const next = (skip?: string) => [...due, ...fresh].find((p) => p.id !== skip);

  if (!rows) return null;
  if (playing)
    return (
      <Player
        key={`${playing.id}|${playing.progress?.tries ?? 0}`}
        drill={{ ...playing, progress: progress.get(playing.id) }}
        onBack={() => setPlaying(undefined)}
        onNext={() => setPlaying(next(playing.id))}
        hasNext={!!next(playing.id)}
      />
    );

  const done = ENDGAME_DRILLS.filter((d) => (progress.get(d.id)?.clean ?? 0) > 0).length;
  return (
    <div className="col endgames-page" style={{ gap: 14 }}>
      <div className="row">
        <h1 style={{ margin: 0 }}>Endgames</h1>
        <span className="spacer" />
        {next() && (
          <button className="primary" onClick={() => setPlaying(next())}>
            {due.length ? `Practise ${due.length} due` : 'Start the next one'}
          </button>
        )}
      </div>
      <p className="muted" style={{ margin: 0 }}>
        The endgames worth knowing cold, played against perfect defence: Lichess’s tablebase knows every position with up to 7 pieces, so a move
        that lets the win (or the draw) slip is caught at once. Each comes back later, and sooner if you slipped. {done} of {ENDGAME_DRILLS.length} done
        cleanly at least once. Time here counts as study on the <a href={href('plan')}>Plan</a> tab.
      </p>

      <div className="panel col" style={{ gap: 8 }}>
        <div className="row">
          <h2 style={{ margin: 0 }}>From your games</h2>
          <span className="spacer" />
          {!scan.running && scan.error && (
            <button className="small" onClick={() => void scanGames()}>
              Try again
            </button>
          )}
        </div>
        <div className="muted small">
          {scan.running
            ? `Checking your games’ endgames… ${scan.done} of ${scan.total}${scan.found ? ` · ${scan.found} found` : ''}`
            : 'Your games of the last six months that got down to 7 pieces or fewer, checked against the tablebase. Where you let a win or a draw slip, you get the position to play again.'}
          {scan.error && <span className="error-text"> {scan.error}</span>}
        </div>
        {fromGames.length > 0 ? (
          <DrillList items={fromGames} now={now} onPlay={setPlaying} />
        ) : (
          !scan.running && <div className="muted small">{scan.total ? 'No slips in the games checked.' : 'Nothing yet.'}</div>
        )}
      </div>

      {ENDGAME_GROUPS.map((g) => (
        <div key={g} className="panel col" style={{ gap: 8 }}>
          <h2 style={{ margin: 0 }}>{g}</h2>
          <DrillList items={ENDGAME_DRILLS.filter((d) => d.group === g).map((d) => fromDrill(d, progress.get(d.id)))} now={now} onPlay={setPlaying} />
        </div>
      ))}
    </div>
  );
}

function useScan(): ScanState {
  const [s, setS] = useState(scanState());
  useEffect(() => onScan(setS), []);
  return s;
}

function DrillList({ items, now, onPlay }: { items: Playable[]; now: number; onPlay: (p: Playable) => void }) {
  return (
    <ul className="todo-list">
      {items.map((p) => {
        const pr = p.progress;
        const status = !pr?.tries ? (p.game ? 'new' : '') : isDue(pr, now) ? 'due' : pr.lastClean ? `✓ next ${fmtDate(pr.due ?? now)}` : `next ${fmtDate(pr.due ?? now)}`;
        return (
          <li key={p.id}>
            <span className="todo-what">
              <span>
                {p.title} {EXTRA[p.id] && <span className="muted small">{EXTRA[p.id]}</span>}
              </span>
              <span className="muted small">
                {goalText(p)}
                {p.game && <> · you played {p.game.played}</>}
                {pr?.tries ? ` · ${pr.clean} of ${pr.tries} clean` : ''}
                {status && (
                  <>
                    {' '}
                    · <span className={status === 'due' || status === 'new' ? 'warn-text' : ''}>{status}</span>
                  </>
                )}
              </span>
            </span>
            <button className={`small ${status === 'due' || status === 'new' ? 'primary' : ''}`} onClick={() => onPlay(p)}>
              Play
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Hard ones, marked in the list. */
const EXTRA: Record<string, string> = Object.fromEntries(ENDGAME_DRILLS.filter((d) => d.hard).map((d) => [d.id, '(hard)']));

/* ------------------------------------------------------------------ player */

interface Ply {
  pos: Chess;
  /** The move that led here (UCI) and its SAN. */
  uci?: string;
  san?: string;
}

type Feedback = { kind: 'info' | 'good' | 'bad' | 'done'; text: string };

function Player({ drill, onBack, onNext, hasNext }: { drill: Playable; onBack: () => void; onNext: () => void; hasNext: boolean }) {
  const start = useMemo(() => {
    const setup = parseFen(drill.fen);
    return setup.isOk ? Chess.fromSetup(setup.value).unwrap() : Chess.default();
  }, [drill.fen]);
  const you = start.turn;
  const [line, setLine] = useState<Ply[]>([{ pos: start }]);
  const [tb, setTb] = useState<TbAnswer>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>({ kind: 'info', text: goalText(drill) + '.' });
  const [flash, setFlash] = useState<'good' | 'bad' | null>(null);
  const [slipped, setSlipped] = useState<{ keepers: TbMove[] }>();
  const [helped, setHelped] = useState(false);
  const [hint, setHint] = useState(false);
  const [arrow, setArrow] = useState<string>();
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string>();
  const clean = useRef(true);
  const ctrl = useRef<AbortController>(undefined);
  useEffect(() => {
    const c = new AbortController();
    ctrl.current = c;
    return () => c.abort();
  }, []);

  const cur = line[line.length - 1];
  const yourMoves = line.filter((_, i) => i > 0 && line[i - 1].pos.turn === you).length;

  // The tablebase's answer for the position you're to move in.
  useEffect(() => {
    if (cur.pos.turn !== you || over || slipped) return;
    let off = false;
    setBusy(true);
    probe(makeFen(cur.pos.toSetup()), ctrl.current?.signal)
      .then((a) => {
        if (off) return;
        setTb(a);
        setError(undefined);
        // A position from your game may have changed in meaning (never, but just in case): say what it is.
        const o = outcomeOf(a.category);
        if (line.length === 1 && o && o !== drill.goal) setFeedback({ kind: 'info', text: `${goalText(drill)} (the tablebase says it's a ${o} now).` });
      })
      .catch((e) => !off && (e as Error).name !== 'AbortError' && setError((e as Error).message))
      .finally(() => !off && setBusy(false));
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur, over, slipped]);

  const finish = (text: string) => {
    setOver(true);
    const ok = clean.current;
    void recordTry(drill.id, ok, drill.progress);
    setFeedback({
      kind: 'done',
      text: `${text} ${ok ? 'Clean. It comes back in a while to make sure it sticks.' : 'You slipped on the way, so it comes back tomorrow.'}`,
    });
  };

  const repeated = (pos: Chess, hist: Ply[]) => {
    const k = keyOf(pos);
    return hist.filter((p) => keyOf(p.pos) === k).length >= 3;
  };

  const onMove = async (uci: string) => {
    if (!tb || busy || over || slipped || cur.pos.turn !== you) return;
    const played = playUci(cur.pos, uci);
    if (!played) return;
    const j = judgeMove(tb, played.uci, drill.goal);
    const next = [...line, { pos: played.pos, uci: played.uci, san: played.san }];
    setLine(next);
    setArrow(undefined);
    if (!j.ok) {
      clean.current = false;
      setFlash('bad');
      setSlipped({ keepers: j.keepers });
      const now = j.now ? (j.now === 'loss' ? 'it loses' : j.now === 'draw' ? 'it’s only a draw' : 'still a win') : 'the tablebase can’t say';
      setFeedback({
        kind: 'bad',
        text: `${played.san} lets it slip: ${now} now. ${j.keepers.length ? `What kept the ${drill.goal}: ${j.keepers.slice(0, 4).map((m) => m.san).join(', ')}${j.keepers.length > 4 ? '…' : ''}.` : ''} Take it back and try again.`,
      });
      return;
    }
    setFlash('good');
    setTimeout(() => setFlash(null), 350);
    const doneText = finished({ pos: played.pos, you, goal: drill.goal, mateOnly: drill.mate, yourMoves: yourMoves + 1, promoted: uci.length === 5, repeated: repeated(played.pos, next) });
    if (doneText) return finish(doneText);
    setFeedback({ kind: 'good', text: j.keepers.length === 1 ? `${played.san}: the only move that keeps it.` : `${played.san} keeps it.` });
    // Their reply: the tablebase's best defence.
    setBusy(true);
    try {
      const theirs = await probe(makeFen(played.pos.toSetup()), ctrl.current?.signal);
      const reply = theirs.moves[0];
      if (!reply) return;
      await new Promise((r) => setTimeout(r, 350));
      const r = playUci(played.pos, reply.uci);
      if (!r) return;
      const after = [...next, { pos: r.pos, uci: r.uci, san: r.san }];
      setLine(after);
      const d = finished({ pos: r.pos, you, goal: drill.goal, mateOnly: drill.mate, yourMoves: yourMoves + 1, repeated: repeated(r.pos, after) });
      if (d) finish(d);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const takeBack = () => {
    // Back to your move before the slip.
    setLine(line.slice(0, -1));
    setSlipped(undefined);
    setFlash(null);
    setFeedback({ kind: 'info', text: `${goalText(drill)}. Try another move.` });
  };
  const restart = () => {
    setLine([{ pos: start }]);
    setSlipped(undefined);
    setOver(false);
    setArrow(undefined);
    setFlash(null);
    clean.current = true;
    setHelped(false);
    setFeedback({ kind: 'info', text: goalText(drill) + '.' });
  };
  const showMove = () => {
    const best = tb?.moves.find((m) => judgeMove(tb, m.uci, drill.goal).ok);
    if (!best) return;
    clean.current = false;
    setHelped(true);
    setArrow(best.uci);
  };

  const sans = line.slice(1).map((p) => p.san!);
  const startPly = (start.fullmoves - 1) * 2 + (start.turn === 'black' ? 1 : 0);
  return (
    <div className="board-layout endgame-layout">
      <div className="board-col col">
        <Board pos={cur.pos} orientation={you} interactive={!over && !slipped && !busy && cur.pos.turn === you} lastMove={cur.uci} onMove={onMove} flash={flash} arrows={arrow ? [{ uci: arrow, brush: 'green' }] : undefined} />
      </div>
      <div className="col endgame-side" style={{ gap: 10 }}>
        <div className="row">
          <button className="small ghost" onClick={onBack}>
            ← Endgames
          </button>
          <span className="spacer" />
          {hasNext && (
            <button className={`small ${over ? 'primary' : ''}`} onClick={onNext}>
              Next ▸
            </button>
          )}
        </div>
        <div className="panel col" style={{ gap: 8 }}>
          <h2 style={{ margin: 0 }}>{drill.title}</h2>
          <div className="muted small">
            {goalText(drill)}. The other side defends perfectly.
            {drill.game && (
              <>
                {' '}
                In the game you played <b>{drill.game.played}</b> here
                {drill.game.best.length ? (
                  <>
                    ; what kept it: {drill.game.best.slice(0, 4).join(', ')}
                    {drill.game.best.length > 4 ? '…' : ''}
                  </>
                ) : null}
                . <a href={href(`games/${encodeURIComponent(drill.game.id)}`, { ply: String(drill.game.ply) })}>Open the game</a>
              </>
            )}
          </div>
          <div className={`feedback ${feedback.kind === 'bad' ? 'bad' : feedback.kind === 'done' || feedback.kind === 'good' ? 'good' : ''}`}>{feedback.text}</div>
          {error && <div className="error small">{error}</div>}
          {busy && !error && <div className="muted small">…</div>}
          {sans.length > 0 && <div className="mono small">{formatLine(sans, startPly)}</div>}
          {hint && drill.hint && <div className="note small">{drill.hint}</div>}
          <div className="row" style={{ gap: 6 }}>
            {slipped && (
              <button className="primary small" onClick={takeBack}>
                Take back
              </button>
            )}
            {!over && !slipped && (
              <button className="small" onClick={showMove} disabled={!tb || busy} title="An arrow for a move that keeps it (then it isn't clean)">
                Show a move
              </button>
            )}
            {drill.hint && !hint && (
              <button className="small" onClick={() => setHint(true)}>
                Hint
              </button>
            )}
            <button className="small ghost" onClick={restart}>
              Start again
            </button>
          </div>
          {helped && !over && <div className="muted small">With help, this try won't count as clean.</div>}
        </div>
      </div>
    </div>
  );
}
