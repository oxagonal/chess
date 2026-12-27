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
    // Asked for in the address: it says so, not "closed by itself twice".
    expect(startFrom({ crashes: 0 }, 10, true)).toMatchObject({ safe: true, asked: true });
    expect(startFrom({ crashes: 1, running: { at: 5, crumbs: [] } }, 1e6, true).asked).toBeUndefined();
    expect(startFrom({ crashes: 0 }, 10, true).safe).toBe(true);
  });

  it('a tab open beside it is not a crash; the same tab again, or one not heard from, is', () => {
    const a = startFrom({ crashes: 0 }, 1000, false, 'a');
    // (Three links opened one after another: the first two still up.)
    const b = startFrom({ ...a, running: { ...a.running!, beat: 3000 } }, 4000, false, 'b');
    expect(b).toMatchObject({ crashes: 0, running: { at: 4000, tab: 'b' } });
    const c = startFrom(b, 6000, false, 'c');
    expect(c.crashes).toBe(0);
    expect(c.safe).toBeUndefined();
    // Its page went down and came up again in the same tab.
    expect(startFrom(c, 7000, false, 'c').crashes).toBe(1);
    // The app closed by itself, and opened anew some time later.
    expect(startFrom(c, 60_000, false, 'd').crashes).toBe(1);
  });
});
