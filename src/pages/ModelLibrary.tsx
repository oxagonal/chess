/**
 * #/library: every model game in one place, played on the one model game page. A chapter's model games, strong
 * games with your pawns (Positional's), strong games that follow your prep (the structure index's games that keep
 * to your lines), and your own wins with your project's pawns. The app picks the next game (lib/modelLibrary):
 * the closest to your project's pawns, else to your prep, not played yet. `?structure=<color>|<key>` or
 * `?chapter=<id>` narrows it (the entry points from a structure's card and a chapter's model games).
 */
import { useEffect, useMemo, useState } from 'react';
import type { PageProps } from '../App';
import { db } from '../db/db';
import { useModelGames } from '../db/modelGames';
import { usePositional } from '../db/positional';
import { liveChapters } from '../db/live';
import { useChapterGraphs, useColorGraph, useRecentGames } from '../hooks';
import { useStructureGroups, costOf, positionAt, type Group } from '../components/structureGroups';
import { modelGameHref } from '../components/ModelGames';
import { Empty, fmtDate, PageHeader } from '../components/ui';
import { closeness, gamePrefix, pickNext, prepPrefixes, SOURCE_LABEL, sourceOf, type Candidate, type LibrarySource } from '../lib/modelLibrary';
import { chapterFollowed, followLines, modelGameId, resultLabel, type ModelGame } from '../lib/modelGames';
import { strongGameIdOf, structureChapterId, structureModelGame, structureOfChapter } from '../lib/structurePractice';
import { describeStructure, structureDistance } from '../lib/structureKey';
import { structureOf, STRUCTURES } from '../lib/structures';
import { fianchettosAround, matchStructure, notAReference, type StructureMatch } from '../lib/structureSearch';
import { structureGames } from '../services/otbExplorer';
import { decodeMoves } from '../lib/gamesdb';
import type { Color } from '../lib/chess';
import type { RepGraph } from '../lib/graph';
import type { StoredGame } from '../lib/types';
import { href } from '../router';

/** A game to play that isn't kept yet: made into a model game when you open it. */
interface ToPlay extends Candidate {
  white: string;
  black: string;
  whiteElo?: number;
  blackElo?: number;
  year?: number;
  result: StoredGame['result'];
  color: Color;
  chapterId: string;
  /** The game's own id, whichever chapter it's kept under: played through under one, it's played. */
  gameId: string;
  /** Why it's offered, in a few words. */
  why: string;
  make: () => ModelGame;
}

/** A structure group's name: its standard one, else its pawns in words. */
const groupName = (g: Group) => {
  const named = structureOf(positionAt(g.games[0].game.sans, g.games[0].s.ply));
  return named ? STRUCTURES[named.id].name : describeStructure(g.key);
};

const RESULT = { 1: '1-0', 2: '0-1', 3: '1/2-1/2' } as const;
const surname = (name: string) => name.split(/[ ,]/)[0].toLowerCase();

/** Strong games with a structure's pawns, closest first, as games to play (the ones you've played marked). */
function strongToPlay(matches: readonly StructureMatch[], group: Group, label: string, played: (t: Pick<ToPlay, 'id' | 'gameId'>) => boolean): ToPlay[] {
  const chapterId = structureChapterId(group.you, group.key);
  const seen = new Set<string>();
  return matches.slice(0, 40).flatMap((m) => {
    // (Each game under its own id; one the database has twice, letter for letter, once.)
    const gameId = strongGameIdOf(m.game, m.sans);
    const id = modelGameId(chapterId, gameId);
    if (seen.has(id)) return [];
    seen.add(id);
    return {
      id,
      chapterId,
      gameId,
      source: 'pawns' as const,
      played: played({ id, gameId }),
      distance: m.distance,
      placement: m.placement,
      white: m.game[1],
      black: m.game[2],
      whiteElo: m.game[3] || undefined,
      blackElo: m.game[4] || undefined,
      year: Math.floor(m.game[5] / 10000) || undefined,
      result: RESULT[m.game[6]],
      color: group.you,
      why: `${m.fianchetto ? `Your pawns ${m.fianchetto}` : m.distance ? 'A near variant of your pawns' : 'Exactly your pawns'} in ${label}${m.placement >= 0.5 ? `, ${Math.round(m.placement * 100)}% of the pieces on your squares` : ''}`,
      make: () => structureModelGame(group.you, group.key, m.game, m.sans),
    };
  });
}

