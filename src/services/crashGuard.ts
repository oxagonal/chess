/**
 * Safe mode, for when the app keeps closing by itself. A crash of the browser's page (out of memory, say)
 * runs no code on its way out, so each start notes it's under way, and the note is taken off once the app
 * has stayed up a while or you leave it. A start that finds the last one's note still there knows that one
 * crashed. After two in a row the app opens in safe mode: no sync and none of the background jobs, the
 * puzzle run or endgame you were in put aside, Settings rather than the page it crashed on, and a note of
 * what it was busy with when it closed. It stays in safe mode until you choose to start normally.
 *
 * Imported first in main.tsx: the exercises' saved state is put aside before anything reads it.
 */
const KEY = 'tabiya:boot';
/** Up this long (in sight) and it's taken to have started fine. */
const STABLE_MS = 45_000;
/** Two crashes in a row turn safe mode on. */
const CRASHES_FOR_SAFE = 2;
const MAX_CRUMBS = 24;
/** Under way, a start says so this often; heard from this recently, it's a tab open beside this one, not a crash. */
const BEAT_MS = 2000;
const BESIDE_MS = 5000;
/** The puzzle block or run (kept on the device) and the endgame drill (kept for the tab) you were in (services/exercises): what a page opens into. */
const SET_ASIDE: readonly { key: string; tabOnly?: boolean }[] = [{ key: 'chess-prep:puzzleBlock' }, { key: 'chess-prep:endgameDrill', tabOnly: true }];

interface Start {
  at: number;
  /** What it was doing: the pages it was on and the jobs it had begun, in order. */
  crumbs: string[];
  /** The tab it's in (a reload is the same tab), and when it last said it was still up. */
  tab?: string;
  beat?: number;
}
interface BootState {
  /** The start under way (taken off when it's fine, or on leaving). */
  running?: Start;
  /** Crashes in a row. */
  crashes: number;
  /** The latest start that crashed. */
  lastCrash?: Start;
  safe?: boolean;
  /** You asked for it (?safe in the address), not two crashes in a row. */
  asked?: boolean;
}

function read(): BootState {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as BootState | null;
    return v && typeof v === 'object' ? { crashes: Number(v.crashes) || 0, ...(v.running ? { running: v.running } : {}), ...(v.lastCrash ? { lastCrash: v.lastCrash } : {}), ...(v.safe ? { safe: true } : {}), ...(v.asked ? { asked: true } : {}) } : { crashes: 0 };
  } catch {
    return { crashes: 0 };
  }
}
function write(s: BootState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable: no safe mode, the app as before */
  }
}

/** Another tab's start, still up a moment ago: open beside this one (several links opened at once), not one that crashed. */
const beside = (r: Start, now: number, tab?: string) => r.tab !== undefined && r.tab !== tab && now - (r.beat ?? r.at) < BESIDE_MS;

/** What a start finds (exported for the tests). */
export function startFrom(s: BootState, now: number, forced = false, tab?: string): BootState {
  const crashed = !!s.running && !beside(s.running, now, tab);
  const crashes = crashed ? s.crashes + 1 : s.crashes;
  return {
    running: { at: now, crumbs: [], ...(tab ? { tab } : {}) },
    crashes,
    ...(crashed ? { lastCrash: s.running } : s.lastCrash ? { lastCrash: s.lastCrash } : {}),
    ...(s.safe || forced || crashes >= CRASHES_FOR_SAFE ? { safe: true } : {}),
    ...(s.asked || (forced && !s.safe && crashes < CRASHES_FOR_SAFE) ? { asked: true } : {}),
  };
}

let state: BootState = { crashes: 0 };
let stableTimer: ReturnType<typeof setTimeout> | undefined;
let beatTimer: ReturnType<typeof setInterval> | undefined;

/** This tab's name: the same after a reload, or after its page crashed. */
const TAB_KEY = 'tabiya:tab';
function tabName(): string | undefined {
  try {
    const had = sessionStorage.getItem(TAB_KEY);
    if (had) return had;
    const name = Math.random().toString(36).slice(2, 10);
    sessionStorage.setItem(TAB_KEY, name);
    return name;
  } catch {
    return undefined;
  }
}
let tab: string | undefined;
/** The start under way is this tab's own (not one opened beside it since). */
const mine = (s: BootState) => !!s.running && s.running.tab === tab;

