import { isStructureChapter } from '../lib/structurePractice';
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useChapterGraphs, useColorGraph, useRepGraph } from '../hooks';
import { db } from '../db/db';
import { addModelGame, removeModelGame, useModelGames } from '../db/modelGames';
import { RepGraph } from '../lib/graph';
import { chapterPosition, trainable } from '../lib/chapters';
import {
  branchLabel,
  branchTail,
  chapterBranches,
  gamesForBranch,
  inChapter,
  intoOtherChapter,
  isSpecialist,
  leavesOnYourMove,
  lichessGameUrl,
  modelGameFromPgn,
  rankGames,
  resultLabel,
  specialists,
  yourSide,
  type Branch,
  type ModelGame,
  type YourMoveLeft,
} from '../lib/modelGames';
import { compactLine, type Color } from '../lib/chess';
import type { Chapter, TopGame } from '../lib/types';
import { masterGames } from '../services/explorer';
import { attachModelGame, gamePgn } from '../services/modelGames';
import { href, scopeHref } from '../router';
import { HowCounted } from './HowCounted';
import { MoreMenu, agoLabel } from './ui';
import { ConnectLichessButton } from './LichessConnect';
import { useOpeningIndex } from './ChapterTree';

/** Where a chapter's model games are: the Repertoire tab on that chapter (the panel has id="model-games"). */
export const modelGamesHref = (chapterId: string) => (isStructureChapter(chapterId) ? href('positional') : scopeHref(chapterId));
/** Playing a model game through: #/model/<id>. */
export const modelGameHref = (id: string) => href(`model/${encodeURIComponent(id)}`);

/** A player, with their rating; your side's in bold. */
function Player({ name, rating, you }: { name: string; rating?: number; you: boolean }) {
  return (
    <span className={you ? 'mg-you' : undefined}>
      <span className="keep-case">{name}</span>
      {rating ? <span className="mg-elo"> {rating}</span> : null}
    </span>
  );
}

/** The result, colored for your side: green when it won, red when it lost. */
function Result({ winner, color, label }: { winner?: Color; color: Color; label: string }) {
  return <span className={`mg-result ${winner === color ? 'won' : winner ? 'lost' : ''}`}>{label}</span>;
}

const resultOf = (winner?: Color) => (winner === 'white' ? '1–0' : winner === 'black' ? '0–1' : '½–½');

/**
 * A chapter's model games (for the Repertoire tab with one chapter picked): each with its players,
 * year, result, branch, when you last studied it and the plan you wrote, and Study; plus "Find model
 * games", which finds master games for the chapter's main branches.
 */
/** A chapter's trained lines (not the moves kept as examples of what not to play). */
function useTrainedGraph(chapter: Pick<Chapter, 'id' | 'color'>): { graph?: RepGraph; loading: boolean } {
  const { graph: full, loading } = useRepGraph(chapter.id);
  const graph = useMemo(() => (full ? new RepGraph(chapter.color, trainable(chapter.color, [...full.byId.values()])) : undefined), [full, chapter.color]);
  return { graph, loading };
}

/** Your other chapters of this color, with their trained lines: a chapter's model games stay in its own opening. */
function useOtherChapters(chapter: Pick<Chapter, 'id' | 'color'>): { id: string; name: string; graph: RepGraph }[] | undefined {
  const graphs = useChapterGraphs();
  const reps = useLiveQuery(() => db.repertoires.where('color').equals(chapter.color).toArray(), [chapter.color]);
  return useMemo(
    () =>
      graphs && reps
        ? reps.flatMap((r) => {
            const graph = graphs.get(r.id);
            return r.id !== chapter.id && graph ? [{ id: r.id, name: r.name, graph }] : [];
          })
        : undefined,
    [graphs, reps, chapter.id],
  );
}

/** "8.d5", "8.dxe5 or 8.Nd5": moves at one ply. */
const movesAt = (sans: readonly string[], ply: number) => sans.map((x) => compactLine([x], ply)).join(' or ');

