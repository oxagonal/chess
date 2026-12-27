import { navigate } from '../router';
import { REVIEW_CAP } from '../lib/dayParts';
import { currentTrainSession } from '../services/trainSession';

/** Past today's new-move limit, Learn takes another batch of this many. */
export const EXTRA_BATCH = 10;

const isGroup = (rep: string) => rep === 'all' || rep === 'white' || rep === 'black' || rep.startsWith('set:');

/** Start a session of a scope: review what's due (`max`: the most useful of it), learn new moves (today's share, or a batch more). */
export function startSession(rep: string, mode: 'review' | 'learn', extra?: number, max?: number) {
  navigate('train', { rep, mode, extra: extra ? String(extra) : undefined, max: max ? String(max) : undefined, t: String(Date.now()) });
}

/**
 * Review and Learn for a scope (`rep`: 'all', a color, `set:<id>` or a chapter). `due`, `unlearned`:
 * its counts (db/training); `dose`: what's left of today's share of them (every opening), which Review takes, the most
 * useful first; `fresh`: the new moves today's limit still allows. Learn is never grayed
 * out: past the limit it learns another batch anyway, and with every move learned (or none yet) it's
 * Add moves, which opens the builder. `compact`: only the buttons that do something, smaller (a chapter's row).
 */
export function SessionButtons({ rep, due, fresh, unlearned, dose, compact = false }: { rep: string; due: number; fresh: number; unlearned: number; dose?: number; compact?: boolean }) {
  const learn = () => {
    if (fresh) startSession(rep, 'learn');
    else if (unlearned) startSession(rep, 'learn', EXTRA_BATCH);
    else navigate(isGroup(rep) ? 'repertoire' : `repertoire/${rep}`);
  };
  const learnLabel = fresh ? `Learn ${fresh}` : unlearned ? `Learn ${Math.min(EXTRA_BATCH, unlearned)} more` : 'Add moves';
  const learnTitle = fresh ? undefined : unlearned ? 'Today’s new-move limit is reached — learn more anyway' : 'Every move is learned — add new moves in the builder';
  if (compact)
    return (
      <span className="row session-buttons-compact">
        {due > 0 && (
          <button className="small" onClick={() => startSession(rep, 'review')}>
            Review {due}
          </button>
        )}
        {unlearned > 0 && (
          <button className="blue small" onClick={learn} title={learnTitle}>
            {learnLabel}
          </button>
        )}
      </span>
    );
  // One green per screen, for its next step: Learn, while there's something new and nothing due (the
  // Openings page's next step); otherwise plain, as it is
  // beside a session to resume (that's the next step). With nothing new, Add moves (the builder).
  return (
    <div className="list-buttons">
      <button className="small" disabled={!due} onClick={() => startSession(rep, 'review', undefined, dose === undefined ? undefined : dose || REVIEW_CAP)}>
        Review {!due ? '' : dose === undefined ? due : dose || `${Math.min(due, REVIEW_CAP)} more`}
      </button>
      <button className={`small ${!due && (fresh || unlearned) && !currentTrainSession() ? 'primary' : ''}`} onClick={learn} title={learnTitle}>
        {learnLabel}
      </button>
    </div>
  );
}
