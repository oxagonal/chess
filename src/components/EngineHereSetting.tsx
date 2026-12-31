import { useMediaQuery } from '../hooks';
import { connectHelper, disconnectHelper, useEngineHere } from '../services/engineHere';
import { Button } from './ui';

/** Settings → Engine: full Stockfish from the helper on this computer, instead of the browser's. Computers only. */
export function EngineHereSetting() {
  const here = useEngineHere();
  const computer = useMediaQuery('(pointer: fine)');
  if (!computer && !here.on) return null;
  return (
    <>
      <div className="row">
        <b>Stockfish on this computer</b>
        {here.on && <span className="muted small">{here.engine ? `connected · ${here.engine}` : 'the helper isn’t on'}</span>}
        {here.on ? (
          <Button kind="ghost" onClick={disconnectHelper}>
            Disconnect
          </Button>
        ) : (
          <Button disabled={here.busy} onClick={() => void connectHelper()}>
            {here.busy ? 'Connecting…' : 'Connect'}
          </Button>
        )}
      </div>
      {here.problem && <div className="note bad">{here.problem}</div>}
      <p className="muted small">
        {here.on
          ? 'Searches use the full Stockfish in the helper program on this computer, up to a minute each so it stays cool. When the helper is off, the browser’s Stockfish does it.'
          : 'With the helper program on this computer, searches can use the full Stockfish and keep the computer cool. Turn the helper on first. Your browser may ask whether Tabiya can reach this computer: allow it, once.'}
      </p>
    </>
  );
}
