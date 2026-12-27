/**
 * Fits FSRS (the spacing of your opening reviews) to your own answers. The standard numbers are an average over
 * thousands of Anki users; yours say how fast *you* forget opening moves, so reviews come neither too soon nor too late.
 *
 * It follows the official optimizer (fsrs-rs 5.2, BSD-3-Clause, which needs shared memory a page like this one can't
 * have): FSRS-6's formulas as ts-fsrs has them, the log-loss of every answer given a day or more after the last one, and
 * a pull toward the standard numbers by how much they vary between people, so a small history changes little. Three
 * things are this app's own:
 * - only training answers are evidence. A game's row still moves the memory along, but games were logged for years only
 *   when a move was forgotten, so counting them would make your memory look worse than it is;
 * - a day that went far worse than the rest (a tilted evening, a phone passed around) isn't evidence (oddDays);
 * - it's used only when it predicts later answers it hasn't seen better than the standard numbers do (judge).
 * Pure; services/fsrsFit runs it in a worker.
 */
import { default_w } from 'ts-fsrs';
import type { ReviewLogEntry } from './types';

export const STANDARD: readonly number[] = default_w;

/** How much each number varies between people (fsrs-rs PARAMS_STDDEV): the pull toward the standard is by this. */
const SPREAD = [6.43, 9.66, 17.58, 27.85, 0.57, 0.28, 0.6, 0.12, 0.39, 0.18, 0.33, 0.3, 0.09, 0.16, 0.57, 0.25, 1.03, 0.31, 0.32, 0.14, 0.27];
/** The least and the most each can be (fsrs-rs parameter_clipper). */
const S_MIN = 0.001;
const S_MAX = 36500;
const LOW = [S_MIN, S_MIN, S_MIN, S_MIN, 1, 0.001, 0.001, 0.001, 0, 0, 0.001, 0.001, 0.001, 0.001, 0, 0, 1, 0, 0, 0.01, 0.1];
const HIGH = [100, 100, 100, 100, 10, 4, 4, 0.75, 4.5, 0.8, 3.5, 5, 0.25, 0.9, 4, 1, 6, 2, 2, 0.8, 0.8];
const N = 21;
const DAY = 86_400_000;

/** Every card's answers in order, laid out flat (one card after the other). */
export interface Histories {
  /** Where each card's answers start (and, last, the end). */
  from: Int32Array;
  /** The rating (1 Again to 4 Easy), and the days since the card's last answer (as ts-fsrs counts them: UTC dates). */
  rating: Uint8Array;
  days: Float64Array;
  at: Float64Array;
  /** 1: a training answer a day or more after the last one, which says whether you still knew the move. */
  counts: Uint8Array;
  /** The calendar day (your own) it was given on, an index into `dates`. */
  day: Int32Array;
  dates: number[];
}

const utcDay = (t: number) => Math.floor(t / DAY);
const localDay = (t: number) => new Date(t).setHours(0, 0, 0, 0);

/**
 * The review log as histories: a card from its first answer when it was new (its latest such one: a card can be started
 * over). One whose start isn't logged (marked as known) says nothing of how it was learned, so it's left out.
 */
export function histories(logs: readonly Pick<ReviewLogEntry, 'cardId' | 'rating' | 'state' | 'reviewedAt' | 'source'>[]): Histories {
  const by = new Map<string, (typeof logs)[number][]>();
  for (const l of logs) {
    if (!(l.rating >= 1 && l.rating <= 4)) continue;
    const a = by.get(l.cardId);
    if (a) a.push(l);
    else by.set(l.cardId, [l]);
  }
  const from = [0];
  const rating: number[] = [], days: number[] = [], at: number[] = [], counts: number[] = [], day: number[] = [];
  const dates = new Map<number, number>();
  for (const rows of by.values()) {
    rows.sort((a, b) => a.reviewedAt - b.reviewedAt);
    let i = rows.length - 1;
    while (i >= 0 && rows[i].state !== 0) i--;
    if (i < 0 || i === rows.length - 1) continue;
    for (let last = rows[i].reviewedAt, first = true; i < rows.length; i++, first = false) {
      const l = rows[i];
      const gone = first ? 0 : utcDay(l.reviewedAt) - utcDay(last);
      const d = localDay(l.reviewedAt);
      if (!dates.has(d)) dates.set(d, dates.size);
      rating.push(l.rating);
      days.push(gone);
      at.push(l.reviewedAt);
      counts.push(gone >= 1 && l.source !== 'game' ? 1 : 0);
      day.push(dates.get(d)!);
      last = l.reviewedAt;
    }
    from.push(rating.length);
  }
  return { from: Int32Array.from(from), rating: Uint8Array.from(rating), days: Float64Array.from(days), at: Float64Array.from(at), counts: Uint8Array.from(counts), day: Int32Array.from(day), dates: [...dates.keys()] };
}

