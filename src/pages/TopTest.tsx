import { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PageProps } from '../App';
import { screenNote } from '../lib/screenFit';
import { href } from '../router';

/**
 * A home-screen app on an iPhone: which setup keeps iOS from blurring the top of the page? (Temporary, from the foot
 * of Settings.) No browser here draws that blur, so the phone has to say: seven setups one after the other, each
 * loaded afresh, the same line of text under the clock in all of them, and "Sharp" or "Blurred" for each. The last
 * screen lists the answers, for a screenshot. The setups' rules are in styles.css (`tt-1`…`tt-7`).
 */
const SETUPS = [
  { name: 'before today' },
  { name: 'a solid strip behind the clock (the app now)' },
  { name: 'the strip outside the app' },
  { name: 'the page itself scrolls, with the strip', page: true },
  { name: 'the page scrolls, strip a little taller', page: true },
  { name: 'the same, nothing to scroll', page: true, short: true },
  { name: 'the strip, and a taller page', foot: true },
];
const KEY = 'tabiya:top-test';

type Answers = Record<number, string>;
const answersNow = (): Answers => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Answers;
  } catch {
    return {};
  }
};

export function TopTestPage({ route }: PageProps) {
  const n = Math.max(1, Math.floor(Number(route.query.get('n')) || 1));
  const setup = SETUPS[n - 1] as (typeof SETUPS)[number] | undefined;
  const [answers] = useState<Answers>(() => (n === 1 ? {} : answersNow()));
  useLayoutEffect(() => {
    if (!setup) return;
    const root = document.documentElement.classList;
    const on = [`tt-${n}`, ...(setup.page ? ['tt-page'] : [])];
    root.add(...on);
    return () => root.remove(...on);
  }, [n, setup]);

  /** Note the answer and load the next setup afresh (iOS decides about the blur as a page loads). */
  const answer = (a: string) => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...answers, [n]: a }));
    } catch {
      /* private mode: only the last answer is lost */
    }
    window.location.hash = href('toptest', { n: String(n + 1) });
    window.location.reload();
  };

  if (!setup)
    return (
      <div className="col" style={{ gap: 12 }}>
        <h1>Done: send a screenshot of this</h1>
        <ol className="top-test-list">
          {SETUPS.map((s, i) => (
            <li key={s.name}>
              <b>{answers[i + 1] ?? 'no answer'}</b> <span className="muted small">{s.name}</span>
            </li>
          ))}
        </ol>
        <p className="muted small">
          Version {__BUILD_COMMIT__} · app {screenNote() ?? 'in a browser'}
        </p>
        <div className="row">
          <a className="btn" href={href('settings')}>
            Back to Settings
          </a>
        </div>
      </div>
    );

  return (
    <div className="col" style={{ gap: 14 }}>
      {n === 3 && createPortal(<div className="top-strip-out" aria-hidden="true" />, document.body)}
      <h1>
        {n} of {SETUPS.length}: is this line sharp?
      </h1>
      <p>
        Look at the line above, right under the clock. {setup.short ? '' : 'Scroll down a little and back up, then answer.'}
        {setup.foot ? ' Is the tab bar at the very bottom of the phone, or is there an empty strip under it?' : ''}
      </p>
      <div className="row top-test-answers">
        {(setup.foot ? ['Sharp, bar at the bottom', 'Sharp, empty strip', 'Blurred'] : ['Sharp', 'Blurred']).map((a) => (
          <button key={a} onClick={() => answer(a)}>
            {a}
          </button>
        ))}
      </div>
      {!setup.short && Array.from({ length: 30 }, (_, i) => (
        <p key={i} className="muted">
          Line {i + 1}: something to scroll.
        </p>
      ))}
    </div>
  );
}
