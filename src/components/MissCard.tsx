/** A miss at a session's end: its position, the answer, why you missed it, and where to look at it again. */
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useHideRatings } from '../db/settings';
import { compactLine, keyOf, moveNumberPrefix, playUci } from '../lib/chess';
import { PUZZLE_THEMES, puzzleStart } from '../lib/puzzle';
import { clock as fmtClock } from '../lib/quickReview';
import { cardId, cardJudgement, MISS_REASONS } from '../lib/tacticCards';
import { momentState } from '../lib/winback';
import { href } from '../router';
import type { BlockAttempt } from '../services/exercises';
import { MiniBoard } from './MiniBoard';
import { SlipMark } from './SlipMark';
import { VideoMoment } from './VideoMoment';
import { fmtDate } from './ui';

const LICHESS = 'https://lichess.org';

/** How many of the answer's moves a miss card writes out. */
const MISS_LINE_PLIES = 5;

/**
 * A miss, as a card: the position, what you played there (your games) or the puzzle's rating and
 * themes, the answer, how long you took and why you missed it, and where it's from.
 */
export function MissCard({ a, budgetMs }: { a: BlockAttempt; budgetMs: number }) {
  const hideRatings = useHideRatings();
  const p = a.puzzle;
  const card = a.card;
  const g = card?.game;
  const reasonKey = useLiveQuery(() => db.tacticCards.get(card?.id ?? cardId(p.puzzle.id)).then((c) => c?.reason ?? null), [card?.id, p.puzzle.id]);
  const reason = reasonKey ? MISS_REASONS.find((r) => r.key === reasonKey) : undefined;
  const start = puzzleStart(p);
  if (!start) return null;
  // The answer, in SAN, from the puzzle's position.
  const sans: string[] = [];
  let pos = start.pos;
  for (const u of p.puzzle.solution.slice(0, MISS_LINE_PLIES)) {
    const r = playUci(pos, u);
    if (!r) break;
    sans.push(r.san);
    pos = r.pos;
  }
  const answer = compactLine(sans, p.puzzle.initialPly + 1) + (p.puzzle.solution.length > sans.length ? ' …' : '');
  const punish = g?.kind === 'punish';
  // Your move in the game: the one that set the puzzle up (a blunder), or the one the puzzle asks for.
  const yourPly = punish ? p.puzzle.initialPly : p.puzzle.initialPly + 1;
  const better = punish && g?.betterMove ? playUci(start.before, g.betterMove)?.san : undefined;
  const themes = p.puzzle.themes
    .map((t) => PUZZLE_THEMES.find(([k]) => k === t)?.[1])
    .filter((x): x is string => !!x)
    .slice(0, 3);
  return (
    <div className="miss-card">
      <MiniBoard pos={start.pos} orientation={g?.you ?? start.color} lastMove={start.lastMove} size={116} />
      <div className="col miss-text">
        {g ? (
          <div>
            <b className="warn-text">
              {moveNumberPrefix(yourPly, true)}
              {g.played}
            </b>{' '}
            <SlipMark judgement={cardJudgement(card!)} won={momentState(card) === 'won'} />{' '}
            <span className="muted">
              vs <span className="keep-case">{g.opponent}</span> · {fmtDate(g.playedAt)}
            </span>
          </div>
        ) : (
          <div>
            {!hideRatings && <b>{p.puzzle.rating}</b>} {themes.length > 0 && <span className="muted">{hideRatings ? '' : '· '}{themes.join(', ')}</span>}
          </div>
        )}
        <div>
          <span className="muted">{punish ? 'They punish with' : g ? 'Best was' : 'Answer'}</span> <b>{answer}</b>
        </div>
        {better && (
          <div>
            <span className="muted">Better than yours:</span>{' '}
            <b>
              {moveNumberPrefix(yourPly, true)}
              {better}
            </b>
          </div>
        )}
        <div className="muted">
          {fmtClock(a.ms)}
          {a.ms > budgetMs && ' (over your time)'}
          {reason && <> · {reason.label}</>}
        </div>
        {g && <VideoMoment fen={keyOf(start.pos)} ply={p.puzzle.initialPly} />}
        <div className="miss-links">
          {g ? (
            <a href={href(`games/${encodeURIComponent(g.id)}`, { ply: String(yourPly) })}>Open the game</a>
          ) : (
            <a href={`${LICHESS}/training/${p.puzzle.id}`} target="_blank" rel="noreferrer">
              Lichess ↗
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