const clip = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Room for the walk through one card (its states and what the way back needs), reused between cards. */
class Tape {
  s = new Float64Array(256);
  d = new Float64Array(256);
  r = new Float64Array(256);
  grow(n: number) {
    if (n < this.s.length) return;
    this.s = new Float64Array(n * 2);
    this.d = new Float64Array(n * 2);
    this.r = new Float64Array(n * 2);
  }
}
const tape = new Tape();

/** The difficulty after a first answer. */
const firstD = (w: ArrayLike<number>, g: number) => w[4] - Math.exp(w[5] * (g - 1)) + 1;

/**
 * Walk every card through its answers with the numbers `w`: `see` gets each answer that counts with the chance you'd
 * have known it. With `grad`, the gradient of the summed log-loss over the answers `use` keeps is added to it (worked
 * out backward through each card, so it costs about two walks whatever the number of numbers).
 */
function walk(h: Histories, w: ArrayLike<number>, use: (i: number) => boolean, see?: (i: number, p: number) => void, grad?: Float64Array): number {
  const decay = w[20];
  const pow9 = Math.pow(0.9, -1 / decay);
  const factor = pow9 - 1;
  const dFactor = (pow9 * Math.log(0.9)) / (decay * decay);
  const e8 = Math.exp(w[8]);
  const e1718 = Math.exp(w[17] * w[18]);
  const easyD = firstD(w, 4);
  const EPS = 1e-6;
  let loss = 0;
  for (let c = 0; c + 1 < h.from.length; c++) {
    const a = h.from[c], n = h.from[c + 1] - a;
    tape.grow(n + 1);
    const { s: S, d: D, r: Rr } = tape;
    // S[k], D[k]: the memory after answer k. Rr[k]: the chance you'd know it at answer k.
    S[0] = clip(w[h.rating[a] - 1], S_MIN, S_MAX);
    D[0] = clip(firstD(w, h.rating[a]), 1, 10);
    for (let k = 1; k < n; k++) {
      const i = a + k, g = h.rating[i], t = h.days[i], s = S[k - 1], d = D[k - 1];
      const r = t > 0 ? Math.pow(1 + (factor * t) / s, -decay) : 1;
      Rr[k] = r;
      if (h.counts[i]) {
        const p = clip(r, EPS, 1 - EPS);
        if (use(i)) loss -= g > 1 ? Math.log(p) : Math.log(1 - p);
        see?.(i, p);
      }
      let next: number;
      if (t === 0) {
        const inc = Math.pow(s, -w[19]) * Math.exp(w[17] * (g - 3 + w[18]));
        next = s * (g >= 2 ? Math.max(inc, 1) : inc);
      } else if (g === 1) next = Math.min(s / e1718, w[11] * Math.pow(d, -w[12]) * (Math.pow(s + 1, w[13]) - 1) * Math.exp(w[14] * (1 - r)));
      else next = s * (1 + e8 * (11 - d) * Math.pow(s, -w[9]) * (Math.exp((1 - r) * w[10]) - 1) * (g === 2 ? w[15] : g === 4 ? w[16] : 1));
      S[k] = clip(next, S_MIN, S_MAX);
      D[k] = clip(w[7] * easyD + (1 - w[7]) * (d - (w[6] * (g - 3) * (10 - d)) / 9), 1, 10);
    }
    if (!grad) continue;
    let aS = 0, aD = 0;
    for (let k = n - 1; k >= 1; k--) {
      const i = a + k, g = h.rating[i], t = h.days[i], s = S[k - 1], d = D[k - 1], r = Rr[k];
      // The difficulty after it.
      let bD = 0;
      if (aD !== 0 && D[k] > 1 && D[k] < 10) {
        const delta = (g - 3) / 9;
        const moved = d - w[6] * delta * (10 - d);
        bD += aD * (1 - w[7]) * (1 + w[6] * delta);
        grad[6] -= aD * (1 - w[7]) * delta * (10 - d);
        grad[7] += aD * (easyD - moved);
        grad[4] += aD * w[7];
        grad[5] -= aD * w[7] * 3 * Math.exp(3 * w[5]);
      }
      // The stability after it.
      let bS = 0, bR = 0;
      if (aS !== 0 && S[k] > S_MIN && S[k] < S_MAX) {
        const ln = Math.log(s);
        if (t === 0) {
          const inc = Math.pow(s, -w[19]) * Math.exp(w[17] * (g - 3 + w[18]));
          if (g >= 2 && inc <= 1) bS += aS;
          else {
            bS += aS * inc * (1 - w[19]);
            grad[19] -= aS * s * inc * ln;
            grad[17] += aS * s * inc * (g - 3 + w[18]);
            grad[18] += aS * s * inc * w[17];
          }
        } else if (g === 1) {
          const pd = Math.pow(d, -w[12]), ps = Math.pow(s + 1, w[13]), er = Math.exp(w[14] * (1 - r));
          const fail = w[11] * pd * (ps - 1) * er;
          if (s / e1718 < fail) {
            bS += aS / e1718;
            grad[17] -= (aS * s * w[18]) / e1718;
            grad[18] -= (aS * s * w[17]) / e1718;
          } else {
            bS += aS * w[11] * pd * er * w[13] * Math.pow(s + 1, w[13] - 1);
            bD -= (aS * fail * w[12]) / d;
            bR -= aS * fail * w[14];
            grad[11] += (aS * fail) / w[11];
            grad[12] -= aS * fail * Math.log(d);
            grad[13] += aS * w[11] * pd * er * ps * Math.log(s + 1);
            grad[14] += aS * fail * (1 - r);
          }
        } else {
          const bonus = g === 2 ? w[15] : g === 4 ? w[16] : 1;
          const base = e8 * (11 - d) * Math.pow(s, -w[9]);
          const er = Math.exp((1 - r) * w[10]);
          const grow = base * bonus * (er - 1);
          bS += aS * (1 + grow * (1 - w[9]));
          bD -= (aS * s * grow) / (11 - d);
          bR -= aS * s * base * bonus * w[10] * er;
          grad[8] += aS * s * grow;
          grad[9] -= aS * s * grow * ln;
          grad[10] += aS * s * base * bonus * er * (1 - r);
          if (g === 2) grad[15] += aS * s * base * (er - 1);
          if (g === 4) grad[16] += aS * s * base * (er - 1);
        }
      }
      if (h.counts[i] && use(i) && r > EPS && r < 1 - EPS) bR += g > 1 ? -1 / r : 1 / (1 - r);
      if (bR !== 0 && t > 0) {
        const x = t / s, B = 1 + factor * x;
        bS += (bR * decay * factor * x * r) / (B * s);
        grad[20] += bR * r * (-Math.log(B) - (decay * x * dFactor) / B);
      }
      aS = bS;
      aD = bD;
    }
    const g0 = h.rating[a];
    grad[g0 - 1] += aS;
    if (aD !== 0 && D[0] > 1 && D[0] < 10) {
      grad[4] += aD;
      grad[5] -= aD * (g0 - 1) * Math.exp(w[5] * (g0 - 1));
    }
  }
  return loss;
}

