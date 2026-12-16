/**
 * How far apart to send Lichess requests, learned from its answers. Lichess publishes no rate for the
 * opening explorer, only "one request at a time, and after a 429 wait a full minute". A fixed gap that's
 * a little too short meets the limit again after every minute's wait, so every stretch of lookups costs a
 * minute's stop; this widens the gap after each 429 (doubled, plus a bit) and narrows it slowly while
 * requests go through (never below a quarter above the last gap refused), so it settles just under
 * whatever the limit is. The gap is kept on the device, so
 * the next visit starts at a pace Lichess took.
 */
export interface Pace {
  /** Milliseconds between one answer and the next request. */
  gap: number;
  /** Requests answered in a row since the gap last changed. */
  streak: number;
  /** Never narrowed below this: a quarter above the last gap Lichess refused. */
  floor: number;
}

export const PACE = {
  min: 60,
  max: 5000,
  /** After a 429: gap × grow + add. */
  grow: 2,
  add: 200,
  /** After this many answers in a row, the gap narrows by `shrink`. */
  shrinkAfter: 40,
  shrink: 0.85,
};

const clamp = (ms: number) => Math.min(PACE.max, Math.max(PACE.min, Math.round(ms) || PACE.min));

/** A visit's start, from the pace kept from last time: its floor eased a little (Lichess's limit may have moved). */
export const startPace = (gap: number = PACE.min, floor: number = PACE.min): Pace => ({ gap: clamp(gap), streak: 0, floor: clamp(floor * 0.9) });

/** Lichess said 429 (after the minute's wait, the next requests go slower). */
export function paceLimited(p: Pace): Pace {
  const floor = clamp(Math.max(p.floor, p.gap * 1.25));
  return { gap: clamp(Math.max(floor, p.gap * PACE.grow + PACE.add)), streak: 0, floor };
}

/** A request went through. */
export function paceOk(p: Pace): Pace {
  const streak = p.streak + 1;
  if (streak < PACE.shrinkAfter || p.gap <= p.floor) return { ...p, streak: Math.min(streak, PACE.shrinkAfter) };
  return { ...p, gap: clamp(Math.max(p.floor, p.gap * PACE.shrink)), streak: 0 };
}