function arm() {
  disarm();
  stableTimer = setTimeout(() => {
    disarm();
    // Up a while: this start went fine (still in safe mode if it's on, until you choose otherwise).
    const s = read();
    state = { ...s, crashes: 0 };
    if (mine(s)) delete state.running;
    write(state);
  }, STABLE_MS);
  beatTimer = setInterval(() => {
    const s = read();
    if (mine(s)) write({ ...s, running: { ...s.running!, beat: Date.now() } });
  }, BEAT_MS);
}
function disarm() {
  clearTimeout(stableTimer);
  clearInterval(beatTimer);
}

function init() {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  const forced = /[?&]safe\b/.test(window.location.search);
  tab = tabName();
  // (Opened in the background, out of sight: nothing to tell from it, and no note until you look at it. Five links
  // opened at once each found the last one's note, and the app came up in safe mode.)
  const unseen = document.hidden;
  state = unseen ? { ...read(), ...(forced ? { safe: true, asked: true } : {}) } : startFrom(read(), Date.now(), forced, tab);
  if (state.safe) {
    for (const { key } of SET_ASIDE) {
      try {
        const v = localStorage.getItem(key) ?? sessionStorage.getItem(key);
        if (v !== null) localStorage.setItem(`${key}:setAside`, v);
        localStorage.removeItem(key);
        sessionStorage.removeItem(key);
      } catch {
        /* as above */
      }
    }
    if (!window.location.hash.startsWith('#/settings')) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/settings`);
  }
  write(state);
  if (!unseen) arm();
  crumb(`opened ${window.location.hash || '#/'}`);
  // Leaving isn't a crash (and iOS may close the app in the background as it likes): the note comes off, and
  // goes back on when you're back.
  const away = () => {
    disarm();
    const s = read();
    if (!mine(s)) return;
    delete s.running;
    write(s);
  };
  const back = () => {
    const s = read();
    if (!s.running) write({ ...s, running: { at: Date.now(), crumbs: [`back on ${window.location.hash || '#/'}`], ...(tab ? { tab } : {}) } });
    arm();
  };
  document.addEventListener('visibilitychange', () => (document.hidden ? away() : back()));
  window.addEventListener('pagehide', away);
  window.addEventListener('hashchange', () => crumb(`page ${window.location.hash || '#/'}`));
}

/** Note what the app is about to do, for safe mode's "it was busy with". */
export function crumb(what: string) {
  const s = read();
  if (!s.running || !mine(s)) return;
  s.running.crumbs = [...s.running.crumbs, what].slice(-MAX_CRUMBS);
  write(s);
}

/** In safe mode: the background jobs stay off. */
export function safeMode(): boolean {
  return !!state.safe;
}

/** What safe mode shows: how many crashes (or that you asked for it), and what the latest one was busy with. */
export function lastCrash(): { crashes: number; crumbs: string[]; at?: number; asked?: boolean } {
  const s = read();
  return { asked: s.asked, crashes: Math.max(s.crashes, CRASHES_FOR_SAFE), crumbs: s.lastCrash?.crumbs ?? [], at: s.lastCrash?.at };
}

/** A start afresh, on Home (only the hash changing wouldn't load the app again). */
function restart() {
  window.history.replaceState(null, '', `${window.location.pathname}#/`);
  window.location.reload();
}

/** Out of safe mode: the next start is a normal one (the puzzle run or endgame put aside comes back). */
export function startNormally() {
  for (const { key, tabOnly } of SET_ASIDE) {
    try {
      const v = localStorage.getItem(`${key}:setAside`);
      const store = tabOnly ? sessionStorage : localStorage;
      if (v !== null && store.getItem(key) === null) store.setItem(key, v);
      localStorage.removeItem(`${key}:setAside`);
    } catch {
      /* as above */
    }
  }
  write({ crashes: 0 });
  restart();
}

/** Out of safe mode, leaving the puzzle run or endgame you were in behind (in case it's what crashed). */
export function startNormallyWithout() {
  for (const { key } of SET_ASIDE) {
    try {
      localStorage.removeItem(`${key}:setAside`);
    } catch {
      /* as above */
    }
  }
  write({ crashes: 0 });
  restart();
}

init();
