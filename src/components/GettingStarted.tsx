import { useState, type ReactNode } from 'react';
import { createRepertoire, addLine } from '../db/repertoire';
import { updateSettings } from '../db/settings';
import { href, navigate } from '../router';
import { Button } from './ui';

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

/** Adds the sample chapters (an Italian Game for White, a Caro-Kann for Black): delete them later from their ⋯ menu. */
export async function addSample() {
  for (const s of SAMPLE) {
    const rep = await createRepertoire(s.name, s.color);
    for (const l of s.lines) await addLine(rep.id, l.split(' '));
  }
}

/** The sample's button: adds it, then stays put (the page under it changes by itself). */
export function SampleButton({ className = '', children = 'Try a sample opening' }: { className?: string; children?: ReactNode }) {
  const [adding, setAdding] = useState(false);
  return (
    <button
      className={className}
      disabled={adding}
      onClick={async () => {
        setAdding(true);
        try {
          await addSample();
        } finally {
          setAdding(false);
        }
      }}
    >
      {adding ? 'Adding…' : children}
    </button>
  );
}

/**
 * Home for someone with no chapters yet: what Tabiya is in two lines, and one way in (the sample), with
 * making your own or pasting a PGN beside it.
 */
export function Welcome() {
  return (
    <div className="hero welcome col">
      <span className="muted small">Welcome. No account needed: it all stays in this browser.</span>
      <h1 style={{ margin: 0 }}>Start with one opening</h1>
      <p className="muted lead" style={{ margin: 0 }}>
        Tabiya drills the moves you choose until you know them. A sample takes a second to add.
      </p>
      <SampleButton className="primary welcome-go" />
      <div className="welcome-alt">
        <a className="btn" href={href('repertoire', { new: '1' })}>
          Make my own
        </a>
        <a className="btn" href={href('repertoire', { import: '1' })}>
          Paste PGN
        </a>
      </div>
    </div>
  );
}

/** A step of the first week: done or not, what it is, a line on it, and (the next one) a way there. */
interface Step {
  done: boolean;
  title: string;
  line?: string;
  go?: { label: string; href?: string; onClick?: () => void };
}

/**
 * Home's guide for someone new (a coach trying it, a friend): the first week's steps, each ticked off by itself
 * as it's done, the next one with a way there; then the optional extras (sync, the YouTube key, the home screen,
 * where the data lives). With one step left it's one line. It hides itself once the steps are done, or with
 * Hide; Settings → Data brings it back. (How the board's buttons look is asked on the first board.)
 */
export function GettingStarted({
  chapters,
  learned,
  games,
  puzzles,
  coverage,
}: {
  chapters: number;
  learned: number;
  games: number;
  puzzles: number;
  coverage: number;
}) {
  const steps: Step[] = [
    // (Its ways in are the welcome's, just above.)
    { done: chapters > 0, title: 'Add an opening', line: 'A sample, your own moves or a PGN' },
    {
      done: learned > 0,
      title: 'Learn its first moves',
      line: 'About 3 minutes: play each move, then the line from memory',
      go: chapters > 0 ? { label: 'Learn', href: href('train', { rep: 'all', mode: 'learn' }) } : undefined,
    },
    { done: games > 0, title: 'Bring in your games', line: 'Your Lichess or Chess.com name', go: { label: 'Games', href: href('games') } },
    { done: puzzles > 0, title: 'Solve your first puzzles', line: 'A run starts easy and climbs as you solve', go: { label: 'Puzzles', href: href('puzzles', { go: 'new', as: 'run' }) } },
    {
      done: coverage > 0,
      title: 'Check your gaps',
      line: 'The common replies your lines don’t answer yet, at your rating',
      go: chapters > 0 ? { label: 'Openings', href: href('repertoire') } : undefined,
    },
  ];
  const next = steps.findIndex((s) => !s.done);
  const left = steps.filter((s) => !s.done).length;
  const hide = (
    <Button kind="ghost" small onClick={() => void updateSettings({ hideGettingStarted: true })} title="Settings → Data brings it back">
      Hide
    </Button>
  );
  if (left === 1 && chapters > 0) {
    // One step left: a line, not a panel.
    const s = steps[next];
    return (
      <div className="panel fw-one">
        <span className="fw-num" aria-hidden>
          {next + 1}
        </span>
        <span className="fw-one-text">
          One setup step left: <b>{s.title.toLowerCase()}</b>
        </span>
        {s.go && <StepGo go={s.go} label="Do it" />}
        {hide}
      </div>
    );
  }
  return (
    <div className="panel first-week">
      <div className="row fw-head">
        <h2 style={{ margin: 0 }}>Your first week</h2>
        <span className="spacer" />
        <span className="muted small">
          {steps.length - left} of {steps.length}
        </span>
        {hide}
      </div>
      <ol className="fw-steps">
        {steps.map((s, i) => (
          <li key={s.title} className={`fw-step ${s.done ? 'done' : ''} ${i === next ? 'next' : ''}`}>
            <span className="fw-num" aria-label={s.done ? 'Done' : undefined}>
              {s.done ? '✓' : i + 1}
            </span>
            <span className="fw-text">
              <b>{s.title}</b>
              {s.line && !s.done && <span className="muted small">{s.line}</span>}
            </span>
            {i === next && s.go && <StepGo go={s.go} />}
          </li>
        ))}
      </ol>
      <details className="gs-more">
        <summary>Optional extras</summary>
        <ul>
          <li>
            <b>Sync your devices</b> (free): connect Lichess in Settings → Accounts with <i>Also sync my devices</i> ticked, then do the same on
            your phone, tablet or computer. That's all.{' '}
            <button className="linklike" onClick={() => navigate('settings', { go: 'set-connections' })}>
              Open it
            </button>
          </li>
          <li>
            <b>YouTube videos about the position</b>: once you're signed in with Lichess, just pick a few channels in Settings (Tabiya's shared
            YouTube key does the rest; your own key is optional).{' '}
            <button className="linklike" onClick={() => navigate('settings', { go: 'set-videos' })}>
              Open it
            </button>
          </li>
          <li>
            <b>On a phone, add it to your home screen</b>: in Safari, Share (behind ⋯ on newer iPhones) → <i>Add to Home Screen</i>; in Chrome, ⋮ →{' '}
            <i>Add to Home screen</i>. It then opens full screen, like an app.
          </li>
          <li>
            <b>Your data</b> lives in this browser only (unless you sync): clearing the browser's site data deletes it. Settings → Data →{' '}
            <i>Export backup</i> saves a copy as a file.
          </li>
        </ul>
      </details>
    </div>
  );
}

function StepGo({ go, label }: { go: NonNullable<Step['go']>; label?: string }) {
  if (go.href)
    return (
      <a className="btn small fw-go" href={go.href} onClick={go.onClick}>
        {label ?? go.label}
      </a>
    );
  return (
    <button className="small fw-go" onClick={go.onClick}>
      {label ?? go.label}
    </button>
  );
}
