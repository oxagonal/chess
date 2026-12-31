import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { addGameCards } from '../services/tactics';
import { isOpen } from '../lib/tacticCards';
import { toComeBack } from '../lib/comeBack';
import { PART_LABEL } from '../lib/lessonPart';
import { mistakePart, mistakeSays } from '../lib/takeaways';
import { isDone, momentLessons } from '../lib/threeWhys';
import { mistakesOf } from '../services/mistakes';
import { moveNumberPrefix } from '../lib/chess';
import type { StoredGame } from '../lib/types';
import { fmtDate } from './ui';
import { TodayContinue } from './TodayCard';
import { NextGameLink, useNextGameToReview } from './NextGameToReview';
import { openedFromToday } from '../services/fromToday';
import { endNext } from '../lib/endNext';

/** "Done reviewing": the ✓ on the Games tab, and your crucial mistakes come back as puzzles. */
export function markReviewed(game: StoredGame) {
  void db.games.update(game.id, { reviewedAt: Date.now() });
  // Your crucial mistakes come back as puzzles, to solve again cold (Nate Solon's spaced review).
  void addGameCards(game);
}

/**
 * After a reviewed game, one button on: opened from Today, what's next today; from your games, the next game to
 * review (none left: what's next today).
 */
function AfterReview({ game, className }: { game: StoredGame; className: string }) {
  const next = useNextGameToReview(game.id);
  if (next === undefined) return null;
  const fromToday = openedFromToday(`#/games/${encodeURIComponent(game.id)}`);
  return endNext({ fromToday, hasOwn: !!next }) === 'today' ? <TodayContinue after="games" className={className} /> : <NextGameLink except={game.id} className={className} />;
}

/**
 * The end of a review, wherever it's reached (the quick review, the last moment): "Done reviewing", then one button on
 * (AfterReview). `plain`: not the screen's green button (another step has it). `left`: what's still to fill in ("2 questions
 * left"), said beside the button, which waits for it.
 */
export function DoneReviewing({ game, plain = false, left }: { game: StoredGame; plain?: boolean; left?: string }) {
  if (game.reviewedAt)
    return (
      <span className="done-next">
        <span>Reviewed.</span>
        <AfterReview game={game} className={plain ? 'btn small' : 'btn small primary next-step'} />
      </span>
    );
  if (left)
    return (
      <span className="done-next">
        <span className="muted">{left}</span>
        <button className="small" disabled title="Once everything's answered (or skipped)">
          ✓ Done reviewing
        </button>
      </span>
    );
  return (
    <button className={plain ? 'small' : 'primary small next-step'} title="Mark the review finished: a ✓ beside the game on the Games tab, and its mistakes come back to solve again" onClick={() => markReviewed(game)}>
      ✓ Done reviewing
    </button>
  );
}

/**
 * What the game says to work on, filled in by itself: each mistake you've answered, with what it was and the part of
 * your training it belongs to (lib/takeaways), and what you wrote to do next time. (Not before you've answered it: that
 * would tell you what to look for.) A game's own note from before the app filled this in stays, to read or change.
 */
