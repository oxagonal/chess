import { describe, expect, it, vi } from 'vitest';
import { revealPane, studioReady } from '../lib/studioReveal';

const panes = (visible: boolean) => {
  const setActive = vi.fn();
  return { setActive, panes: { getPanel: (id: string) => (id === 'board' ? { api: { isVisible: visible, setActive } } : undefined) } };
};

describe('bringing a studio pane to the front', () => {
  it('a hidden Board comes to the front when the studio opens after the ask', () => {
    const p = panes(false);
    revealPane('builder', 'board');
    studioReady('builder', p.panes);
    expect(p.setActive).toHaveBeenCalledTimes(1);
    studioReady('builder', undefined);
  });
  it('an open studio does it at once (next tick); a Board already showing is left alone', async () => {
    const hidden = panes(false);
    studioReady('b2', hidden.panes);
    revealPane('b2', 'board');
    await new Promise((r) => setTimeout(r, 0));
    expect(hidden.setActive).toHaveBeenCalledTimes(1);
    const shown = panes(true);
    studioReady('b3', shown.panes);
    revealPane('b3', 'board');
    await new Promise((r) => setTimeout(r, 0));
    expect(shown.setActive).not.toHaveBeenCalled();
  });
  it('a studio of another kind, or one opening long after, is left alone', () => {
    const p = panes(false);
    revealPane('builder', 'board');
    studioReady('review', p.panes);
    expect(p.setActive).not.toHaveBeenCalled();
    vi.useFakeTimers();
    revealPane('builder', 'board');
    vi.advanceTimersByTime(5000);
    studioReady('builder', p.panes);
    expect(p.setActive).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
