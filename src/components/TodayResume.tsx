import type { ReactNode } from 'react';
import { currentTrainSession } from '../services/trainSession';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * The first thing in the Repertoire tab's Today card: a training session you left part-way, to pick up
 * where you were ("Resume review (8 left)"). Nothing when there isn't one (or it's finished). Read
 * when the overview shows, which is when you come back to it from somewhere else.
 */
export function TodayResume(): ReactNode {
  const session = currentTrainSession();
  if (!session) return null;
  return (
    <div className="row today-resume" style={{ gap: 8, flexWrap: 'wrap' }}>
      <span className="small">
        <b>{session.label} in progress</b> ({session.name}): {plural(session.left, 'move')} left
      </span>
      <span className="spacer" />
      <a className="btn primary small" href={session.href}>
        Resume ({session.left} left) →
      </a>
    </div>
  );
}
