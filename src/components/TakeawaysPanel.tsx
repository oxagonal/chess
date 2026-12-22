import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { addGameCards } from '../services/tactics';
import { gameMistakes } from '../lib/tacticCards';
import { updateSettings, useSettings } from '../db/settings';
import { tagOptions, toggleTag } from '../lib/takeaways';
import { momentLessons } from '../lib/threeWhys';
import { moveNumberPrefix } from '../lib/chess';
import type { StoredGame } from '../lib/types';
import { fmtDate } from './ui';
import { href } from '../router';
import { TodayNext } from './TodayCard';
import { NextGameLink } from './NextGameToReview';
import { sessionGame, sessionHref, useWinbackSession } from '../services/winbackSession';

/** "Done reviewing": the ✓ on the Games tab, and your crucial mistakes come back as puzzles. */
export function markReviewed(game: StoredGame, takeaways?: string) {
  void db.games.update(game.id, { ...(takeaways !== undefined ? { takeaways } : {}), reviewedAt: Date.now() });
  // Your crucial mistakes come back as puzzles, to solve again cold (Nate Solon's spaced review).
  void addGameCards(game);
}

/** Win back's daily session (the beta) is on this game today: its review is the session's step. */
function useSessionGame(game: StoredGame): boolean {
  const winBack = !!useSettings().winBackBeta;
  const s = useWinbackSession();
  return winBack && !!s && sessionGame(s) === game.id;
}

/** Back to Win back's daily session once its game is reviewed: on to what the session won back. */
function FinishSessionLink() {
  // (Wraps in a narrow pane, as the next game's link does.)
  return (
    <a className="btn small primary" href={sessionHref()} style={{ whiteSpace: 'normal', textAlign: 'left' }}>
      Finish today's session →
    </a>
  );
}

/**
 * The end of a review, wherever it's reached (the quick review, the last moment, the takeaways):
 * "Done reviewing", then the next game to review (or, for the game of Win back's session, the session first).
 */
export function DoneReviewing({ game, takeaways }: { game: StoredGame; takeaways?: string }) {
  const winBack = !!useSettings().winBackBeta;
  const today = useSessionGame(game);
  if (game.reviewedAt)
    return (
      <span className="done-next">
        <span>Reviewed.</span> {today && <FinishSessionLink />}
        <NextGameLink except={game.id} className={today ? 'btn small' : undefined} />
        {/* Win back (beta): back to the game's page there (its mistakes are cards now, to solve as they come back). */}
        {winBack && (
          <a className="small" href={href(`winback/${encodeURIComponent(game.id)}`)}>
            Win back its points →
          </a>
        )}
        {/* (The session's game: the session has its own end, not today's list.) */}
        {!today && <TodayNext after="games" className="small" />}
      </span>
    );
  return (
    <button className="primary small" title="Mark the review finished: a ✓ and the tags appear beside the game on the Games tab" onClick={() => markReviewed(game, takeaways)}>
      ✓ Done reviewing
    </button>
  );
}

/**
 * The end of a game review: what you'll do next time from each moment (as you write them
 * there), your overall takeaways in your own words, what to work on (tags), and "Done reviewing" —
 * which puts a ✓ and the tags beside the game on the Games tab. Everything saves as you go (and syncs
 * with the game).
 */
