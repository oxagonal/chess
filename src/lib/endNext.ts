/**
 * The one next button at the end of a game review or an endgame drill. Where you came from says which you want:
 * from Home's Today (or the end of one of its parts), what's next today; from your games or the Endgames list, the
 * next game or the next drill. The other one is a tap away, on Home or in the list.
 */
export interface EndOf {
  /** Reached from Today (services/fromToday). */
  fromToday: boolean;
  /** There's another of its own to go on to: a game to review, a drill. */
  hasOwn: boolean;
  /** One of today's Win back: Next goes on with that session until its part of the day is done. */
  inSession?: boolean;
  partDone?: boolean;
}

export function endNext({ fromToday, hasOwn, inSession = false, partDone = false }: EndOf): 'today' | 'own' {
  if (!hasOwn) return 'today';
  return fromToday && (!inSession || partDone) ? 'today' : 'own';
}
