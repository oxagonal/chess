/**
 * The colors come from scripts/gen-tokens.mjs (three inputs, Linear's method, in OKLCH). styles.css must hold its
 * output (the look at contrast 1, and the Higher contrast setting's set), so a hand edit to a token fails here: change
 * the generator's inputs and run it instead.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { INPUT, blockIn, contrastBlock, contrastBlockIn, tokenBlock, tokens } from '../../scripts/gen-tokens.mjs';
import { contrast } from '../../scripts/color.mjs';
import { STOP_COLORS } from '../worker/stop';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

describe('color tokens', () => {
  it("styles.css holds the generator's tokens (run node scripts/gen-tokens.mjs after changing its inputs)", () => {
    expect(blockIn(css)).toBe(tokenBlock());
  });

  it('keeps the rules the app relies on', () => {
    const T = tokens();
    // White on the green buttons: 3.08:1, accepted; hover and press deepen, so white gets more contrast.
    expect(contrast('#fff', T['accent-strong'])).toBeCloseTo(3.08, 1);
    expect(contrast('#fff', T['accent-hover'])).toBeGreaterThan(contrast('#fff', T['accent-strong']));
    expect(contrast('#fff', T['accent-press'])).toBeGreaterThan(contrast('#fff', T['accent-hover']));
    expect(contrast('#fff', T['blue-fill'])).toBeGreaterThanOrEqual(3.08);
    // Every text level reads on every panel it sits on.
    for (const level of ['text', 'muted', 'faint']) expect(contrast(T[level], T.panel2)).toBeGreaterThanOrEqual(4.5);
    // The surfaces rise from a near-black page; a border is a hairline of white that shows on any of them.
    const steps = ['bg', 'field', 'bg2', 'panel', 'panel2', 'panel3'].map((n) => contrast(T[n], '#000'));
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(T.border).toMatch(/^rgba\(255, 255, 255, /);
  });

  it('spreads surfaces and text further apart at a higher contrast', () => {
    const one = tokens(1);
    const more = tokens(1.25);
    expect(contrast(more.muted, more.panel)).toBeGreaterThan(contrast(one.muted, one.panel));
    expect(contrast(more.panel3, more.bg)).toBeGreaterThan(contrast(one.panel3, one.bg));
  });

  it("styles.css holds the Higher contrast setting's set, the generator's at its contrast", () => {
    expect(INPUT.high).toBe(1.25);
    expect(contrastBlockIn(css)).toBe(contrastBlock());
    // Only what changes is in it, under the attribute the setting puts on <html> (lib/contrast.ts).
    expect(contrastBlock()).toContain(":root[data-contrast='high'] {");
    expect(contrastBlock()).not.toContain('--accent-strong');
  });

  it('the Higher contrast set reads more clearly and keeps the rules', () => {
    const one = tokens();
    const high = tokens(INPUT.high);
    for (const level of ['text', 'muted', 'faint']) {
      expect(contrast(high[level], high.panel), level).toBeGreaterThan(contrast(one[level], one.panel));
      expect(contrast(high[level], high.panel2), level).toBeGreaterThanOrEqual(4.5);
    }
    // Muted text reaches 7:1 (WCAG AAA) on panels.
    expect(contrast(high.muted, high.panel)).toBeGreaterThanOrEqual(7);
    expect(contrast(high.panel, high.bg)).toBeGreaterThan(contrast(one.panel, one.bg));
    // The same green and blue fills (white on them as before), and a hairline is a little stronger.
    expect(high['accent-strong']).toBe(one['accent-strong']);
    expect(high['blue-fill']).toBe(one['blue-fill']);
    const alpha = (v: string) => Number(v.match(/([\d.]+)\)$/)![1]);
    expect(alpha(high.border)).toBeGreaterThan(alpha(one.border));
  });

  it('the pages outside the app use the same colors (the stop page, the page shown when the app fails to start)', () => {
    const T = tokens();
    for (const [name, value] of Object.entries(STOP_COLORS)) expect(value, name).toBe(T[name]);
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    const allowed = new Set([...Object.values(T), '#fff']);
    for (const hex of html.match(/#[0-9a-f]{3,6}\b/gi) ?? []) expect(allowed.has(hex.toLowerCase()), hex).toBe(true);
  });
});
