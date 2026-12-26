import { describe, expect, it } from 'vitest';
import { footStrip } from '../lib/screenFit';

describe('a home-screen app short of the screen by the status bar', () => {
  it('is the strip at the foot, on phones of different sizes', () => {
    expect(footStrip({ screen: 852, inner: 793, width: 393, safeTop: 59 })).toBe(59);
    expect(footStrip({ screen: 956, inner: 894, width: 440, safeTop: 62 })).toBe(62);
  });
  it('is nothing when the app has the whole screen, or an opaque status bar above it', () => {
    expect(footStrip({ screen: 852, inner: 852, width: 393, safeTop: 59 })).toBe(0);
    expect(footStrip({ screen: 852, inner: 793, width: 393, safeTop: 0 })).toBe(0);
  });
  it('is not the keyboard, nor a phone held sideways', () => {
    expect(footStrip({ screen: 852, inner: 516, width: 393, safeTop: 59 })).toBe(0);
    expect(footStrip({ screen: 852, inner: 334, width: 852, safeTop: 0 })).toBe(0);
  });
});
