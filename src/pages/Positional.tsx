/**
 * Positional play (Study): the pawn structures your games reach (lib/structureKey: exact central pawns,
 * flank pawns by file), grouped for each of your colors, each with your games and, where the structure
 * has a name (lib/structures), its plans for both sides. Read on this device from your games (nothing
 * extra syncs). Reference games from any opening with the same structure come with the games database.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { makeFen } from 'chessops/fen';
import { db } from '../db/db';
import { PracticalDrill } from '../components/PracticalDrill';
import { structureOfChapter } from '../lib/structurePractice';
import { winChanceOf } from '../lib/review';
import type { Position } from 'chessops/chess';
import type { PageProps } from '../App';
import { MiniBoard } from '../components/MiniBoard';
import { useActivityClock, useRecentGames } from '../hooks';
import { useSettings } from '../db/settings';
import { rangeLabel } from '../lib/gameRange';
import { holderText, pawnsOnly, structureOf, STRUCTURES, yourPlans } from '../lib/structures';
import { describeStructure } from '../lib/structureKey';
import { costOf, positionAt, useStructureGroups, type Group } from '../components/structureGroups';
import { fianchettosAround, type Fianchettos } from '../lib/structureSearch';
import type { StoredGame } from '../lib/types';
import { Empty, fmtDate, PageHeader } from '../components/ui';
import { href, navigate } from '../router';
import { PositionVideos } from '../components/PositionVideos';
import { playThrough, StructureSearch, useStrongGames } from '../components/StructureSearch';
import { ProjectCard } from '../components/PositionalProject';
import { AddPositionPage, PositionalTestPage } from './PositionalTest';
import { TESTS_GOAL } from '../lib/positionalProject';
import { isDue } from '../lib/positionTests';
import { usePositional, startProject, finishProject, updatePositional } from '../db/positional';
import { IN_STRUCTURE, knowledgeOrSkill, LIBRARY_RATING, projectProgress, yourRating, type StructureCost } from '../lib/positionalProject';
import { toLichessRating, type RatingPool } from '../lib/ratings';
import { fmtPoints } from '../lib/winback';
import { NoteEditor, RecallNotes } from '../components/StructureNotebook';
import { keyOf, moveNumberPrefix } from '../lib/chess';
import { gameMistakes } from '../lib/tacticCards';
import { formatEvalShort } from '../lib/review';

export function PositionalPage({ route }: PageProps) {
  if (route.path[1] === 'test') return <PositionalTestPage />;
  if (route.path[1] === 'add') return <AddPositionPage />;
  if (route.path[1] === 'play') return <PlayOut gameId={route.query.get('game') ?? ''} ply={Number(route.query.get('ply') ?? 0)} />;
  return <Structures initial={route.query.get('open') ?? undefined} />;
}

/**
 * Your game's position where the structure appeared, played out against Stockfish at your practice strength
 * (the endgames' practical drill, recording nothing): clearly better there, convert it; otherwise keep it level
 * for 20 moves.
 */
function PlayOut({ gameId, ply }: { gameId: string; ply: number }) {
  useActivityClock({ third: 'study', topic: 'positional', what: 'play-out', refId: gameId });
  const game = useLiveQuery(async () => (await db.games.get(gameId)) ?? null, [gameId]);
  if (game === undefined) return null;
  if (!game)
    return (
      <Empty>
        That game isn't here any more. <a href={href('positional')}>Back to Positional</a>
      </Empty>
    );
  // From your move: the structure's ply, or the one after it.
  let at = ply;
  let pos = positionAt(game.sans, at);
  if (pos.turn !== game.userColor) pos = positionAt(game.sans, ++at);
  const ev = game.review?.evals[at];
  const win = ev ? winChanceOf(ev) : 50;
  const mine = game.userColor === 'white' ? win : 100 - win;
  const goal: 'win' | 'draw' = mine >= 70 ? 'win' : 'draw';
  const opp = game.userColor === 'white' ? game.black : game.white;
  const side = game.userColor === 'white' ? 'White' : 'Black';
  return (
    <PracticalDrill
      drill={{ id: `pos-play:${game.id}:${at}`, title: `vs ${opp}, from move ${Math.floor(at / 2) + 1}`, fen: makeFen(pos.toSetup()), goal }}
      onBack={() => navigate('positional')}
      onNext={() => undefined}
      hasNext={false}
      practice={{
        backLabel: 'Positional',
        goalText:
          goal === 'win'
            ? `${side} to play: you were clearly better here (${ev ? formatEvalShort(ev) : ''}). Convert it`
            : `${side} to play, from your game (${ev ? formatEvalShort(ev) : 'about level'}). Keep it level for 20 moves`,
      }}
    />
  );
}

