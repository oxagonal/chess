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
/** The puzzle block or run and the endgame drill you were in (services/exercises): what a page opens into. */
const SET_ASIDE = ['chess-prep:puzzleBlock', 'chess-prep:endgameDrill'];

interface Start {
  at: number;
  /** What it was doing: the pages it was on and the jobs it had begun, in order. */
  crumbs: string[];
}
interface BootState {
  /** The start under way (taken off when it's fine, or on leaving). */
  running?: Start;
  /** Crashes in a row. */
  crashes: number;
  /** The latest start that crashed. */
  lastCrash?: Start;
  safe?: boolean;
}

function read(): BootState {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as BootState | null;
    return v && typeof v === 'object' ? { crashes: Number(v.crashes) || 0, ...(v.running ? { running: v.running } : {}), ...(v.lastCrash ? { lastCrash: v.lastCrash } : {}), ...(v.safe ? { safe: true } : {}) } : { crashes: 0 };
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

/** What a start finds (exported for the tests). */
export function startFrom(s: BootState, now: number, forced = false): BootState {
  const crashed = !!s.running;
  const crashes = crashed ? s.crashes + 1 : s.crashes;
  return {
    running: { at: now, crumbs: [] },
    crashes,
    ...(crashed ? { lastCrash: s.running } : s.lastCrash ? { lastCrash: s.lastCrash } : {}),
    ...(s.safe || forced || crashes >= CRASHES_FOR_SAFE ? { safe: true } : {}),
  };
}

let state: BootState = { crashes: 0 };
let stableTimer: ReturnType<typeof setTimeout> | undefined;

function arm() {
  clearTimeout(stableTimer);
  stableTimer = setTimeout(() => {
    // Up a while: this start went fine (still in safe mode if it's on, until you choose otherwise).
    state = { ...read(), crashes: 0 };
    delete state.running;
    write(state);
  }, STABLE_MS);
}

function init() {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  const forced = /[?&]safe\b/.test(window.location.search);
  state = startFrom(read(), Date.now(), forced);
  if (state.safe) {
    for (const k of SET_ASIDE) {
      try {
        const v = localStorage.getItem(k);
        if (v !== null) {
          localStorage.setItem(`${k}:setAside`, v);
          localStorage.removeItem(k);
        }
        sessionStorage.removeItem(k);
      } catch {
        /* as above */
      }
    }
    if (!window.location.hash.startsWith('#/settings')) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/settings`);
  }
  write(state);
  arm();
  crumb(`opened ${window.location.hash || '#/'}`);
  // Leaving isn't a crash (and iOS may close the app in the background as it likes): the note comes off, and
  // goes back on when you're back.
  const away = () => {
    clearTimeout(stableTimer);
    const s = read();
    delete s.running;
    write(s);
  };
  const back = () => {
    const s = read();
    if (!s.running) write({ ...s, running: { at: Date.now(), crumbs: [`back on ${window.location.hash || '#/'}`] } });
    arm();
  };
  document.addEventListener('visibilitychange', () => (document.hidden ? away() : back()));
  window.addEventListener('pagehide', away);
  window.addEventListener('hashchange', () => crumb(`page ${window.location.hash || '#/'}`));
}

/** Note what the app is about to do, for safe mode's "it was busy with". */
export function crumb(what: string) {
  const s = read();
  if (!s.running) return;
  s.running.crumbs = [...s.running.crumbs, what].slice(-MAX_CRUMBS);
  write(s);
}

/** In safe mode: the background jobs stay off. */
export function safeMode(): boolean {
  return !!state.safe;
}

/** What safe mode shows: how many crashes, and what the latest one was busy with. */
export function lastCrash(): { crashes: number; crumbs: string[]; at?: number } {
  const s = read();
  return { crashes: Math.max(s.crashes, CRASHES_FOR_SAFE), crumbs: s.lastCrash?.crumbs ?? [], at: s.lastCrash?.at };
}

/** A start afresh, on Home (only the hash changing wouldn't load the app again). */
function restart() {
  window.history.replaceState(null, '', `${window.location.pathname}#/`);
  window.location.reload();
}

/** Out of safe mode: the next start is a normal one (the puzzle run or endgame put aside comes back). */
export function startNormally() {
  for (const k of SET_ASIDE) {
    try {
      const v = localStorage.getItem(`${k}:setAside`);
      if (v !== null && localStorage.getItem(k) === null) localStorage.setItem(k, v);
      localStorage.removeItem(`${k}:setAside`);
    } catch {
      /* as above */
    }
  }
  write({ crashes: 0 });
  restart();
}

/** Out of safe mode, leaving the puzzle run or endgame you were in behind (in case it's what crashed). */
export function startNormallyWithout() {
  for (const k of SET_ASIDE) {
    try {
      localStorage.removeItem(`${k}:setAside`);
    } catch {
      /* as above */
    }
  }
  write({ crashes: 0 });
  restart();
}

init();
