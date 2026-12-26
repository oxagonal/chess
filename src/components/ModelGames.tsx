import { isStructureChapter } from '../lib/structurePractice';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useChapterGraphs, useColorGraph, useRepGraph } from '../hooks';
import { db, uid } from '../db/db';
import { addModelGame, removeModelGame, useModelGames } from '../db/modelGames';
import { RepGraph } from '../lib/graph';
import { chapterPosition, trainable } from '../lib/chapters';
import {
  branchLabel,
  branchesWithout,
  branchTail,
  chapterBranches,
  followsPrep,
  inChapter,
  intoOtherChapter,
  isSpecialist,
  lichessGameUrl,
  modelGameFromPgn,
  modelGameId,
  ownGameId,
  planIdeas,
  prepExit,
  rankByPrep,
  rankGames,
  resultLabel,
  specialists,
  yourSide,
  type Branch,
  type ModelGame,
  type PrepExit,
} from '../lib/modelGames';
import { compactLine, type Color } from '../lib/chess';
import { gapTarget } from '../db/repertoire';
import { choosePhoneTab } from './PhoneStudio';
import { navigate } from '../router';
import type { Chapter, PositionStats, TopGame } from '../lib/types';
import { mastersAt } from '../services/explorer';
import { attachModelGame, gamePgn } from '../services/modelGames';
import { href, scopeHref } from '../router';
import { HowCounted } from './HowCounted';
import { MoreMenu, agoLabel, Button } from './ui';
import { ConnectLichessButton } from './LichessConnect';
import { useOpeningIndex } from './ChapterTree';
import { friendlyError } from '../lib/friendlyError';

/** Where a chapter's model games are: the Repertoire tab on that chapter (the panel has id="model-games"). */
export const modelGamesHref = (chapterId: string) => (isStructureChapter(chapterId) ? href('positional') : scopeHref(chapterId));
/** Playing a model game through: #/model/<id>. */
export const modelGameHref = (id: string) => href(`model/${encodeURIComponent(id)}`);
/** A model game's moves, notes and variations: #/model/<id>/notes. */
export const modelGameNotesHref = (id: string) => href(`model/${encodeURIComponent(id)}/notes`);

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

/**
 * Your gaps in this color (its coverage run): an opponent's move your prep should answer and doesn't. A game
 * leaving your prep there isn't a model game for it. Undefined while loading (no run yet: none).
 */
function useGaps(color: Color): ((fromKey: string, san: string) => boolean) | undefined {
  const run = useLiveQuery(() => db.coverage.get(color).then((r) => r ?? null), [color]);
  return useMemo(() => {
    if (run === undefined) return undefined;
    const gaps = new Set((run?.gaps ?? []).map((g) => `${g.fromKey}|${g.san}`));
    return (fromKey: string, san: string) => gaps.has(`${fromKey}|${san}`);
  }, [run]);
}

const moves = (n: number) => `${n} move${n === 1 ? '' : 's'}`;

/** How far a game keeps to your prep, in a few words ("In your prep for 14 moves, until 15.Qe2, a rare reply"). */
function prepText(e: PrepExit): ReactNode {
  const n = Math.ceil(e.ply / 2);
  const at = e.played ? <b>{compactLine([e.played], e.ply)}</b> : null;
  if (e.kind === 'end') return <>In your prep for {moves(n)}, to the end of your line</>;
  if (e.kind === 'rare') return <>In your prep for {moves(n)}, until {at}, a rare reply</>;
  if (e.kind === 'none') return <>In your prep all the way ({moves(n)})</>;
  if (e.kind === 'gap') return <>In your prep for {moves(n)}, until {at}: a common reply you have no answer for yet</>;
  return <>Leaves your lines on your move: the game went {at}, you play <b>{movesAt(e.yours ?? [], e.ply)}</b></>;
}

