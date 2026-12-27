/**
 * Safe mode's note (services/crashGuard): the app closed by itself as it started, twice in a row, so it
 * opened without sync or its background jobs, with the puzzle run or endgame you were in put aside. What it
 * was busy with when it closed, so the cause can be found, and the ways out.
 */
import { lastCrash, startNormally, startNormallyWithout } from '../services/crashGuard';

export function SafeModeNote() {
  const crash = lastCrash();
  return (
    <div className="panel safe-mode">
      <b>Safe mode</b>
      <div className="small">
        {crash.asked ? 'You opened Tabiya in safe mode' : `Tabiya closed by itself ${crash.crashes} times in a row as it started, so it opened in safe mode`}: no sync, no
        game analysis or other background work, and the puzzle run or endgame you were in is put aside. Your data is
        all here.
      </div>
      {crash.crumbs.length > 0 && (
        <div className="small">
          <div className="muted">What it was doing when it last closed{crash.at ? ` (${new Date(crash.at).toLocaleString()})` : ''}:</div>
          <ol className="safe-mode-crumbs">
            {crash.crumbs.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ol>
        </div>
      )}
      <div className="row" style={{ gap: 8 }}>
        <button className="primary small" onClick={startNormally}>
          Start normally
        </button>
        <button className="small" onClick={startNormallyWithout} title="In case the puzzle run or endgame you were in is what made it close">
          Start normally, without the run or endgame I was in
        </button>
      </div>
    </div>
  );
}
