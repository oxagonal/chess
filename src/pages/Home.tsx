import { memo, startTransition, useMemo, useState } from 'react';
import { TiltNote, WatchNote } from '../components/TiltNote';
import { TodayCard, WeekPanel } from '../components/TodayCard';
import { ComeBackTo } from '../components/ComeBackTo';
import { GettingStarted, Welcome } from '../components/GettingStarted';
import { PracticeCreditNote } from '../components/PracticeCreditNote';
import { useLiveQuery } from 'dexie-react-hooks';
import { anyRows, db } from '../db/db';
import { useSettings } from '../db/settings';
import { useAllGraphs, useCards, useNow, useRecentGames, useRepertoires, useTrainCounts, startOfToday } from '../hooks';
import { GameRangeSelect } from '../components/GameRangeSelect';
import { analyzeAsPlayed, prepQuiet, summarize } from '../lib/prep';
import { isMature, isNew } from '../lib/srs';
import { href, navigate, scopeHref } from '../router';
import { COLORS, colorName, useChaptersAndSets } from '../db/scopes';
import { readyOf, useMapData, WeightedBar } from './RepertoireMap';
import type { Color } from '../lib/chess';
import type { Chapter, Collection } from '../lib/types';
import { scopeGaps } from './Coverage';
import { gapTarget } from '../db/repertoire';
import { oneIn } from '../lib/coverage';
import { formatLine } from '../lib/chess';
import { cardIdOf } from '../lib/chapters';
import { usePrepGames } from './PrepPayoff';
import { openAt, rowLine, rowTodo, useInboxRows } from './FromYourGames';
import { agoShort, Chip } from '../components/ui';
import type { InboxRow } from '../lib/prepPayoff';

const NO_CHAPTERS: Chapter[] = [];
/** A chapter you know less of than this is listed under Needs work. */
const NEEDS_WORK_BELOW = 0.9;

/**
 * (Kept from drawing again when only the app around it does, as its clock ticks: Home's own parts follow the
 * clock themselves.)
 */
export const HomePage = memo(function HomePage() {
  const reps = useRepertoires();
  const cards = useCards();
  // (Whether you have any games: counting them all read every game.)
  const anyGames = useLiveQuery(() => anyRows(db.games), []);
  const settings = useSettings();
  const reviewsToday = useLiveQuery(async () => (await db.reviewLog.where('reviewedAt').aboveOrEqual(startOfToday()).toArray()).filter((l) => l.source !== 'game').length, []);
  const coverageCount = useLiveQuery(() => db.coverage.count(), []);
  const puzzleCount = useLiveQuery(() => anyRows(db.puzzleLog), []);
  // The rest of Home waits until Today is on screen: what it reads and works out (each color's lines, your
  // games against your prep, the opening names) used to hold Today up.
  const [todayShown, setTodayShown] = useState(false);

  // (Today doesn't wait for the counts of the color cards beside it: it reads its own.)
  if (!reps || !cards || anyGames === undefined || puzzleCount === undefined || coverageCount === undefined) return null;
  const mature = cards.filter(isMature).length;
  const learned = cards.filter((c) => !isNew(c)).length;

  // The guide for someone new: until its steps are done, or it's hidden.
  const guide = {
    chapters: reps.length,
    learned,
    games: anyGames,
    puzzles: puzzleCount,
    coverage: coverageCount,
  };
  const allDone = guide.chapters > 0 && guide.learned > 0 && guide.games > 0 && guide.puzzles > 0 && guide.coverage > 0;
  // First on Home until the first moves are learned (a chapter made, or the sample, shouldn't send it down
  // the page while its next step, Learn, is the one to do); after Today from then on.
  const guideFirst = !guide.chapters || !guide.learned;
  // Today waits for something to work on: a chapter, or your games (until then the welcome's warm-up stands in).
  const today = guide.chapters > 0 || guide.games > 0;

  // The rest of Home, beside Today on a computer (under it on a phone).
  const guideLater = !guideFirst && !allDone && !settings.hideGettingStarted;
  const side = guideLater || reps.length > 0 || !!anyGames || learned > 0;

  return (
    <div className={`home ${side && today ? 'two-col' : ''}`}>
      <div className="col home-main">
        <PracticeCreditNote />
        <TiltNote />
        <WatchNote />
        {/* (Someone new: the welcome, then the guide.) */}
        {!guide.chapters && <Welcome />}
        {guideFirst && !settings.hideGettingStarted && <GettingStarted {...guide} />}
        {!guide.chapters && !today && (
          <p className="muted small welcome-warm">
            Or just warm up: <a href={href('puzzles', { go: 'new', as: 'run', start: '1' })}>a puzzle run →</a>
          </p>
        )}
        {/* (Once Today is up, the rest is drawn in a transition, a piece at a time: Today's boards still come in meanwhile.) */}
        {today && <TodayCard onShown={() => startTransition(() => setTodayShown(true))} />}
        {/* (The time-based 1/3 split, by the week: under Today, with Plan for the detail.) */}
        {today && <WeekPanel />}
      </div>

      {side && (todayShown || !today) && (
        <div className="col home-side">
          {guideLater && <GettingStarted {...guide} />}
          <ComeBackTo />

          {/* Each color at a glance and your recent games against your prep, in one card. (No games yet: the guide's
              Bring in your games, and Today's row, say so.) */}
          {(reps.length > 0 || !!anyGames) && <YourOpenings colors={reps.length > 0} games={!!anyGames} />}
          {learned > 0 && (
            <div className="muted small home-tally" title="Mature: reviewed 3+ weeks apart">
              {learned} moves learned · {mature} mature · {reviewsToday ?? 0} reviews today
            </div>
          )}
        </div>
      )}
    </div>
  );
});