/** The builder at the position after a game's move (its explorer open): to answer it. */
async function answerIn(color: Color, sans: readonly string[]) {
  choosePhoneTab('builder', 'explorer');
  const t = await gapTarget(color, [...sans]);
  navigate(`repertoire/${t.id}`, { line: t.line.join(' ') });
}

export function ModelGamesPanel({ chapter }: { chapter: Chapter }) {
  const all = useModelGames();
  const games = useMemo(() => all?.filter((g) => g.chapterId === chapter.id), [all, chapter.id]);
  // Your moves in every chapter of this color (a game can transpose into another chapter's opening),
  // this chapter's own lines, and your other chapters'.
  const yours = useColorGraph(chapter.color);
  const { graph: own } = useTrainedGraph(chapter);
  const others = useOtherChapters(chapter);
  const isGap = useGaps(chapter.color);
  // The chapter's main branches that no kept game reaches (Toth: check none of the popular replies is left out).
  const names = useOpeningIndex();
  const missing = useMemo(() => {
    if (!own || !names || !games?.length) return [];
    const pos = chapterPosition(own, names, chapter.name);
    const branches = chapterBranches(own, { key: pos.key, sans: pos.moves.map((m) => m.san) });
    return branches.length > 1 ? branchesWithout(branches, games.filter((g) => g.sans.length)) : [];
  }, [own, names, games, chapter.name]);
  const [finding, setFinding] = useState(false);
  const [pasting, setPasting] = useState(false);
  useEffect(() => {
    setFinding(false);
    setPasting(false);
  }, [chapter.id]);
  if (!games) return null;
  // The one to do next has the green button: the first you haven't played through.
  const next = finding || pasting ? undefined : games.find((g) => !g.studiedAt);
  return (
    <div className="panel col model-games" id="model-games">
      <div className="row mg-head">
        <h2 style={{ margin: 0 }}>Model games</h2>
        <HowCounted label="Why model games?">
          You forget lines, but a whole game sticks. Keep about one game per main branch of the opening, won by your side and played by a
          strong player, ideally a specialist who plays the line again and again. Play it through guessing your side's moves and saying the
          idea behind each, then write down what it teaches in two or three ideas and check it with the engine pass. When one of your games in this opening goes wrong
          after the opening, go back to one. The games come from the Lichess masters database, one set per main branch, looked up as
          deep down your line as master games go: the ones that keep to your prep longest first, then your side's wins, then the
          strongest players. Only games that play your moves wherever you have one (in any of your chapters) until your line ends or the
          other side plays a move rarer than your goal are offered, each checked move by move. A game that leaves through one of your
          gaps (a reply common enough that you need an answer) isn't, and one that turns into another chapter's lines is a model game for
          that one. Add a game puts in one you have from a book or a course.
        </HowCounted>
        <span className="spacer" />
        <a className="small" href={href('library', { chapter: chapter.id })} title="Every model game in one library (this chapter's, games with your pawns, games in your prep, your own), with the next one picked">
          Library
        </a>
        {games.length > 0 && !finding && (
          <button className="small" onClick={() => setFinding(true)}>
            Find model games
          </button>
        )}
        {games.length > 0 && !pasting && (
          <button className="small" onClick={() => setPasting(true)} title="A game you have from a book or a course: paste its PGN, or enter its moves by hand">
            Add a game
          </button>
        )}
      </div>
      {games.length === 0 && !finding && (
        <div className="mg-empty">
          <p>Start with two or three model games: see how strong players handle this opening before you learn the lines.</p>
          <div className="row">
            <Button kind="primary" onClick={() => setFinding(true)}>
              Find model games
            </Button>
            {!pasting && (
              <button onClick={() => setPasting(true)} title="A game you have from a book or a course: paste its PGN, or enter its moves by hand">
                Add one you have
              </button>
            )}
          </div>
        </div>
      )}
      {pasting && <PasteModelGame chapter={chapter} onClose={() => setPasting(false)} />}
      {games.length > 0 && (
        <div className="mg-list">
          {games.map((g) => (
            <ModelGameRow
              key={g.id}
              game={g}
              next={g.id === next?.id}
              exit={yours ? prepExit(yours, g.sans, isGap) : undefined}
              other={own && others ? others.find((c) => c.id === intoOtherChapter(g.sans, own, others)) : undefined}
            />
          ))}
        </div>
      )}
      {missing.length > 0 && !finding && (
        <div className="mg-missing small">
          <span>
            No model game yet for {missing.length === 1 ? 'the branch' : 'the branches'}{' '}
            {missing.map((b, i) => (
              <span key={b.key}>
                {i > 0 && (i === missing.length - 1 ? ' and ' : ', ')}
                <b className="mono">{branchLabel(b)}</b>
              </span>
            ))}
            .
          </span>{' '}
          <button className="linklike small" onClick={() => setFinding(true)}>
            Find one
          </button>
        </div>
      )}
      {finding && <ModelGameFinder chapter={chapter} kept={games} onClose={() => setFinding(false)} />}
    </div>
  );
}

