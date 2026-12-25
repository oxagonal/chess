import { describe, expect, it } from 'vitest';
import { errorKind, friendlyError } from '../lib/friendlyError';
import { HttpError } from '../lib/importers/common';

describe('friendlyError', () => {
  it("says what happened when the connection failed, in each browser's words", () => {
    for (const m of ['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.']) {
      expect(errorKind(new TypeError(m))).toBe('offline');
    }
    expect(friendlyError(new TypeError('Failed to fetch'), 'Lichess for new puzzles')).toBe(
      "Couldn't reach Lichess for new puzzles. You may be offline, or Lichess is slow. Nothing is lost: try again in a moment.",
    );
    expect(friendlyError(new TypeError('Load failed'), 'Chess.com')).toContain('or Chess.com is slow');
  });

  it('tells a site asking to slow down from its own trouble', () => {
    expect(errorKind(new HttpError(429, 'nope'))).toBe('busy');
    expect(errorKind(new Error('Lichess returned HTTP 429'))).toBe('busy');
    expect(friendlyError(new Error('Chess.com 503'), 'Chess.com')).toBe("Chess.com isn't working right now (its side, not yours). Nothing is lost: try again later.");
    expect(errorKind(new Error("Tabiya's server said 500."))).toBe('down');
    expect(errorKind(new Error('Lichess said 502'))).toBe('down');
  });

  it("keeps the app's own messages, which are already written for people", () => {
    expect(friendlyError(new Error('Lichess refused the request — reconnect Lichess (Settings → Connections).'), 'Lichess')).toBe(
      'Lichess refused the request — reconnect Lichess (Settings → Connections).',
    );
    // (A number in a message isn't a status.)
    expect(errorKind(new Error('Only the last 500 games are kept'))).toBe('other');
    expect(friendlyError(new Error(''), 'the opening explorer')).toBe('Something went wrong with the opening explorer. Nothing is lost: try again.');
  });
});