/** A structure's name: its standard one where it has one, else its pawns in words. */
function nameOf(g: Group): { name: string; pos: Position; named: ReturnType<typeof structureOf>; fianchettos?: Fianchettos } {
  const pos = positionAt(g.games[0].game.sans, g.games[0].s.ply);
  const named = structureOf(pos);
  // (Your fianchettos with these pawns, one played a few moves in too: strong games matched against them.)
  const fianchettos = fianchettosAround(g.games[0].game.sans, g.games[0].s.ply);
  return { name: named ? STRUCTURES[named.id].name : describeStructure(g.key), pos, named, fianchettos };
}

/** `initial`: a structure's card to open (`<color>|<key>`, e.g. from Home's Today), as Practice would. */
function Structures({ initial }: { initial?: string }) {
  useActivityClock({ third: 'study', topic: 'positional', what: 'structures' });
  const settings = useSettings();
  const state = usePositional();
  // What you've done in each structure: your plan written, strong games played through (by color and key).
  const done = useLiveQuery(async () => {
    const notes = await db.structureNotes.toArray();
    const played = await db.modelGames.where('chapterId').startsWith('pos:').toArray();
    const byKey = new Map<string, { plan: boolean; played: number }>();
    const at = (k: string) => byKey.get(k) ?? (byKey.set(k, { plan: false, played: 0 }), byKey.get(k)!);
    for (const n of notes) if (n.plan.trim()) at(`${n.color}|${n.key}`).plan = true;
    for (const g of played) {
      const st = structureOfChapter(g.chapterId);
      if (st && g.studiedAt) at(`${st.color}|${st.key}`).played++;
    }
    return byKey;
  }, []);
  const games = useRecentGames();
  const { read, groups, rare, ranked } = useStructureGroups(games);
  const [open, setOpen] = useState<string | undefined>(initial);
  const [othersOpen, setOthersOpen] = useState<boolean>();
  const [planFirst, setPlanFirst] = useState(false);
  const rating = useMemo(() => (games ? yourRating(games, (r, pool) => toLichessRating(r, pool as RatingPool)) : undefined), [games]);
  // Knowledge or skill? From the 3×3 answers in your last reviewed losses.
  const ks = useMemo(() => knowledgeOrSkill((games ?? []).filter((g) => g.reviewedAt && g.userScore === 0)), [games]);
  // The project: the one you started (while your games still reach it), else the costliest, proposed.
  const stored = state?.project;
  const projectItem = (stored && ranked.find((r) => r.rank.you === stored.color && r.rank.key === stored.key)) || (!stored ? ranked[0] : undefined);
  const started = projectItem && stored && projectItem.rank.key === stored.key && projectItem.rank.you === stored.color ? stored.startedAt : undefined;
  const others = ranked.filter((r) => r !== projectItem);
  const projectKey = projectItem ? `${projectItem.group.you}|${projectItem.group.key}` : undefined;
  // (A card opened from the address: the project's opens in place, another unfolds the list.)
  const shown = useRef(false);
  useEffect(() => {
    if (!initial || shown.current || !groups.length) return;
    if (initial !== projectKey) setOthersOpen(true);
    const card = document.querySelector(`[data-struct="${CSS.escape(initial)}"]`);
    if (!card) return;
    shown.current = true;
    card.scrollIntoView({ block: 'start' });
  }, [initial, groups, projectKey, othersOpen]);
  if (!settings.loaded || !state) return null;
  // Below about 2000 the project and the basics lead; from 2000 the full library (nothing is left out, only the order).
  const layout = state.layout ?? (rating !== undefined && rating >= LIBRARY_RATING ? 'library' : 'basics');
  const projectName = projectItem ? nameOf(projectItem.group).name : undefined;
  const openProjectStructure = (plan = false) => {
    if (!projectKey) return;
    setPlanFirst(plan);
    setOpen(projectKey);
    requestAnimationFrame(() => document.querySelector(`[data-struct="${CSS.escape(projectKey)}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };
  const cardOf = (g: Group, rank?: StructureCost, opts: { inProject?: boolean } = {}) => (
    <StructureCard
      key={`${g.you}|${g.key}`}
      g={g}
      rank={rank}
      done={done?.get(`${g.you}|${g.key}`)}
      isOpen={open === `${g.you}|${g.key}`}
      onToggle={() => setOpen(open === `${g.you}|${g.key}` ? undefined : `${g.you}|${g.key}`)}
      inProject={opts.inProject}
      planFirst={opts.inProject && planFirst}
      onMakeProject={() => {
        void startProject(g.you, g.key);
        setOpen(undefined);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }}
    />
  );
  return (
    <div className="col positional-page" style={{ gap: 16 }}>
      <div className="col" style={{ gap: 4 }}>
        <PageHeader title="Positional" sub="One pawn structure at a time: the one that costs you the most points, until it's done." />
        <details className="how-it-works small muted">
          <summary>How it works</summary>
          The structures come from your games from move 7 to move 20 ({rangeLabel(settings.gameRange).toLowerCase()}, as on the Games tab), and what each costs you from their
          computer reviews: the points your big slips gave away with those pawns on the board, a game, times how often you reach it. The costliest is your project: guess a few
          strong games with those pawns through, pass a test on positions with them, and write your plan. The app picks each next step; the other structures are under the project.
        </details>
      </div>
      {ks && (
        <div className="panel row ks-line">
          <span className="small" style={{ flex: '1 1 220px', minWidth: 0 }}>
            <b>Knowledge or skill?</b> {ks.text}
          </span>
          {ks.verdict === 'skill' ? (
            <a className="btn small" href={href('positional/test')}>
              Take a test
            </a>
          ) : (
            <button className="small" onClick={() => openProjectStructure()} disabled={!projectKey}>
              Study {projectName ?? 'the structure'}
            </button>
          )}
        </div>
      )}
      {read.total > 0 && read.done < read.total && (
        <div className="muted small">
          Reading your games: {read.done.toLocaleString()} of {read.total.toLocaleString()}…
        </div>
      )}
      {projectItem && (
        <Project
          item={projectItem}
          started={started}
          done={done?.get(projectKey!)}
          structureOpen={open === projectKey}
          onToggleStructure={() => setOpen(open === projectKey ? undefined : projectKey)}
          onOther={() => {
            setOthersOpen(true);
            requestAnimationFrame(() => document.querySelector('.struct-others')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
          }}
          nextUp={others[0]}
          card={cardOf(projectItem.group, projectItem.rank, { inProject: true })}
        />
      )}
      {stored && !projectItem && read.done >= read.total && groups.length > 0 && (
        <div className="panel muted small">
          Your project, {describeStructure(stored.key)}, hasn't come up in your games of this period ({rangeLabel(settings.gameRange).toLowerCase()}). A longer period on the{' '}
          <a href={href('games')}>Games</a> tab brings it back, or{' '}
          <button className="link-btn small" onClick={() => void startProject(ranked[0].rank.you, ranked[0].rank.key)}>
            start on your costliest structure now
          </button>
          .
        </div>
      )}
      {games && !games.length && (
        <Empty>
          No games in this period yet. They come from the <a href={href('games')}>Games</a> tab, once your Lichess or Chess.com username is in{' '}
          <a href={href('settings', { go: 'set-connections' })}>Settings</a>.
        </Empty>
      )}
      {/* Games, but none of their structures common enough yet to make one of its own. */}
      {games && games.length > 0 && !groups.length && read.done >= read.total && (
        <Empty>
          No pawn structure has come up in enough of your games here yet (three or more). It fills in as you play; a longer period on the{' '}
          <a href={href('games')}>Games</a> tab brings in more of them.
        </Empty>
      )}
      {layout === 'basics' ? (
        <>
          {projectItem && <Basics onFindPlan={() => openProjectStructure(true)} onPlayOut={() => openProjectStructure()} />}
          <RecallNotes
            onOpen={(color, key) => {
              const k = `${color}|${key}`;
              setOpen(k);
              if (k !== projectKey) setOthersOpen(true);
              requestAnimationFrame(() => document.querySelector(`[data-struct="${CSS.escape(k)}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
            }}
          />
          <TestsBlock />
          <div className="panel row pp-library">
            <div className="col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
              <b>Model games</b>
              <span className="muted small">Every strong game to guess through in one place, with the next one picked for you.</span>
            </div>
            <a className="btn small" href={href('library')}>
              Open the library
            </a>
          </div>
        </>
      ) : (
        <>
          <RecallNotes
            onOpen={(color, key) => {
              const k = `${color}|${key}`;
              setOpen(k);
              if (k !== projectKey) setOthersOpen(true);
              requestAnimationFrame(() => document.querySelector(`[data-struct="${CSS.escape(k)}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
            }}
          />
          <div className="panel row pp-library">
            <div className="col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
              <b>Model games</b>
              <span className="muted small">Every strong game to guess through in one place, with the next one picked for you.</span>
            </div>
            <a className="btn small" href={href('library')}>
              Open the library
            </a>
          </div>
          <TestsBlock />
        </>
      )}
      {others.length > 0 && (
        <details className="struct-others" open={othersOpen ?? layout === 'library'} onToggle={(e) => setOthersOpen((e.target as HTMLDetailsElement).open)}>
          <summary>
            <b>Your other structures</b> <span className="muted small">({others.length}, costliest first)</span>
          </summary>
          <div className="col struct-list" style={{ gap: 10, marginTop: 10 }}>
            {others.map((r) => cardOf(r.group, r.rank))}
          </div>
        </details>
      )}
      {rating !== undefined && (
        <div className="muted small">
          {layout === 'basics' ? `Laid out for a rating under ${LIBRARY_RATING} (yours: about ${rating}): your project and the basics first.` : `Laid out for a rating of ${LIBRARY_RATING} and up (yours: about ${rating}): the full library first.`}{' '}
          <button className="link-btn small" onClick={() => void updatePositional({ layout: layout === 'basics' ? 'library' : 'basics' })}>
            {layout === 'basics' ? 'The full library first instead' : 'The project and the basics first instead'}
          </button>
        </div>
      )}
      {rare > 0 && read.done >= read.total && (
        <div className="muted small">
          {rare} of your games reached structures that came up only once or twice here (normal: about a third of games do).
        </div>
      )}
    </div>
  );
}

/** The project's card: its finish line and the button for what's next (the app picks it). */
function Project({
  item,
  started,
  done,
  structureOpen,
  onToggleStructure,
  onOther,
  nextUp,
  card,
}: {
  item: { rank: StructureCost; group: Group };
  started?: number;
  done?: { plan: boolean; played: number };
  structureOpen: boolean;
  onToggleStructure: () => void;
  onOther: () => void;
  nextUp?: { rank: StructureCost; group: Group };
  card: ReactNode;
}) {
  const { group, rank } = item;
  const { name, pos, fianchettos } = nameOf(group);
  // The test positions with its pawns you answered: the last TESTS_GOAL count (a bad start can be made up).
  const tests = useLiveQuery(async () => {
    const all = await db.testCards.toArray();
    const mine = all.filter((c) => c.structure?.color === group.you && c.structure.key === group.key).flatMap((c) => c.attempts);
    const last = mine.sort((a, b) => b.at - a.at).slice(0, TESTS_GOAL);
    return { answered: last.length, good: last.filter((a) => a.verdict === 'good').length };
  }, [group.you, group.key]);
  const strong = useStrongGames(group.key, pos, group.you, fianchettos);
  // (A rare structure with fewer strong games than the goal: those are the goal, so the project can still finish.)
  const progress = projectProgress({ played: done?.played ?? 0, gamesAvailable: strong.matches?.length, tests: tests ?? { answered: 0, good: 0 }, plan: !!done?.plan });
  const key = `${group.you}|${group.key}`;
  const openPlan = () => {
    if (!structureOpen) onToggleStructure();
    requestAnimationFrame(() => {
      const box = document.querySelector<HTMLTextAreaElement>(`[data-struct="${CSS.escape(key)}"] .sn-editor textarea`);
      box?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      box?.focus();
    });
  };
  let action: ReactNode = null;
  if (progress.finished) {
    action = (
      <div className="col pp-next" style={{ gap: 6 }}>
        <b className="good-text">✓ Project done.</b>
        <span className="small muted">
          Keep recalling your plan; the trend shows whether it holds in your games.{nextUp ? ` Next costliest: ${nameOf(nextUp.group).name}, as ${nextUp.group.you === 'white' ? 'White' : 'Black'}.` : ''}
        </span>
        {nextUp && (
          <button
            className="primary"
            onClick={() =>
              void (async () => {
                await finishProject();
                await startProject(nextUp.group.you, nextUp.group.key);
              })()
            }
          >
            Start the next project
          </button>
        )}
      </div>
    );
  } else if (progress.next === 'games') {
    action = (
      <div className="col pp-next" style={{ gap: 4 }}>
        <button className="primary" disabled={!strong.next} onClick={() => strong.next && void playThrough(group.you, group.key, strong.next)}>
          ▶ Play a strong game through
        </button>
        <span className="muted small">
          {strong.next
            ? `${strong.next.game[1]} – ${strong.next.game[2]}, from move ${Math.ceil(strong.next.game[7] / 2)}: the closest game with your pawns you haven't played. You guess ${group.you === 'white' ? 'White' : 'Black'}'s moves.`
            : strong.error
              ? 'The strong games aren’t reachable right now (offline?).'
              : strong.matches && !strong.matches.length
                ? 'No strong games with these pawns in the database: the test and your plan still count.'
                : 'Looking for strong games with these pawns…'}
        </span>
      </div>
    );
  } else if (progress.next === 'tests') {
    action = (
      <div className="col pp-next" style={{ gap: 4 }}>
        <a className="btn primary" href={href('positional/test')}>
          Take a test
        </a>
        <span className="muted small">Six positions with these pawns, picked for you: play your move, say why in a line, then see Stockfish's lines and what the game played.</span>
      </div>
    );
  } else {
    action = (
      <div className="col pp-next" style={{ gap: 4 }}>
        <button className="primary" onClick={openPlan}>
          Write your plan
        </button>
        <span className="muted small">What you aim for with these pawns, your breaks, where your pieces go, what to stop: in your own words. It comes back to recall.</span>
      </div>
    );
  }
  return (
    <ProjectCard
      name={name}
      you={group.you}
      pos={pos}
      rank={rank}
      games={group.games.map(({ game, s }) => ({ game, ply: s.ply, cost: costOf(game, s.ply) }))}
      progress={progress}
      started={started}
      action={action}
      onStart={() => void startProject(group.you, group.key)}
      onOther={onOther}
      structureOpen={structureOpen}
      onToggleStructure={onToggleStructure}
    >
      {card}
    </ProjectCard>
  );
}

/** A structure's card: its head (pawns, name, your games and score, what it costs you), and opened, all there is to do in it. */
function StructureCard({
  g,
  rank,
  done,
  isOpen,
  onToggle,
  inProject,
  planFirst,
  onMakeProject,
}: {
  g: Group;
  rank?: StructureCost;
  done?: { plan: boolean; played: number };
  isOpen: boolean;
  onToggle: () => void;
  /** Shown inside the project's card: no head of its own. */
  inProject?: boolean;
  /** Open Find the plan straight away (the basics' button). */
  planFirst?: boolean;
  onMakeProject: () => void;
}) {
  const k = `${g.you}|${g.key}`;
  const first = g.games[0];
  const you = g.you;
  const { pos, named, fianchettos } = nameOf(g);
  // A named structure (lib/structures) when the position is one: its name and plans.
  const info = named && STRUCTURES[named.id];
  const score = g.games.reduce((t, x) => t + (x.game.userScore ?? 0.5), 0);
  const plans = named ? yourPlans(named, you) : undefined;
  const whose = named ? holderText(named, you) : undefined;
  const body = (
    <div className="struct-body">
      {!inProject && (
        <div className="ss-practice" style={{ marginTop: 6 }}>
          <button className="small" onClick={onMakeProject}>
            Make this my project
          </button>
          <span className="muted small">Work on it next, instead of your current project.</span>
        </div>
      )}
      {/* Something to do first: a strong game with these pawns to play through (guess your moves). */}
      <div className="struct-label">Practice</div>
      <StructureSearch key={planFirst ? 'plan' : 'practice'} structure={g.key} pos={pos} fianchettos={fianchettos} you={you} only="practice" planFirst={planFirst} />
      <div className="ss-practice">
        <a className="btn small" href={href('positional/play', { game: first.game.id, ply: String(first.s.ply) })}>
          ▶ Play your game out
        </a>
        <span className="muted small">
          Your game vs {first.game.userColor === 'white' ? first.game.black : first.game.white} from where these pawns appeared, against Stockfish: keep it level for 20 moves, or
          convert it if you were clearly better.
        </span>
      </div>
      {plans ? (
        <div className="struct-plans">
          <div>
            <div className="struct-label">Your plans</div>
            <ul>
              {plans.yours.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
          <div>
            <div className="struct-label">What your opponent aims for</div>
            <ul>
              {plans.theirs.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <p className="muted small" style={{ margin: '8px 0 0' }}>
          No standard name or plans for this exact structure: what strong players did in it is below.
        </p>
      )}
      <div className="struct-label">Your plan{plans ? ', in your own words' : ''}</div>
      <NoteEditor color={you} structure={g.key} fenKey={keyOf(pos)} />
      <div className="struct-label">Strong games with these pawns</div>
      <a className="small" href={href('library', { structure: k })}>
        Model games with these pawns, in the library
      </a>
      <StructureSearch structure={g.key} pos={pos} fianchettos={fianchettos} you={you} only="games" />
      <div className="struct-label">Videos</div>
      <PositionVideos fenKey={keyOf(pos)} sans={first.game.sans.slice(0, first.s.ply)} structureLabel={info?.name} limit={5} />
      <StructureMistakes items={g.games} />
      <div className="struct-label">Your games with it</div>
      <div className="struct-games">
        {g.games.slice(0, 8).map(({ game, s }) => (
          <div key={game.id} className="struct-game-row">
            <a className="struct-game small" href={href(`games/${encodeURIComponent(game.id)}`, { ply: String(s.ply) })}>
              <span className={`res ${game.userScore === 1 ? 'win' : game.userScore === 0 ? 'loss' : 'draw'}`}>
                {game.userScore === 1 ? 'Won' : game.userScore === 0 ? 'Lost' : 'Drew'}
              </span>{' '}
              vs {game.userColor === 'white' ? game.black : game.white} · {fmtDate(game.playedAt)} · from move {Math.ceil(s.ply / 2)}
            </a>
            <a className="small struct-play" href={href('positional/play', { game: game.id, ply: String(s.ply) })} title="Play it out from here against Stockfish">
              ▶ Play it out
            </a>
          </div>
        ))}
      </div>
    </div>
  );
  if (inProject)
    return (
      <div className="struct-card in-project" data-struct={k}>
        {body}
      </div>
    );
  return (
    <div className={`panel struct-card ${isOpen ? 'open' : ''}`} data-struct={k}>
      <button className="struct-head" onClick={onToggle} aria-expanded={isOpen}>
        <span className="struct-board">
          <MiniBoard pos={pawnsOnly(pos)} orientation={you} size={96} />
        </span>
        <span className="struct-text">
          <b>{info ? info.name : describeStructure(g.key)}</b>
          {info && <span className="muted small">{describeStructure(g.key)}</span>}
          <span className="small">
            As {you === 'white' ? 'White' : 'Black'} · {g.games.length} game{g.games.length === 1 ? '' : 's'} · you scored {Math.round((100 * score) / g.games.length)}%
            {whose ? ` · ${whose}` : ''}
            {g.merged ? ` · with ${g.merged} near variant${g.merged === 1 ? '' : 's'}` : ''}
          </span>
          {rank && rank.reviewed > 0 && (
            <span className="small muted">
              Costs you {fmtPoints(rank.perGame)} points a game it comes up in ({rank.reviewed} reviewed)
            </span>
          )}
          {(done?.plan || !!done?.played) && (
            <span className="small good-text">
              {[done.plan ? '✓ your plan written' : '', done.played ? `${done.played} strong game${done.played === 1 ? '' : 's'} played through` : ''].filter(Boolean).join(' · ')}
            </span>
          )}
        </span>
        <span className="struct-go" aria-hidden>
          {isOpen ? '▾' : '▸'}
        </span>
      </button>
      {isOpen && body}
    </div>
  );
}


/**
 * Your mistakes with these pawns: the moves the computer review marks in your games of the group, after the
 * structure appeared, worst first, each opening the review at that move.
 */
function StructureMistakes({ items }: { items: Group['games'] }) {
  const list = useMemo(() => {
    const out: { game: StoredGame; ply: number; before?: string; after?: string; drop: number }[] = [];
    for (const { game, s } of items) {
      if (!game.review) continue;
      for (const m of gameMistakes(game)) {
        if (m.ply < s.ply || m.ply >= s.ply + IN_STRUCTURE) continue;
        const b = game.review.evals[m.ply];
        const a = game.review.evals[m.ply + 1];
        const cp = (x: typeof b) => (x?.mate !== undefined ? (x.mate > 0 ? 1000 : -1000) : (x?.cp ?? 0));
        const drop = b && a ? Math.abs(cp(b) - cp(a)) : 0;
        out.push({ game, ply: m.ply, before: b ? formatEvalShort(b) : undefined, after: a ? formatEvalShort(a) : undefined, drop });
      }
    }
    return out.sort((x, y) => y.drop - x.drop);
  }, [items]);
  if (!list.length) return null;
  return (
    <>
      <div className="struct-label">Your mistakes with these pawns</div>
      <div className="struct-games">
        {list.slice(0, 6).map(({ game, ply, before, after }) => (
          <a key={`${game.id}|${ply}`} className="struct-game small" href={href(`games/${encodeURIComponent(game.id)}`, { ply: String(ply) })} title="Open the review at this move">
            <span className="mono">
              {moveNumberPrefix(ply, true)}
              {game.sans[ply]}
            </span>{' '}
            {before && after ? (
              <span className="muted">
                {before} to {after}
              </span>
            ) : null}{' '}
            · vs {game.userColor === 'white' ? game.black : game.white} · {fmtDate(game.playedAt)}
          </a>
        ))}
        {list.length > 6 && <span className="muted small">and {list.length - 6} more in these games</span>}
      </div>
    </>
  );
}

/** Positional tests: the button to one, and the missed positions back today. */
function TestsBlock() {
  const due = useLiveQuery(async () => (await db.testCards.toArray()).filter((c) => isDue(c) && c.attempts.length > 0).length, []);
  return (
    <div className="panel row pp-library">
      <div className="col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
        <b>Positional tests</b>
        <span className="muted small">
          Six positions with your project's pawns, timed from your games' time control: a move and a reason each.{due ? ` ${due} missed before ${due === 1 ? 'is' : 'are'} back today.` : ''}
        </span>
      </div>
      <a className="btn small" href={href('positional/test')}>
        Take a test
      </a>
    </div>
  );
}

/** The basics with your project's pawns (the page leads with them below about 2000): Find the plan, and your game played out. */
function Basics({ onFindPlan, onPlayOut }: { onFindPlan: () => void; onPlayOut: () => void }) {
  return (
    <div className="panel col pp-basics" style={{ gap: 6 }}>
      <b>The basics with your project's pawns</b>
      <span className="muted small">Quick ones between the project's steps: the pawn break you'd aim for and where a piece goes, then your own game played out against Stockfish.</span>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button className="small" onClick={onFindPlan}>
          Find the plan
        </button>
        <button className="small" onClick={onPlayOut}>
          Play your game out
        </button>
      </div>
    </div>
  );
}
