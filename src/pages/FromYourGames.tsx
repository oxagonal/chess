/**
 * The top of the Repertoire tab: what your recent games say to do, one place at a time (the "one move
 * rule": after a game, add the first move you'd play differently, with a note). Each place a game left
 * your lines that you haven't dealt with since, newest first, games at the same place together:
 *   they played a move you have no answer to   → Add a move (the builder, at that position)
 *   you played something other than your move  → Drill (until you've reviewed it right since)
 *   your line ended                            → Add a move
 * With, where Lichess has enough games, how players at your level score from there against how you did.
 * Then, after a game you came out of the opening fine from and were outplayed in (lib/howItWent), going back over one of the chapter's model
 * games (Toth); and one line on whether the opening is what loses your games.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useSettings } from '../db/settings';
import { colorName } from '../db/scopes';
import { gapTarget, RIGHT_AGAIN_KEY } from '../db/repertoire';
import { MiniBoard } from '../components/MiniBoard';
import { HowCounted } from '../components/HowCounted';
import { choosePhoneTab } from '../components/PhoneStudio';
import { agoShort } from '../components/ui';
import { moveNumberPrefix, playSan, posFromFen, type Color } from '../lib/chess';
import { fmtPawns, inboxRows, lossesAfterTheOpening, ownEval, revisits, type InboxRow, type PrepGame, type Revisit } from '../lib/prepPayoff';
import type { GameTurn } from '../lib/howItWent';
import { formatEvalShort } from '../lib/review';
import { useModelGames } from '../db/modelGames';
import { modelGameHref } from '../components/ModelGames';
import { GameModelFinder } from '../components/GameModelFinder';
import { planIdeas, type ModelGame } from '../lib/modelGames';
import { scoreFor } from '../lib/tradeoffs';
import type { Chapter, PositionStats } from '../lib/types';
import { usePrepEvals } from '../services/prepEvals';
import { resultsLookup } from '../services/tradeoffs';
import { href, navigate, openScope } from '../router';
import { evalOf } from './PrepPayoff';

/** Rows shown before "Show all" (a phone screen's worth, with today's reviews in sight under them). */
const FEW = 3;
/** Lichess games at your level a position needs before its score is worth showing. */
const LEVEL_MIN = 20;
/** Evaluated losses before the line on the opening says anything. */
const LOSSES_MIN = 5;
/** Losses this recent point back to a model game; at most this many chapters at a time. */
const REVISIT_DAYS = 30;
const REVISIT_MAX = 2;

/** Open the builder at a line (in the chapter whose position it is), on the explorer to choose a move (else `tab`). */
export async function openAt(color: Color, sans: string[], tab: 'explorer' | 'moves' = 'explorer') {
  choosePhoneTab('builder', tab);
  const t = await gapTarget(color, sans);
  navigate(`repertoire/${t.id}`, { line: t.line.join(' ') });
}

/** A row's line in the builder: after their move where they left your lines (what you answer), else where it happened. */
export const rowLine = (x: InboxRow) => (x.kind === 'opponent-deviated' && x.played ? [...x.path, x.played] : x.path);

/** What a row asks you to do, in a few words: "answer 6...h6", "review 5...a6", "extend after 9.Be3". */
export function rowTodo(x: InboxRow): string {
  const ply = x.path.length;
  if (x.kind === 'opponent-deviated') return `answer ${moveNumberPrefix(ply, true)}${x.played ?? ''}`;
  if (x.kind === 'you-deviated') return x.expected?.length ? `review ${moveNumberPrefix(ply, true)}${x.expected[0]}` : 'review your move';
  return ply ? `extend after ${moveNumberPrefix(ply - 1, true)}${x.path[ply - 1]}` : 'extend your line';
}

/** Rows you've put away (✕): row → when. A later game reaching the same place brings it back. */
const DISMISSED_KEY = 'inboxDismissed';
const rowKeyOf = (x: Pick<InboxRow, 'kind' | 'key' | 'played'>) => `${x.kind}|${x.key}|${x.played ?? ''}`;
async function dismissRow(x: InboxRow) {
  const row = await db.kv.get(DISMISSED_KEY);
  const map = { ...((row?.value as Record<string, number> | undefined) ?? {}), [rowKeyOf(x)]: Date.now() };
  await db.kv.put({ key: DISMISSED_KEY, value: map });
}

