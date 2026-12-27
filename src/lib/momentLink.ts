/** A link to a moment of one of your games, and the way back to the review it was followed from. Pure. */

/** The review a link was followed from: its game and the moment, and whether it was one of Today's (it still is, on the way back). */
export interface MomentBack {
  gameId: string;
  ply: number;
  today?: boolean;
}

/** The address of a game's review at a position (without the #/). */
export function momentPath(gameId: string, ply: number, back?: MomentBack): { path: string; query: Record<string, string> } {
  return { path: `games/${encodeURIComponent(gameId)}`, query: { ply: String(ply), ...(back ? { back: `${back.gameId}~${back.ply}${back.today ? '~t' : ''}` } : {}) } };
}

/** `back=` read again; undefined when it isn't one. */
export function momentFrom(s: string | null | undefined): MomentBack | undefined {
  const m = /^(.+)~(\d+)(~t)?$/.exec(s ?? '');
  return m ? { gameId: m[1], ply: Number(m[2]), ...(m[3] ? { today: true } : {}) } : undefined;
}