/**
 * A game you have (from a book, a course, your notes): its PGN or just its moves, kept with the chapter like a
 * master game (with your data: on your devices and in your account, never anywhere else).
 */
function PasteModelGame({ chapter, onClose }: { chapter: Chapter; onClose: () => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const add = async () => {
    const read = modelGameFromPgn(text);
    if (!read) return setError('Couldn’t read a game in that. Paste its PGN, or its moves (1.e4 c6 2.d4 d5 …), or enter it by hand.');
    const gameId = ownGameId(read.sans);
    await addModelGame({ id: modelGameId(chapter.id, gameId), chapterId: chapter.id, color: chapter.color, ...read, gameId, branch: [], createdAt: Date.now() });
    onClose();
  };
  // By hand (a course that won't copy its moves): a game with no moves yet, on its page to play them in.
  const byHand = async () => {
    const gameId = `own:${uid()}`;
    const id = modelGameId(chapter.id, gameId);
    await addModelGame({ id, chapterId: chapter.id, color: chapter.color, white: '?', black: '?', result: '*', gameId, sans: [], branch: [], createdAt: Date.now() });
    window.location.hash = modelGameNotesHref(id);
  };
  return (
    <div className="mg-paste col">
      <label className="small" htmlFor="mg-paste-text">
        A game you have, from a book or a course: paste its PGN, or just its moves. The players, the year and the result come from the PGN's
        headers where it has them. A course that won't copy its moves (Chessable copies only the notes):{' '}
        <button className="linklike small" onClick={() => void byHand()}>
          enter the moves by hand
        </button>
        , then paste the notes there.
      </label>
      <textarea
        id="mg-paste-text"
        rows={5}
        value={text}
        placeholder={'[White "…"]\n[Black "…"]\n\n1. e4 c6 2. d4 d5 …'}
        onChange={(e) => {
          setText(e.target.value);
          setError(undefined);
        }}
      />
      {error && <div className="note bad small">{error}</div>}
      <div className="row">
        <button className="primary small" disabled={!text.trim()} onClick={() => void add()}>
          Add
        </button>
        <button className="small" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function ModelGameRow({ game, next, exit, other }: { game: ModelGame; next?: boolean; exit?: PrepExit; other?: { id: string; name: string } }) {
  const g = game;
  const off = exit?.kind === 'yours' ? exit : undefined;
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
            {!g.sans.length ? 'No moves yet' : g.studiedAt ? `Studied ${agoLabel(g.studiedAt)}` : 'Not studied yet'}
            {g.guesses?.total ? ` · ${g.guesses.right} of ${g.guesses.total} guessed` : ''}
          </span>
          {(() => {
            const n = Object.keys(g.notes ?? {}).length;
            const v = g.variations?.length ?? 0;
            return n || v ? <span>{[n && `${n} note${n === 1 ? '' : 's'}`, v && `${v} variation${v === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</span> : null;
          })()}
        </div>
        {g.plan && (
          <ul className="mg-plan">
            {planIdeas(g.plan).map((idea, i) => (
              <li key={i}>{idea}</li>
            ))}
          </ul>
        )}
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
        {off ? (
          <div className="mg-off small">{prepText(off)}. Remove it (⋯) and find one that follows your moves.</div>
        ) : exit?.kind === 'gap' ? (
          <div className="mg-off small">
            {prepText(exit)}.{' '}
            <button className="linklike small" onClick={() => void answerIn(g.color, g.sans.slice(0, exit.ply + 1))}>
              Answer it
            </button>
          </div>
        ) : (
          exit && g.sans.length > 0 && <div className="mg-depth small muted">{prepText(exit)}</div>
        )}
      </div>
      <div className="mg-buttons">
        {g.sans.length ? (
          <a className={`btn small ${next ? 'primary' : ''}`} href={modelGameHref(g.id)}>
            Study
          </a>
        ) : (
          <a className={`btn small ${next ? 'primary' : ''}`} href={modelGameNotesHref(g.id)}>
            Enter the moves
          </a>
        )}
        <MoreMenu label="Model game">
          <button onClick={() => (window.location.hash = modelGameNotesHref(g.id))}>Notes and variations</button>
          {g.sans.length > 0 && <button onClick={() => window.open(lichessGameUrl(g), '_blank', 'noopener')}>Analyze on Lichess</button>}
          <button className="danger" onClick={remove}>
            Remove
          </button>
        </MoreMenu>
      </div>
    </div>
  );
}

/**
 * A branch's games so far: the ones that keep to your prep (with how far each does), how many were checked,
 * how deep master games follow your line (`depth`: plies from the start), and whether it's done.
 */
type Found = { games: TopGame[]; exits: Map<string, PrepExit>; checked: number; depth?: number; done: boolean } | { error: string; login: boolean };

/** Games offered per branch, at most this many checked against your lines. */
const PER_BRANCH = 5;
const MAX_CHECKS = 20;
/** Down your line while the masters database has at least this many games there (at most this many plies on). */
const MIN_GAMES = 3;
const MAX_WALK = 40;

/** The games in the masters database that played a move from a position. */
const gamesOf = (data: PositionStats, san: string) => {
  const m = data.moves.find((x) => x.san === san);
  return m ? m.white + m.draws + m.black : 0;
};

/**
 * Down a branch along your lines as far as master games go: at each position the move of yours (or the reply in
 * your lines) that masters play most, while at least MIN_GAMES games are there. The positions on the way, the
 * deepest last, each with its top games.
 */
async function downYourLine(graph: RepGraph, b: Branch, signal: AbortSignal, onStep: (ply: number) => void): Promise<{ key: string; ply: number; games: TopGame[] }[]> {
  const out: { key: string; ply: number; games: TopGame[] }[] = [];
  let key = b.key;
  let ply = b.sans.length;
  const seen = new Set<string>();
  for (let i = 0; i < MAX_WALK && !seen.has(key); i++) {
    seen.add(key);
    const data = await mastersAt(key, signal);
    if (data.total < MIN_GAMES && out.length) break;
    out.push({ key, ply, games: data.topGames ?? [] });
    onStep(ply);
    const next = graph
      .childrenOf(key)
      .map((m) => ({ m, n: gamesOf(data, m.san) }))
      .sort((x, y) => y.n - x.n)[0];
    if (!next || next.n < MIN_GAMES) break;
    key = next.m.toKey;
    ply++;
  }
  return out;
}

/**
 * Master games for each of the chapter's main branches (Lichess masters database) that keep to your prep as far
 * as they can: looked up from as deep down your line as master games go, and kept only when they play your
 * moves until your line ends or the other side plays a move rarer than your goal. Those that keep to it longest
 * first, then your side's wins, then by your side's rating; "Specialist" on a player of your side who comes up
 * more than once. Add downloads the game and keeps it with the chapter.
 */
export function ModelGameFinder({ chapter, kept, onClose }: { chapter: Chapter; kept: readonly ModelGame[]; onClose: () => void }) {
  const { graph, loading } = useTrainedGraph(chapter);
  // Games are checked against your moves in every chapter of this color (a Closed Sicilian game that
  // turns into an Open one has to play your Open Sicilian moves too).
  const yours = useColorGraph(chapter.color);
  // …and kept to this chapter's opening: one that turns into another chapter's lines is that chapter's.
  const others = useOtherChapters(chapter);
  const isGap = useGaps(chapter.color);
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
    if (!branches?.length || !yours || !others || !graph || !isGap) return;
    const ctrl = new AbortController();
    setFound(new Map());
    void (async () => {
      // Each game is checked once (a game found for two branches is offered under the first).
      const seen = new Set<string>();
      for (const b of branches) {
        const games: TopGame[] = [];
        const exits = new Map<string, PrepExit>();
        let checked = 0;
        let depth: number | undefined;
        const update = (done: boolean) => setFound((f) => new Map(f).set(b.key, { games: [...games], exits: new Map(exits), checked, depth, done }));
        try {
          update(false);
          // Down your line as far as master games go, then their games from the deepest position up: each
          // checked move by move against your lines.
          const line = await downYourLine(graph, b, ctrl.signal, (ply) => {
            depth = ply;
            update(false);
          });
          for (const at of [...line].reverse()) {
            if (games.length >= PER_BRANCH || checked >= MAX_CHECKS) break;
            for (const g of rankGames(at.games, chapter.color)) {
              if (games.length >= PER_BRANCH || checked >= MAX_CHECKS) break;
              if (seen.has(g.id)) continue;
              seen.add(g.id);
              checked++;
              const read = modelGameFromPgn(await gamePgn(g.id, ctrl.signal));
              if (ctrl.signal.aborted) return;
              const elsewhere = read ? intoOtherChapter(read.sans, graph, others) : undefined;
              const exit = read && !elsewhere ? prepExit(yours, read.sans, isGap) : undefined;
              if (exit && followsPrep(exit)) {
                games.push(g);
                exits.set(g.id, exit);
              }
              update(false);
            }
          }
          update(true);
        } catch (e) {
          if (ctrl.signal.aborted) return;
          const login = (e as Error).name === 'LichessLoginRequired';
          if (games.length && !login) update(true);
          else setFound((f) => new Map(f).set(b.key, { error: friendlyError(e, 'the masters database'), login }));
          // Without a Lichess account none of them can load.
          if (login) return;
        }
      }
    })();
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchKeys, attempt, !!yours && !!others && !!graph && !!isGap]);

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
      setAdding((m) => new Map(m).set(g.id, { error: friendlyError(e, 'Lichess for the game'), login: (e as Error).name === 'LichessLoginRequired' }));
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
        const games = f && 'games' in f ? rankByPrep(f.games, chapter.color, f.exits).filter((g) => !shown.has(g.id)).slice(0, PER_BRANCH) : [];
        for (const g of games) shown.add(g.id);
        const exits = f && 'exits' in f ? f.exits : undefined;
        const deep = f && 'depth' in f && f.depth !== undefined && f.depth > b.sans.length ? Math.ceil(f.depth / 2) : undefined;
        return (
          <div key={b.key} className="mg-branch">
            <div className="mg-branch-name mono">{branchLabel(b)}</div>
            {deep && <div className="muted small">Master games go down your line to move {deep}.</div>}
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
                {f.done
                  ? 'No master games from here keep to your prep.'
                  : f.checked
                    ? `Checking master games against your prep… (${f.checked})`
                    : 'Following your line in the masters database…'}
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
                      {exits?.get(g.id) && <div className="mg-depth small muted">{prepText(exits.get(g.id)!)}</div>}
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