/** The open places from your games (inboxRows), with your reviews since the oldest of them. */
export function useInboxRows(games: PrepGame[] | undefined): InboxRow[] | undefined {
  // Your reviews since the oldest game here: a move you forgot, reviewed right since, is dealt with.
  const since = useMemo(() => Math.min(Infinity, ...(games ?? []).map((g) => g.game.playedAt)), [games]);
  const logs = useLiveQuery(() => (Number.isFinite(since) ? db.reviewLog.where('reviewedAt').above(since).toArray() : []), [since]);
  // …and the moves you got right in a session's missed-positions round (not graded: the miss was).
  const again = useLiveQuery(() => db.kv.get(RIGHT_AGAIN_KEY).then((r) => (r?.value as Record<string, number> | undefined) ?? {}), []);
  const dismissed = useLiveQuery(() => db.kv.get(DISMISSED_KEY).then((r) => (r?.value as Record<string, number> | undefined) ?? {}), []);
  return useMemo(() => {
    if (!games || !logs || !again || !dismissed) return undefined;
    const right = new Map<string, number>(Object.entries(again));
    for (const l of logs) if (l.source !== 'game' && l.rating > 1) right.set(l.cardId, Math.max(right.get(l.cardId) ?? 0, l.reviewedAt));
    return inboxRows(games, (ids, after) => ids.some((id) => (right.get(id) ?? 0) > after)).filter((x) => !((dismissed[rowKeyOf(x)] ?? 0) >= x.lastPlayedAt));
  }, [games, logs, again, dismissed]);
}

