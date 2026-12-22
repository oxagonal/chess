/** Your games' mistakes to solve again (#/mistakes), under the Games tab: time here counts as reviewing your games. */
import type { PageProps } from '../App';
import { useActivityClock } from '../hooks';
import { useSettings } from '../db/settings';
import { href } from '../router';
import { reviewHref } from '../components/NextGameToReview';
import { PuzzleSessionPage } from './Puzzles';

export function MistakesPage({ route }: PageProps) {
  useActivityClock({ third: 'games', what: 'mistakes' });
  const settings = useSettings();
  if (!settings.loaded) return null;
  // From the line at the top of a game's review: just that game's mistakes (or one of them), and back there after.
  const only = route.query.get('only') ?? undefined;
  const gameId = only?.match(/^g:(.+?)(?::\d+)?$/)?.[1];
  // From Solve again (#/mistakes?then=winback): its block, and back to Games. Never one game's.
  const then = route.query.get('then') === 'winback' && !only ? 'winback' : undefined;
  const back = gameId ? { href: reviewHref(gameId), label: 'Review' } : { href: href('games'), label: 'Games' };
  return <PuzzleSessionPage mode="games" start={route.query.get('start') === '1'} page="mistakes" scope={only} then={then} size={Number(route.query.get('size')) || undefined} back={back} />;
}
