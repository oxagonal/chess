import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { addGameCards } from '../services/tactics';
import { isOpen } from '../lib/tacticCards';
import { toComeBack } from '../lib/comeBack';
import { updateSettings, useSettings } from '../db/settings';
import { tagOptions, toggleTag } from '../lib/takeaways';
import { momentLessons } from '../lib/threeWhys';
import { moveNumberPrefix } from '../lib/chess';
import type { StoredGame } from '../lib/types';
import { fmtDate } from './ui';
import { TodayContinue } from './TodayCard';
import { NextGameLink, useNextGameToReview } from './NextGameToReview';
import { openedFromToday } from '../services/fromToday';
import { endNext } from '../lib/endNext';

/** "Done reviewing": the ✓ on the Games tab, and your crucial mistakes come back as puzzles. */
export function markReviewed(game: StoredGame, takeaways?: string) {
  void db.games.update(game.id, { ...(takeaways !== undefined ? { takeaways } : {}), reviewedAt: Date.now() });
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
 * The end of a review, wherever it's reached (the quick review, the last moment, the takeaways):
 * "Done reviewing", then one button on (AfterReview). `plain`: not the screen's green button (the takeaways'
 * copy, when the quick review beside it has the green one). `next: false`: the button on is shown beside it already.
 */
export function DoneReviewing({ game, takeaways, plain = false, next = true }: { game: StoredGame; takeaways?: string; plain?: boolean; next?: boolean }) {
  if (game.reviewedAt)
    return (
      <span className="done-next">
        <span>Reviewed.</span>
        {next && <AfterReview game={game} className={plain ? 'btn small' : 'btn small primary next-step'} />}
      </span>
    );
  return (
    <button className={plain ? 'small' : 'primary small next-step'} title="Mark the review finished: a ✓ and the tags appear beside the game on the Games tab" onClick={() => markReviewed(game, takeaways)}>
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
            {/* (Plain: one green per screen, and the quick review's last step has it.) */}
            <DoneReviewing game={game} takeaways={text} plain />
            <span className="muted small">A ✓ and the tags then show beside the game on the Games tab.</span>
          </>
        )}
      </div>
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