/** The log-loss of the answers `use` keeps, and its gradient (for the tests). */
export function lossOf(h: Histories, w: ArrayLike<number>, use: (i: number) => boolean = () => true): { loss: number; grad: Float64Array } {
  const grad = new Float64Array(N);
  return { loss: walk(h, w, use, undefined, grad), grad };
}

/** Within what each can be, and a better first answer never remembered shorter than a worse one. */
function tidy(w: Float64Array) {
  for (let i = 0; i < N; i++) w[i] = clip(w[i], LOW[i], HIGH[i]);
  for (let i = 1; i < 4; i++) if (w[i] < w[i - 1]) w[i] = w[i - 1];
}

/** The most steps the fit takes, and when it stops sooner: a hundred steps that moved the loss less than this part of it. */
const STEPS = 600;
const SETTLED = 1e-6;

/** The numbers that fit the answers `use` keeps best, with the pull toward the standard ones (Adam, in each number's own spread). */
export function fit(h: Histories, use: (i: number) => boolean = () => true): number[] {
  const w = Float64Array.from(STANDARD);
  const m = new Float64Array(N), v = new Float64Array(N), grad = new Float64Array(N);
  let best = Infinity, kept = w.slice(), mark = Infinity;
  for (let step = 1; step <= STEPS; step++) {
    grad.fill(0);
    let loss = walk(h, w, use, undefined, grad);
    for (let i = 0; i < N; i++) loss += ((w[i] - STANDARD[i]) / SPREAD[i]) ** 2;
    if (loss < best) {
      best = loss;
      kept = w.slice();
    }
    if (step % 100 === 0) {
      if (mark - best < SETTLED * best) break;
      mark = best;
    }
    const rate = 0.03 * (0.5 + 0.5 * Math.cos((Math.PI * (step - 1)) / STEPS));
    for (let i = 0; i < N; i++) {
      const g = grad[i] * SPREAD[i] + (2 * (w[i] - STANDARD[i])) / SPREAD[i];
      m[i] = 0.9 * m[i] + 0.1 * g;
      v[i] = 0.99 * v[i] + 0.01 * g * g;
      w[i] -= (rate * SPREAD[i] * (m[i] / (1 - 0.9 ** step))) / (Math.sqrt(v[i] / (1 - 0.99 ** step)) + 1e-8);
    }
    tidy(w);
  }
  return [...kept];
}

