/**
 * Lessons, a part of Study: videos played here beside a board, an endgame series or any other lesson, stopping at each
 * position for you to solve first. The list (#/watch; &series=… goes straight to one) has the series and how far you are in each episode, and under it every other
 * lesson on your video list with something to solve in it (its positions are fetched when it's opened); an episode
 * (#/watch?v=…) has YouTube's player, a board that follows it (move the pieces to try something), the positions it stops
 * at, and your notes. A position to solve (&solve=…, components/LessonSolve) is worked through as in Win back, then the
 * four questions; &tries=… goes over the tries you've made.
 *
 * The positions come from the program on your computer that reads your videos (services/lessons); without one, a video can
 * be added by its address and its positions set up by hand.
 *
 * Each position is tagged with the part of your training it belongs to (lib/lessonPart, components/LessonTag), and the
 * time counts there once you've answered it (services/lessonClock).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Chess } from 'chessops/chess';
import { db } from '../db/db';
import { SetupBoard } from '../components/AddEndgame';
import { Board } from '../components/Board';
import { EndgameAnalysis } from '../components/EndgameAnalysis';
import { LessonSolve } from '../components/LessonSolve';
import { LessonTag } from '../components/LessonTag';
import { MiniBoard } from '../components/MiniBoard';
import { YouTubePlayer, type PlayerHandle } from '../components/YouTubePlayer';
import { Button, ButtonLink, Empty, MoreMenu, PageHeader } from '../components/ui';
import { useMediaQuery } from '../hooks';
import { friendlyError } from '../lib/friendlyError';
import { keyOf, playUci, type Color } from '../lib/chess';
import type { EndgameTry } from '../lib/endgameTries';
import { partTag, type LessonPart, type PartTag } from '../lib/lessonPart';
import {
  boardAt,
  leadIn,
  lessonPos,
  lessonsFor,
  nextEpisode,
  otherSetUps,
  ranInto,
  skipTo,
  stepAt,
  stopHere,
  stopId,
  stopsOf,
  stopStates,
  toTryAgain,
  tryDrill,
  tryPrefix,
  turned,
  turnOf,
  watchedThrough,
  withTurn,
  youtubeId,
  type Episode,
  type Lesson,
  type LessonWork,
  type MoreLesson,
  type Stop,
  type StopState,
} from '../lib/lessons';
import { formatTimestamp } from '../lib/videoText';
import { href, navigate, replaceHash } from '../router';
import { checkRemote, runSync, useSyncStatus } from '../services/cloudSync';
import { LessonClock } from '../services/lessonClock';
import { addedNow, addVideo, answerFor, dropVideo, moreNow, openLesson, prepareAnswers, readLessons, saveWork, seriesNow, type LessonsRead } from '../services/lessons';
import { updateVideoList } from '../services/videoList';
import type { PageProps } from '../App';
import './Watch.css';

const sideName = (c: Color | undefined) => (c === 'black' ? 'Black' : 'White');
const watchHref = (v: string, more?: Record<string, string>) => href('watch', { v, ...more });

export function WatchPage({ route }: PageProps) {
  const v = route.query.get('v') ?? undefined;
  const read = useReadLessons();
  if (!v) return <EpisodeList read={read} at={route.query.get('series') ?? undefined} />;
  return <LessonPage key={v} id={v} solve={route.query.get('solve') ?? undefined} fromList={route.query.get('from') === 'list'} going={route.query.get('tries') ?? undefined} />;
}

/** A visit's clock: its time counts once a position is answered. */
function useLessonClock(): LessonClock | undefined {
  const [clock, setClock] = useState<LessonClock>();
  useEffect(() => {
    const c = new LessonClock();
    setClock(c);
    c.begin();
    return () => c.end();
  }, []);
  return clock;
}

/**
 * What the program on your computer has that's new, asked as the page opens and every minute while it's up; what it gives
 * goes to your account, for your other devices. One of those looks in the account.
 */
const ASK_EVERY_MS = 60_000;
function useReadLessons(): { state?: LessonsRead; problem?: string } {
  const [out, setOut] = useState<{ state?: LessonsRead; problem?: string }>({});
  useEffect(() => {
    let off = false;
    const go = () => {
      if (document.visibilityState !== 'visible') return;
      readLessons().then(
        (state) => {
          if (!off) setOut({ state });
          void updateVideoList();
          if (state.from === 'off') void checkRemote();
        },
        (e) => !off && setOut({ problem: friendlyError(e, 'the program on this computer') }),
      );
    };
    go();
    const t = setInterval(go, ASK_EVERY_MS);
    return () => {
      off = true;
      clearInterval(t);
    };
  }, []);
  return out;
}

/* ================================================================== the list */

interface Progress {
  stops: Stop[];
  states: Map<string, { state: StopState; tries: number }>;
  solved: number;
  missed: number;
}
/** A lesson's stops, worked out once per reading and change of yours (a long video takes some 15 ms). */
const stopsKept = new Map<string, { of: string; stops: Stop[] }>();
function stopsKeptOf(l: Lesson | undefined, w: LessonWork | undefined, id: string): Stop[] {
  const of = `${l?.read ?? 0}|${JSON.stringify([w?.removed, w?.moved, w?.sides, w?.added, w?.wide])}`;
  const had = stopsKept.get(id);
  if (had?.of === of) return had.stops;
  const stops = stopsOf(l, w);
  stopsKept.set(id, { of, stops });
  return stops;
}
function progressOf(id: string, stops: Stop[], tries: readonly EndgameTry[]): Progress {
  const states = stopStates(id, stops, tries);
  const all = [...states.values()];
  return { stops, states, solved: all.filter((s) => s.state === 'solved').length, missed: all.filter((s) => s.state === 'missed').length };
}

