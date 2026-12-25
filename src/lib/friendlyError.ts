/**
 * An error in plain words, for the screen: what happened and that nothing is lost, instead of the browser's
 * "Failed to fetch" or a bare "HTTP 503". A failed connection, a site asking to slow down (429) and a site's own
 * trouble (5xx) each get a sentence; any other error keeps its message (the app's own errors are already written
 * for people). `what` is what was being reached, as it reads after "Couldn't reach": "Lichess for new puzzles",
 * "Chess.com", "the opening explorer".
 */
export function friendlyError(e: unknown, what: string): string {
  const kind = errorKind(e);
  // The site alone ("Lichess" in "Lichess for new puzzles" or "Lichess's tablebase"), capitalized for a sentence.
  const site = what.split(/ for |'s |’s /)[0];
  const Site = site.charAt(0).toUpperCase() + site.slice(1);
  switch (kind) {
    case 'offline':
      return `Couldn't reach ${what}. You may be offline, or ${site} is slow. Nothing is lost: try again in a moment.`;
    case 'busy':
      return `${Site} asked to slow down (too many requests in a short time). Nothing is lost: try again in a minute.`;
    case 'down':
      return `${Site} isn't working right now (its side, not yours). Nothing is lost: try again later.`;
    default: {
      const message = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
      return message.trim() || `Something went wrong with ${what}. Nothing is lost: try again.`;
    }
  }
}

/** Why a request failed: no connection, too many requests, the site's own trouble, or something else. */
export function errorKind(e: unknown): 'offline' | 'busy' | 'down' | 'other' {
  const message = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  const status = statusOf(e, message);
  if (status === 429 || /\bslow down\b|too many requests/i.test(message)) return 'busy';
  if (status !== undefined && status >= 500 && status < 600) return 'down';
  // fetch's own failure: "Failed to fetch" (Chrome), "Load failed" (Safari), "NetworkError when attempting to fetch
  // resource" (Firefox), always a TypeError; or the device says it's offline.
  if (/failed to fetch|load failed|networkerror|network error|network request failed|internet connection appears to be offline/i.test(message)) return 'offline';
  if (e instanceof TypeError && /fetch|network/i.test(message)) return 'offline';
  return 'other';
}

/** Why, as the end of a sentence ("Couldn't check Lichess just now: …"): a few plain words, or the error's message. */
export function errorReason(e: unknown): string {
  switch (errorKind(e)) {
    case 'offline':
      return "the site didn't answer (check your connection)";
    case 'busy':
      return 'it asked to slow down (too many requests in a short time)';
    case 'down':
      return "it isn't working right now (its side, not yours)";
    default:
      return (e instanceof Error ? e.message : String(e)).replace(/\.$/, '');
  }
}

/** The HTTP status an error carries: its `status`, or one written in its message ("HTTP 503", "Lichess said 502"). */
function statusOf(e: unknown, message: string): number | undefined {
  const own = (e as { status?: unknown } | null)?.status;
  if (typeof own === 'number' && own >= 100) return own;
  const m = /(?:HTTP|said|returned|status|error)\s*\(?\s*([1-5]\d\d)\b/i.exec(message) ?? /^[A-Z][\w.']*(?: [\w.']+)? ([1-5]\d\d)\.?$/.exec(message.trim());
  return m ? Number(m[1]) : undefined;
}
