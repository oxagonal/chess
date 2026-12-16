import { describe, expect, it } from 'vitest';
import { nextRecall, noteId } from '../db/structureNotes';

const DAY = 86_400_000;

describe('the structure notebook', () => {
  it('spaces the recalls out when you remember the plan, and brings it back tomorrow when you don’t', () => {
    const now = 1_000_000;
    // A day, then 3, 8, 20 days…
    expect(nextRecall({ interval: 1 }, true, now)).toEqual({ interval: 3, due: now + 3 * DAY });
    expect(nextRecall({ interval: 3 }, true, now).interval).toBe(8);
    expect(nextRecall({ interval: 8 }, true, now).interval).toBe(20);
    expect(nextRecall({ interval: 100 }, true, now).interval).toBe(180);
    expect(nextRecall({ interval: 13 }, false, now)).toEqual({ interval: 1, due: now + DAY });
  });

  it('keeps one note per structure and color', () => {
    expect(noteId('white', 'W d4 | B d5')).toBe('white|W d4 | B d5');
    expect(noteId('black', 'W d4 | B d5')).not.toBe(noteId('white', 'W d4 | B d5'));
  });
});