/* ------------------------------------------------------------------ days that don't count */

/** A day needs this many answers that count before it can be called a bad one. */
const ODD_LEAST = 8;
/** A day is out of line this far above the other days' own ups and downs (in their spread), and at twice the misses expected. */
const ODD_SPREADS = 3.5;
/** At most this part of the days (the worst): more, and it's how your days go, not the odd one out. */
const ODD_SHARE = 0.1;

/** Each day's answers that count: how many, how many missed, and how many misses the numbers `w` expected. */
export function byDay(h: Histories, w: ArrayLike<number>): { date: number; n: number; missed: number; expected: number; spread: number }[] {
  const out = h.dates.map((date) => ({ date, n: 0, missed: 0, expected: 0, spread: 0 }));
  walk(h, w, () => false, (i, p) => {
    const d = out[h.day[i]];
    d.n++;
    if (h.rating[i] === 1) d.missed++;
    d.expected += 1 - p;
    d.spread += p * (1 - p);
  });
  return out;
}

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0;
};

/** The days that went far worse than your other days, judged by the numbers `w`: indexes into `dates`. */
export function oddDays(h: Histories, w: ArrayLike<number>): Set<number> {
  const days = byDay(h, w).map((d, i) => ({ ...d, i, z: d.spread > 0 ? (d.missed - d.expected) / Math.sqrt(d.spread) : 0 })).filter((d) => d.n >= ODD_LEAST);
  const mid = median(days.map((d) => d.z));
  const wide = Math.max(1, 1.4826 * median(days.map((d) => Math.abs(d.z - mid))));
  const odd = days.filter((d) => (d.z - mid) / wide > ODD_SPREADS && d.missed >= 2 * d.expected).sort((a, b) => b.z - a.z);
  return new Set(odd.slice(0, Math.max(1, Math.floor(days.length * ODD_SHARE))).map((d) => d.i));
}

/**
 * The histories without the odd days: none of their answers counts, and a move missed on one counts only up to it. (Were
 * it not really forgotten, going on from "forgotten" would make its next right answers look like a wonder of a memory.)
 */
export function without(h: Histories, odd: ReadonlySet<number>): Histories {
  if (!odd.size) return h;
  const counts = h.counts.slice();
  for (let c = 0; c + 1 < h.from.length; c++)
    for (let i = h.from[c], over = false; i < h.from[c + 1]; i++) {
      const bad = odd.has(h.day[i]);
      if (bad && counts[i] && h.rating[i] === 1) over = true;
      if (bad || over) counts[i] = 0;
    }
  return { ...h, counts };
}

/** The fit without the days that went far worse than the rest, those days, and the histories without them. */
export function fitWithoutOdd(h: Histories): { w: number[]; odd: Set<number>; rest: Histories } {
  let w = fit(h);
  let odd = oddDays(h, w);
  let rest = without(h, odd);
  if (!odd.size) return { w, odd, rest };
  w = fit(rest);
  // (Looked at once more from the better fit: a very bad day pulls the first one toward itself, and can hide a second.)
  const again = oddDays(h, w);
  if (again.size > odd.size) {
    odd = again;
    rest = without(h, odd);
    w = fit(rest);
  }
  return { w, odd, rest };
}

/* ------------------------------------------------------------------ is it better? */

/** The answers in five stretches of time: each of the last four is predicted by a fit on what came before it. */
const STRETCHES = 5;

