/**
 * The Stockfish box's lines, kept: whatever depth it got to in a position is there when you come back, in memory
 * at once and on this device (db.keptLines) after a reload. Only the box reads them (services/engine's
 * analysePosition): a move being judged never uses one. A cache: not synced, not in backups.
 *
 * Written a moment after a search ends or is dropped, never as it goes. A page that's closing leaves what it hasn't
 * written in localStorage, for the next one to write: a database write begun then is dropped now and then (2 in 40
 * reloads in Chromium, even committed at once).
 */
import { db, type KeptLinesRow } from '../db/db';
import { addKept, KEEP_FROM_DEPTH, type KeptSet } from '../lib/keptLines';

/** Positions kept on the device; past this the oldest go. */
export const KEPT_POSITIONS = 5000;
/** Positions kept in memory (the rest are read from the device again). */
const IN_MEMORY = 500;
/** Several searches dropped one after the other are written together. */
const WRITE_AFTER_MS = 400;
/** A position looked at again counts as new for the cap, noted at most once a day. */
const TOUCH_MS = 86_400_000;
/** Rows written between two checks of the cap. */
const TRIM_EVERY = 100;
/** What a closing page left for the next one to write. */
const LEFT_KEY = 'tabiya:keptLines';

interface Entry {
  sets: readonly KeptSet[];
  /** The device's row has been read into it. */
  read: boolean;
}

const mem = new Map<string, Entry>();
/** Waiting to be written. (The entries themselves: one can leave the memory first.) */
const unsaved = new Map<string, Entry>();
let timer: ReturnType<typeof setTimeout> | undefined;
let sinceTrim = Infinity;

function entryOf(key: string): Entry {
  const e = mem.get(key) ?? unsaved.get(key) ?? { sets: [], read: false };
  mem.delete(key);
  mem.set(key, e);
  if (mem.size > IN_MEMORY) mem.delete(mem.keys().next().value!);
  return e;
}

const deepOnes = (sets: readonly KeptSet[]) => sets.filter((s) => s.depth >= KEEP_FROM_DEPTH);

function saveSoon(key: string, e: Entry) {
  unsaved.set(key, e);
  timer ??= setTimeout(() => void saveKept(), WRITE_AFTER_MS);
}

/** What's kept for a position in memory, without waiting; `read`: the device has nothing more. */
export function keptNow(key: string): Readonly<Entry> {
  return mem.get(key) ?? unsaved.get(key) ?? { sets: [], read: false };
}

/** What's kept for a position, read from the device if it isn't in memory yet. */
export async function keptFor(key: string): Promise<readonly KeptSet[]> {
  const known = keptNow(key);
  if (known.read) return known.sets;
  let row: KeptLinesRow | undefined;
  try {
    row = await db.keptLines.get(key);
  } catch {
    return known.sets; // (The device's storage isn't answering: what's in memory will do.)
  }
  const e = entryOf(key);
  e.sets = (row?.sets ?? []).reduce(addKept, e.sets);
  e.read = true;
  if (row && Date.now() - row.at > TOUCH_MS) saveSoon(key, e);
  return e.sets;
}

/** Keep what a search found in a position, if it's deeper (or has more lines) than what's kept. */
export function keepLines(key: string, set: KeptSet | undefined): void {
  if (!set) return;
  const e = entryOf(key);
  const sets = addKept(e.sets, set);
  if (sets === e.sets) return;
  e.sets = sets;
  if (set.depth >= KEEP_FROM_DEPTH) saveSoon(key, e);
}

function take(): [string, Entry][] {
  clearTimeout(timer);
  timer = undefined;
  const out = [...unsaved];
  unsaved.clear();
  return out;
}

/** Write what's waiting, joined with what the device has by now (another tab may have gone deeper). */
export async function saveKept(): Promise<void> {
  const todo = take();
  if (!todo.length) return;
  try {
    await db.transaction('rw', db.keptLines, async () => {
      const old = await db.keptLines.bulkGet(todo.map(([k]) => k));
      const at = Date.now();
      todo.forEach(([, e], i) => {
        e.sets = (old[i]?.sets ?? []).reduce(addKept, e.sets);
        e.read = true;
      });
      await db.keptLines.bulkPut(todo.map(([key, e]) => ({ key, at, sets: deepOnes(e.sets) })));
    });
    if ((sinceTrim += todo.length) >= TRIM_EVERY) {
      sinceTrim = 0;
      await trimKept();
    }
  } catch (e) {
    console.warn("Stockfish's lines weren't kept on this device:", e); // (They're still in memory.)
  }
}

/** Past `most` positions, the ones kept longest ago go. */
export async function trimKept(most = KEPT_POSITIONS): Promise<void> {
  const over = (await db.keptLines.count()) - most;
  if (over > 0) await db.keptLines.bulkDelete(await db.keptLines.orderBy('at').limit(over).primaryKeys());
}

/** The page is going away: what isn't written yet is left for the next one (and still waits here, if the page comes back). */
export function leaveKept(): void {
  if (!unsaved.size) return;
  try {
    const rows = [...unsaved].map(([key, e]): LeftRow => ({ key, sets: deepOnes(e.sets) }));
    localStorage.setItem(LEFT_KEY, JSON.stringify([...readLeft(), ...rows].slice(-50)));
  } catch {
    /* full or blocked: it isn't kept */
  }
}

type LeftRow = Pick<KeptLinesRow, 'key' | 'sets'>;
function readLeft(): LeftRow[] {
  try {
    const rows = JSON.parse(localStorage.getItem(LEFT_KEY) ?? '[]') as LeftRow[];
    return Array.isArray(rows) ? rows.filter((r) => typeof r?.key === 'string' && Array.isArray(r.sets)) : [];
  } catch {
    return [];
  }
}

/** What the last page left as it closed: known at once, and written. */
export function takeLeft(): void {
  const rows = readLeft();
  if (!rows.length) return;
  for (const r of rows) for (const s of r.sets) keepLines(r.key, s);
  try {
    localStorage.removeItem(LEFT_KEY);
  } catch {
    /* blocked */
  }
}

/** Everything kept is forgotten (Delete all data). */
export async function forgetKept(): Promise<void> {
  take();
  mem.clear();
  try {
    localStorage.removeItem(LEFT_KEY);
  } catch {
    /* blocked, or none (tests) */
  }
  await db.keptLines.clear();
}

/** The searches going on now: each says what it has so far when the page is hidden or closed. */
const going = new Set<() => void>();

/** `keepNow` is called when the page is hidden or closed, until the function returned is called. */
export function whileSearching(keepNow: () => void): () => void {
  going.add(keepNow);
  return () => void going.delete(keepNow);
}

const askAll = () => going.forEach((keepNow) => keepNow());

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  takeLeft();
  // Closing a tab or leaving the site: pagehide. Another tab or app in front (on a phone, often the last we hear
  // before the page is dropped): hidden, with the page still there to read before it writes.
  window.addEventListener('pagehide', () => {
    askAll();
    leaveKept();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return;
    askAll();
    void saveKept();
  });
}
