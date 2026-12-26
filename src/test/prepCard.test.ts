import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepPrepCard, prepCardOff } from '../lib/prepCard';

describe('the card where a game left your prep', () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows until you close it, then stays closed until you bring it back', () => {
    expect(prepCardOff()).toBe(false);
    keepPrepCard(false);
    expect(prepCardOff()).toBe(true);
    keepPrepCard(true);
    expect(prepCardOff()).toBe(false);
  });
  it('shows when nothing can be kept', () => {
    const no = () => {
      throw new Error('denied');
    };
    vi.stubGlobal('localStorage', { getItem: no, setItem: no, removeItem: no });
    expect(() => keepPrepCard(false)).not.toThrow();
    expect(prepCardOff()).toBe(false);
  });
});