export interface Judged {
  /** The answers predicted, and the average log-loss of the standard numbers and of yours on them (lower is better). */
  n: number;
  standard: number;
  yours: number;
  /** How sure the difference is: its mean over the days, in standard errors. */
  sure: number;
}

/** How well a fit on earlier answers predicts the later ones, next to the standard numbers (`h`: without the odd days). */
export function judge(h: Histories): Judged {
  const times: number[] = [];
  for (let i = 0; i < h.at.length; i++) if (h.counts[i]) times.push(h.at[i]);
  times.sort((a, b) => a - b);
  const cuts = Array.from({ length: STRETCHES }, (_, k) => times[Math.floor((k * times.length) / STRETCHES)] ?? 0);
  const diff = new Map<number, number>();
  let n = 0, standard = 0, yours = 0;
  const lossAt = (w: ArrayLike<number>, from: number, to: number, add: (i: number, l: number) => void) =>
    walk(h, w, () => false, (i, p) => {
      if (h.at[i] >= from && h.at[i] < to) add(i, h.rating[i] > 1 ? -Math.log(p) : -Math.log(1 - p));
    });
  for (let k = 1; k < STRETCHES; k++) {
    const from = cuts[k], to = cuts[k + 1] ?? Infinity;
    const w = fit(h, (i) => h.at[i] < from);
    lossAt(STANDARD, from, to, (i, l) => {
      n++;
      standard += l;
      diff.set(h.day[i], (diff.get(h.day[i]) ?? 0) + l);
    });
    lossAt(w, from, to, (i, l) => {
      yours += l;
      diff.set(h.day[i], (diff.get(h.day[i]) ?? 0) - l);
    });
  }
  const d = [...diff.values()];
  const mean = d.reduce((a, b) => a + b, 0) / Math.max(1, d.length);
  const sd = Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, d.length - 1));
  return { n, standard: n ? standard / n : 0, yours: n ? yours / n : 0, sure: d.length > 2 && sd > 0 ? mean / (sd / Math.sqrt(d.length)) : 0 };
}

/* ------------------------------------------------------------------ the whole of it */

/** Fewer answers that count than this say too little about you: the standard numbers stay. */
export const FIT_LEAST = 400;
/** Yours take over only when they predict the later answers better by this many standard errors (fits on noise rarely do). */
export const FIT_SURE = 1.5;

/** What a fit found, kept with your settings. */
export interface MemoryFit {
  /** When, and the rows the review log had then. */
  at: number;
  rows: number;
  /** The answers it learned from (a day or more after the last one), and the days left out as far worse than the rest. */
  answers: number;
  odd: number[];
  /** The average log-loss on later answers of the standard numbers and of yours (not with too few answers to tell). */
  standard?: number;
  yours?: number;
  /** Your numbers, when they're better, and since when they've been in use. */
  w?: number[];
  since?: number;
}

const sum = (a: ArrayLike<number>) => Array.prototype.reduce.call(a, (x: unknown, y: unknown) => (x as number) + (y as number), 0) as number;

/** The fit of a whole review log: your numbers, if they predict better than the standard ones. */
export function fitMemory(logs: Parameters<typeof histories>[0], now = Date.now()): MemoryFit {
  const h = histories(logs);
  const answers = sum(h.counts);
  if (answers < FIT_LEAST) return { at: now, rows: logs.length, answers, odd: [] };
  const { w, odd, rest } = fitWithoutOdd(h);
  const j = judge(rest);
  const better = j.yours < j.standard && j.sure >= FIT_SURE;
  return {
    at: now,
    rows: logs.length,
    answers: sum(rest.counts),
    odd: [...odd].map((i) => h.dates[i]).sort((a, b) => a - b),
    standard: j.standard,
    yours: j.yours,
    ...(better ? { w: w.map((x) => Math.round(x * 1e4) / 1e4), since: now } : {}),
  };
}

/** Time for another fit: none yet with enough logged, a month since the last, or half as much again answered since. */
export function fitDue(last: MemoryFit | undefined, rows: number, now = Date.now()): boolean {
  if (!last) return rows >= FIT_LEAST;
  return now - last.at >= 30 * DAY || rows >= Math.max(FIT_LEAST, last.rows * 1.5);
}

/*
The formulas' numbers (SPREAD, LOW, HIGH) and the method follow fsrs-rs, whose license is:

BSD 3-Clause License

Copyright (c) 2023, Open Spaced Repetition

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
*/
