/**
 * Which game to review next (lib/gamePicks): of the games picked from your recent sessions as worth
 * reviewing (and your over-the-board games), the newest you haven't reviewed yet. Offered once you're
 * done with one ("Done reviewing"), and ready for Home and a count on the Games tab.
 */
import { keepFor, notYet, recentGames } from '../db/live';
import { useSettings } from '../db/settings';
import { rangeCutoff, rangeLabel, type GameRange } from '../lib/gameRange';
import { reviewQueue } from '../lib/gamePicks';
import type { StoredGame } from '../lib/types';
import { href, navigate } from '../router';
import { choosePhoneTab } from './PhoneStudio';

/**
 * The games to review of a period's games, per speeds and game left out, worked out once for everything on screen that
 * asks (Home's Today, the end of a part, every exercise's top bar), from the one read of those games (db/live).
 */
const queues = new Map<string, (games: readonly StoredGame[]) => StoredGame[]>();
function queueOf(games: readonly StoredGame[], range: GameRange, speeds: readonly string[], except?: string): StoredGame[] {
  const key = JSON.stringify([range, speeds, except]);
  let q = queues.get(key);
  if (!q) {
    if (queues.size > 20) queues.clear();
    queues.set(key, (q = keepFor((g: readonly StoredGame[]) => reviewQueue(g, speeds, rangeCutoff(range), Date.now(), except))));
  }
  return q(games);
}

/** The games still to review, newest first (undefined while loading); `except`: the game you're on. */
export function useGamesToReview(except?: string): StoredGame[] | undefined {
  const s = useSettings();
  const games = (s.loaded ? recentGames(s.gameRange) : notYet).use();
  return games && queueOf(games, s.gameRange, s.trainingSpeeds, except);
}

/** How many games are still to review (e.g. a badge on the Games tab); undefined while loading. */
export function useGamesToReviewCount(): number | undefined {
  return useGamesToReview()?.length;
}

/** The next game to review: the newest not reviewed yet (null: none; undefined while loading). */
export function useNextGameToReview(except?: string): StoredGame | null | undefined {
  const games = useGamesToReview(except);
  return games && (games[0] ?? null);
}

/** The address of a game's review. */
export const reviewHref = (id: string) => href(`games/${encodeURIComponent(id)}`);

/** Before opening a game to review it: on a phone, it opens on the Review tab (the quick review). */
export const toReviewTab = () => choosePhoneTab('review', 'review');

/** Open a game to review it (on the Review tab on a phone). */
export function openGameToReview(id: string) {
  toReviewTab();
  navigate(`games/${encodeURIComponent(id)}`);
}

/** "vs quiet.knight, Lost". */
export function gameVs(g: Pick<StoredGame, 'userColor' | 'white' | 'black' | 'userScore'>): string {
  const opp = g.userColor === 'white' ? g.black : g.white;
  const result = g.userScore === 1 ? 'Won' : g.userScore === 0 ? 'Lost' : g.userScore === 0.5 ? 'Draw' : undefined;
  return `vs ${opp}${result ? `, ${result}` : ''}`;
}

/** "Next game to review: vs quiet.knight, Lost →" (opens it), or that there's none left. */
export function NextGameLink({ except, className = 'btn small primary' }: { except?: string; className?: string }) {
  const next = useNextGameToReview(except);
  const { gameRange } = useSettings();
  if (next === undefined) return null;
  if (!next) return <span className="muted small">No other game to review ({rangeLabel(gameRange).toLowerCase()}).</span>;
  return (
    <a className={`next-game ${className}`} href={reviewHref(next.id)} onClick={toReviewTab} title="Your newest game that isn't reviewed yet">
      Next game to review: <span className="keep-case">{gameVs(next)}</span> →
    </a>
  );
}
