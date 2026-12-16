/**
 * Positional's notebook: your own plan for each pawn structure (and color), and its recall, spaced out
 * like a card's: a day after you write it, then about 2.5 times as long after each time you remember it,
 * back to a day when you don't.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db';
import type { Color } from '../lib/chess';
import type { StructureNote } from '../lib/types';

const DAY = 86_400_000;
export const noteId = (color: Color, key: string) => `${color}|${key}`;

export function useStructureNote(color: Color, key: string): StructureNote | null | undefined {
  return useLiveQuery(async () => (await db.structureNotes.get(noteId(color, key))) ?? null, [color, key]);
}

/**
 * The notes due for recall now, the longest waiting first: asked again as `tick` changes, and whenever a
 * note changes (all of them are read, a few dozen at most, so a note that just came due is seen too).
 */
export function useDueNotes(tick: number): StructureNote[] | undefined {
  return useLiveQuery(async () => {
    const now = Date.now();
    return (await db.structureNotes.toArray()).filter((n) => n.due <= now).sort((a, b) => a.due - b.due);
  }, [tick]);
}

export function dueNoteCount(now: number): Promise<number> {
  return db.structureNotes.where('due').belowOrEqual(now).count();
}

/** Write (or rewrite) your plan; an empty one takes the note out. A new note is first recalled tomorrow. */
export async function saveNote(color: Color, key: string, plan: string, fenKey?: string, now = Date.now()): Promise<void> {
  const id = noteId(color, key);
  const text = plan.trim();
  const had = await db.structureNotes.get(id);
  if (!text) {
    if (had) await db.structureNotes.delete(id);
    return;
  }
  if (had) {
    if (had.plan !== text) await db.structureNotes.update(id, { plan: text, ...(fenKey && !had.fenKey ? { fenKey } : {}) });
    return;
  }
  await db.structureNotes.add({ id, color, key, plan: text, fenKey, createdAt: now, due: now + DAY, interval: 1 });
}

/** The next recall after one: further off when you remembered the plan, tomorrow when you didn't. */
export function nextRecall(note: Pick<StructureNote, 'interval'>, remembered: boolean, now = Date.now()): { interval: number; due: number } {
  const interval = remembered ? Math.min(180, Math.max(2, Math.round(note.interval * 2.5))) : 1;
  return { interval, due: now + interval * DAY };
}

export async function gradeNote(id: string, remembered: boolean, now = Date.now()): Promise<void> {
  const note = await db.structureNotes.get(id);
  if (!note) return;
  await db.structureNotes.update(id, { ...nextRecall(note, remembered, now), lastReviewed: now });
}
