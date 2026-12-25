import { useEffect, useState } from 'react';
import { BOARD_KEYS, keyScreen } from '../lib/boardKeys';
import { typingIn } from '../lib/typing';
import { Button } from './ui';

/** ? anywhere: the board screens' keys, this screen's first. Esc or a click outside closes it. */
export function KeysHelp() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return;
      if (e.key === '?') {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (open) {
        // While it's open the page behind doesn't take keys (Backspace would take back a move you can't see);
        // Esc closes it. (Ahead of the page's own listeners: this one listens first.)
        e.stopImmediatePropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          setOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);
  if (!open) return null;
  const here = keyScreen(window.location.hash);
  const sets = [...BOARD_KEYS].sort((a, b) => Number(b.screen === here) - Number(a.screen === here));
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className="panel col keys-help" role="dialog" aria-label="Keys">
        <div className="row keys-help-head">
          <b>Keys</b>
          <span className="spacer" />
          <Button kind="ghost" small onClick={() => setOpen(false)} aria-label="Close">
            ✕
          </Button>
        </div>
        <div className="keys-help-grid">
          {sets.map((s) => (
            <section key={s.screen} className={s.screen === here ? 'here' : ''}>
              <h4>
                {s.title}
                {s.screen === here && <span className="muted small"> · this screen</span>}
              </h4>
              {s.rows.map((r) => (
                <div key={r.what} className="keys-row">
                  <span className="keys-keys">
                    {r.keys.map((k) => (
                      <kbd key={k}>{k}</kbd>
                    ))}
                  </span>
                  <span>{r.what}</span>
                </div>
              ))}
            </section>
          ))}
        </div>
        <div className="muted small">
          <kbd>?</kbd> opens and closes this list. Keys don’t act while you type in a box.
        </div>
      </div>
    </div>
  );
}
