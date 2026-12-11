/**
 * Endgames (the study third): the endgames every player should be able to win or hold, and those from
 * your own games where you let one slip, played against perfect defense — Lichess's tablebase knows
 * every position with up to 7 pieces, so a move that lets the result slip is caught at once, with
 * the moves that would have kept it. Each drill comes back spaced: a clean finish waits longer, a
 * slip brings it back tomorrow. Time here counts as study (endgames) on the Plan tab.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Chess } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { db } from '../db/db';
import { PHONE_QUERY, useActivityClock, useMediaQuery, useNow } from '../hooks';
import { Board } from '../components/Board';
import { useBoardScale } from '../components/BoardGrip';
import { EndgameAnalysis } from '../components/EndgameAnalysis';
import { MiniBoard } from '../components/MiniBoard';
import { fmtDate, MoreMenu } from '../components/ui';
import { ENDGAME_DRILLS, ENDGAME_GROUPS, type EndgameDrill } from '../data/endgames';
import { formatLine, keyOf, playUci, type Color } from '../lib/chess';
import { bestReplies, finished, isDue, judgeMove, keepersOf, outcomeOf, pieceCount, rankByDistance, repetitionAfter, REVIEW_DAYS, safestFirst, TB_PIECES, type EndgameProgress, type TbAnswer, type TbMove } from '../lib/endgame';
import { chooseReply, onScan, recordTry, scanCutShort, scanGames, scanState, variantOf, type ScanState } from '../services/endgames';
import { plainText, type Variant } from '../lib/endgameVariants';
import { holdBackground, probe, TablebaseError } from '../services/tablebase';
import { href, navigate, replaceHash } from '../router';
import { endgameHref, getDrill, keepDrill, type DrillSnapshot } from '../services/exercises';
import { TodayNext } from '../components/TodayCard';
import type { PageProps } from '../App';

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
/** Waiting this long for the tablebase's answer, the drill says it's slow. */
const SLOW_MS = 5000;
const turnOf = (fen: string): Color => (fen.split(' ')[1] === 'b' ? 'black' : 'white');
const goalText = (p: Pick<Playable, 'fen' | 'goal'>) => `${sideName(turnOf(p.fen))} to play and ${p.goal}`;

function fromDrill(d: EndgameDrill, progress?: EndgameProgress): Playable {
  return { id: d.id, title: plainText(d.title), fen: d.fen, goal: d.goal, mate: d.mate, hint: plainText(d.hint), progress };
}
function fromGame(p: EndgameProgress): Playable | undefined {
  if (!p.fen || !p.goal || !p.game) return undefined;
  return { id: p.id, title: `Against ${p.game.opponent}, ${fmtDate(p.game.playedAt)}`, fen: p.fen, goal: p.goal, game: p.game, progress: p };
}

/**
 * The list, or a drill: #/endgames?drill=<id> plays it, picking it up where you were if you'd left it
 * (services/exercises keeps its moves for the session); ?drill=next plays the next one due.
 */