const STATE_TEXT: Partial<Record<Episode['state'], string>> = {
  new: 'Not read yet. The program on your computer gets to it.',
  later: 'Not read yet. The program on your computer gets to it.',
  waits: 'Not read yet. The program on your computer gets to it.',
  none: 'No board was found in it.',
  skip: 'It couldn’t be read.',
};

function EpisodeList({ read, at }: { read: { state?: LessonsRead; problem?: string }; /** Opened at this series. */ at?: string }) {
  const lists = useLiveQuery(async () => {
    const [series, added, more, work, tries] = await Promise.all([seriesNow(), addedNow(), moreNow(), db.lessonWork.toArray(), db.endgameTries.where('drillId').startsWith('v:').toArray()]);
    return { series, added, more, work: new Map(work.map((w) => [w.id, w])), tries };
  }, []);
  // Each episode's stops, a video at a time (they're big, and a series has dozens).
  const [stops, setStops] = useState<ReadonlyMap<string, Stop[]>>(new Map());
  const episodes = useMemo(() => {
    const seen = new Set<string>();
    // (Of the other lessons, those you've been in.)
    const tried = new Set(lists?.tries.map((t) => t.drillId.split(':')[1]));
    const begun = (lists?.more ?? []).filter((m) => lists?.work.has(m.id) || tried.has(m.id)).map(asEpisode);
    return [...(lists?.series ?? []).flatMap((s) => s.videos), ...begun, ...(lists?.added ?? [])].filter((e) => !seen.has(e.id) && !!seen.add(e.id));
  }, [lists?.series, lists?.added, lists?.more, lists?.work, lists?.tries]);
  const fresh = read.state?.fresh;
  useEffect(() => {
    if (!lists) return;
    let off = false;
    void (async () => {
      const out = new Map<string, Stop[]>();
      for (const e of episodes) {
        const l = await db.lessons.get(e.id);
        if (off) return;
        out.set(e.id, stopsKeptOf(l, lists.work.get(e.id), e.id));
      }
      if (!off) setStops(out);
    })();
    return () => {
      off = true;
    };
  }, [episodes, lists, fresh]);

  // To the series asked for, and once more when what's missed has come in above it (unless you've scrolled since).
  const here = !!at && !!lists;
  const all = stops.size >= episodes.length;
  const touched = useRef(false);
  useEffect(() => {
    const on = () => (touched.current = true);
    const kinds = ['wheel', 'touchmove', 'keydown'] as const;
    for (const k of kinds) window.addEventListener(k, on, { passive: true });
    return () => kinds.forEach((k) => window.removeEventListener(k, on));
  }, []);
  useEffect(() => {
    if (here && !touched.current) document.getElementById(`series-${at}`)?.scrollIntoView({ block: 'start' });
  }, [here, at, all]);

  if (!lists) return null;
  const progress = new Map([...stops].map(([id, s]) => [id, progressOf(id, s, lists.tries)]));
  // Gone through: watched to the end, with nothing left that hasn't been tried.
  const finished = (id: string) => {
    const e = episodes.find((x) => x.id === id);
    const p = progress.get(id);
    return watchedThrough(e?.seconds, lists.work.get(id)) && (!p || p.solved + p.missed >= p.stops.length);
  };
  const next = nextEpisode(
    episodes.filter((e) => e.state === 'read' || lists.work.has(e.id) || lists.added.includes(e)),
    lists.work,
    finished,
  );
  // Missed before, and back today: each with its video.
  const stopsBy = new Map(episodes.flatMap((e) => (stops.get(e.id) ?? []).map((s) => [tryDrill(e.id, s), { e, s }] as const)));
  const again = toTryAgain(lists.tries, Date.now(), (id) => stopsBy.has(id)).map((id) => stopsBy.get(id)!);
  const w = next && lists.work.get(next.id);
  const np = next && progress.get(next.id);
  return (
    <div className="col watch-list">
      <PageHeader title="Lessons" sub="Videos that stop at each position for you to solve before you see the answer." />
      {next && (
        <div className="panel wl-hero">
          <HeroBoard stops={np?.stops} states={np?.states} at={w?.at} />
          <div className="col wl-hero-text">
            <span className="eg-kicker">{w?.at ? 'Where you left off' : 'Up next'}</span>
            <h2>{next.title || 'Your video'}</h2>
            <span className="muted small">
              {[w?.at ? `at ${formatTimestamp(w.at)}${next.seconds ? ` of ${formatTimestamp(next.seconds)}` : ''}` : next.seconds ? formatTimestamp(next.seconds) : '', np?.stops.length ? solvedText(np) : ''].filter(Boolean).join(' · ')}
            </span>
            <div className="row">
              <ButtonLink kind="primary" href={watchHref(next.id)}>
                {w?.at ? 'Continue' : 'Watch and solve'}
              </ButtonLink>
            </div>
          </div>
        </div>
      )}
      {again.length > 0 && (
        <section className="col wl-series">
          <h2>Missed before, to try again</h2>
          <ul className="wa-list">
            {again.map(({ e, s }) => (
              <li key={`${e.id}${s.id}`}>
                <a className="wa-stop" href={watchHref(e.id, { solve: s.id, from: 'list' })}>
                  <span className="wa-thumb">
                    <MiniBoard pos={lessonPos(s.key)!} orientation={turnOf(s.key) ?? 'white'} size="fill" />
                  </span>
                  <span className="wa-body">
                    <span>{turnOf(s.key) === 'black' ? 'Black' : 'White'} to move</span>
                    <span className="muted small">
                      {e.title || 'Your video'} · {formatTimestamp(s.sec)}
                    </span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {lists.series.filter((s) => s.videos.length).map((s) => (
        <section className="col wl-series" key={s.id} id={`series-${s.id}`}>
          <h2>{s.name}</h2>
          <ol className="panel wl-rows">
            {s.videos.map((e, i) => (
              <EpisodeRow key={e.id} n={i + 1} e={e} w={lists.work.get(e.id)} p={progress.get(e.id)} />
            ))}
          </ol>
        </section>
      ))}
      <MoreLessons more={lists.more} work={lists.work} progress={progress} />
      {lists.added.length > 0 && (
        <section className="col wl-series">
          <h2>Videos you added</h2>
          <ol className="panel wl-rows">
            {lists.added.map((e) => (
              <EpisodeRow key={e.id} e={e} w={lists.work.get(e.id)} p={progress.get(e.id)} own />
            ))}
          </ol>
        </section>
      )}
      {!episodes.length && !lists.more.length && (
        <NoLessons from={read.state?.from} />
      )}
      <AddVideo />
      {read.problem && episodes.length > 0 && <span className="muted small">New episodes come in when the program on your computer is open.</span>}
      {read.problem && !episodes.length && <div className="note small">{read.problem}</div>}
      <details className="how-it-works small muted">
        <summary>How it works</summary>
        The video stops where the speaker asks you to solve a position (or where a new position is set up, when their words weren’t read). You write
        your line to the end, it’s checked by Stockfish and the tablebase, and after a miss you answer the four questions. Then the video goes on.
        A position you missed comes back here the next day, and once more a week after you’ve solved it, a few a day. Every try is kept with your lines and answers.
        <br />
        Each position has a tag, the part of your training it belongs to: openings, tactics, positional or endgames. The app picks it by the rules
        it sorts your games’ mistakes with; tap it to change it. Watching alone doesn’t count as study: the time counts on the{' '}
        <a href={href('plan')}>Plan</a> tab once you’ve answered a position, under its tag, with the video that led up to it.
      </details>
    </div>
  );
}

/** Nothing here yet: where lessons come from, and the one thing to do about it on this device. */
function NoLessons({ from }: { from?: LessonsRead['from'] }) {
  const computer = useMediaQuery('(pointer: fine)');
  const sync = useSyncStatus();
  const [looked, setLooked] = useState(false);
  const busy = sync.state === 'syncing';
  let what: string;
  let act: ReactNode = null;
  if (from === 'program')
    what = 'The program on your computer is connected. Lessons show here as it reads videos that ask you to solve something. To solve along with a whole playlist, give it the address (it’s in its menu).';
  else if (from === 'old') what = 'The program on your computer is connected, but it’s an older one. Open its newest version.';
  else if (computer) {
    what = 'The positions come from the program on your computer that reads your videos: connect to it once. Or add one video below, and set its positions up yourself.';
    act = (
      <ButtonLink kind="primary" href={href('settings', { go: 'set-videos' })}>
        Connect it in Settings
      </ButtonLink>
    );
  } else if (sync.connected) {
    what = 'Lessons come here through your account. Open Lessons on your computer, with the program that reads your videos running: a minute or two later they’re here.';
    act = (
      <Button kind="primary" disabled={busy} onClick={() => void runSync().then(() => setLooked(true))}>
        {busy ? 'Looking in your account…' : looked ? 'Look again' : 'Look now'}
      </Button>
    );
  } else {
    what = 'Lessons come from your computer, through your account: sign in on both.';
    act = (
      <ButtonLink kind="primary" href={href('settings', { go: 'set-sync' })}>
        Turn on sync
      </ButtonLink>
    );
  }
  return (
    <Empty>
      <div className="col wl-empty">
        <b>No videos here yet</b>
        <span className="muted">{what}</span>
        {act}
        {looked && !busy && <span className="muted small">{sync.state === 'idle' ? 'Nothing in your account yet.' : (sync.message ?? 'Your account couldn’t be reached.')}</span>}
      </div>
    </Empty>
  );
}

const asEpisode = (m: MoreLesson): Episode => ({ id: m.id, title: m.title, seconds: m.seconds, state: 'read' });

/** How many of the other lessons show at first, and how many more each time. */
const MORE_ROWS = 10;

/** Every other lesson with something to solve in it: those you've started first, then the last read, with a box to find one. */
function MoreLessons({ more, work, progress }: { more: readonly MoreLesson[]; work: ReadonlyMap<string, LessonWork>; progress: ReadonlyMap<string, Progress> }) {
  const [typed, setTyped] = useState('');
  const [rows, setRows] = useState(MORE_ROWS);
  const found = useMemo(() => {
    const last = (m: MoreLesson) => work.get(m.id)?.watchedAt ?? 0;
    return lessonsFor(more, typed).sort((a, b) => last(b) - last(a) || b.read - a.read);
  }, [more, typed, work]);
  if (!more.length) return null;
  return (
    <section className="col wl-series">
      <h2>More lessons</h2>
      {more.length > MORE_ROWS && (
        <input className="wl-find" type="search" value={typed} onChange={(e) => (setTyped(e.target.value), setRows(MORE_ROWS))} placeholder={`Find one of ${more.length.toLocaleString()}: an opening, a series`} aria-label="Find a lesson" />
      )}
      {found.length ? (
        <ol className="panel wl-rows">
          {found.slice(0, rows).map((m) => (
            <EpisodeRow key={m.id} e={asEpisode(m)} w={work.get(m.id)} p={progress.get(m.id)} asks={m.cues} channel={m.channel} />
          ))}
        </ol>
      ) : (
        <span className="muted small">No lesson’s title has that.</span>
      )}
      {found.length > rows && (
        <Button small kind="ghost" onClick={() => setRows(rows + MORE_ROWS * 2)}>
          Show more
        </Button>
      )}
    </section>
  );
}

const solvedText = (p: Progress) => `${p.solved} of ${p.stops.length} solved${p.missed ? `, ${p.missed} missed` : ''}`;

/** The next position you haven't solved in it, small (Black's at the bottom when Black is to move). */
function HeroBoard({ stops, states, at = 0 }: { stops?: readonly Stop[]; states?: Progress['states']; at?: number }) {
  const s = stops?.find((x) => x.sec >= at - 1 && !states?.get(x.id)?.state) ?? stops?.find((x) => !states?.get(x.id)?.state) ?? stops?.[0];
  const pos = s && lessonPos(s.key);
  return <span className="wl-hero-board">{pos && <MiniBoard pos={pos} orientation={turnOf(s.key) ?? 'white'} size="fill" />}</span>;
}

/** `asks`: how many times they ask, for a lesson whose positions aren't here yet. */
function EpisodeRow({ n, e, w, p, own, asks, channel }: { n?: number; e: Episode; w?: LessonWork; p?: Progress; own?: boolean; asks?: number; channel?: string }) {
  const note = !own && e.state !== 'read' ? STATE_TEXT[e.state] : undefined;
  const bits = [
    channel ?? '',
    e.seconds ? formatTimestamp(e.seconds) : '',
    note ?? (p?.stops.length ? solvedText(p) : asks ? `asks you ${asks === 1 ? 'once' : asks === 2 ? 'twice' : `${asks} times`}` : e.state === 'read' ? 'no positions to solve found' : own ? 'no positions yet' : ''),
    w?.at && !watchedThrough(e.seconds, w) ? `left off at ${formatTimestamp(w.at)}` : watchedThrough(e.seconds, w) ? 'watched' : '',
  ].filter(Boolean);
  return (
    <li className="wl-row">
      <a className="wl-open" href={watchHref(e.id)}>
        {n !== undefined && <span className="wl-n muted">{n}</span>}
        <span className="wl-body">
          <span className={`wl-title ${note ? 'muted' : ''}`}>{e.title || 'A video'}</span>
          <span className="muted small">{bits.join(' · ')}</span>
        </span>
        {!!p?.stops.length && (
          <span className="wl-pips" aria-hidden>
            {p.stops.map((s) => (
              <i key={s.id} className={p.states.get(s.id)?.state ?? ''} />
            ))}
          </span>
        )}
      </a>
      {own && (
        <MoreMenu label={`More for ${e.title || 'this video'}`}>
          <button onClick={() => confirm('Take this video off the list, with its positions and notes? Your tries at its positions are kept.') && void dropVideo(e.id)}>Take it off the list</button>
        </MoreMenu>
      )}
    </li>
  );
}

function AddVideo() {
  const [text, setText] = useState('');
  const [bad, setBad] = useState(false);
  const add = async () => {
    const id = youtubeId(text);
    if (!id) return setBad(true);
    await addVideo(id);
    navigate('watch', { v: id });
  };
  return (
    <form
      className="col wl-add"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <label htmlFor="wl-add">Add one video</label>
      <div className="row">
        <input id="wl-add" value={text} onChange={(e) => (setText(e.target.value), setBad(false))} placeholder="Its YouTube address" inputMode="url" autoComplete="off" spellCheck={false} />
        <Button type="submit" disabled={!text.trim()}>
          Add
        </Button>
      </div>
      <span className={`small ${bad ? 'warn-text' : 'muted'}`}>
        {bad ? 'That isn’t the address of a YouTube video.' : 'It plays here, and you set up the positions to solve. (A whole playlist goes to the program on your computer.)'}
      </span>
    </form>
  );
}

/* ================================================================== one video */

/** How often the player's time is looked at, and how often where you are is kept as it plays. */
const LOOK_MS = 250;
const KEEP_EVERY_S = 15;

function LessonPage({ id, solve, fromList, going }: { id: string; solve?: string; fromList?: boolean; going?: string }) {
  const data = useLiveQuery(async () => {
    const [lesson, work, tries, series, added, more] = await Promise.all([
      db.lessons.get(id),
      db.lessonWork.get(id),
      db.endgameTries.where('drillId').startsWith(tryPrefix(id)).toArray(),
      seriesNow(),
      addedNow(),
      moreNow(),
    ]);
    const other = more.find((m) => m.id === id);
    const all = series.flatMap((s) => s.videos.map((v) => ({ v, in: s })));
    return { lesson, work, tries: tries.sort((a, b) => a.at - b.at), listed: all.find((x) => x.v.id === id) ?? (other && { v: asEpisode(other), in: { videos: [] } }), other: !!other, added: added.find((e) => e.id === id) };
  }, [id]);
  // Another lesson, opened for the first time: its positions come over now.
  const fetchIt = !!data && !data.lesson && data.other;
  const [failed, setFailed] = useState<'none' | 'away'>();
  useEffect(() => {
    if (!fetchIt) return;
    let off = false;
    openLesson(id).then(
      (ok) => !off && setFailed(ok ? undefined : 'none'),
      () => !off && setFailed('away'),
    );
    return () => {
      off = true;
    };
  }, [id, fetchIt]);
  if (!data) return null;
  return <LessonView id={id} solve={solve} fromList={fromList} going={going} missing={fetchIt ? (failed ?? 'coming') : undefined} {...data} />;
}

function LessonView({
  id,
  solve,
  fromList,
  going,
  lesson,
  work,
  tries,
  listed,
  added,
  missing,
}: {
  id: string;
  solve?: string;
  /** The position was opened from the list (missed before): done, it's back there. */
  fromList?: boolean;
  going?: string;
  lesson?: Lesson;
  work?: LessonWork;
  tries: EndgameTry[];
  listed?: { v: Episode; in: { videos: Episode[] } };
  added?: Episode;
  /** Its positions aren't on this device: on their way, not in your account yet, or it couldn't be asked. */
  missing?: 'coming' | 'none' | 'away';
}) {
  const title = lesson?.title || listed?.v.title || added?.title || 'Your video';
  const seconds = lesson?.seconds ?? listed?.v.seconds ?? added?.seconds;
  const steps = useMemo(() => lesson?.steps ?? [], [lesson]);
  const stops = stopsKeptOf(lesson, work, id);
  const states = useMemo(() => stopStates(id, stops, tries), [id, stops, tries]);
  const others = useMemo(() => otherSetUps(lesson, work), [lesson, work]);

  // Where it starts: where you left off (from the top once you'd watched it through).
  const [start] = useState(() => (watchedThrough(seconds, work) ? 0 : Math.max(0, (work?.at ?? 0) - 2)));
  const [player, setPlayer] = useState<PlayerHandle>();
  const [sec, setSec] = useState(start);
  const now = useRef(start);
  const kept = useRef(start);
  /** The second of the last save that syncs (the quiet ones while it plays don't). */
  const synced = useRef(start);
  const solving = solve ? stops.find((s) => s.id === solve) : undefined;
  const reviewing = going ? stops.find((s) => s.id === going) : undefined;
  const away = !!(solving || reviewing);
  // (YouTube's player is made once it can be seen; after that it only waits, paused, while you solve.)
  const [shown, setShown] = useState(!away);
  useEffect(() => {
    if (!away) setShown(true);
  }, [away]);

  /* ---- each position's tag, and the time under it ---- */
  const clock = useLessonClock();
  const tagOf = (s: Stop) => partTag(s, work, !!states.get(s.id)?.state);
  // The app's tag for those you've answered, once Stockfish has their lines (it has for the one just solved).
  const untagged = stops.filter((s) => states.get(s.id)?.state && !work?.sorted?.[s.id]).map((s) => `${s.id}|${s.key}`).join();
  useEffect(() => {
    if (!untagged) return;
    let off = false;
    void (async () => {
      for (const [stop, key] of untagged.split(',').map((x) => x.split('|'))) {
        const part = await answerFor(key).then((a) => a.part, () => undefined);
        if (off) return;
        if (part) await saveWork(id, (w) => ({ sorted: { ...w.sorted, [stop]: part } }));
      }
    })();
    return () => {
      off = true;
    };
  }, [id, untagged]);
  const setTag = (s: Stop, part: LessonPart | undefined) => {
    const now = part ?? work?.sorted?.[s.id];
    if (now) clock?.retag(s.id, now);
    return saveWork(id, (w) => {
      const { [s.id]: _, ...rest } = w.parts ?? {};
      return { parts: part ? { ...rest, [s.id]: part } : rest };
    });
  };
  // Going over a position's tries counts under its tag; the video, and one not answered yet, wait for an answer.
  const overId = reviewing?.id;
  const overPart = reviewing && (tagOf(reviewing).part ?? 'positional');
  useEffect(() => {
    if (overId && overPart) clock?.goOver(overId, overPart);
    else clock?.watching();
  }, [clock, overId, overPart, solving?.id]);

  /* ---- where you are, kept ---- */
  const keepPlace = useCallback(
    (quiet = false) => {
      const at = Math.round(now.current);
      if (quiet && Math.abs(at - kept.current) < KEEP_EVERY_S) return;
      if (!quiet && at === Math.round(kept.current) && at === Math.round(synced.current)) return;
      kept.current = at;
      if (!quiet) synced.current = at;
      void saveWork(id, () => ({ at, watchedAt: Date.now() }), quiet);
    },
    [id],
  );
  useEffect(() => {
    const hide = () => document.visibilityState === 'hidden' && keepPlace();
    document.addEventListener('visibilitychange', hide);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      keepPlace();
    };
  }, [keepPlace]);

  /* ---- the video plays: the board follows, and it stops at a position you haven't tried ---- */
  // (Opened while it played: done, it plays on. From the list, one you hadn't tried: done, it plays on from there.)
  const [resume, setResume] = useState<'here' | 'there'>();
  const cameFrom = useRef(false);
  const goTo = (at: number) => {
    now.current = at;
    setSec(at);
    player?.playFrom(at);
  };
  const openStop = (s: Stop, then?: 'here' | 'there') => {
    player?.pause();
    keepPlace();
    setResume(then);
    cameFrom.current = true;
    navigate('watch', { v: id, solve: s.id });
  };
  const leave = (how: 'back' | 'done' | 'dropped') => {
    if (cameFrom.current) history.back();
    else replaceHash(fromList ? href('watch') : watchHref(id));
    cameFrom.current = false;
    if (how === 'done' && resume === 'there' && solving) goTo(solving.sec);
    else if (how !== 'back' && resume === 'here') player?.play();
  };
  const look = useRef<() => void>(() => undefined);
  const wasPlaying = useRef(false);
  look.current = () => {
    if (!player || away) return;
    const at = player.time();
    const playing = player.playing();
    // (Not started yet, it may say 0: that isn't where you are.)
    if (!playing && !at && !wasPlaying.current) return;
    const from = now.current;
    now.current = at;
    if (playing) {
      clock?.busy();
      const s = ranInto(stops, from, at);
      if (s && !states.get(s.id)?.state) return openStop(s, 'here');
      keepPlace(true);
    } else if (wasPlaying.current) keepPlace();
    wasPlaying.current = playing;
    // (Drawn again only when the second or the board changed.)
    if (Math.floor(at) !== Math.floor(sec) || stepAt(steps, at) !== stepAt(steps, sec)) setSec(at);
  };
  useEffect(() => {
    const t = setInterval(() => look.current(), LOOK_MS);
    return () => clearInterval(t);
  }, []);
  // The next two positions' solutions, worked out while it plays, so they're there when you've written your line.
  const ahead = stops.filter((s) => s.sec >= sec - 1 && !states.get(s.id)?.state).slice(0, 2);
  const aheadKeys = ahead.map((s) => s.key).join('|');
  useEffect(() => {
    if (aheadKeys) prepareAnswers(aheadKeys.split('|'));
  }, [aheadKeys]);
  // A video of your own: its title and length, once YouTube says.
  useEffect(() => {
    if (!player || !added || (added.title && added.seconds)) return;
    const t = setInterval(() => {
      const { title: name } = player.about();
      const long = player.seconds();
      if (!name && !long) return;
      void addVideo(id, { ...(name ? { title: name } : {}), ...(long ? { seconds: Math.round(long) } : {}) });
      if (name && long) clearInterval(t);
    }, 1000);
    return () => clearInterval(t);
  }, [player, added, id]);

  /* ---- the stops, changed ---- */
  const addStop = (s: Stop) =>
    saveWork(id, (w) => ({
      added: [...(w.added ?? []).filter((x) => x.id !== s.id), { id: s.id, sec: s.sec, key: s.key, ...(s.sure ? {} : { unsure: true }) }],
      removed: w.removed?.filter((x) => x !== s.id),
    }));
  // (Out of both lists: one the app suggested, taken out and put back by hand, is in both.)
  const removeStop = (s: Stop) =>
    saveWork(id, (w) => ({ added: w.added?.filter((x) => x.id !== s.id), removed: [...(w.removed ?? []).filter((x) => x !== s.id), s.id] }));
  // (With the other side to move it's another problem: the app sorts it again.)
  const setSide = (s: Stop, turn: 'w' | 'b') =>
    saveWork(id, (w) => {
      const { [s.id]: _, ...sorted } = w.sorted ?? {};
      return { sides: { ...w.sides, [s.id]: turn }, sorted };
    });
  const moveStop = (s: Stop, to: number) =>
    saveWork(id, (w) => ({ moved: { ...w.moved, [s.id]: Math.round(to * 10) / 10 } }));

  /**
   * "Solve this position": the one on the video's board now, a stop from here on. (By the page's own time, as the
   * board is: YouTube's says 0:00 until it's started, wherever you left off.)
   */
  const [settingUp, setSettingUp] = useState(false);
  const solveNow = async () => {
    player?.pause();
    const s = lesson && stopHere(lesson, stops, now.current);
    if (!s) return setSettingUp(true);
    if (!stops.some((x) => x.id === s.id)) await addStop(s);
    openStop(s, 'here');
  };

  /* ---- solving, or going over the tries ---- */
  const triesOf = (s: Stop) => tries.filter((t) => t.drillId === tryDrill(id, s));
  let over: ReactNode = null;
  if (solving)
    over = (
      <LessonSolve
        key={solving.id}
        video={id}
        title={title}
        stop={solving}
        place={`Position ${stops.indexOf(solving) + 1} of ${stops.length}`}
        tries={triesOf(solving)}
        playing={!!resume}
        alone={fromList}
        tag={tagOf(solving)}
        onTag={(p) => void setTag(solving, p)}
        onAnswered={(p) => clock?.answered(solving.id, work?.parts?.[solving.id] ?? p)}
        onSide={(t) => void setSide(solving, t)}
        onRemove={() => {
          leave('dropped');
          void removeStop(solving);
        }}
        onBack={() => leave('back')}
        onDone={() => leave('done')}
      />
    );
  else if (reviewing) {
    const mine = triesOf(reviewing);
    const t = mine[mine.length - 1];
    const pos = lessonPos(reviewing.key)!;
    const you = turnOf(reviewing.key) ?? 'white';
    over = (
      <EndgameAnalysis
        key={reviewing.id}
        title={`${title} · ${formatTimestamp(reviewing.sec)}`}
        start={pos}
        moves={(t?.moves ?? []).map((uci) => ({ uci, tag: 'mine' as const }))}
        slip={!!t && t.result === 'slipped' && t.moves.length > 0}
        orientation={you}
        startPly={you === 'white' ? 0 : 1}
        backLabel="Back to the video"
        onClose={() => leave('back')}
        review={{ drillId: tryDrill(id, reviewing), tryId: t?.id, open: true, front: true }}
      />
    );
  }

  /* ---- the page ---- */
  const at = work?.removed?.length ?? 0;
  const skip = player && skipTo(stops, sec, (s) => !!states.get(s.id)?.state);
  const next = listed && listed.in.videos.slice(listed.in.videos.indexOf(listed.v) + 1).find((e) => e.state === 'read');
  const wait =
    missing === 'coming'
      ? 'Its positions are on their way.'
      : missing === 'away'
        ? 'Its positions couldn’t be fetched: open it again once you’re online.'
        : missing
          ? 'Its positions aren’t in your account yet. Open Lessons on your computer with the program running, and they come here a minute or two later.'
          : !lesson && listed
            ? STATE_TEXT[listed.v.state]
            : undefined;
  return (
    <>
      <div className="watch" hidden={away}>
        <PageHeader title={title} back={{ href: href('watch'), label: 'Lessons' }} />
        <div className="watch-cols">
          <div className="col watch-video">
            {shown && <YouTubePlayer videoId={id} start={start} onHandle={setPlayer} title={title} />}
            {/* (While one's being set up, that's the next step.) */}
            {!settingUp && (
              <div className="row watch-actions">
                <Button kind="primary" onClick={() => void solveNow()}>
                  {steps.length ? 'Solve this position' : 'Set up a position to solve'}
                </Button>
                {skip && (
                  <Button onClick={() => goTo(Math.max(now.current, skip.from))} title="The video goes to just before the next position you haven’t tried, and stops there for you to solve">
                    Next position · {formatTimestamp(skip.stop.sec)}
                  </Button>
                )}
                {steps.length > 0 && (
                  <Button kind="ghost" onClick={() => (player?.pause(), setSettingUp(true))}>
                    Set one up by hand
                  </Button>
                )}
              </div>
            )}
            {!steps.length && !settingUp && (
              <span className="muted small">
                {wait ? `${wait} Until then it plays here, and you can set the positions up yourself.` : 'Pause where they set a position, and set it up here: you solve it, and the video stops there from then on.'}
              </span>
            )}
          </div>
          <div className="col watch-board">
            {settingUp ? (
              <SetUp
                from={boardAt(steps, now.current)}
                onCancel={() => setSettingUp(false)}
                onDone={async (key) => {
                  setSettingUp(false);
                  const s: Stop = { id: stopId(key), sec: Math.round(now.current * 10) / 10, key, sure: true, from: 'yours' };
                  await addStop(s);
                  await setSide(s, key.split(' ')[1] as 'w' | 'b');
                  openStop(s, 'here');
                }}
              />
            ) : (
              steps.length > 0 && <FollowBoard steps={steps} sec={sec} />
            )}
          </div>
          <StopList
            className="watch-stops"
            stops={stops}
            states={states}
            sec={sec}
            triesOf={triesOf}
            onSolve={(s) => openStop(s, states.get(s.id)?.state ? undefined : 'there')}
            onSeek={(s) => goTo(leadIn(s))}
            onTries={(s) => {
              player?.pause();
              cameFrom.current = true;
              navigate('watch', { v: id, tries: s.id });
            }}
            onMove={(s) => void moveStop(s, now.current)}
            onSide={(s, t) => void setSide(s, t)}
            onRemove={(s) => void removeStop(s)}
            tagOf={tagOf}
            onTag={(s, p) => void setTag(s, p)}
          >
            {(others > 0 || at > 0) && (
              <div className="row wa-more">
                {others > 0 && (
                  <button className="linklike small" onClick={() => void saveWork(id, () => ({ wide: true }))}>
                    {others === 1 ? '1 more position is set up in it: stop there too' : `${others} more positions are set up in it: stop there too`}
                  </button>
                )}
                {at > 0 && (
                  <button className="linklike small" onClick={() => void saveWork(id, () => ({ removed: [] }))}>
                    {at === 1 ? 'Put back the one you took out' : `Put back the ${at} you took out`}
                  </button>
                )}
              </div>
            )}
          </StopList>
          <Notes className="watch-notes" key={id} id={id} notes={work?.notes ?? ''} />
        </div>
        {next && watchedThrough(seconds, { id, at: sec }) && (
          <a className="btn" href={watchHref(next.id)}>
            Next episode: {next.title}
          </a>
        )}
      </div>
      {over}
    </>
  );
}

/** The video's position, whoever is to move (nothing says it at some). */
const seen = (key: string): Chess | undefined => (key ? (lessonPos(key) ?? lessonPos(withTurn(key, 'w')) ?? lessonPos(withTurn(key, 'b'))) : undefined);

/** The board beside the video: it shows what the video's board shows, until you move a piece on it to try something. */
function FollowBoard({ steps, sec }: { steps: Lesson['steps']; sec: number }) {
  const [side, setSide] = useState<Color>('white');
  const [own, setOwn] = useState<{ pos: Chess; uci?: string }[]>([]);
  // (Between two boards the last one stays; before the first, the first that comes.)
  let i = stepAt(steps, sec);
  while (i > 0 && !steps[i][1]) i--;
  const step = steps[Math.max(0, i)];
  const pos = useMemo(() => seen(step[1]), [step]);
  const now = own[own.length - 1];
  const shown = now?.pos ?? pos;
  const early = i < 0;
  if (!shown) return null;
  return (
    <>
      <Board
        pos={shown}
        orientation={side}
        interactive={!shown.isEnd()}
        lastMove={now?.uci}
        onMove={(uci) => {
          const r = playUci(shown, uci);
          if (r) setOwn([...own, { pos: r.pos as Chess, uci: r.uci }]);
        }}
      />
      <div className="row wa-board-bar">
        <span className="muted small">{own.length ? 'Your own moves. The video’s board waits.' : early ? 'The first position' : /^\d/.test(step[2]) ? `In the video: ${step[2]}` : 'The video’s board'}</span>
        <span className="spacer" />
        {own.length > 0 && (
          <Button small onClick={() => setOwn([])}>
            Follow the video
          </Button>
        )}
        <Button small kind="ghost" onClick={() => setSide(side === 'white' ? 'black' : 'white')}>
          Flip
        </Button>
      </div>
    </>
  );
}

/** A position set up by hand, from the video's board if there is one. */
function SetUp({ from, onDone, onCancel }: { from: string; onDone: (key: string) => void; onCancel: () => void }) {
  const [fen, setFen] = useState(() => {
    const pos = seen(from);
    return pos ? `${keyOf(pos)} 0 1` : '4k3/8/8/8/8/8/8/4K3 w - - 0 1';
  });
  const turn = fen.split(' ')[1] as 'w' | 'b';
  const key = `${fen.split(' ')[0]} ${turn} - -`;
  const ok = !!lessonPos(key) && !!fen.split(' ')[0].match(/[a-jl-z]/i);
  return (
    <div className="col wa-setup">
      <SetupBoard fen={fen} onChange={setFen} orientation="white" />
      <div className="row">
        <div className="seg" role="group" aria-label="Whose move it is">
          {(['w', 'b'] as const).map((t) => (
            <button key={t} className={turn === t ? 'active' : ''} aria-pressed={turn === t} onClick={() => setFen(`${fen.split(' ')[0]} ${t} - - 0 1`)}>
              {t === 'w' ? 'White to move' : 'Black to move'}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <Button kind="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button kind="primary" disabled={!ok} onClick={() => onDone(key)}>
          Solve it
        </Button>
      </div>
    </div>
  );
}

const STATE_LABEL = { solved: 'Solved', missed: 'Missed' } as const;

function StopList({
  className = '',
  stops,
  states,
  sec,
  triesOf,
  onSolve,
  onSeek,
  onTries,
  onMove,
  onSide,
  onRemove,
  tagOf,
  onTag,
  children,
}: {
  className?: string;
  stops: readonly Stop[];
  states: Progress['states'];
  sec: number;
  triesOf: (s: Stop) => EndgameTry[];
  onSolve: (s: Stop) => void;
  onSeek: (s: Stop) => void;
  onTries: (s: Stop) => void;
  onMove: (s: Stop) => void;
  onSide: (s: Stop, turn: 'w' | 'b') => void;
  onRemove: (s: Stop) => void;
  tagOf: (s: Stop) => PartTag;
  onTag: (s: Stop, p: LessonPart | undefined) => void;
  children?: ReactNode;
}) {
  if (!stops.length && !children) return null;
  const solved = [...states.values()].filter((s) => s.state === 'solved').length;
  const next = stops.find((s) => s.sec > sec);
  return (
    <section className={`panel col ${className}`}>
      <div className="row">
        <h2>Positions to solve</h2>
        {stops.length > 0 && (
          <span className="muted small">
            {solved} of {stops.length} solved
          </span>
        )}
      </div>
      <ul className="wa-list">
        {stops.map((s) => {
          const st = states.get(s.id);
          const pos = lessonPos(s.key);
          const you = turnOf(s.key);
          const n = triesOf(s).length;
          const other = turned(s.key);
          return (
            <li key={s.id} className={s === next ? 'next' : ''}>
              <button className="wa-stop" onClick={() => onSolve(s)} title={n ? 'Solve it again' : 'Solve it now, without watching up to it'}>
                <span className="wa-thumb">{pos && <MiniBoard pos={pos} orientation={you ?? 'white'} size="fill" />}</span>
                <span className="wa-body">
                  <b>{formatTimestamp(s.sec)}</b>
                  <span className="muted small">{s.sure ? `${sideName(you)} to move` : 'whose move?'}</span>
                  {st?.state && (
                    <span className={`small ${st.state === 'solved' ? 'good-text' : 'bad-text'}`}>
                      {STATE_LABEL[st.state]}
                      {n > 1 ? ` · ${n} tries` : ''}
                    </span>
                  )}
                </span>
              </button>
              <LessonTag tag={tagOf(s)} onPick={(p) => onTag(s, p)} />
              <MoreMenu label={`More for the position at ${formatTimestamp(s.sec)}`}>
                <button onClick={() => onSeek(s)}>Watch from there</button>
                {n > 0 && <button onClick={() => onTries(s)}>{n === 1 ? 'Your try and answers' : `Your ${n} tries and answers`}</button>}
                {other && <button onClick={() => onSide(s, you === 'white' ? 'b' : 'w')}>{sideName(you === 'white' ? 'black' : 'white')} to move instead</button>}
                <button onClick={() => onMove(s)}>Stop at {formatTimestamp(sec)} instead</button>
                <button onClick={() => onRemove(s)}>Don’t stop here</button>
              </MoreMenu>
            </li>
          );
        })}
      </ul>
      {children}
    </section>
  );
}

/** Your notes on the episode: saved as you stop typing, and when you leave the box or the page. */
function Notes({ id, notes, className = '' }: { id: string; notes: string; className?: string }) {
  const [text, setText] = useState(notes);
  const latest = useRef({ text, saved: notes });
  latest.current.text = text;
  const save = useCallback(() => {
    const t = latest.current;
    if (t.text === t.saved) return;
    t.saved = t.text;
    void saveWork(id, () => ({ notes: t.text }));
  }, [id]);
  useEffect(() => {
    const t = setTimeout(save, 1000);
    return () => clearTimeout(t);
  }, [text, save]);
  useEffect(() => save, [save]);
  return (
    <section className={`panel col ${className}`}>
      <h2>
        <label htmlFor="wa-notes">Your notes</label>
      </h2>
      <textarea id="wa-notes" value={text} onChange={(e) => setText(e.target.value)} onBlur={save} rows={4} placeholder="The idea in your words" />
    </section>
  );
}
