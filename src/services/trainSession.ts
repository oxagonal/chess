/**
 * A training session's place, kept for the browser tab (sessionStorage), so leaving it — another
 * tab, the browser's Back, a reload — and opening its address again (#/train?…&t=…) carries on where
 * you were: the queue, what's left of it, your misses and counts, and the line you're in. Keyed by
 * the session's `t` (when it was started); a finished session is kept too, so Back shows its summary.
 */

/** review = due moves, learn = new moves, drill = extra practice of a chosen line / your weakest moves. */
export type SessionMode = 'review' | 'learn' | 'drill';

export interface SavedLine {
  repId: string;
  /** The line's moves (scope move ids) and how each is asked (a trainer StepKind). */
  steps: [id: string, kind: string][];
  phase: 'show' | 'quiz';
  order?: { index: number; count: number };
  repeat?: boolean;
  newMoves?: boolean;
  /** Moves played so far. */
  idx: number;
  wrong: number;
  hint: boolean;
  /** The missed move whose note is open. */
  noteMove?: { id: string; san: string };
  /** The moves missed in this line so far (SAN). */
  missed: string[];
}

export interface SavedTrainSession {
  v: 1;
  t: string;
  /** The session's address, to open it again. */
  href: string;
  mode: SessionMode;
  /** What's trained, as the address has it: 'all', a color, `set:<id>` or a chapter. */
  rep: string;
  /** Its name, e.g. "All White chapters". */
  name: string;
  savedAt: number;
  /** The scopes trained (one per color), by id. */
  scopes: string[];
  /** Card ids, in the session's order. */
  queue: string[];
  pending: string[];
  notes: string[];
  /** Moves never learned that no line has taught yet. */
  teach: string[];
  /** Skip repeats: your moves played so far. */
  seen: string[];
  /** Drills: moves graded already. */
  graded: string[];
  /** Every move you've answered, once each: whether you missed it (the session's counts). */
  answered: [id: string, san: string, missed: boolean][];
  /** Positions you missed, with the moves to them (ids), to come back at the end. */
  missedPos: [cardId: string, scopeId: string, path: string[]][];
  repeat: { started: boolean; queue: string[]; round: number; roundMissed: boolean };
  repeatInfo?: { left: number; total: number; round: number };
  /** The lines played (move ids) and what you missed in each (SAN), for the cards at the end. */
  played: { scopeId: string; path: string[]; missed: string[] }[];
  line?: SavedLine;
  /** Edit line: the builder was open on this line. */
  editing?: { repId: string; chapterId: string; line: string };
  finished: boolean;
}

const PREFIX = 'chess-prep:train:';
const LAST = 'chess-prep:train-last';
/** Sessions kept per tab (the latest ones); older ones are dropped. */
const KEEP = 6;
/** A session left alone this long is over: its address starts afresh. */
const STALE_MS = 12 * 60 * 60 * 1000;

function store(): Storage | undefined {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined; // (storage blocked: sessions just aren't kept)
  }
}

export function loadTrainSession(t: string, now = Date.now()): SavedTrainSession | undefined {
  try {
    const raw = store()?.getItem(PREFIX + t);
    if (!raw) return undefined;
    const s = JSON.parse(raw) as SavedTrainSession;
    if (s?.v !== 1 || now - s.savedAt > STALE_MS) return undefined;
    return s;
  } catch {
    return undefined;
  }
}

export function saveTrainSession(s: SavedTrainSession): void {
  const st = store();
  if (!st) return;
  try {
    st.setItem(PREFIX + s.t, JSON.stringify(s));
    st.setItem(LAST, s.t);
    // Only the latest few: each is a few kilobytes, and a tab's storage is small.
    const keys: { key: string; at: number }[] = [];
    for (let i = 0; i < st.length; i++) {
      const key = st.key(i);
      if (!key?.startsWith(PREFIX)) continue;
      let at = 0;
      try {
        at = (JSON.parse(st.getItem(key) ?? '{}') as SavedTrainSession).savedAt ?? 0;
      } catch {
        /* unreadable: goes first */
      }
      keys.push({ key, at });
    }
    keys.sort((a, b) => b.at - a.at);
    for (const { key } of keys.slice(KEEP)) st.removeItem(key);
  } catch {
    /* full or blocked: the session just isn't kept */
  }
}

/** Forget a session (ended with End): its address starts a new one. */
export function dropTrainSession(t: string): void {
  try {
    const st = store();
    st?.removeItem(PREFIX + t);
    if (st?.getItem(LAST) === t) st.removeItem(LAST);
  } catch {
    /* storage unavailable */
  }
}

/**
 * How many moves a saved session still has to ask you: what's left of its queue, the rest of the line
 * you're in, and the missed positions that come back at the end.
 */
export function movesLeft(s: Pick<SavedTrainSession, 'pending' | 'repeat' | 'line' | 'missedPos'>): number {
  const pending = new Set(s.pending);
  const line = s.line;
  const inLine = line ? line.steps.slice(line.idx).filter(([id, kind]) => kind !== 'auto' && !pending.has(id)).length : 0;
  return pending.size + inLine + (s.repeat.started ? s.repeat.queue.length : s.missedPos.length);
}

const MODE_LABEL: Record<SessionMode, string> = { review: 'Review', learn: 'Learn', drill: 'Drill' };

/**
 * The training session in progress in this tab, for a "Resume" button: its address, what it is
 * ("Review", "Learn", "Drill"), what it trains, and how many moves it has left. Undefined when there's
 * none, or the latest one is finished or was ended.
 */
export function currentTrainSession(now = Date.now()): { href: string; label: string; name: string; left: number } | undefined {
  let t: string | null | undefined;
  try {
    t = store()?.getItem(LAST);
  } catch {
    return undefined;
  }
  const s = t ? loadTrainSession(t, now) : undefined;
  if (!s || s.finished) return undefined;
  const left = movesLeft(s);
  return left ? { href: s.href, label: MODE_LABEL[s.mode], name: s.name, left } : undefined;
}

/**
 * A session's result in one line: "32 moves, missed e4", "12 moves, all right first time". The
 * misses are the moves you got wrong or asked for, once each, as the cards under it list them.
 */
export function sessionSummary(moves: number, missed: readonly string[]): string {
  const n = `${moves} move${moves === 1 ? '' : 's'}`;
  if (!missed.length) return moves ? `${n}, all right first time` : 'No moves played';
  const shown = missed.length > 4 ? missed.slice(0, 3) : missed;
  const rest = missed.length - shown.length;
  const list = rest ? `${shown.join(', ')} and ${rest} more` : shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}` : shown[0];
  return `${n}, missed ${list}`;
}