export function EndgamesPage({ route }: PageProps) {
  useActivityClock({ third: 'study', topic: 'endgames', what: 'endgames' });
  const rows = useLiveQuery(() => db.endgames.toArray(), []);
  const now = useNow();
  const drillId = route.query.get('drill') ?? undefined;
  const scan = useScan();
  // Your new games' endgames are checked whenever you come here (each game once), once the page is up;
  // not on its own if the last check was cut off while it read them.
  const [held, setHeld] = useState(scanCutShort);
  useEffect(() => {
    if (held) return;
    const t = setTimeout(() => void scanGames(), 800);
    return () => clearTimeout(t);
  }, [held]);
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
  // "The next one": its own address in its place (the list if there's none).
  const nextId = rows && drillId === 'next' ? (next()?.id ?? '') : undefined;
  useEffect(() => {
    if (nextId !== undefined) replaceHash(nextId ? endgameHref(nextId) : href('endgames'));
  }, [nextId]);
  const setPlaying = useCallback((p: Playable) => navigate('endgames', { drill: p.id }), []);
  // Made again only when your progress changes (not on every step of the check of your games).
  const groups = useMemo(
    () => ENDGAME_GROUPS.map((g) => ({ name: g, id: `eg-${g.toLowerCase().replace(/[^a-z]+/g, '-')}`, items: ENDGAME_DRILLS.filter((d) => d.group === g).map((d) => fromDrill(d, progress.get(d.id))) })),
    [progress],
  );
  const playing = drillId && drillId !== 'next' ? all.find((p) => p.id === drillId) : undefined;

  if (!rows || drillId === 'next') return null;
  if (playing)
    return (
      <Player
        key={playing.id}
        drill={playing}
        onBack={() => {
          // Left on purpose: nothing to pick up again.
          keepDrill(null);
          navigate('endgames');
        }}
        onNext={() => {
          const n = next(playing.id);
          if (n) replaceHash(endgameHref(n.id));
        }}
        hasNext={!!next(playing.id)}
      />
    );

  const learned = (ps: Playable[]) => ps.filter((p) => (p.progress?.clean ?? 0) > 0).length;
  const classics = groups.flatMap((g) => g.items);
  const up = next();
  // Nothing due or new: when the first comes back.
  const back = up ? undefined : Math.min(...all.map((p) => p.progress?.due ?? Infinity));
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const sections = [{ name: 'From your games', id: 'eg-games', items: fromGames }, ...groups];
  return (
    <div className="col endgames-page" style={{ gap: 14 }}>
      <div>
        <a className="btn small ghost" href={href('puzzles')}>
          ‹ Exercises
        </a>
      </div>
      <div className="col" style={{ gap: 4 }}>
        <h1 style={{ margin: 0 }}>Endgames</h1>
        <p className="muted small" style={{ margin: 0 }}>
          Played against perfect defense from Lichess’s tablebase, so a move that lets the win or the draw slip is caught at once. Each one comes back
          later, and sooner if you slipped. Time here counts as study on the <a href={href('plan')}>Plan</a> tab.
        </p>
      </div>

      <div className="panel eg-hero">
        {up ? (
          <>
            <button className="eg-hero-board" onClick={() => setPlaying(up)} aria-label={`Play ${up.title}`}>
              <Thumb fen={up.fen} />
            </button>
            <div className="col eg-hero-text">
              <span className="eg-kicker">{isDue(up.progress, now) || (up.game && !up.progress?.tries) ? (up.game ? 'Up next · from your game' : 'Up next · due again') : 'Up next · new'}</span>
              <h2 style={{ margin: 0 }}>{up.title}</h2>
              <GoalChip p={up} />
              {up.game && <span className="muted small">You played {up.game.played} there.</span>}
              <div className="row eg-hero-actions">
                <button className="primary" onClick={() => setPlaying(up)}>
                  {due.length > 1 ? `Practice ${due.length} due` : 'Play'}
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="col eg-hero-text">
            <span className="eg-kicker">All caught up</span>
            <h2 style={{ margin: 0 }}>Nothing due</h2>
            <span className="muted small">{Number.isFinite(back) ? `The next one comes back ${fmtDate(back!)}.` : 'Every drill is done.'} Any of them can be played again below.</span>
          </div>
        )}
        <div className="eg-stats">
          <Stat value={`${learned(classics)}/${classics.length}`} label="learned" />
          <Stat value={String(due.length)} label="due" warn={due.length > 0} />
          <Stat value={String(fromGames.length)} label="from your games" />
        </div>
      </div>

      <nav className="row eg-jump" aria-label="Sections">
        {sections.map((s) => {
          const n = s.items.length;
          const k = learned(s.items);
          return (
            <button key={s.id} className="small chip-btn" onClick={() => jump(s.id)} style={{ '--p': n ? `${(100 * k) / n}%` : '0%' } as CSSProperties}>
              {s.name} <span className="muted">{n ? `${k}/${n}` : '0'}</span>
            </button>
          );
        })}
      </nav>

      <section className="col eg-section" id="eg-games">
        <SectionHead name="From your games" items={fromGames} learned={learned(fromGames)}>
          {!scan.running && (scan.error || held) && (
            <button
              className="small"
              onClick={() => {
                setHeld(false);
                void scanGames();
              }}
            >
              {held ? 'Check them now' : 'Try again'}
            </button>
          )}
        </SectionHead>
        <div className="muted small">
          {scan.running
            ? `Checking your games’ endgames…${scan.total ? ` ${scan.done} of ${scan.total}` : ''}${scan.found ? ` · ${scan.found} found` : ''}`
            : held
              ? 'The last check of your games was cut off before it finished, so it waits for you this time.'
              : 'Your games of the last six months that got down to 7 pieces or fewer. Where you let a win or a draw slip, the position is here to play again.'}
          {scan.error && <span className="error-text"> {scan.error}</span>}
        </div>
        {scan.running && <div className="eg-scan" style={{ '--p': scan.total ? `${(100 * scan.done) / scan.total}%` : '0%' } as CSSProperties} />}
        {fromGames.length > 0 ? (
          <DrillCards items={fromGames} now={now} onPlay={setPlaying} />
        ) : (
          !scan.running && <div className="muted small">{scan.total ? 'No slips in the games checked.' : 'Nothing yet.'}</div>
        )}
      </section>

      {groups.map((g) => (
        <section key={g.id} className="col eg-section" id={g.id}>
          <SectionHead name={g.name} items={g.items} learned={learned(g.items)} />
          <DrillCards items={g.items} now={now} onPlay={setPlaying} />
        </section>
      ))}
    </div>
  );
}

function useScan(): ScanState {
  const [s, setS] = useState(scanState());
  useEffect(() => onScan(setS), []);
  return s;
}

/**
 * The position, small (Black's at the bottom when Black is to play), in a box of its own size (CSS).
 * Only drawn while it's on or near the screen: the page has 50 and more of them, and every one at
 * once was more than a phone's Safari could hold (the page crashed).
 */