export function ModelGamesPanel({ chapter }: { chapter: Chapter }) {
  const all = useModelGames();
  const games = useMemo(() => all?.filter((g) => g.chapterId === chapter.id), [all, chapter.id]);
  // Your moves in every chapter of this color (a game can transpose into another chapter's opening),
  // this chapter's own lines, and your other chapters'.
  const yours = useColorGraph(chapter.color);
  const { graph: own } = useTrainedGraph(chapter);
  const others = useOtherChapters(chapter);
  const [finding, setFinding] = useState(false);
  useEffect(() => setFinding(false), [chapter.id]);
  if (!games) return null;
  return (
    <div className="panel col model-games" id="model-games">
      <div className="row mg-head">
        <h2 style={{ margin: 0 }}>Model games</h2>
        <HowCounted label="Why model games?">
          You forget lines, but a whole game sticks. Keep about one game per main branch of the opening, won by your side and played by a
          strong player, ideally a specialist who plays the line again and again. Play it through guessing your side's moves and saying the
          idea behind each, check it with an engine, then write the plan in a sentence. When one of your games in this opening goes wrong
          after the opening, go back to one. The games come from the Lichess masters database, at the first places your lines branch: your
          side's wins first, then the strongest players. Only games that play your moves wherever you have one (in any of your
          chapters) and stay in this chapter's opening are offered, each checked move by move: a game that turns into another chapter's
          lines is a model game for that one. Where most of them leave your line, games are looked up again after your move there.
        </HowCounted>
        <span className="spacer" />
        {games.length > 0 && !finding && (
          <button className="small" onClick={() => setFinding(true)}>
            Find model games
          </button>
        )}
      </div>
      {games.length === 0 && !finding && (
        <div className="mg-empty">
          <p>Start with two or three model games: see how strong players handle this opening before you learn the lines.</p>
          <button className="primary" onClick={() => setFinding(true)}>
            Find model games
          </button>
        </div>
      )}
      {games.length > 0 && (
        <div className="mg-list">
          {games.map((g) => (
            <ModelGameRow
              key={g.id}
              game={g}
              off={yours ? leavesOnYourMove(yours, g.sans) : undefined}
              other={own && others ? others.find((c) => c.id === intoOtherChapter(g.sans, own, others)) : undefined}
            />
          ))}
        </div>
      )}
      {finding && <ModelGameFinder chapter={chapter} kept={games} onClose={() => setFinding(false)} />}
    </div>
  );
}

function ModelGameRow({ game, off, other }: { game: ModelGame; off?: YourMoveLeft; other?: { id: string; name: string } }) {
  const g = game;
  const moveThere = async () => {
    if (!other) return;
    await addModelGame(inChapter(g, other.id));
    await removeModelGame(g.id);
  };
  const remove = () => {
    if (confirm(`Remove ${g.white} – ${g.black} from this chapter's model games?`)) void removeModelGame(g.id);
  };
  return (
    <div className="mg-item">
      <div className="mg-main">
        <div className="mg-players">
          <Player name={g.white} rating={g.whiteElo} you={g.color === 'white'} /> – <Player name={g.black} rating={g.blackElo} you={g.color === 'black'} />
        </div>
        <div className="mg-meta">
          <Result winner={g.winner} color={g.color} label={resultLabel(g.result)} />
          {g.year ? <span>{g.year}</span> : null}
          {g.branch.length > 0 && <span className="mono">{branchTail(g.branch)}</span>}
          <span>
            {g.studiedAt ? `Studied ${agoLabel(g.studiedAt)}` : 'Not studied yet'}
            {g.guesses?.total ? ` · ${g.guesses.right} of ${g.guesses.total} guessed` : ''}
          </span>
        </div>
        {g.plan && <div className="mg-plan">{g.plan}</div>}
        {other && (
          <div className="mg-off small">
            It turns into your <b>{other.name}</b> chapter's lines, so it's a model game for that chapter.{' '}
            {!off && (
              <button className="linklike small" onClick={() => void moveThere()}>
                Move it there
              </button>
            )}
          </div>
        )}
        {off && (
          <div className="mg-off small">
            Leaves your lines on your move: the game went <b>{compactLine([off.played], off.ply)}</b>, you play <b>{movesAt(off.yours, off.ply)}</b>.
            Remove it (⋯) and find one that follows your moves.
          </div>
        )}
      </div>
      <div className="mg-buttons">
        <a className={`btn small ${g.studiedAt ? '' : 'primary'}`} href={modelGameHref(g.id)}>
          Study
        </a>
        <MoreMenu label="Model game">
          <button onClick={() => window.open(lichessGameUrl(g), '_blank', 'noopener')}>Analyze on Lichess</button>
          <button className="danger" onClick={remove}>
            Remove
          </button>
        </MoreMenu>
      </div>
    </div>
  );
}