/**
 * Your openings, one card under Today: each color at a glance, then your recent games against your prep. Its
 * figures are smaller than Today's title, so Today stays the page's point.
 */
function YourOpenings({ colors, games }: { colors: boolean; games: boolean }) {
  return (
    <div className="panel col your-openings">
      <h2 className="yo-title">Your openings</h2>
      {colors && <RepertoireAtAGlance />}
      {games && <RecentVsPrep />}
    </div>
  );
}

/**
 * Your games in the Games tab's period against your prep: how often you forgot it, they left it, how long you stayed
 * in it. With all three at 0, one line instead.
 */
function RecentVsPrep() {
  const games = useRecentGames();
  const graphs = useAllGraphs();
  const recent = useMemo(() => {
    if (!games || !graphs) return undefined;
    const results = new Map(games.map((g) => [g.id, analyzeAsPlayed(g, graphs)]));
    return summarize(games, results);
  }, [games, graphs]);
  const quiet = recent && prepQuiet(recent);
  return (
    <section className="yo-part col">
      <div className="yo-head">
        <b className="yo-name">Recent games vs your prep</b>
        <span className="spacer" />
        <GameRangeSelect count={recent?.games || undefined} />
      </div>
      {!recent || recent.games === 0 ? (
        <span className="muted small">No games in this period.</span>
      ) : quiet ? (
        <span className="muted small">{quiet}</span>
      ) : (
        <div className="yo-stats">
          <div className="yo-stat">
            <b>{recent.byKind['you-deviated']}</b>
            <span>Forgot prep</span>
          </div>
          <div className="yo-stat">
            <b>{recent.byKind['opponent-deviated']}</b>
            <span>They left your prep</span>
          </div>
          <div className="yo-stat">
            <b>{(recent.avgBookPlies / 2).toFixed(1)}</b>
            <span>Avg moves in book</span>
          </div>
        </div>
      )}
      {recent && recent.forgotten.length > 0 && (
        <span className="small">
          Most-forgotten: <b>{recent.forgotten[0].expected.join(', ')}</b> ({recent.forgotten[0].count}×). <a href={href('games')}>See all</a>
        </span>
      )}
    </section>
  );
}

/** Each color at a glance: how much you know well, what's due, and the chapters that need work. */
function RepertoireAtAGlance() {
  // What Review and Learn would take (not a due card of a move you've taken out of training).
  const now = useNow();
  const toTrain = useTrainCounts(now);
  const { chapters, collections } = useChaptersAndSets();
  // What your recent games say to do (the overview's From your games): its first place, per color.
  const prepGames = usePrepGames(chapters ?? NO_CHAPTERS);
  const rows = useInboxRows(chapters ? prepGames : undefined);
  if (!chapters || !collections || !toTrain) return null;
  const colors = COLORS.filter((c) => chapters.some((ch) => ch.color === c));
  return (
    <>
      {colors.map((c) => (
        <ColorGlance key={c} color={c} chapters={chapters} collections={collections} due={toTrain[c].due} fromGames={rows?.find((x) => x.color === c)} />
      ))}
    </>
  );
}

