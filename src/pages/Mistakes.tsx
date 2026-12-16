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
  return <PuzzleSessionPage mode="games" start={route.query.get('start') === '1'} page="mistakes" back={{ href: href('games'), label: 'Games' }} />;
}
