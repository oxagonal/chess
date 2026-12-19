import { useState, type ReactNode } from 'react';
import { createRepertoire, addLine } from '../db/repertoire';
import { updateSettings } from '../db/settings';
import { href, navigate } from '../router';

/** A step of the guide: done or not, what it is, how to do it (opens on a tap), and where to go. */
function Step({ done, next, title, how, go, extra }: { done: boolean; next?: boolean; title: string; how: ReactNode; go?: ReactNode; extra?: ReactNode }) {
  return (
    <li className={`gs-step ${done ? 'done' : ''}`}>
      {/* (The next step to do starts open.) */}
      <details open={next || undefined}>
        <summary>
          <span className="gs-check" aria-hidden="true">
            {done ? '✓' : ''}
          </span>
          <span className="gs-title">{title}</span>
        </summary>
        <div className="gs-how">
          <div>{how}</div>
          {(go || extra) && (
            <div className="row gs-go">
              {go}
              {extra}
            </div>
          )}
        </div>
      </details>
    </li>
  );
}

// A sample to try everything on before making your own (standard opening moves, nothing from a course).
const SAMPLE: { name: string; color: 'white' | 'black'; lines: string[] }[] = [
  {
    name: 'Sample: Italian Game',
    color: 'white',
    lines: [
      'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O',
      'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 a6 O-O d6',
      'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Be7 O-O O-O',
      'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Bc5 c3 d6',
    ],
  },
  {
    name: 'Sample: Caro-Kann',
    color: 'black',
    lines: ['e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5', 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6', 'e4 c6 d4 d5 exd5 cxd5 Bd3 Nc6 c3 Nf6'],
  },
];

async function addSample() {
  for (const s of SAMPLE) {
    const rep = await createRepertoire(s.name, s.color);
    for (const l of s.lines) await addLine(rep.id, l.split(' '));
  }
}

/**
 * Home's guide for someone new (a coach trying it, a friend): the steps to a first training session, each
 * ticked off by itself as it's done, with how to do it and a way there; then the optional extras (sync, the
 * YouTube key, the home screen, where the data lives). It hides itself once the steps are done, or with Hide;
 * Settings → Data brings it back.
 */
export function GettingStarted({
  chapters,
  learned,
  accounts,
  games,
  coverage,
}: {
  chapters: number;
  learned: number;
  accounts: boolean;
  games: number;
  coverage: number;
}) {
  const [adding, setAdding] = useState(false);
  const steps = [chapters > 0, learned > 0, accounts, games > 0, coverage > 0];
  const next = steps.indexOf(false);
  return (
    <div className="panel getting-started">
      <div className="row gs-head">
        <h2 style={{ margin: 0 }}>Getting started</h2>
        <span className="spacer" />
        <button className="small ghost" onClick={() => void updateSettings({ hideGettingStarted: true })} title="Settings → Data brings it back">
          Hide
        </button>
      </div>
      <p className="muted small" style={{ margin: '4px 0 8px' }}>
        No account needed: everything you do stays in this browser. A few minutes and you're training. Tap a step for how.
      </p>
      <ol className="gs-steps">
        <Step
          next={next === 0}
          done={chapters > 0}
          title="Make your first chapter"
          how={
            <>
              In Openings (Study → Openings), <b>+ New chapter</b>: pick White or Black, then paste the lines (PGN, or moves from a course, a book or your
              notes), import a Lichess study, or play the moves on the board in the builder. Not sure yet? Try a sample chapter first.
            </>
          }
          go={
            <a className="btn small primary" href={href('repertoire')}>
              Openings
            </a>
          }
          extra={
            chapters === 0 && (
              <button
                className="small"
                disabled={adding}
                onClick={async () => {
                  setAdding(true);
                  await addSample();
                  setAdding(false);
                }}
              >
                {adding ? 'Adding…' : 'Try a sample chapter'}
              </button>
            )
          }
        />
        <Step
          next={next === 1}
          done={learned > 0}
          title="Learn its moves"
          how={
            <>
              <b>Learn</b> shows each new move of yours on the board, then has you play it from memory. <b>Review</b> brings moves back just as you're
              about to forget them (spaced repetition): a few minutes a day.
            </>
          }
          go={
            chapters > 0 && (
              <a className="btn small primary" href={href('train', { rep: 'all', mode: 'learn' })}>
                Learn
              </a>
            )
          }
        />
        <Step
          next={next === 2}
          done={accounts}
          title="Your accounts and rating"
          how={
            <>
              In Settings: your <b>Chess.com username</b> or <b>Connect Lichess</b> (for your games, and puzzles rated on Lichess), and{' '}
              <b>your rating</b>, so the explorer and the coverage use games at your level. Only lichess.org and chess.com see your username.
            </>
          }
          go={
            <button className="small primary" onClick={() => navigate('settings', { go: 'set-connections' })}>
              Settings
            </button>
          }
        />
        <Step
          next={next === 3}
          done={games > 0}
          title="Bring in your games"
          how={<>The Games tab downloads your recent games, shows where you left your prep, and has a review for each.</>}
          go={
            <a className="btn small primary" href={href('games')}>
              Games
            </a>
          }
        />
        <Step
          next={next === 4}
          done={coverage > 0}
          title="Fill your gaps"
          how={
            <>
              The Openings overview works out the positions you'll meet often enough to prepare (Coverage) and lists the gaps; <b>Next gap</b> in the
              builder takes you from one to the next.
            </>
          }
          go={
            chapters > 0 && (
              <a className="btn small primary" href={href('repertoire')}>
                Openings
              </a>
            )
          }
        />
      </ol>
      <details className="gs-more">
        <summary>Optional extras</summary>
        <ul>
          <li>
            <b>Sync between your devices</b> (free and private): Settings → Connections → Sync. Make a GitHub token with only the <i>gist</i> box
            ticked (the link there opens GitHub's page with it ticked), paste it, then do the same on your other device. Your data is kept in a
            private gist on your own GitHub account.{' '}
            <button className="linklike" onClick={() => navigate('settings', { go: 'set-connections' })}>
              Open it
            </button>
          </li>
          <li>
            <b>YouTube videos about the position</b>: a free YouTube Data API key (about five minutes; the steps are in Settings).{' '}
            <button className="linklike" onClick={() => navigate('settings', { go: 'set-videos' })}>
              Open it
            </button>
          </li>
          <li>
            <b>On a phone, add it to your home screen</b>: in Safari, Share → <i>Add to Home Screen</i> (Chrome: ⋮ → <i>Add to Home screen</i>).
            It then opens full screen, like an app.
          </li>
          <li>
            <b>Your data</b> lives in this browser only (unless you sync). Settings → Data → <i>Export backup</i> saves a copy.
          </li>
        </ul>
      </details>
    </div>
  );
}