/** A branch's games so far: the ones that play your moves, how many were checked, and whether it's done. */
type Found = { games: TopGame[]; checked: number; done: boolean } | { error: string; login: boolean };

/** Games offered per branch, at most this many checked against your lines, from at most this many positions. */
const PER_BRANCH = 5;
const MAX_CHECKS = 15;
const LOOKUPS = 3;

/**
 * Master games for each of the chapter's main branches (Lichess masters database), your side's wins
 * first, then by your side's rating; "Specialist" on a player of your side who comes up more than once.
 * Add downloads the game and keeps it with the chapter.
 */
export function ModelGameFinder({ chapter, kept, onClose }: { chapter: Chapter; kept: readonly ModelGame[]; onClose: () => void }) {
  const { graph, loading } = useTrainedGraph(chapter);
  // Games are checked against your moves in every chapter of this color (a Closed Sicilian game that
  // turns into an Open one has to play your Open Sicilian moves too).
  const yours = useColorGraph(chapter.color);
  // …and kept to this chapter's opening: one that turns into another chapter's lines is that chapter's.
  const others = useOtherChapters(chapter);
  const names = useOpeningIndex();
  const branches = useMemo(() => {
    if (!graph || !names) return undefined;
    const pos = chapterPosition(graph, names, chapter.name);
    return chapterBranches(graph, { key: pos.key, sans: pos.moves.map((m) => m.san) });
  }, [graph, names, chapter.name]);
  const [found, setFound] = useState<Map<string, Found>>(new Map());
  const [attempt, setAttempt] = useState(0);
  const branchKeys = branches?.map((b) => b.key).join(',');
  useEffect(() => {
    if (!branches?.length || !yours || !others || !graph) return;
    const ctrl = new AbortController();
    setFound(new Map());
    void (async () => {
      // Each game is checked once (a game found for two branches is offered under the first).
      const seen = new Set<string>();
      for (const b of branches) {
        const games: TopGame[] = [];
        let checked = 0;
        const update = (done: boolean) => setFound((f) => new Map(f).set(b.key, { games: [...games], checked, done }));
        try {
          update(false);
          // The master games through the branch, checked move by move against your lines: only the ones
          // that play your moves wherever you have one. Where most of them leave your line, look again
          // after your move there.
          const looked = new Set<string>();
          const left = new Map<string, number>();
          let at: string | undefined = b.key;
          for (let round = 0; at && round < LOOKUPS && games.length < PER_BRANCH && checked < MAX_CHECKS; round++) {
            looked.add(at);
            const top = rankGames(await masterGames(at, ctrl.signal), chapter.color);
            for (const g of top) {
              if (games.length >= PER_BRANCH || checked >= MAX_CHECKS) break;
              if (seen.has(g.id)) continue;
              seen.add(g.id);
              checked++;
              const read = modelGameFromPgn(await gamePgn(g.id, ctrl.signal));
              if (ctrl.signal.aborted) return;
              const elsewhere = read ? intoOtherChapter(read.sans, graph, others) : undefined;
              const off = read && !elsewhere ? leavesOnYourMove(yours, read.sans) : undefined;
              if (read && !elsewhere && !off) games.push(g);
              if (off) left.set(off.next, (left.get(off.next) ?? 0) + 1);
              update(false);
            }
            at = [...left]
              .sort((x, y) => y[1] - x[1])
              .map(([k]) => k)
              .find((k) => !looked.has(k));
          }
          update(true);
        } catch (e) {
          if (ctrl.signal.aborted) return;
          const login = (e as Error).name === 'LichessLoginRequired';
          if (games.length && !login) update(true);
          else setFound((f) => new Map(f).set(b.key, { error: (e as Error).message, login }));
          // Without a Lichess account none of them can load.
          if (login) return;
        }
      }
    })();
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchKeys, attempt, !!yours && !!others && !!graph]);

  const [adding, setAdding] = useState<Map<string, 'busy' | { error: string; login: boolean }>>(new Map());
  const keptIds = new Set(kept.map((g) => g.gameId));
  const loaded = [...found.values()].flatMap((f) => ('games' in f ? f.games : []));
  const spec = specialists([...loaded, ...kept.map((g) => ({ id: g.gameId, white: { name: g.white }, black: { name: g.black } }))], chapter.color);
  const login = [...found.values(), ...adding.values()].some((f) => typeof f === 'object' && 'login' in f && f.login);

  const add = async (g: TopGame, b: Branch) => {
    setAdding((m) => new Map(m).set(g.id, 'busy'));
    try {
      await attachModelGame(chapter, g, b.sans);
      setAdding((m) => {
        const next = new Map(m);
        next.delete(g.id);
        return next;
      });
    } catch (e) {
      setAdding((m) => new Map(m).set(g.id, { error: (e as Error).message, login: (e as Error).name === 'LichessLoginRequired' }));
    }
  };

  const head = (
    <div className="row">
      <h3 style={{ margin: 0 }}>Master games, by branch</h3>
      <span className="spacer" />
      <button className="small" onClick={onClose}>
        Done
      </button>
    </div>
  );
  if (loading || !branches) return <div className="mg-finder">{head}<div className="muted small">…</div></div>;
  if (!branches.length)
    return (
      <div className="mg-finder">
        {head}
        <div className="muted small">This chapter has no moves yet. Add its opening's first moves, then find games for it.</div>
      </div>
    );
  if (login)
    return (
      <div className="mg-finder">
        {head}
        <div className="row">
          <span className="small">Finding master games needs your Lichess account.</span>
          <ConnectLichessButton />
        </div>
      </div>
    );

  // A game found for two branches (a transposition) is shown under the first.
  const shown = new Set<string>();
  return (
    <div className="mg-finder">
      {head}
      {branches.map((b) => {
        const f = found.get(b.key);
        const games = f && 'games' in f ? gamesForBranch(f.games, chapter.color, shown, PER_BRANCH) : [];
        for (const g of games) shown.add(g.id);
        return (
          <div key={b.key} className="mg-branch">
            <div className="mg-branch-name mono">{branchLabel(b)}</div>
            {!f ? (
              <div className="muted small">…</div>
            ) : !('games' in f) ? (
              <div className="row small">
                <span className="muted">Couldn't load these games.</span>
                <button className="linklike small" onClick={() => setAttempt((n) => n + 1)}>
                  Try again
                </button>
              </div>
            ) : !games.length ? (
              <div className="muted small">
                {f.done ? 'No master games from here play your moves.' : `Checking master games against your lines… (${f.checked})`}
              </div>
            ) : (
              [...games.map((g) => {
                const state = adding.get(g.id);
                const mine = yourSide(g, chapter.color);
                const specialist = isSpecialist(spec, mine.name);
                return (
                  <div key={g.id} className="mg-found">
                    <div className="mg-main">
                      <div className="mg-players">
                        <Player name={g.white.name} rating={g.white.rating} you={chapter.color === 'white'} /> –{' '}
                        <Player name={g.black.name} rating={g.black.rating} you={chapter.color === 'black'} />
                      </div>
                      <div className="mg-meta">
                        <Result winner={g.winner} color={chapter.color} label={resultOf(g.winner)} />
                        {g.year ? <span>{g.year}</span> : null}
                        {specialist && (
                          <span className="badge mg-spec" title={`${mine.name} has ${specialist} of these games: plays this line again and again`}>
                            Specialist
                          </span>
                        )}
                        {typeof state === 'object' && <span className="warn-text">{state.error}</span>}
                      </div>
                    </div>
                    {keptIds.has(g.id) ? (
                      <span className="muted small mg-added">Added ✓</span>
                    ) : (
                      <button className="small" disabled={state === 'busy'} onClick={() => void add(g, b)}>
                        {state === 'busy' ? 'Adding…' : 'Add'}
                      </button>
                    )}
                  </div>
                );
              }),
              !f.done && (
                <div key="more" className="muted small">
                  Checking more against your lines…
                </div>
              )]
            )}
          </div>
        );
      })}
    </div>
  );
}