export function FromYourGames({
  games,
  rows,
  chapters,
  inChapter = false,
}: {
  games?: PrepGame[];
  rows?: InboxRow[];
  chapters: Chapter[];
  /** One chapter's page: its games only. */
  inChapter?: boolean;
}) {
  const settings = useSettings();
  const [all, setAll] = useState(false);
  const shown = rows ? (all ? rows : rows.slice(0, FEW)) : [];

  // How players at your level score from each shown place (from the explorer's cache, a few lookups beyond).
  const [level, setLevel] = useState<Map<string, PositionStats>>(new Map());
  const levelKeys = shown.map((x) => x.games[0].outKey ?? x.key);
  const sig = levelKeys.join('|');
  useEffect(() => {
    if (!settings.loaded || !levelKeys.length) return;
    const ctrl = new AbortController();
    const lookup = resultsLookup(settings, { budget: 8, priority: 'low', signal: ctrl.signal });
    (async () => {
      const out = new Map<string, PositionStats>();
      for (const k of new Set(levelKeys)) {
        const s = await lookup(k).catch(() => undefined);
        if (s) out.set(k, s);
        if (ctrl.signal.aborted) return;
      }
      setLevel(out);
    })();
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, settings.loaded]);

  // Evaluations where your games left your prep (for the line on losses): the games' own, else looked up.
  const evalKeys = useMemo(() => [...new Set((games ?? []).filter((g) => g.game.userScore === 0 && g.outKey && !ownEval(g)).map((g) => g.outKey!))], [games]);
  const { version } = usePrepEvals(evalKeys);
  const losses = useMemo(() => (games ? lossesAfterTheOpening(games, evalOf) : undefined), [games, version]);
  // Chapters to go back over a model game in: a recent game you came out of the opening fine from and were outplayed in.
  const models = useModelGames();
  const revisit = useMemo(() => {
    if (!games || !models) return [];
    const studied = new Map<string, number>();
    for (const m of models) studied.set(m.chapterId, Math.max(studied.get(m.chapterId) ?? 0, m.studiedAt ?? 0));
    return revisits(games, evalOf, (id) => studied.get(id) || undefined, Date.now() - REVISIT_DAYS * 86_400_000).slice(0, REVISIT_MAX);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [games, models, version]);
  // The model game to go back over in a chapter: the one studied longest ago (or never).
  const modelFor = (chapterId: string) =>
    models?.filter((m) => m.chapterId === chapterId).sort((a, b) => (a.studiedAt ?? 0) - (b.studiedAt ?? 0))[0];

  if (!games || !rows) return null;
  const nameOf = (id?: string) => (id ? chapters.find((c) => c.id === id)?.name : undefined) ?? 'Before any chapter';
  return (
    <div className="panel col inbox" role="region" aria-label="From your games">
      <div className="row inbox-head">
        <h2 style={{ margin: 0 }}>From your games</h2>
        {rows.length > 0 && <span className="badge due">{rows.length}</span>}
        <span className="spacer" />
        <a className="small muted" href={href('games')}>
          Games
        </a>
      </div>
      {!games.length ? (
        <div className="muted small">
          {inChapter
            ? "No games in this chapter in the Games tab's period yet."
            : "No games in your lines in the Games tab's period yet. Your games show up here once they're downloaded."}
        </div>
      ) : !rows.length ? (
        <div className="muted small">Nothing to fix: every place your recent games left your lines is answered.</div>
      ) : (
        <ul className="inbox-list">
          {shown.map((x) => (
            <InboxItem key={`${x.kind}|${x.key}|${x.played ?? ''}`} x={x} chapter={nameOf(x.chapterId)} level={level.get(x.games[0].outKey ?? x.key)} />
          ))}
        </ul>
      )}
      {rows.length > FEW && (
        <button className="linklike small" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
      {revisit.length > 0 && (
        <ul className="inbox-list inbox-revisit">
          {revisit.map((r) => (
            <RevisitItem key={r.chapterId} r={r} chapter={nameOf(r.chapterId)} model={modelFor(r.chapterId)} />
          ))}
        </ul>
      )}
      {losses && losses.losses >= LOSSES_MIN && (
        <div className="inbox-losses small">
          {losses.fine / losses.losses >= 0.5 ? (
            <>
              In <b>{losses.fine}</b> of your {losses.losses} losses you came out of the opening level or better. Those were lost later: tactics and
              going over your games will help more than new lines.
            </>
          ) : (
            <>
              In <b>{losses.losses - losses.fine}</b> of your {losses.losses} losses you came out of the opening clearly worse. The places above are
              worth the time.
            </>
          )}
        </div>
      )}
      <div className="how-row">
        <HowCounted label="How does this list work?">
          After each game, add the first move you'd play differently, with a note on why: that's how lines stick. Each row is the first place
          one of your recent games (the Games tab's period) left your lines, newest first; games that left at the same place share a row.{' '}
          <b>They played</b> a move you have no answer to: <b>Add a move</b> opens the builder there, with the explorer. <b>You played</b>{' '}
          something other than your move: <b>Drill</b> practices it. <b>Your line ended</b>: add the next move. A row goes away once you've
          added the move, made the move you played your own, or answered your move right since (in a review or a drill, or in the missed
          positions at the end of a session after a miss; a miss or Show move doesn't count). Each game is checked against your lines as
          they were when you played it. "At your level" is how players at your rating on Lichess score from there, next to how you did. The
          line on losses counts the losses with an evaluation where they left your prep: level or better means not clearly worse (−0.35 or
          better for you). After such a loss in the last {REVISIT_DAYS} days, the chapter's model game comes up to go back over (one you
          studied longest ago), until you have; with none yet, Find model games.
        </HowCounted>
      </div>
    </div>
  );
}

function InboxItem({ x, chapter, level }: { x: InboxRow; chapter: string; level?: PositionStats }) {
  const n = x.games.length;
  const first = x.games[0];
  const at = posFromFen(x.key);
  // The board: after their move where they left (what you answer), else the position where it happened.
  const after = x.kind === 'opponent-deviated' && at && x.played ? playSan(at, x.played) : undefined;
  const pos = after?.pos ?? at;
  const ply = x.path.length;
  const move = (san?: string) => (san ? `${moveNumberPrefix(ply, true)}${san}` : '');
  const opp = first.game.userColor === 'white' ? first.game.black : first.game.white;
  const what =
    x.kind === 'opponent-deviated' ? (
      <>
        They played <b>{move(x.played)}</b>. You have no answer yet.
      </>
    ) : x.kind === 'you-deviated' ? (
      <>
        You played <b>{move(x.played)}</b>. Your move here is <b>{x.expected?.join(' or ') || '?'}</b>.
      </>
    ) : (
      <>Your line ends here{x.path.length ? <>, after <b>{`${moveNumberPrefix(ply - 1, true)}${x.path[ply - 1]}`}</b></> : null}.</>
    );
  const score = level && level.total >= LEVEL_MIN ? scoreFor(level, x.color) : undefined;
  const points = x.games.reduce((a, g) => a + (g.game.userScore ?? 0), 0);
  const gamesLink =
    n === 1 ? (
      <a href={href(`games/${encodeURIComponent(first.game.id)}`, { ply: String(ply) })}>vs {opp}</a>
    ) : (
      <a href={href('games', { at: x.key, ...(x.played ? { move: x.played } : {}), color: x.color })}>{n} games</a>
    );
  return (
    <li className="inbox-item">
      {pos && (
        <span className="inbox-board">
          <MiniBoard pos={pos} orientation={x.color} lastMove={after?.uci} size="fill" />
        </span>
      )}
      <span className="inbox-text">
        <span className="inbox-meta small muted">
          {chapter} · {gamesLink} · {agoShort(x.lastPlayedAt)}
        </span>
        <span className="inbox-what">{what}</span>
        {score !== undefined && (
          <span className="small muted">
            At your level {colorName(x.color)} scores {Math.round(score * 100)}% from here. You scored {fmtPoints(points)} of {n}.
          </span>
        )}
      </span>
      <span className="inbox-act">
        {x.kind === 'you-deviated' ? (
          <button
            className="small"
            title="Practice your move here now (and the line after it); the row goes once you've got it right"
            onClick={() =>
              navigate('train', {
                rep: x.chapterId ?? x.color,
                mode: 'drill',
                // Your move here first, not the whole line from move 1.
                ...(x.expected?.length ? { under: `${x.key}|${x.expected[0]}` } : { at: x.key }),
                t: String(Date.now()),
              })
            }
          >
            Drill
          </button>
        ) : (
          <button
            className="small primary"
            title="Open the builder here and add your move, with a note on why"
            onClick={() => openAt(x.color, rowLine(x))}
          >
            Add a move
          </button>
        )}
        <button className="small ghost inbox-dismiss" title="Put this away (it comes back if another game gets here)" aria-label="Put this away" onClick={() => void dismissRow(x)}>
          ✕
        </button>
      </span>
    </li>
  );
}

/** How a game you were outplayed in went (its shape, and how you lost ground), in a sentence. */
function outplayedText(r: Revisit): ReactNode {
  const g = r.game.game;
  const at = <b>{fmtPawns(g.userColor === 'white' ? r.cp : -r.cp)}</b>;
  const t = r.turn;
  if (!t) return <>You lost after coming out of the opening at {at}.</>;
  const result = g.userScore === 1 ? 'You won in the end, but' : g.userScore === 0.5 ? 'You drew, but' : 'You lost:';
  const by = `by move ${Math.ceil((t.lowAt + 1) / 2)}`;
  const slip = t.biggest && !t.biggest.tactic ? `${moveNumberPrefix(t.biggest.ply, true)}${g.sans[t.biggest.ply]}` : undefined;
  const lowScore = g.review?.evals[t.lowAt] ?? undefined;
  return (
    <>
      {result} you came out of the opening at {at} and{' '}
      {t.how === 'positional' && slip ? (
        <>
          one positional mistake turned it, <b className="mono">{slip}</b> (nothing tactical in it)
        </>
      ) : (
        <>were outplayed bit by bit, no single blunder</>
      )}
      , down to {lowScore ? <b>{formatEvalShort(lowScore)}</b> : `a ${Math.round(t.low)}% chance`} {by}
      {t.tactical >= 12 ? ' (a tactic finished it)' : ''}. <span className="muted">{SHAPE_WORD[t.shape]}</span>
    </>
  );
}

/** The game's shape in a few words (as Chess.com's Game Review once labelled games). */
const SHAPE_WORD: Record<GameTurn['shape'], string> = {
  smooth: 'Shape: smooth (one side took over and kept it).',
  balanced: 'Shape: balanced (close all the way).',
  sudden: 'Shape: sudden (close until one move decided it).',
  giveaway: 'Shape: a giveaway (a winning position let go).',
  wild: 'Shape: wild (the lead changed hands).',
};

/** A recent game you were outplayed in after coming out of the opening fine: go back over the chapter's model game (or find one). */
function RevisitItem({ r, chapter, model }: { r: Revisit; chapter: string; model?: ModelGame }) {
  const g = r.game.game;
  const pos = r.game.outKey ? posFromFen(r.game.outKey) : undefined;
  const opp = g.userColor === 'white' ? g.black : g.white;
  // Model games for this game: strong games that went the same way (GameModelFinder). The chapter's own
  // list is a link under it.
  const [finding, setFinding] = useState(false);
  const allModels = () => {
    openScope(r.chapterId);
    setTimeout(() => document.getElementById('model-games')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 400);
  };
  return (
    <li className="inbox-item">
      {pos && (
        <span className="inbox-board">
          <MiniBoard pos={pos} orientation={g.userColor} size="fill" />
        </span>
      )}
      <span className="inbox-text">
        <span className="inbox-meta small muted">
          {chapter} · <a href={href(`games/${encodeURIComponent(g.id)}`)}>vs {opp}</a> · {agoShort(g.playedAt)}
        </span>
        <span className="inbox-what">
          {outplayedText(r)}{' '}
          {model ? (
            <>
              Go back over your model game,{' '}
              <b>
                <span className="keep-case">{model.white}</span> – <span className="keep-case">{model.black}</span>
              </b>
              .
            </>
          ) : (
            'A model game shows how strong players go on from here.'
          )}
        </span>
        {model?.plan && <span className="small muted">What it teaches: {planIdeas(model.plan).join(' · ')}</span>}
      </span>
      <span className="inbox-act">
        {model ? (
          <a className="btn small" href={modelGameHref(model.id)} title="Play it through again, guessing your side's moves">
            Go over it
          </a>
        ) : (
          <>
            <button className="small" onClick={() => setFinding(true)} title="Strong games that went the way this one did, and on from where it left your prep">
              Find one
            </button>
            <button className="linklike small" onClick={allModels} title="This chapter's model games, by its main lines">
              The chapter's
            </button>
          </>
        )}
        {finding && <GameModelFinder chapter={{ id: r.chapterId, color: g.userColor }} game={r.game} onClose={() => setFinding(false)} />}
      </span>
    </li>
  );
}

/** Points as "1", "1.5", "0". */
const fmtPoints = (p: number) => (Number.isInteger(p) ? String(p) : p.toFixed(1));
