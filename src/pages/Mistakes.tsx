/** Your games' mistakes to solve again (#/mistakes), under the Games tab: time here counts as reviewing your games. */
import type { PageProps } from '../App';
import { useActivityClock } from '../hooks';
import { useSettings } from '../db/settings';
import { href } from '../router';
import { PuzzleSessionPage } from './Puzzles';

export function MistakesPage({ route }: PageProps) {
  useActivityClock({ third: 'games', what: 'mistakes' });
  const settings = useSettings();
  if (!settings.loaded) return null;
  // From a game's Win back page: just that game's mistakes (or one of them), and back there after.
  const only = route.query.get('only') ?? undefined;
  const gameId = only?.match(/^g:(.+?)(?::\d+)?$/)?.[1];
  const back = gameId ? { href: href(`winback/${encodeURIComponent(gameId)}`), label: 'Win back' } : { href: href('games'), label: 'Games' };
  return <PuzzleSessionPage mode="games" start={route.query.get('start') === '1'} page="mistakes" scope={only} back={back} />;
}
