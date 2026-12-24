import { describe, expect, it } from 'vitest';
import { startFrom } from '../services/crashGuard';

describe('crash guard', () => {
  it('a start that finds the last one still under way counts a crash; two in a row turn safe mode on', () => {
    const first = startFrom({ crashes: 0 }, 1000);
    expect(first).toMatchObject({ crashes: 0, running: { at: 1000, crumbs: [] } });
    expect(first.safe).toBeUndefined();
    const running = { ...first, running: { at: 1000, crumbs: ['opened #/puzzles', 'syncing'] } };
    const second = startFrom(running, 2000);
    expect(second.crashes).toBe(1);
    expect(second.lastCrash?.crumbs).toEqual(['opened #/puzzles', 'syncing']);
    expect(second.safe).toBeUndefined();
    const third = startFrom(second, 3000);
    expect(third.crashes).toBe(2);
    expect(third.safe).toBe(true);
  });

  it('a start after one that went fine or was left is a normal one, and safe mode stays until you leave it', () => {
    expect(startFrom({ crashes: 0, lastCrash: { at: 5, crumbs: ['x'] } }, 10)).toMatchObject({ crashes: 0, lastCrash: { at: 5 } });
    expect(startFrom({ crashes: 0, safe: true }, 10).safe).toBe(true);
    expect(startFrom({ crashes: 0 }, 10, true).safe).toBe(true);
  });
});