const positions = new Map<string, Chess | null>();
function Thumb({ fen }: { fen: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const near = useNearScreen(box);
  let pos = positions.get(fen);
  if (pos === undefined) {
    const setup = parseFen(fen);
    const p = setup.isOk ? Chess.fromSetup(setup.value) : undefined;
    pos = p?.isOk ? p.value : null;
    positions.set(fen, pos);
  }
  return (
    <span ref={box} className="eg-thumb-box">
      {near && pos && <MiniBoard pos={pos} orientation={turnOf(fen)} size="fill" />}
    </span>
  );
}

/** Whether the element is within a screen or so of what's shown (in the box that scrolls it). */
function useNearScreen(ref: RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    // On a phone the app scrolls inside .app, not the window: the margin has to be the scroller's.
    let root: HTMLElement | null = el.parentElement;
    while (root && !/(auto|scroll)/.test(getComputedStyle(root).overflowY)) root = root.parentElement;
    const io = new IntersectionObserver((es) => setNear(es[es.length - 1].isIntersecting), { root, rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return near;
}

/** "White to win", with a dot for the side. */
function GoalChip({ p }: { p: Pick<Playable, 'fen' | 'goal' | 'mate'> }) {
  const side = turnOf(p.fen);
  return (
    <span className="eg-goal">
      <i className={`eg-side ${side}`} />
      {sideName(side)} to {p.goal === 'draw' ? 'draw' : p.mate ? 'mate' : 'win'}
    </span>
  );
}

function Stat({ value, label, warn }: { value: string; label: string; warn?: boolean }) {
  return (
    <div className="eg-stat">
      <b className={warn ? 'warn-text' : undefined}>{value}</b>
      <span className="muted small">{label}</span>
    </div>
  );
}

function SectionHead({ name, items, learned, children }: { name: string; items: Playable[]; learned: number; children?: ReactNode }) {
  const n = items.length;
  return (
    <div className="eg-section-head">
      <div className="row" style={{ gap: 8 }}>
        <h2 style={{ margin: 0 }}>{name}</h2>
        <span className="spacer" />
        {n > 0 && <span className="muted small">{learned} of {n} learned</span>}
        {children}
      </div>
      {n > 0 && (
        <div className="eg-bar-track" role="progressbar" aria-valuemin={0} aria-valuemax={n} aria-valuenow={learned} aria-label={`${name}: ${learned} of ${n} learned`}>
          <div style={{ width: `${(100 * learned) / n}%` }} />
        </div>
      )}
    </div>
  );
}

/**
 * The drills, as cards: the position, what to do, and where you are with it: due or new, or how far
 * along the spacing it is (a pip per clean finish in a row, up to the longest wait) and when it's back.
 */
const DrillCards = memo(function DrillCards({ items, now, onPlay }: { items: Playable[]; now: number; onPlay: (p: Playable) => void }) {
  return (
    <div className="eg-cards">
      {items.map((p) => {
        const pr = p.progress;
        const tried = !!pr?.tries;
        const due = tried && isDue(pr, now);
        const fresh = !tried;
        const hard = ENDGAME_DRILLS.find((d) => d.id === p.id)?.hard;
        const pips = REVIEW_DAYS.length - 1;
        return (
          <button key={p.id} className={`eg-card${due || (fresh && p.game) ? ' due' : ''}`} onClick={() => onPlay(p)} title={tried ? `${pr!.clean} of ${pr!.tries} clean` : undefined}>
            <span className="eg-thumb">
              <Thumb fen={p.fen} />
            </span>
            <span className="eg-card-body">
              <span className="eg-card-title">
                {p.title}
                {hard && <span className="eg-tag">Hard</span>}
              </span>
              <GoalChip p={p} />
              {p.game && <span className="muted small">You played {p.game.played}</span>}
              <span className="eg-status">
                {due ? (
                  <span className="badge due">Due</span>
                ) : fresh ? (
                  p.game ? <span className="badge due">New</span> : <span className="faint small">Not tried yet</span>
                ) : (
                  <>
                    <span className="eg-pips" aria-label={`${Math.min(pr!.step, pips)} of ${pips}`}>
                      {Array.from({ length: pips }, (_, i) => (
                        <i key={i} className={i < pr!.step ? 'on' : ''} />
                      ))}
                    </span>
                    <span className="muted small">{pr!.lastClean ? 'Back' : 'Slipped · back'} {fmtDate(pr!.due ?? now)}</span>
                  </>
                )}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}, sameCards);

/** The same cards: drawn again only when one of them changed (each write stamps `modifiedAt`). */
function sameCards(a: { items: Playable[]; now: number; onPlay: unknown }, b: { items: Playable[]; now: number; onPlay: unknown }): boolean {
  return (
    a.now === b.now &&
    a.onPlay === b.onPlay &&
    a.items.length === b.items.length &&
    a.items.every((p, i) => {
      const q = b.items[i];
      return p.id === q.id && p.fen === q.fen && p.progress?.modifiedAt === q.progress?.modifiedAt && p.progress?.due === q.progress?.due;
    })
  );
}

/* ------------------------------------------------------------------ player */

interface Ply {
  pos: Chess;
  /** The move that led here (UCI) and its SAN. */
  uci?: string;
  san?: string;
}

type Feedback = { kind: 'info' | 'good' | 'bad' | 'done'; text: string };

const startOf = (fen: string): Chess | undefined => {
  const setup = parseFen(fen);
  if (!setup.isOk) return undefined;
  const pos = Chess.fromSetup(setup.value);
  return pos.isOk && pieceCount(pos.value) <= TB_PIECES && !pos.value.isEnd() ? pos.value : undefined;
};

const repeated = (pos: Chess, hist: Ply[]) => {
  const k = keyOf(pos);
  return hist.filter((p) => keyOf(p.pos) === k).length >= 3;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** "Show me how": the tablebase plays both sides from where you are, a move at a time, like a video. */
interface Demo {
  /** The moves from where you started watching (fetched ahead, one question at a time). */
  plies: Ply[];
  /** How many of them are on the board. */
  at: number;
  playing: boolean;
  /** Where it stops (the drill would be done), once it's known. */
  end?: string;
}
const DEMO_MAX = 60;
const DEMO_STEP_MS = 1200;

const keepersText = (ms: TbMove[]) => `${ms.slice(0, 4).map((m) => m.san).join(', ')}${ms.length > 4 ? '…' : ''}`;

/** Choosing between the textbook position and others like it (a classic drill with `vary`). */
interface Setups {
  textbook: boolean;
  another: () => void;
  toTextbook: () => void;
}

function Player({ drill, onBack, onNext, hasNext }: { drill: Playable; onBack: () => void; onNext: () => void; hasNext: boolean }) {
  // Where you were in this drill, if you'd left it this session: the same position, your moves on it.
  const [saved] = useState(() => getDrill(drill.id));
  // A classic drill is the textbook position the first time; after that, set up another way (checked
  // with the tablebase), so it's the idea you learn and not one position.
  const classic = drill.game ? undefined : ENDGAME_DRILLS.find((d) => d.id === drill.id && d.vary);
  const keptVariant = saved && saved.fen !== drill.fen ? saved : undefined;
  const [wantVariant, setWantVariant] = useState(() => (saved ? !!keptVariant : !!classic && (drill.progress?.tries ?? 0) > 0));
  const [variant, setVariant] = useState<Variant | null | undefined>(() =>
    keptVariant ? { fen: keptVariant.fen, title: keptVariant.variant?.title ?? drill.title, hint: keptVariant.variant?.hint ?? drill.hint ?? '' } : undefined,
  );
  const [asked, setAsked] = useState(0);
  const last = useRef<string>(undefined);
  useEffect(() => {
    if (!classic || !wantVariant) return;
    // (The one you were playing: not another until you ask.)
    if (keptVariant && !asked) return;
    const c = new AbortController();
    setVariant(undefined);
    variantOf(classic, c.signal, last.current)
      .then((v) => setVariant(v ?? null))
      .catch((e: Error) => e.name !== 'AbortError' && setVariant(null));
    return () => c.abort();
  }, [classic, wantVariant, asked]);
  const shown = wantVariant && variant ? { ...drill, fen: variant.fen, title: variant.title, hint: variant.hint } : drill;
  last.current = shown.fen;
  const start = useMemo(() => startOf(shown.fen), [shown.fen]);
  const setups: Setups | undefined = classic && {
    textbook: shown.fen === drill.fen,
    another: () => {
      setWantVariant(true);
      setAsked((n) => n + 1);
    },
    toTextbook: () => setWantVariant(false),
  };
  const bar = (
    <div className="row">
      <button className="small ghost" onClick={onBack}>
        ‹ Endgames
      </button>
      <span className="spacer" />
      {hasNext && (
        <button className="small" onClick={onNext}>
          Next ▸
        </button>
      )}
    </div>
  );
  if (wantVariant && variant === undefined)
    return (
      <div className="col" style={{ gap: 10 }}>
        {bar}
        <div className="panel muted">Setting up a position like it (checking it with Lichess’s tablebase)…</div>
      </div>
    );
  if (!start)
    return (
      <div className="col" style={{ gap: 10 }}>
        {bar}
        <div className="panel">This position can’t be played here: it isn’t one the tablebase knows (7 pieces or fewer, a legal position not yet over).</div>
      </div>
    );
  return (
    <Drill
      key={shown.fen}
      start={start}
      drill={shown}
      variant={shown.fen !== drill.fen ? { title: shown.title, hint: shown.hint } : undefined}
      baseTitle={drill.title}
      saved={saved?.fen === shown.fen ? saved : undefined}
      setups={setups}
      onBack={onBack}
      onNext={onNext}
      hasNext={hasNext}
    />
  );
}

/** Your moves from the start, played again (as far as they go). */
function replay(start: Chess, moves: readonly string[]): Ply[] {
  const out: Ply[] = [{ pos: start }];
  for (const uci of moves) {
    const r = playUci(out[out.length - 1].pos, uci);
    if (!r) break;
    out.push({ pos: r.pos, uci: r.uci, san: r.san });
  }
  return out;
}

function Drill({
  start,
  drill,
  variant,
  baseTitle,
  saved,
  setups,
  onBack,
  onNext,
  hasNext,
}: {
  start: Chess;
  drill: Playable;
  /** Another setup of a classic: its title and hint (kept with your moves, so it comes back the same). */
  variant?: { title: string; hint?: string };
  baseTitle: string;
  /** Where you were, if you'd left it: your moves, and what had been said and shown. */
  saved?: DrillSnapshot;
  setups?: Setups;
  onBack: () => void;
  onNext: () => void;
  hasNext: boolean;
}) {
  // You play the side to move in the drill's position.
  const you = start.turn;
  const [line, setLine] = useState<Ply[]>(() => (saved ? replay(start, saved.moves) : [{ pos: start }]));
  // The tablebase's answer for a position you're to move in.
  const [answer, setAnswer] = useState<{ fen: string; tb: TbAnswer }>();
  const [feedback, setFeedback] = useState<Feedback>(() => saved?.feedback ?? { kind: 'info', text: goalText(drill) + '.' });
  const [flash, setFlash] = useState<'good' | 'bad' | null>(null);
  const [slipped, setSlipped] = useState<{ keepers: TbMove[] } | undefined>(() => (saved?.slipped ? { keepers: saved.slipped } : undefined));
  const [helped, setHelped] = useState(!!saved?.helped);
  const [hint, setHint] = useState(!!saved?.hint);
  const [arrow, setArrow] = useState<string | undefined>(saved?.arrow);
  const [over, setOver] = useState(!!saved?.over);
  const [gaveUp, setGaveUp] = useState(!!saved?.gaveUp);
  const [demo, setDemo] = useState<Demo>();
  // The analysis board, over the drill (which waits where it was).
  const [analysis, setAnalysis] = useState(false);
  const [error, setError] = useState<{ message: string; retryAt?: number }>();
  // Bumped to ask the tablebase again.
  const [attempt, setAttempt] = useState(0);
  // Slips on the way, and whether you had help (a move shown, or watched it played): either way the try
  // isn't clean. Help counts until you leave the drill, Start again included.
  const slips = useRef(saved?.slips ?? 0);
  const help = useRef(!!saved?.help);
  // Tried again from the analysis board once the drill was done: practice, not recorded.
  const practice = useRef(false);
  const ctrl = useRef<AbortController>(undefined);
  const phone = useMediaQuery(PHONE_QUERY);
  const boardSize = useBoardScale('endgames');
  // Kept as you go, so leaving (another tab, the app in the background) and coming back opens it where you were.
  useEffect(() => {
    keepDrill({
      id: drill.id,
      title: baseTitle,
      fen: drill.fen,
      variant,
      moves: line.slice(1).map((p) => p.uci!),
      slipped: slipped?.keepers,
      over,
      gaveUp,
      feedback,
      slips: slips.current,
      help: help.current,
      helped,
      hint,
      arrow,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line, slipped, over, gaveUp, feedback, helped, hint, arrow]);
  useEffect(() => {
    const c = new AbortController();
    ctrl.current = c;
    // The check of your games waits while you play.
    const release = holdBackground();
    return () => {
      c.abort();
      release();
    };
  }, []);

  // On the board: your game so far, and while watching, the moves played for you since.
  const shown = demo ? [...line, ...demo.plies.slice(0, demo.at)] : line;
  const cur = shown[shown.length - 1];
  const fen = useMemo(() => makeFen(cur.pos.toSetup()), [cur]);
  const tb = answer?.fen === fen ? answer.tb : undefined;
  const yourTurn = cur.pos.turn === you;
  const playing = !over && !slipped && !demo && !analysis;
  // Waiting for the tablebase: your position's answer, or their reply.
  const waiting = playing && !error && (!yourTurn || !tb);
  // Waiting this long for the tablebase: say it's slow, so the drill doesn't look frozen.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!waiting) return;
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(t);
  }, [waiting, fen]);
  const yourMoves = line.filter((_, i) => i > 0 && line[i - 1].pos.turn === you).length;
  const ends = (pos: Chess, hist: Ply[], promoted?: string) =>
    finished({ pos, you, goal: drill.goal, mateOnly: drill.mate, yourMoves: hist.filter((_, i) => i > 0 && hist[i - 1].pos.turn === you).length, promoted, repeated: repeated(pos, hist) });

  const failed = (e: unknown) => {
    if ((e as Error).name === 'AbortError') return;
    setError({ message: (e as Error).message, retryAt: e instanceof TablebaseError ? e.retryAt : undefined });
  };
  const retry = () => {
    setError(undefined);
    setAttempt((a) => a + 1);
  };
  // Lichess asked to wait: ask again once it's time (counting down meanwhile).
  const [, tick] = useState(0);
  useEffect(() => {
    if (!error?.retryAt) return;
    const t = setTimeout(retry, Math.max(0, error.retryAt - Date.now()));
    const every = setInterval(() => tick((n) => n + 1), 1000);
    return () => {
      clearTimeout(t);
      clearInterval(every);
    };
  }, [error]);

  // Your turn: the tablebase's answer for the position.
  useEffect(() => {
    if (!playing || !yourTurn || tb) return;
    let off = false;
    probe(fen, ctrl.current?.signal).then(
      (a) => {
        if (off) return;
        setAnswer({ fen, tb: a });
        // A position from your game may have changed in meaning (never, but just in case): say what it is.
        const o = outcomeOf(a.category);
        if (line.length === 1 && o && o !== drill.goal) setFeedback({ kind: 'info', text: `${goalText(drill)} (the tablebase says it's a ${o} now).` });
      },
      (e) => !off && failed(e),
    );
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, playing, yourTurn, attempt]);

  // Their turn: the tablebase's best defense (of equally good moves, the hardest for you), after a moment.
  useEffect(() => {
    if (!playing || yourTurn) return;
    let off = false;
    const signal = ctrl.current?.signal;
    Promise.all([chooseReply(cur.pos, drill.goal, (p) => !!ends(p, [...line, { pos: p }]), signal), sleep(350)]).then(
      ([reply]) => {
        if (off) return;
        const r = reply && playUci(cur.pos, reply.move.uci);
        if (!r) return setError({ message: 'The tablebase has no reply here.' });
        const after = [...line, { pos: r.pos, uci: r.uci, san: r.san }];
        setLine(after);
        if (reply.after) setAnswer({ fen: makeFen(r.pos.toSetup()), tb: reply.after });
        const d = ends(r.pos, after);
        if (d) finish(d);
      },
      (e) => !off && failed(e),
    );
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, playing, yourTurn, attempt]);

  // Watching: the next move, asked ahead of the one on the board — yours the tablebase's best that keeps
  // the goal, theirs its best defense — until the drill would be done.
  useEffect(() => {
    if (!demo || demo.end !== undefined || analysis) return;
    let off = false;
    const hist = [...line, ...demo.plies];
    const pos = hist[hist.length - 1].pos;
    probe(makeFen(pos.toSetup()), ctrl.current?.signal).then(
      (a) => {
        if (off) return;
        const mine = pos.turn === you;
        // Theirs: the best defense that doesn't give material away (in a draw, any drawing move is best).
        const m = mine ? (keepersOf(a, drill.goal)[0] ?? a.moves[0]) : (safestFirst(pos, bestReplies(a))[0] ?? a.moves[0]);
        const r = m && playUci(pos, m.uci);
        if (!r) return setDemo((d) => d && { ...d, end: '' });
        const ply: Ply = { pos: r.pos, uci: r.uci, san: r.san };
        const all = [...hist, ply];
        const end = ends(r.pos, all, mine && r.uci.length === 5 ? r.uci : undefined) ?? (demo.plies.length + 1 >= DEMO_MAX ? '' : undefined);
        setDemo((d) => d && { ...d, plies: [...d.plies, ply], end });
      },
      (e) => !off && failed(e),
    );
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demo?.plies.length, demo?.end, !!demo, attempt, analysis]);
  // …and played on the board, a move every so often while it's playing. (Not on every move fetched
  // ahead: that would start the wait again each time, and nothing would play until the whole line was in.)
  const nextReady = !!demo && demo.at < demo.plies.length;
  useEffect(() => {
    if (!demo?.playing || !nextReady) return;
    const t = setTimeout(() => setDemo((d) => d && { ...d, at: d.at + 1 }), demo.at === 0 ? 400 : DEMO_STEP_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demo?.playing, demo?.at, nextReady]);

  const watch = () => {
    help.current = true;
    if (!over) setHelped(true);
    // From before a slip, if you'd just slipped.
    if (slipped) setLine(line.slice(0, -1));
    setSlipped(undefined);
    setFlash(null);
    setArrow(undefined);
    setError(undefined);
    // The idea in words, beside the moves.
    setHint(true);
    setDemo({ plies: [], at: 0, playing: true });
  };
  const stopWatching = () => {
    setDemo(undefined);
    setError(undefined);
    // Given up: a fresh try from the start. Otherwise on from where you started watching.
    if (over) restart();
    else setFeedback({ kind: 'info', text: `${goalText(drill)}. Your move, from where you started watching.` });
  };
  const analyse = () => {
    // Before it's done, it's help like Show me how.
    if (!over) {
      help.current = true;
      setHelped(true);
    }
    setDemo((d) => d && { ...d, playing: false });
    setAnalysis(true);
  };
  const step = (by: number) => setDemo((d) => d && { ...d, playing: false, at: Math.max(0, Math.min(d.plies.length, d.at + by)) });

  const finish = (text: string, tail?: string) => {
    setOver(true);
    if (practice.current) return setFeedback({ kind: 'done', text: `${text} (Practice from the analysis board: the drill’s result stands.)` });
    const ok = slips.current === 0 && !help.current && !tail;
    void recordTry(drill.id, ok, drill.progress);
    setFeedback({
      kind: 'done',
      text: `${text} ${tail ?? (ok ? 'Clean. It comes back in a while to make sure it sticks.' : slips.current ? 'You slipped on the way, so it comes back tomorrow.' : 'You had help, so it comes back tomorrow.')}`,
    });
  };

  /**
   * Winning: how far your move left mate (DTM, half-moves), against the fastest of the moves that
   * win; with 6 or 7 pieces there's no DTM, so DTZ (half-moves to the next capture or pawn move).
   */
  const distanceNote = (move: TbMove | undefined, keepers: TbMove[]): string => {
    if (drill.goal !== 'win' || !move) return '';
    const r = rankByDistance(keepers, 'win');
    const d = r.by && move[r.by];
    if (!r.by || d === null || d === undefined) return '';
    const mine = Math.abs(d);
    const best = Math.abs(r.best[0][r.by] ?? 0);
    const name = r.by === 'dtm' ? 'DTM' : 'DTZ';
    if (keepers.length === 1) return ` ${name} ${mine}.`;
    const word = r.by === 'dtm' ? 'fastest' : 'lowest';
    return mine <= best ? ` ${name} ${mine}, the ${word}.` : ` ${name} ${mine} (the ${word} was ${best}).`;
  };

  const onMove = (uci: string) => {
    if (!tb || waiting || !playing || !yourTurn) return;
    const played = playUci(cur.pos, uci);
    if (!played) return;
    const j = judgeMove(tb, played.uci, drill.goal);
    const next = [...line, { pos: played.pos, uci: played.uci, san: played.san }];
    setLine(next);
    setArrow(undefined);
    if (!j.ok) {
      slips.current++;
      setFlash('bad');
      setSlipped({ keepers: j.keepers });
      // (The tablebase knows the halfmove clock: a win that's no longer in time is a draw.)
      const fifty = j.move?.category === 'blessed-loss';
      const now = j.move?.stalemate
        ? 'it’s stalemate, a draw'
        : j.now
        ? j.now === 'loss'
          ? 'it loses'
          : j.now === 'draw'
            ? fifty
              ? 'it’s only a draw (the 50-move rule: no capture or pawn move for 50 moves runs out before you get there)'
              : 'it’s only a draw'
            : 'still a win'
        : 'the tablebase can’t say';
      setFeedback({
        kind: 'bad',
        text: `${played.san} lets it slip: ${now} now. ${j.keepers.length ? `What kept the ${drill.goal}: ${keepersText(j.keepers)}.` : ''} Take it back and try again.`,
      });
      return;
    }
    // Winning, every move has to get somewhere: a position a third time is a draw.
    const before = line.map((p) => p.pos);
    const rep = drill.goal === 'win' ? repetitionAfter(played.pos, before) : undefined;
    if (rep && rep.kind !== 'second') {
      slips.current++;
      setFlash('bad');
      // What keeps the win without repeating, the tablebase's quickest first.
      const onward = j.keepers.filter((m) => {
        const r = playUci(cur.pos, m.uci);
        const again = r && repetitionAfter(r.pos, before);
        return r && (!again || again.kind === 'second');
      });
      setSlipped({ keepers: onward });
      const why = rep.kind === 'third' ? 'the same position a third time is a draw' : `they’d answer ${rep.reply}, the same position a third time, and that’s a draw`;
      setFeedback({
        kind: 'bad',
        text: `${played.san} lets it slip: ${why}. ${onward.length ? `What keeps the win without repeating: ${keepersText(onward)}.` : ''} Take it back and try again.`,
      });
      return;
    }
    setFlash('good');
    setTimeout(() => setFlash(null), 350);
    const doneText = finished({ pos: played.pos, you, goal: drill.goal, mateOnly: drill.mate, yourMoves: yourMoves + 1, promoted: uci.length === 5 ? uci : undefined, repeated: repeated(played.pos, next) });
    if (doneText) return finish(doneText);
    const kept = j.keepers.length === 1 ? `${played.san}: the only move that keeps it.` : `${played.san} keeps it`;
    setFeedback({
      kind: 'good',
      text: rep
        ? `${kept.replace(/\.$/, '')}, but this position has been on the board before. A third time is a draw, so find a way forward.`
        : `${j.keepers.length === 1 ? kept : `${kept}.`}${distanceNote(j.move, j.keepers)}`,
    });
  };

  const takeBack = () => {
    // Back to your move before the slip.
    setLine(line.slice(0, -1));
    setSlipped(undefined);
    setFlash(null);
    setError(undefined);
    setFeedback({ kind: 'info', text: `${goalText(drill)}. Try another move.` });
  };
  const restart = () => {
    setLine([{ pos: start }]);
    setSlipped(undefined);
    setOver(false);
    setGaveUp(false);
    setDemo(undefined);
    setArrow(undefined);
    setFlash(null);
    setError(undefined);
    slips.current = 0;
    practice.current = false;
    setHelped(help.current);
    setFeedback({ kind: 'info', text: goalText(drill) + '.' });
  };
  // From the analysis board: on from the position on its board (your moves there, from the start).
  const tryFrom = (moves: string[]) => {
    if (over) practice.current = true;
    else {
      help.current = true;
      setHelped(true);
    }
    setLine(replay(start, moves));
    setSlipped(undefined);
    setOver(false);
    setGaveUp(false);
    setDemo(undefined);
    setArrow(undefined);
    setFlash(null);
    setError(undefined);
    setFeedback({ kind: 'info', text: `${goalText(drill)}. Your move, from the analysis board’s position.` });
    setAnalysis(false);
  };
  const showMove = () => {
    const best = tb && keepersOf(tb, drill.goal)[0];
    if (!best) return;
    help.current = true;
    setHelped(true);
    setArrow(best.uci);
  };
  const giveUp = () => {
    setGaveUp(true);
    // What kept it where you stopped (before the slip, if you'd just slipped).
    const here = slipped ? slipped.keepers : yourTurn && tb ? keepersOf(tb, drill.goal) : [];
    if (slipped) setLine(line.slice(0, -1));
    setSlipped(undefined);
    setFlash(null);
    if (here[0]) setArrow(here[0].uci);
    finish(here.length ? `What kept the ${drill.goal} here: ${keepersText(here)}.` : 'Given up.', 'It comes back tomorrow.');
  };

  // From your game, what kept it is the answer: shown once you're done (or had a move shown).
  const revealed = over || helped;
  const sans = shown.slice(1).map((p) => p.san!);
  // Watch from where you are: your move (or your move before a slip), the drill not yet done (or given up).
  const canWatch = !demo && (!over || gaveUp) && (slipped ? true : yourTurn) && !cur.pos.isEnd();
  const demoDone = !!demo && demo.end !== undefined && demo.at >= demo.plies.length;
  const startPly = (start.fullmoves - 1) * 2 + (start.turn === 'black' ? 1 : 0);
  const waitSecs = error?.retryAt ? Math.max(1, Math.ceil((error.retryAt - Date.now()) / 1000)) : 0;
  const slippedHere = !!slipped && !over && !demo;
  if (analysis)
    return (
      <EndgameAnalysis
        title={drill.title}
        start={start}
        // Your try (and the tablebase's moves, if you were watching), as far as the board had got.
        moves={shown.slice(1).map((p, i) => ({ uci: p.uci!, tag: i < line.length - 1 ? 'mine' : 'solution' }))}
        slip={!!slipped && !demo}
        orientation={you}
        startPly={startPly}
        gameMove={drill.game?.played}
        backLabel={slippedHere ? 'Try again' : over ? 'Back' : 'Back to the drill'}
        onClose={() => {
          // After a slip you've seen why: your move again.
          if (slippedHere) takeBack();
          setAnalysis(false);
        }}
        tryFrom={{ goal: drill.goal, onTry: tryFrom }}
      />
    );
  const boardEl = (
    <Board
      pos={cur.pos}
      orientation={you}
      interactive={playing && !waiting && !!tb && yourTurn}
      lastMove={cur.uci}
      onMove={onMove}
      flash={flash}
      arrows={arrow ? [{ uci: arrow, brush: 'green' }] : undefined}
    />
  );
  const gameNote = drill.game && (
    <>
      In the game you played <b>{drill.game.played}</b> here
      {revealed && drill.game.best.length ? <>; what kept it: {drill.game.best.slice(0, 4).join(', ')}{drill.game.best.length > 4 ? '…' : ''}</> : null}
      . <a href={href(`games/${encodeURIComponent(drill.game.id)}`, { ply: String(drill.game.ply) })}>Open the game</a>
    </>
  );
  const feedbackEl = demo ? (
    <div className="feedback">
      {demoDone
        ? `${demo.end || 'That’s the idea.'} Now try it yourself.`
        : `The tablebase plays both sides from where you were${demo.at ? ` (move ${demo.at} of ${demo.end !== undefined ? demo.plies.length : `${demo.plies.length}…`})` : ''}. Watch how it’s done.`}
    </div>
  ) : (
    <div className={`feedback ${feedback.kind === 'bad' ? 'bad' : feedback.kind === 'done' || feedback.kind === 'good' ? 'good' : ''}`}>{feedback.text}</div>
  );
  const errorEl = error && (
    <div className="error small row" style={{ gap: 8 }}>
      <span>{error.retryAt ? `Lichess’s tablebase asked to slow down. Trying again in ${waitSecs} s.` : error.message}</span>
      {!error.retryAt && (
        <button className="small" onClick={retry}>
          Try again
        </button>
      )}
    </div>
  );
  const waitingEl = (waiting || (demo && !error && demo.end === undefined && demo.at >= demo.plies.length)) && (
    <div className="muted small">
      {yourTurn || demo ? 'Asking Lichess’s tablebase…' : `${sideName(you === 'white' ? 'black' : 'white')} is replying (asking Lichess’s tablebase)…`}
      {slow && ' It’s slow to answer right now.'}
    </div>
  );
  const lineEl = sans.length > 0 && <div className="mono small">{formatLine(sans, startPly)}</div>;
  const hintEl = hint && drill.hint && <div className="note small">{drill.hint}</div>;
  const helpedEl = helped && !over && !demo && <div className="muted small">With help, this try won't count as clean.</div>;
  // Watching: back, play or pause, on, and back to your own moves.
  const demoButtons = demo && (
    <>
      <button className="small" onClick={() => step(-1)} disabled={!demo.at} title="A move back" aria-label="A move back">
        ◀
      </button>
      <button
        className="small"
        onClick={() => setDemo((d) => d && { ...d, playing: !d.playing, at: !d.playing && demoDone ? 0 : d.at })}
        title={demo.playing ? 'Pause' : 'Play'}
      >
        {demo.playing ? '❚❚ Pause' : demoDone ? '▶ Again' : '▶ Play'}
      </button>
      <button className="small" onClick={() => step(1)} disabled={demo.at >= demo.plies.length} title="A move on" aria-label="A move on">
        ▶
      </button>
      <button className={`small ${demoDone ? 'primary' : ''}`} onClick={stopWatching}>
        Try it yourself
      </button>
    </>
  );
  // The analysis board: why a move let it slip (it's not clean already), going over it once it's done,
  // or help on the way. After a slip or at the end it's beside the main button, not in Help.
  const analysisUpFront = (slippedHere || over) && !demo;
  const analysisButton = (
    <button
      key="analysis"
      // (On a phone up front it's the size of the buttons beside it.)
      className={phone && analysisUpFront ? '' : 'small'}
      onClick={analyse}
      title={`Move for both sides, with the tablebase's verdict on every move and Stockfish's lines${over || slippedHere ? '' : " (then it isn't clean)"}`}
    >
      {slippedHere ? 'See why' : over ? 'Go over it' : 'Analysis board'}
    </button>
  );
  // Help (it isn't clean then): an arrow, the idea in words, the tablebase playing it, the analysis board.
  const helpButtons = [
    playing && (
      <button key="move" className="small" onClick={showMove} disabled={!tb || waiting} title="An arrow for a move that keeps it (then it isn't clean)">
        Show a move
      </button>
    ),
    drill.hint && !hint && (
      <button key="hint" className="small" onClick={() => setHint(true)}>
        Hint
      </button>
    ),
    canWatch && (
      <button key="watch" className="small" onClick={watch} disabled={!!error} title="The tablebase plays both sides from here, a move at a time (then it isn't clean)">
        Show me how
      </button>
    ),
    !analysisUpFront && analysisButton,
  ];
  // The rest: stop, from the top, another setup.
  const moreButtons = [
    !over && !demo && (
      <button key="give-up" className="small ghost" onClick={giveUp} title="Stop here and see what keeps it (it comes back tomorrow)">
        Give up
      </button>
    ),
    <button key="restart" className="small ghost" onClick={restart}>
      Start again
    </button>,
    setups && (
      <button key="another" className="small ghost" onClick={setups.another} title="The same idea with the pieces elsewhere (checked with the tablebase)">
        Another position
      </button>
    ),
    setups && !setups.textbook && (
      <button key="textbook" className="small ghost" onClick={setups.toTextbook}>
        Textbook position
      </button>
    ),
  ];

  // Phones: one screen, like a puzzle: a bar on top (the way back, the drill, Next), the board as big
  // as the screen allows, what's happening in a box under it that scrolls on its own, and the buttons
  // at the bottom: the one that matters now, Help, and ⋯ for the rest.
  if (phone)
    return (
      <div className="col puzzles phone endgame-drill">
        <div className="pz-live">
          <div className="row pz-toolbar eg-bar">
            <button className="btn small ghost" onClick={onBack} title="Back to the endgames">
              ‹ Endgames
            </button>
            <b className="eg-title">{drill.title}</b>
            {hasNext && (
              <button className="small" onClick={onNext}>
                Next ▸
              </button>
            )}
          </div>
          <div className="puzzle-phone endgame-phone">
            <div className="pp-board" ref={boardSize.boardRef} style={{ '--board-scale': boardSize.scale } as CSSProperties}>
              {boardEl}
            </div>
            {boardSize.grip}
            <div className="pp-info">
              {feedbackEl}
              {errorEl}
              {waitingEl}
              {lineEl}
              {hintEl}
              {gameNote && <div className="muted small">{gameNote}</div>}
              {helpedEl}
              {over && !demo && <TodayNext after="endgame" className="small" />}
            </div>
            <div className="pp-actions">
              {demo ? (
                demoButtons
              ) : slipped && !over ? (
                <button className="primary" onClick={takeBack}>
                  Take back
                </button>
              ) : over && hasNext ? (
                <button className="primary" onClick={onNext}>
                  Next ▸
                </button>
              ) : over ? (
                <button className="primary" onClick={restart}>
                  Start again
                </button>
              ) : null}
              {analysisUpFront && analysisButton}
              <span className="spacer" />
              <MoreMenu label="Help" trigger="Help">
                {helpButtons}
              </MoreMenu>
              {!demo && <MoreMenu label="More">{moreButtons}</MoreMenu>}
            </div>
          </div>
        </div>
      </div>
    );

  return (
    <div className="board-layout endgame-layout">
      <div className="board-col col">{boardEl}</div>
      <div className="col endgame-side" style={{ gap: 10 }}>
        <div className="row">
          <button className="small ghost" onClick={onBack}>
            ‹ Endgames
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
            {goalText(drill)}. The other side defends perfectly.{gameNote && <> {gameNote}</>}
          </div>
          {feedbackEl}
          {errorEl}
          {waitingEl}
          {lineEl}
          {hintEl}
          {demo && (
            <div className="row" style={{ gap: 6 }}>
              {demoButtons}
            </div>
          )}
          <div className="row" style={{ gap: 6 }}>
            {slipped && !over && (
              <button className="primary small" onClick={takeBack}>
                Take back
              </button>
            )}
            {analysisUpFront && analysisButton}
            {helpButtons}
            {moreButtons}
          </div>
          {helpedEl}
        </div>
        {over && !demo && <TodayNext after="endgame" className="small" />}
      </div>
    </div>
  );
}