function ColorGlance({
  color,
  chapters,
  collections,
  due,
  fromGames,
}: {
  color: Color;
  chapters: Chapter[];
  collections: Collection[];
  /** Its moves due to review (Today starts them). */
  due: number;
  /** The first place From your games lists for this color, if any: shown instead of the biggest gap. */
  fromGames?: InboxRow;
}) {
  const { maps, graphs, allLines, overall, cov, uncovered, gapRun } = useMapData(color, chapters, collections);
  // Your moves to know in the color's chapters (a move shared by two chapters counts once).
  const moveCount = useMemo(() => {
    const ids = new Set<string>();
    for (const ch of chapters) if (ch.color === color) for (const m of graphs?.get(ch.id)?.byId.values() ?? []) if (m.mine) ids.add(cardIdOf(m));
    return ids.size;
  }, [graphs, chapters, color]);
  if (!maps) return <section className="yo-part yo-wait" />;
  // The Map's to-dos in brief: the likeliest gap (what's due is the Review button).
  const gap = scopeGaps(gapRun)[0];
  const count = chapters.filter((ch) => ch.color === color).length;
  // The chapters that need work: not one you know 90% of already (nor a 100% one labeled "needs work").
  const weakest = maps
    .filter((m) => m.lines.length && m.ready < NEEDS_WORK_BELOW)
    .sort((a, b) => a.ready - b.ready)
    .slice(0, 3);
  return (
    <section className="yo-part col glance">
      <div className="yo-head">
        <b className="yo-name">{colorName(color)}</b>
        <span className="muted small">
          {count} chapter{count === 1 ? '' : 's'} · {allLines.length} line{allLines.length === 1 ? '' : 's'} · {moveCount} move{moveCount === 1 ? '' : 's'}
        </span>
        <span className="spacer" />
        {/* (What's due is Today's to start: here it's a count, and the overview has the color's Review.) */}
        {due > 0 && <span className="muted small">{due} due</span>}
        <a className="small" href={scopeHref(color)}>
          Overview ›
        </a>
      </div>
      {allLines.length > 0 && (
        <>
          <div className="glance-ready">
            <b>{Math.round(readyOf(overall) * 100)}%</b>
            <span className="muted small">{cov ? 'of your games go down lines you know well' : 'of your lines you know well'}</span>
          </div>
          <WeightedBar s={overall} uncovered={uncovered} />
          {weakest.length > 0 && (
            <div className="glance-weak">
              <span className="muted small">Needs work</span>
              {weakest.map((m) => (
                <Chip key={m.chapter.id} href={href(`repertoire/${m.chapter.id}`)} title={m.chapter.name}>
                  {m.chapter.name} · {Math.round(m.ready * 100)}%
                </Chip>
              ))}
            </div>
          )}
          {fromGames ? (
            <FromGamesChip x={fromGames} chapter={chapters.find((c) => c.id === fromGames.chapterId)?.name} color={color} />
          ) : (
            gap && (
              <div className="glance-weak">
                <span className="muted small">Biggest gap</span>
                <Chip
                  title={`${gap.san ? 'No answer' : 'Your move, nothing prepared'} — met ${oneIn(gap.prob)} games. Open it in the builder.`}
                  onClick={async () => {
                    const t = await gapTarget(color, gap.path);
                    navigate(`repertoire/${t.id}`, { line: t.line.join(' ') });
                  }}
                >
                  {formatLine(gap.path)} · {oneIn(gap.prob)}
                </Chip>
                <a className="small" href={scopeHref(color)}>
                  all gaps →
                </a>
              </div>
            )
          )}
        </>
      )}
    </section>
  );
}

/**
 * The first place From your games lists for a color (newest first): the chapter and what to do there, in
 * the place of the biggest gap — what your own games say comes before what the database says. Tapping it
 * opens the builder at that position.
 */
function FromGamesChip({ x, chapter, color }: { x: InboxRow; chapter?: string; color: Color }) {
  const n = x.games.length;
  const what =
    x.kind === 'opponent-deviated'
      ? 'They left your lines here and you have no answer yet'
      : x.kind === 'you-deviated'
        ? 'You played something other than your move here'
        : 'Your line ended here';
  const when = n === 1 ? `1 game, ${agoShort(x.lastPlayedAt)}` : `${n} games, the last ${agoShort(x.lastPlayedAt)}`;
  return (
    <div className="glance-weak">
      <span className="muted small">From your games</span>
      <Chip title={`${what} (${when}). Open it in the builder.`} onClick={() => void openAt(color, rowLine(x), x.kind === 'you-deviated' ? 'moves' : 'explorer')}>
        {chapter ?? formatLine(x.path)} · {rowTodo(x)}
      </Chip>
      <a className="small" href={scopeHref(color)}>
        all →
      </a>
    </div>
  );
}
