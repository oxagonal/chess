import { useState } from 'react';
import { updateSettings, useSettings } from '../db/settings';
import { FIT_LEAST, type MemoryFit } from '../lib/fsrsFit';
import { spacing, srsOf } from '../lib/srs';
import { friendlyError } from '../lib/friendlyError';
import { fitNow } from '../services/fsrsFit';

const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const listed = (xs: readonly (string | number)[]) => (xs.length < 2 ? xs.join() : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** What the latest fit found, in a sentence or two. */
function found(fit: MemoryFit, yours: number[] | undefined, standard: number[]): string {
  if (fit.answers < FIT_LEAST && fit.standard === undefined)
    return `Not enough answers to go by yet: ${fit.answers.toLocaleString()} of ${FIT_LEAST} reviews a day or more after a move's last one. The standard spacing until then.`;
  const left = fit.odd.length
    ? ` Left out: ${listed(fit.odd.map(day))}, ${fit.odd.length === 1 ? 'a day' : 'days'} with far more misses than the rest.`
    : '';
  const from = `${fit.answers.toLocaleString()} of your answers`;
  if (!fit.w || !yours) return `Checked on ${day(fit.at)} against ${from}: the standard spacing fits you as well as your own would, so it stays.${left}`;
  return `Fitted on ${day(fit.at)} to ${from}. A move you keep getting right comes back after ${listed(yours)} days (standard: ${listed(standard)}).${left}`;
}

/** Settings → Training: review spacing fitted to how fast you forget (services/fsrsFit), what the last fit found, and one now. */
export function MemoryFitSetting() {
  const s = useSettings();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fit = s.srsFit;
  const run = async () => {
    setBusy(true);
    setError('');
    try {
      await fitNow();
    } catch (e) {
      setError(friendlyError(e, 'The fit didn’t finish'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="row" id="set-memory-fit">
      <label className="check" title="FSRS, which picks each move's next review, starts from how fast people forget on average. With enough of your own answers it's fitted to you, about once a month, and used only when it predicts your later answers better.">
        <input type="checkbox" checked={s.fitMemory} onChange={(e) => void updateSettings({ fitMemory: e.target.checked })} />
        Space my opening reviews by how fast I forget
      </label>
      {s.fitMemory && (
        <div className="fit-found small">
          <span className="muted" role="status">
            {error || (fit ? found(fit, fit.w && spacing(srsOf(s)), spacing(srsOf({ ...s, fitMemory: false }))) : 'Worked out from your own answers once there are enough, then about once a month.')}
          </span>
          <button className="small" disabled={busy} onClick={() => void run()}>
            {busy ? 'Fitting…' : fit ? 'Fit again' : 'Fit now'}
          </button>
        </div>
      )}
    </div>
  );
}
