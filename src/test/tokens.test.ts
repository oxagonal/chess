/**
 * The colors come from scripts/gen-tokens.mjs (three inputs, Linear's method, in OKLCH). styles.css must hold its
 * output for contrast 1, so a hand edit to a token fails here: change the generator's inputs and run it instead.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blockIn, tokenBlock, tokens } from '../../scripts/gen-tokens.mjs';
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
    // A border is the next surface up.
    expect(T.border).toBe(T.panel3);
    expect(T['border-soft']).toBe(T.panel2);
  });

  it('spreads surfaces and text further apart at a higher contrast', () => {
    const one = tokens(1);
    const more = tokens(1.25);
    expect(contrast(more.muted, more.panel)).toBeGreaterThan(contrast(one.muted, one.panel));
    expect(contrast(more.panel3, more.bg)).toBeGreaterThan(contrast(one.panel3, one.bg));
  });

  it('the pages outside the app use the same colors (the stop page, the page shown when the app fails to start)', () => {
    const T = tokens();
    for (const [name, value] of Object.entries(STOP_COLORS)) expect(value, name).toBe(T[name]);
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    const allowed = new Set([...Object.values(T), '#fff']);
    for (const hex of html.match(/#[0-9a-f]{3,6}\b/gi) ?? []) expect(allowed.has(hex.toLowerCase()), hex).toBe(true);
  });
});