export function ModelLibraryPage({ route }: PageProps) {
  const focusStructure = route.query.get('structure') ?? undefined;
  const focusChapter = route.query.get('chapter') ?? undefined;
  const keptRows = useModelGames();
  const chapters = liveChapters.use();
  const chapterGraphs = useChapterGraphs();
  const white = useColorGraph('white');
  const black = useColorGraph('black');
  const games = useRecentGames();
  const { groups, ranked, read } = useStructureGroups(games);
  const state = usePositional();
  const [filter, setFilter] = useState<'all' | LibrarySource>(focusChapter ? 'chapter' : 'all');
  const kept = useMemo(() => new Map((keptRows ?? []).map((g) => [g.id, g])), [keptRows]);
  // A game played through under one chapter (a strong game under its pawns, say) is played under any other too.
  const isPlayed = useMemo(() => {
    const games = new Set((keptRows ?? []).filter((g) => g.studiedAt).map((g) => g.gameId));
    return (t: Pick<ToPlay, 'id' | 'gameId'>) => !!kept.get(t.id)?.studiedAt || games.has(t.gameId);
  }, [keptRows, kept]);

  // The structure in focus: the one asked for, else your project (the one you started, else the costliest).
  const focus = useMemo(() => {
    const want = focusStructure ?? (state?.project ? `${state.project.color}|${state.project.key}` : undefined);
    return (want && groups.find((x) => `${x.you}|${x.key}` === want)) || (!want ? ranked[0]?.group : undefined) || undefined;
  }, [focusStructure, state, groups, ranked]);
  const focusName = focus ? groupName(focus) : undefined;

  // Strong games with those pawns (the structure index), closest to your newest game with them first.
  const [strong, setStrong] = useState<StructureMatch[]>();
  useEffect(() => {
    if (!focus) return;
    let off = false;
    const first = focus.games[0];
    structureGames(focus.key)
      .then((g) => !off && setStrong(matchStructure(g, focus.key, positionAt(first.game.sans, first.s.ply), 120, fianchettosAround(first.game.sans, first.s.ply))))
      .catch(() => !off && setStrong([]));
    return () => {
      off = true;
    };
  }, [focus]);

  // Strong games that keep to your prep: in the structure index's files for your commonest structures of each color.
  const [prep, setPrep] = useState<ToPlay[]>();
  const ready = !!white && !!black && !!chapterGraphs && !!chapters && read.done >= read.total;
  const topKeys = groups
    .filter((g, _i, all) => all.filter((x) => x.you === g.you).indexOf(g) < 3)
    .map((g) => `${g.you}|${g.key}`)
    .join(',');
  useEffect(() => {
    if (!ready) return;
    let off = false;
    const graphs: Record<Color, RepGraph> = { white: white!, black: black! };
    // (Your lines' first 12 moves: a game is replayed only when it starts with one of them.)
    const prefixes: Record<Color, Set<string>> = { white: prepPrefixes(white!), black: prepPrefixes(black!) };
    const tops = groups.filter((g) => topKeys.split(',').includes(`${g.you}|${g.key}`));
    void (async () => {
      try {
      const out: ToPlay[] = [];
      const seen = new Set<string>();
      for (const g of tops) {
        const file = await structureGames(g.key).catch(() => []);
        if (off) return;
        await new Promise((r) => setTimeout(r, 0));
        const chs = [...chapterGraphs!].filter(([id]) => chapters!.find((c) => c.id === id)?.color === g.you).map(([id, graph]) => ({ id, graph }));
        for (const sg of file) {
          // (The same game twice in the database, its names spelled two ways: once.)
          const k = `${surname(sg[1])}|${surname(sg[2])}|${Math.floor(sg[5] / 10000)}`;
          if (seen.has(k) || !prefixes[g.you].has(gamePrefix(sg[9])) || notAReference(sg)) continue;
          seen.add(k);
          const sans = decodeMoves(sg[9]);
          const inPrep = followLines(graphs[g.you], sans).inLines;
          const chapterId = chapterFollowed(sans, chs) ?? structureChapterId(g.you, g.key);
          const gameId = strongGameIdOf(sg, sans);
          const id = modelGameId(chapterId, gameId);
          const chapterName = chapters!.find((c) => c.id === chapterId)?.name;
          out.push({
            id,
            chapterId,
            gameId,
            source: 'prep',
            played: false,
            inPrep,
            white: sg[1],
            black: sg[2],
            whiteElo: sg[3] || undefined,
            blackElo: sg[4] || undefined,
            year: Math.floor(sg[5] / 10000) || undefined,
            result: RESULT[sg[6]],
            color: g.you,
            why: `Keeps to your ${chapterName ?? 'lines'} for ${Math.ceil(inPrep / 2)} moves`,
            make: () => ({ ...structureModelGame(g.you, g.key, sg, sans), id, chapterId, branch: sans.slice(0, Math.min(inPrep, sg[7])) }),
          });
        }
      }
      if (!off) setPrep(out.sort((a, b) => (b.inPrep ?? 0) - (a.inPrep ?? 0) || (b.whiteElo ?? 0) + (b.blackElo ?? 0) - (a.whiteElo ?? 0) - (a.blackElo ?? 0)).slice(0, 30));
      } catch {
        if (!off) setPrep([]);
      }
    })();
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, topKeys]);

  // Your own wins with the focus pawns that slipped nothing there: worth replaying as a model.
  const yours = useMemo((): ToPlay[] => {
    if (!focus) return [];
    const chapterId = structureChapterId(focus.you, focus.key);
    return focus.games
      .filter(({ game, s }) => game.userScore === 1 && (costOf(game, s.ply) ?? 1) <= 0.05)
      .slice(0, 5)
      .map(({ game, s }) => {
        const gameId = `mine:${game.id}`;
        const id = modelGameId(chapterId, gameId);
        const opp = game.userColor === 'white' ? game.black : game.white;
        return {
          id,
          chapterId,
          gameId,
          source: 'yours' as const,
          played: isPlayed({ id, gameId }),
          white: game.white,
          black: game.black,
          whiteElo: game.whiteElo,
          blackElo: game.blackElo,
          year: new Date(game.playedAt).getFullYear(),
          result: game.result,
          color: game.userColor,
          why: `Your win against ${opp} (${fmtDate(game.playedAt)}): nothing slipped with these pawns`,
          make: () => ({
            id,
            chapterId,
            color: game.userColor,
            white: game.white,
            black: game.black,
            ...(game.whiteElo ? { whiteElo: game.whiteElo } : {}),
            ...(game.blackElo ? { blackElo: game.blackElo } : {}),
            year: new Date(game.playedAt).getFullYear(),
            result: game.result,
            winner: game.userColor,
            gameId,
            sans: [...game.sans],
            branch: game.sans.slice(0, s.ply),
            createdAt: Date.now(),
          }),
        };
      });
  }, [focus, isPlayed]);

  const strongList = useMemo(() => (focus && strong ? strongToPlay(strong, focus, focusName ?? '', isPlayed) : []), [focus, strong, focusName, isPlayed]);
  const prepList = useMemo(() => (prep ?? []).map((t) => ({ ...t, played: isPlayed(t) })), [prep, isPlayed]);
  // Kept games as candidates too (a chapter's not played yet; one with the focus pawns counts as close).
  const keptCands = useMemo(
    () =>
      (keptRows ?? []).map((g): Candidate => {
        const st = structureOfChapter(g.chapterId);
        const d = st && focus && st.color === focus.you ? structureDistance(st.key, focus.key) : undefined;
        return { id: g.id, source: sourceOf(g), played: !!g.studiedAt, ...(d !== undefined && Number.isFinite(d) ? { distance: d } : {}) };
      }),
    [keptRows, focus],
  );
  const inChapter = (t: { chapterId: string }) => !focusChapter || t.chapterId === focusChapter;
  const toPlay = [...strongList, ...prepList, ...yours].filter(inChapter);
  const next = pickNext([...toPlay, ...keptCands.filter((c) => inChapter(kept.get(c.id)!))]);
  const nextToPlay = next && toPlay.find((t) => t.id === next.id);
  const nextKept = next && !nextToPlay ? kept.get(next.id) : undefined;
  const nextGame = nextToPlay ?? nextKept;

  const open = async (t: ToPlay) => {
    const g = t.make();
    if (!(await db.modelGames.get(g.id))) await db.modelGames.put(g);
    window.location.hash = modelGameHref(g.id);
  };

  if (!keptRows || !chapters) return null;
  const chapterName = (id: string) => chapters.find((c) => c.id === id)?.name;
  const focusChapterId = focusStructure ? structureChapterId(...(focusStructure.split('|') as [Color, string])) : undefined;
  const keptShown = keptRows
    .filter((g) => filter === 'all' || sourceOf(g) === filter)
    .filter((g) => inChapter(g) && (!focusChapterId || g.chapterId === focusChapterId))
    .sort((a, b) => Number(!!a.studiedAt) - Number(!!b.studiedAt) || (b.studiedAt ?? b.createdAt) - (a.studiedAt ?? a.createdAt));
  const sourceLine = (g: ModelGame) => {
    const src = sourceOf(g);
    if (src === 'chapter') return chapterName(g.chapterId) ?? 'A chapter';
    const st = structureOfChapter(g.chapterId);
    const grp = st && groups.find((x) => x.key === st.key && x.you === st.color);
    const pawns = grp ? groupName(grp) : st ? describeStructure(st.key) : '';
    return src === 'yours' ? `your game, ${pawns}` : pawns;
  };
  const lists: { id: LibrarySource; title: string; items: ToPlay[]; empty: string }[] = [
    {
      id: 'pawns',
      title: focusName ? `Strong games with your pawns: ${focusName}` : 'Strong games with your pawns',
      items: strongList.filter((t) => !t.played && inChapter(t)).slice(0, 5),
      empty: focus ? (strong ? 'None left to play.' : 'Looking for them…') : 'Once your games reach a structure a few times.',
    },
    {
      id: 'prep',
      title: 'Strong games that keep to your prep',
      items: prepList.filter((t) => !t.played && inChapter(t)).slice(0, 5),
      empty: prep ? 'None found among the strong games with your commonest structures.' : 'Looking for them…',
    },
    { id: 'yours', title: 'Your own wins with these pawns', items: yours.filter((t) => !t.played).slice(0, 3), empty: 'No clean win with these pawns yet.' },
  ];
  const shownLists = lists.filter((l) => filter === 'all' || filter === l.id || (filter === 'chapter' && l.id === 'prep'));
  return (
    <div className="col lib-page" style={{ gap: 14 }}>
      <PageHeader
        title="Model games"
        sub="Strong games to guess through, with a few stops to think: your chapters', ones with your pawns, ones in your prep, and your own. The app picks the next."
      />
      {nextGame && next && (
        <div className="panel col lib-next" style={{ gap: 6 }}>
          <span className="struct-label" style={{ marginTop: 0 }}>
            Next up
          </span>
          <b className="keep-case">
            {nextGame.white} – {nextGame.black}
            {nextGame.year ? <span className="muted"> · {nextGame.year}</span> : null}
          </b>
          <span className="muted small">
            {nextToPlay ? nextToPlay.why : nextKept ? `${SOURCE_LABEL[sourceOf(nextKept)]} (${sourceLine(nextKept)}), not played through yet` : ''}. You guess{' '}
            {nextGame.color === 'white' ? 'White' : 'Black'}'s moves.
          </span>
          {nextToPlay ? (
            <button className="primary" style={{ alignSelf: 'flex-start' }} onClick={() => void open(nextToPlay)}>
              ▶ Play it through
            </button>
          ) : (
            <a className="btn primary" style={{ alignSelf: 'flex-start' }} href={modelGameHref(nextKept!.id)}>
              ▶ Play it through
            </a>
          )}
          <span className="muted small">
            Picked as {closeness(next) >= 80 ? 'the closest to your pawns' : closeness(next) >= 50 ? 'the one that keeps to your prep longest' : 'one you haven’t played'}; any game below works too.
          </span>
        </div>
      )}
      <div className="row lib-filters" role="tablist">
        {(['all', 'chapter', 'pawns', 'yours'] as const).map((f) => (
          <button key={f} role="tab" aria-selected={filter === f} className={`small ${filter === f ? 'chosen' : ''}`} onClick={() => setFilter(f)}>
            {f === 'all' ? 'All' : f === 'chapter' ? 'Chapters' : f === 'pawns' ? 'With your pawns' : 'Your games'}
          </button>
        ))}
        {(focusChapter || focusStructure) && (
          <a className="small" href={href('library')}>
            Show every game
          </a>
        )}
      </div>
      {focusChapter && <div className="muted small">The model games of {chapterName(focusChapter) ?? 'this chapter'}.</div>}
      {shownLists.map((l) => (
        <div key={l.id} className="col" style={{ gap: 4 }}>
          <div className="struct-label">{l.title}</div>
          {l.items.length ? (
            l.items.map((t) => (
              <div key={t.id} className="lib-row">
                <div className="col" style={{ gap: 1, minWidth: 0, flex: 1 }}>
                  <span className="small keep-case">
                    <b>
                      {t.white}
                      {t.whiteElo ? ` ${t.whiteElo}` : ''} – {t.black}
                      {t.blackElo ? ` ${t.blackElo}` : ''}
                    </b>{' '}
                    <span className="muted">
                      {resultLabel(t.result)}
                      {t.year ? ` · ${t.year}` : ''}
                    </span>
                  </span>
                  <span className="muted small">{t.why}</span>
                </div>
                <button className="small" onClick={() => void open(t)}>
                  ▶ Play
                </button>
              </div>
            ))
          ) : (
            <span className="muted small">{l.empty}</span>
          )}
        </div>
      ))}
      <div className="col" style={{ gap: 4 }}>
        <div className="struct-label">Kept and played</div>
        {keptShown.length ? (
          keptShown.map((g) => (
            <a key={g.id} className="lib-row lib-kept" href={modelGameHref(g.id)}>
              <div className="col" style={{ gap: 1, minWidth: 0, flex: 1 }}>
                <span className="small keep-case">
                  <b>
                    {g.white} – {g.black}
                  </b>{' '}
                  <span className="muted">
                    {resultLabel(g.result)}
                    {g.year ? ` · ${g.year}` : ''}
                  </span>
                </span>
                <span className="muted small">
                  {SOURCE_LABEL[sourceOf(g)]}: {sourceLine(g)}
                  {g.studiedAt ? ` · played ${fmtDate(g.studiedAt)}${g.guesses?.total ? `, ${g.guesses.right} of ${g.guesses.total} found` : ''}` : ' · not played yet'}
                </span>
              </div>
              <span className="muted small nowrap">{g.studiedAt ? 'Again ▸' : 'Play ▸'}</span>
            </a>
          ))
        ) : (
          <Empty>No model games kept here yet: play one above, or find some for a chapter on its page (Openings).</Empty>
        )}
      </div>
    </div>
  );
}