export function TakeawaysPanel({ game, sans, onGo }: { game: StoredGame; sans?: readonly string[]; onGo?: (ply: number) => void }) {
  const lessons = momentLessons(game.thinking);
  const settings = useSettings();
  const today = useSessionGame(game);
  const [text, setText] = useState(game.takeaways ?? '');
  const [adding, setAdding] = useState('');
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

  const tags = game.workOn ?? [];
  const options = tagOptions(settings.workOnTags, tags);
  const setTags = (next: string[]) => void db.games.update(game.id, { workOn: next.length ? next : undefined });
  const addTag = () => {
    const t = adding.trim();
    if (!t) return;
    setAdding('');
    if (!options.some((o) => o.toLowerCase() === t.toLowerCase())) void updateSettings({ workOnTags: [...settings.workOnTags, t] });
    if (!tags.some((x) => x.toLowerCase() === t.toLowerCase())) setTags(toggleTag(tags, t, [...options, t]));
  };

  return (
    <div className="panel col takeaways" style={{ gap: 10 }}>
      <h3 style={{ margin: 0 }}>Takeaways</h3>
      {lessons.length > 0 && (
        <ul className="lessons">
          {lessons.map((l) => (
            <li key={l.ply}>
              {sans?.[l.ply] && (
                <>
                  <button className="linklike" onClick={() => onGo?.(l.ply)} title="Go to the moment (change it there)">
                    {moveNumberPrefix(l.ply, true)}
                    {sans[l.ply]}
                  </button>
                  {': '}
                </>
              )}
              {l.next}
            </li>
          ))}
        </ul>
      )}
      <textarea
        className="takeaways-text"
        rows={4}
        placeholder={lessons.length ? 'Overall: what ties these together? What will you do differently?' : 'What did this game teach you? What will you do differently?'}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text !== (game.takeaways ?? '') && void db.games.update(game.id, { takeaways: text })}
      />
      <div>
        <div className="anno-label">Work on</div>
        <div className="row tag-row">
          {options.map((t) => {
            const on = tags.some((x) => x.toLowerCase() === t.toLowerCase());
            return (
              <button key={t} className={`small tag-toggle ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setTags(toggleTag(tags, t, options))}>
                {t}
              </button>
            );
          })}
          <form
            className="tag-add"
            onSubmit={(e) => {
              e.preventDefault();
              addTag();
            }}
          >
            <input value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="+ your own" aria-label="Add a tag" />
          </form>
        </div>
      </div>
      <div className="row">
        {game.reviewedAt ? (
          <>
            <span className="badge good">✓ Reviewed {fmtDate(game.reviewedAt)}</span>
            <span className="spacer" />
            <button className="small ghost" onClick={() => void db.games.update(game.id, { reviewedAt: undefined })}>
              Not done yet
            </button>
            <MistakeCards game={game} />
          </>
        ) : (
          <>
            <DoneReviewing game={game} takeaways={text} />
            <span className="muted small">A ✓ and the tags then show beside the game on the Games tab.</span>
          </>
        )}
      </div>
      {game.reviewedAt && (
        <div className="row">
          {today && <FinishSessionLink />}
          <NextGameLink except={game.id} className={today ? 'btn small' : undefined} />
        </div>
      )}
    </div>
  );
}

/**
 * Your crucial mistakes in this game, as positions to solve again from tomorrow (mixed into your puzzle
 * blocks): how many there are, or a button when they aren't yet (e.g. the computer review came later).
 */
function MistakeCards({ game }: { game: StoredGame }) {
  const have = useLiveQuery(() => db.tacticCards.where('id').startsWith(`g:${game.id}:`).count(), [game.id]);
  if (have === undefined) return null;
  const possible = gameMistakes(game).length;
  if (have)
    return (
      <span className="muted small mistake-cards" title="In your puzzle blocks from the next day, then spaced out until you solve each twice in a row">
        ↻ {have} of your mistakes here come back as puzzles
      </span>
    );
  if (!possible)
    return (
      <span className="muted small mistake-cards">
        {game.review || game.liveEvals
          ? 'No crucial mistakes of yours found — mark one with ? or ?? (right-click the move) to bring it back as a puzzle.'
          : 'Run the computer review — or mark your mistakes with ? or ?? (right-click the move) — to bring them back as puzzles.'}
      </span>
    );
  return (
    <button className="small mistake-cards" onClick={() => void addGameCards(game)} title="Positions where you went wrong, to solve again from tomorrow">
      ↻ Bring my {possible} mistakes back as puzzles
    </button>
  );
}
