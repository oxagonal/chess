import { describe, expect, it } from 'vitest';
import { PACE, paceLimited, paceOk, startPace, type Pace } from '../lib/pacer';

/**
 * Lichess as a token bucket (it publishes no explorer rate, so a few plausible ones): `burst` requests at
 * once, refilled at `perSecond`. Requests go one at a time, each answered after `latency` ms; a 429 costs
 * the minute Lichess asks for. Returns the 429s and the time `n` lookups take.
 */
export function simulate(n: number, limit: { perSecond: number; burst: number }, adaptive: boolean, latency = 250) {
  let t = 0;
  let tokens = limit.burst;
  let last = 0;
  let pace: Pace = startPace();
  let stops = 0;
  for (let done = 0; done < n; ) {
    tokens = Math.min(limit.burst, tokens + ((t - last) / 1000) * limit.perSecond);
    last = t;
    t += latency;
    if (tokens >= 1) {
      tokens -= 1;
      done++;
      if (adaptive) pace = paceOk(pace);
      t += adaptive ? pace.gap : PACE.min;
    } else {
      stops++;
      t += 60_000;
      if (adaptive) pace = paceLimited(pace);
    }
  }
  return { stops, seconds: Math.round(t / 1000) };
}

describe('pacing Lichess requests', () => {
  it('widens the gap after a 429 and narrows it slowly while requests go through', () => {
    let p = startPace();
    p = paceLimited(p);
    expect(p.gap).toBe(PACE.min * 2 + 200);
    expect(p.floor).toBe(Math.round(PACE.min * 1.25));
    for (let i = 0; i < PACE.shrinkAfter - 1; i++) p = paceOk(p);
    expect(p.gap).toBe(320);
    p = paceOk(p);
    expect(p.gap).toBe(Math.round(320 * PACE.shrink));
    // Refused at 272ms: it never goes back under 340ms.
    p = paceLimited(p);
    expect(p.floor).toBe(340);
    for (let i = 0; i < 2000; i++) p = paceOk(p);
    expect(p.gap).toBe(340);
    expect(startPace(99999).gap).toBe(PACE.max);
    expect(startPace(0).gap).toBe(PACE.min);
    expect(startPace(400, 400).floor).toBe(360);
  });

  it('stops for a minute far less often than a fixed gap, whatever the hidden limit', () => {
    const rows: string[] = [];
    for (const limit of [
      { perSecond: 1, burst: 20 },
      { perSecond: 2, burst: 30 },
      { perSecond: 3, burst: 60 },
      { perSecond: 5, burst: 100 },
    ]) {
      const fixed = simulate(2000, limit, false);
      const learned = simulate(2000, limit, true);
      rows.push(`${limit.perSecond}/s burst ${limit.burst}: fixed ${fixed.stops} stops ${fixed.seconds}s · learned ${learned.stops} stops ${learned.seconds}s`);
      expect(learned.stops).toBeLessThanOrEqual(fixed.stops);
      expect(learned.seconds).toBeLessThanOrEqual(fixed.seconds);
    }
    console.log(rows.join('\n'));
  });
});