export function TakeawaysPanel({ game, sans, onGo }: { game: StoredGame; sans?: readonly string[]; onGo?: (ply: number) => void }) {
  const [text, setText] = useState(game.takeaways ?? '');
  const [hadText] = useState(!!game.takeaways?.trim());
  const latest = useRef({ text, saved: game.takeaways ?? '' });
  latest.current = { text, saved: game.takeaways ?? '' };

  // The text saves a moment after you stop typing, and when you leave.
  useEffect(() => {
    if (text === (game.takeaways ?? '')) return;
    const t = setTimeout(() => void db.games.update(game.id, { takeaways: text }), 600);
    return () => clearTimeout(t);
  }, [text, game.id, game.takeaways]);
  useEffect(
    () => () => {
      const { text: t, saved } = latest.current;
      if (t !== saved) void db.games.update(game.id, { takeaways: t });
    },
    [game.id],
  );

  const next = new Map(momentLessons(game.thinking).map((l) => [l.ply, l.next]));
  const answered = (ply: number) => !!game.reviewedAt || isDone(game.thinking?.[String(ply)]);
  const told = new Map(mistakesOf(game).filter((m) => answered(m.ply) && !game.thinking?.[String(m.ply)]?.dropped).map((m) => [m.ply, m]));
  const plies = [...new Set([...told.keys(), ...next.keys()])].sort((a, b) => a - b);
  if (!plies.length && !hadText && !game.reviewedAt) return null;
  return (
    <div className="panel col takeaways" style={{ gap: 10 }}>
      <h3 style={{ margin: 0 }}>Takeaways</h3>
      {plies.length > 0 && (
        <ul className="lessons">
          {plies.map((ply) => {
            const m = told.get(ply);
            // ("Tactics: you allowed their tactic" says it twice.)
            const part = m && [mistakePart(m)].find((p) => p !== 'tactics');
            const says = m && mistakeSays(m);
            return (
              <li key={ply}>
                {sans?.[ply] && (
                  <button className="linklike" onClick={() => onGo?.(ply)} title="Go to the moment (change it there)">
                    {moveNumberPrefix(ply, true)}
                    {sans[ply]}
                  </button>
                )}{' '}
                {part && <b>{PART_LABEL[part]}</b>}
                {part && says && ': '}
                {says ?? (!part && !next.has(ply) && <span className="muted">not told what it was</span>)}
                {next.has(ply) && (
                  <div className="muted">
                    Next time: <span className="keep-case">{next.get(ply)}</span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {hadText && (
        <textarea
          className="takeaways-text"
          rows={3}
          aria-label="Your note on the game"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => text !== (game.takeaways ?? '') && void db.games.update(game.id, { takeaways: text })}
        />
      )}
      {game.reviewedAt && (
        <div className="row">
          <span className="badge good">✓ Reviewed {fmtDate(game.reviewedAt)}</span>
          <span className="spacer" />
          <button className="small ghost" onClick={() => void db.games.update(game.id, { reviewedAt: undefined })}>
            Not done yet
          </button>
          <MistakeCards game={game} />
        </div>
      )}
    </div>
  );
}

/**
 * The mistakes of this game that come back to solve again from tomorrow (lib/comeBack: the two that cost most): how many there are, or a button when they aren't yet (e.g. the computer review came later).
 */
function MistakeCards({ game }: { game: StoredGame }) {
  const cards = useLiveQuery(() => db.tacticCards.where('id').startsWith(`g:${game.id}:`).toArray(), [game.id]);
  const have = cards?.length;
  const open = cards?.filter(isOpen).length;
  const possible = useMemo(() => toComeBack(game, undefined, undefined, false).length, [game]);
  // A reviewed game's mistakes become cards by themselves (Done reviewing does it; a computer review that came
  // later is caught here): asked once, and said plainly if Stockfish couldn't set them up.
  const [adding, setAdding] = useState<'busy' | 'failed'>();
  const add = () => {
    setAdding('busy');
    void addGameCards(game)
      .catch(() => 0)
      .then((n) => setAdding(n ? undefined : 'failed'));
  };
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || have !== 0 || !possible || !game.reviewedAt) return;
    asked.current = true;
    add();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [have, possible, game.reviewedAt]);
  if (have === undefined) return null;
  // (All of them won back, or let go: nothing more comes back.)
  if (have)
    return open ? (
      <span className="muted small mistake-cards" title="In Win back (Games tab, and Today's games part) from the next day, then further apart each time">
        ↻ {open === 1 ? 'One of your mistakes here comes' : `${open} of your mistakes here come`} back to solve again
      </span>
    ) : null;
  if (!possible)
    return (
      <span className="muted small mistake-cards">
        {game.review || game.liveEvals
          ? 'No crucial mistakes of yours found — mark one with ? or ?? (right-click the move) to bring it back as a puzzle.'
          : 'Run the computer review — or mark your mistakes with ? or ?? (right-click the move) — to bring them back as puzzles.'}
      </span>
    );
  if (adding !== 'failed')
    return <span className="muted small mistake-cards">Setting up your {possible === 1 ? 'mistake' : `${possible} mistakes`} to solve again…</span>;
  return (
    <span className="muted small mistake-cards">
      Couldn't set up {possible === 1 ? 'your mistake' : `your ${possible} mistakes`} to solve again (Stockfish didn't answer).{' '}
      <button className="linklike small" onClick={add}>
        Try again
      </button>
    </span>
  );
}
