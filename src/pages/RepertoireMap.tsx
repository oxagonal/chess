import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useSettings } from '../db/settings';
import { scopeOf, type Scope } from '../db/scopes';
import { PHONE_QUERY, startOfToday, useCards, useChapterGraphs, useCoverage, useMediaQuery } from '../hooks';
import { chapterGames, chapterLines, heldBack, STRENGTH_HINT, STRENGTH_LABEL, STRENGTHS, strengthHistory, strengthOf, type ChapterGames, type MapLine, type Strength } from '../lib/map';
import { catchAllOf, chapterPosition } from '../lib/chapters';
import { compactLine, formatLine, START_KEY, turnOfKey, type Color } from '../lib/chess';
import type { Chapter, Collection, CoverageResult } from '../lib/types';
import { isCoverageFresh } from '../services/coverage';
import { LineCard } from '../components/LineCard';
import { HowCounted } from '../components/HowCounted';
import { ChapterTree, useOpeningIndex } from '../components/ChapterTree';
import type { RepGraph } from '../lib/graph';
import { Rating } from '../lib/srs';
import { href, navigate, scopeHref } from '../router';

/** Known well: the next review is a week or more away. */
export const WELL: Strength[] = ['growing', 'solid'];
/** Strongest first, for bars and the legend. */
export const ORDER: Strength[] = ['solid', 'growing', 'learning', 'lapsed', 'new'];

interface ChapterMap {
  chapter: Chapter;
  lines: MapLine[];
  /** How often each line comes up (its end position's reach), or 1 each without coverage. */
  lineProbs: number[];
  /**
   * What the strip draws, all as shares of your games: each line's part of the chapter's games that
   * stay in its lines (shared out by how often each comes up), or 1 each without coverage …
   */
  weights: number[];
  /**
   * … and the chapter's games that leave its lines while still common (as a share of its games, and
   * as a weight beside the lines'; 0 without a run) …
   */
  uncovered: number;
  uncoveredWeight: number;
  /** … and those that leave by an opponent move rarer than the target (rare sidelines), likewise. */
  rare: number;
  rareWeight: number;
  /** Share of the chapter's games (by weight) that go down lines you know well. */
  ready: number;
  /** How often the chapter's games come up (a share of your games); undefined without a coverage run. */
  games?: number;
}

/** Shares by strength and not covered, of some chapters together. */
function chapterShares(ms: readonly ChapterMap[]): { s: Record<Strength, number>; uncovered: number; rare: number } {
  const lines = ms.flatMap((m) => m.lines);
  const weights = ms.flatMap((m) => m.weights);
  const off = ms.reduce((a, m) => a + m.uncoveredWeight, 0);
  const rareOff = ms.reduce((a, m) => a + m.rareWeight, 0);
  const inLines = weights.reduce((a, w) => a + w, 0);
  const total = inLines + off + rareOff;
  if (total <= 0) return { s: shares(lines, weights), uncovered: 0, rare: 0 };
  return { s: scaled(shares(lines, weights), inLines / total), uncovered: off / total, rare: rareOff / total };
}

/** Shares by strength, weighted. */
function shares(lines: readonly MapLine[], weights: readonly number[]): Record<Strength, number> {
  const out = Object.fromEntries(STRENGTHS.map((s) => [s, 0])) as Record<Strength, number>;
  const total = weights.reduce((a, w) => a + w, 0) || 1;
  lines.forEach((l, i) => (out[l.strength] += weights[i] / total));
  return out;
}
const readyOf = (s: Record<Strength, number>) => WELL.reduce((a, k) => a + s[k], 0);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const DAY = 86_400_000;

/**
 * The coverage run a scope is measured with: a repertoire's own (it's a set of chapters on its own),
 * else its color's — a chapter is measured within all of its color's chapters, so another chapter's
 * answer to a move counts, and one run serves every chapter.
 */
export const runScopeOf = (scope: Pick<Scope, 'id' | 'kind' | 'color'>): string => (scope.kind === 'repertoire' ? scope.id : scope.color);

/**
 * A scope's chapters, each with its lines and their weights (how often they come up, from the color's
 * coverage run when it's up to date; otherwise every line counts the same) and readiness, and the
 * whole scope's shares — for the Repertoire tab's overview and Home. `scopeId`: a color, `set:<id>` or a chapter.
 */
export function useMapData(scopeId: string, chapters: Chapter[], collections: Collection[]) {
  const graphs = useChapterGraphs();
  const cards = useCards();
  const settings = useSettings();
  const scope = settings.loaded ? scopeOf(scopeId, chapters, collections, settings) : undefined;
  const color: Color = scope?.color ?? (scopeId === 'black' ? 'black' : 'white');
  const run = useCoverage(color);
  const ownRun = useCoverage(scope?.kind === 'repertoire' ? scope.id : undefined);
  const shown = chapters.filter((c) => scope?.chapterIds.includes(c.id));
  const colorScope = settings.loaded ? scopeOf(color, chapters, collections, settings) : undefined;
  const cov: CoverageResult | undefined = colorScope && run && isCoverageFresh(run, colorScope, settings) ? run : undefined;
  // The games your lines don't cover — from the run the scope is measured with (see runScopeOf):
  // one minus its coverage of the start position, as the run counts it.
  const gapRun = scope?.kind === 'repertoire' ? (ownRun && isCoverageFresh(ownRun, scope, settings) ? ownRun : undefined) : cov;
  // And the rare sidelines: games leaving your lines by moves rarer than the target (runs since they're
  // measured; older ones just don't split them out).
  const rootCoverage = gapRun?.coverage?.[START_KEY];
  const uncovered: Uncovered | undefined =
    gapRun && rootCoverage !== undefined
      ? {
          share: clamp01(1 - rootCoverage),
          rare: gapRun.sidelines ? clamp01(gapRun.sidelines[START_KEY] ?? 0) : undefined,
          oneInN: Math.round(1 / gapRun.threshold),
          scopeId: gapRun.repId,
        }
      : undefined;
  const today = startOfToday();
  const names = useOpeningIndex();
  const maps = useMemo<ChapterMap[] | undefined>(() => {
    if (!graphs || !cards) return undefined;
    const byId = new Map(cards.map((c) => [c.id, c]));
    const now = Date.now();
    // Where each of the color's chapters starts (its opening's position), to share out the games there:
    // the replies at a position that no chapter answers go to the chapter that starts there — its
    // catch-all ("…: Other lines") when several do.
    const colorChapters = chapters.filter((c) => c.color === color && !!graphs.get(c.id)?.size);
    const anchors = new Map<string, string>();
    if (gapRun?.coverage) for (const c of colorChapters) anchors.set(c.id, chapterPosition(graphs.get(c.id)!, names, c.name).key);
    const ownerAt = new Map<string, string>();
    for (const c of colorChapters) {
      const a = anchors.get(c.id);
      if (a === undefined) continue;
      const had = ownerAt.get(a);
      const isCatchAll = (id: string) => catchAllOf(chapters.find((x) => x.id === id)?.name ?? '') !== undefined;
      if (!had || (!isCatchAll(had) && isCatchAll(c.id))) ownerAt.set(a, c.id);
    }
    return shown.map((chapter) => {
      const g = graphs.get(chapter.id);
      const lines = g ? chapterLines(g, byId, now, today) : [];
      // A line too rare for the run to price still shows, thinly.
      const lineProbs = lines.map((l) => (cov ? Math.max(cov.probs[l.path[l.path.length - 1].toKey] ?? 0, 1e-5) : 1));
      const anchor = anchors.get(chapter.id);
      // How often the chapter's games come up, and how they split — so a strip is as long as the
      // chapter is common, whatever share of it you've prepared.
      let split: ChapterGames | undefined;
      if (g && lines.length && gapRun && anchor !== undefined) {
        const theirs = turnOfKey(anchor) !== chapter.color;
        const entries = theirs ? g.childrenOf(anchor).map((m) => m.toKey) : [anchor];
        const answered = theirs && ownerAt.get(anchor) === chapter.id ? colorChapters.flatMap((c) => graphs.get(c.id)!.childrenOf(anchor).map((m) => m.toKey)) : undefined;
        split = chapterGames(gapRun, entries, answered && { anchor, answered });
      }
      if (!split) return { chapter, lines, lineProbs, weights: lineProbs, uncovered: 0, uncoveredWeight: 0, rare: 0, rareWeight: 0, ready: lines.length ? readyOf(shares(lines, lineProbs)) : 0 };
      const total = lineProbs.reduce((a, w) => a + w, 0) || 1;
      const weights = lineProbs.map((w) => (w / total) * Math.max(split.inLines, 1e-9));
      return {
        chapter,
        lines,
        lineProbs,
        weights,
        uncovered: split.uncovered / split.games,
        uncoveredWeight: split.uncovered,
        rare: split.rare / split.games,
        rareWeight: split.rare,
        ready: readyOf(shares(lines, weights)) * (split.inLines / split.games),
        games: split.games,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphs, cards, shown.map((c) => c.id).join(), chapters, color, today, cov, gapRun, names]);
  const allLines = useMemo(() => maps?.flatMap((m) => m.lines) ?? [], [maps]);
  const allWeights = useMemo(() => maps?.flatMap((m) => m.lineProbs) ?? [], [maps]);
  // With a run, shares of all your games (the lines' shares scaled to the games they cover).
  const inLines = shares(allLines, allWeights);
  let overall = uncovered ? scaled(inLines, Math.max(0, 1 - uncovered.share - (uncovered.rare ?? 0))) : inLines;
  let shownUncovered = uncovered;
  // One chapter: from where its opening starts (the start position's gaps aren't its business).
  if (scope?.kind === 'chapter' && maps?.length) {
    const c = chapterShares(maps);
    overall = c.s;
    shownUncovered = uncovered && { ...uncovered, share: c.uncovered, rare: uncovered.rare === undefined ? undefined : c.rare };
  }
  return { scope, graphs, maps, allLines, allWeights, cov, gapRun, today, names, overall, uncovered: shownUncovered };
}

/** The share of your games that leave your lines while still common (a coverage run's gaps). */
export interface Uncovered {
  share: number;
  /** Rare sidelines: games leaving your lines by an opponent move rarer than the target (undefined: an older run). */
  rare?: number;
  /** The run's target: positions rarer than 1 in this many games don't count. */
  oneInN: number;
  /** The scope the run is for (whose Map lists the gaps). */
  scopeId: string;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

function scaled(s: Record<Strength, number>, by: number): Record<Strength, number> {
  return Object.fromEntries(STRENGTHS.map((k) => [k, s[k] * by])) as Record<Strength, number>;
}

const uncoveredHint = (u: Pick<Uncovered, 'oneInN'>) =>
  `games that leave your lines while still common — at an opponent move you have no answer to, or a position with no move of yours, met at least 1 in ${u.oneInN} games`;
const rareHint = (u: Pick<Uncovered, 'oneInN'>) =>
  `games where the opponent leaves your lines with a move rarer than 1 in ${u.oneInN} before they reach your target depth. That's normal, not a hole to fill: every game leaves book, and most rare moves are worse ones you work out at the board (Out of book, on the Openings page, practices that)`;

/** Share known well (growing or solid), weighted. */
export { readyOf, shares, WeightedBar };

export type MapData = ReturnType<typeof useMapData>;

/** The review log of one color or several (All chapters: both; card ids never clash, see cardIdOf). */
export function useColorLogs(colors: Color | readonly Color[]) {
  const list = typeof colors === 'string' ? [colors] : [...colors];
  const key = list.join();
  return useLiveQuery(() => db.reviewLog.where('color').anyOf(list).toArray(), [key]);
}

/** Lines known well now, against a week ago (`colors`: the lines' colors, whose reviews to read). */
export function useWeekGain(allLines: readonly MapLine[], today: number, colors: Color | readonly Color[]): number | undefined {
  const settings = useSettings();
  const logs = useColorLogs(colors);
  return useMemo(() => {
    if (!logs || !allLines.length) return undefined;
    const h = strengthHistory(allLines, logs, { requestRetention: settings.requestRetention, maximumIntervalDays: settings.maxIntervalDays }, 8, Date.now(), today);
    const well = (d: (typeof h)[number]) => WELL.reduce((a, s) => a + d.counts[s], 0);
    return well(h[h.length - 1]) - well(h[0]);
  }, [allLines, logs, settings.requestRetention, settings.maxIntervalDays, today]);
}

/** How the readiness bar is counted (behind "How is this counted?", and in the overview's Details). */
function ReadinessHow({ data, onGaps }: { data: MapData; onGaps?: () => void }) {
  const { cov, uncovered } = data;
  return (
    <>
      {cov ? 'The bar is weighted by how often each line comes up in your games.' : 'Every line counts the same: run Coverage to weight them by how often they come up.'}{' '}
      Each line is as strong as its weakest move.
      {uncovered && uncovered.share > 0 && (
        <>
          {' '}
          <b>Gaps</b>: games that leave your lines while still common (1 in {uncovered.oneInN} or more)
          {onGaps && (
            <>
              {', '}
              <button className="linklike" onClick={onGaps}>
                the gaps
              </button>
            </>
          )}
          .
        </>
      )}
      {uncovered && (
        <>
          {' '}
          {uncovered.rare !== undefined ? (
            <>
              <b>Rare sidelines</b>: opponent moves rarer than that, before your lines reach your goal's depth. That's normal: work them out
              at the board rather than learning them (Out of book, on the Openings page, practices that).
            </>
          ) : (
            <>Run Coverage again to also see the rare sidelines (opponent moves rarer than your goal).</>
          )}
        </>
      )}
    </>
  );
}

/**
 * The Coverage view's headline: how much of your games stay in your lines to your goal, as one bar
 * weighted by how often things come up — your lines by strength, then the games that leave them while
 * still common (the gaps) and those that leave by rare sidelines. `onGaps` jumps to the list of gaps;
 * `children` go at the bottom (the coverage run's bar).
 */
export function CoverageHeadline({ data, subject, onGaps, children }: { data: MapData; subject: string; onGaps?: () => void; children?: ReactNode }) {
  const { allLines, cov, overall, uncovered } = data;
  const covered = uncovered ? clamp01(1 - uncovered.share - (uncovered.rare ?? 0)) : undefined;
  // Only what's in the bar: a band at 0% has nothing to point to.
  const shown = ORDER.filter((s) => overall[s] >= 0.005);
  return (
    <div className="panel readiness view-panel coverage">
      <div className="view-eyebrow">Where your {subject} games go</div>
      {covered !== undefined ? (
        <div className="readiness-head">
          <span className="readiness-num">{pct(covered)}</span>
          <span className="readiness-text">
            stay in your lines to your goal
            {allLines.length > 0 && (
              <>
                {' '}
                · <b>{pct(readyOf(overall))}</b> in lines you know well
              </>
            )}
          </span>
        </div>
      ) : (
        <div className="readiness-text">
          {cov ? 'Run Coverage to see' : 'Run Coverage (below) to see'} how much of your games your lines cover: it looks up how often each
          position comes up at your level.
        </div>
      )}
      <WeightedBar s={overall} uncovered={uncovered} />
      <div className="readiness-legend">
        {shown.map((s) => (
          <span key={s} title={STRENGTH_HINT[s]}>
            <span className={`str-swatch str-${s}`} /> {STRENGTH_LABEL[s]} <b>{pct(overall[s])}</b>
          </span>
        ))}
        {uncovered && uncovered.share >= 0.005 && (
          <span title={uncoveredHint(uncovered)}>
            <span className="str-swatch str-uncovered" />{' '}
            {onGaps ? (
              <button className="linklike" onClick={onGaps} title="To the gaps">
                Gaps
              </button>
            ) : (
              'Gaps'
            )}{' '}
            <b>{pct(uncovered.share)}</b>
          </span>
        )}
        {uncovered?.rare !== undefined && uncovered.rare >= 0.005 && (
          <span title={rareHint(uncovered)}>
            <span className="str-swatch str-rare" /> Rare sidelines <b>{pct(uncovered.rare)}</b>
          </span>
        )}
      </div>
      {children}
      <div className="how-row">
        <HowCounted>
          <ReadinessHow data={data} onGaps={onGaps} />
        </HowCounted>
      </div>
    </div>
  );
}

/** Lines known well, of how many. */
const wellOf = (lines: readonly MapLine[]) => lines.filter((l) => WELL.includes(l.strength)).length;

/**
 * The scope's chapters, each as a strip of its lines — one block per line, colored by how well you know
 * its weakest move (tap one for the line), strongest first — with how many are known well; by opening,
 * or the ones that need work first. One chapter: just its strip, as "Lines".
 */
export function ChapterSection({ data, actions, groupExtra, status, plain = false, title }: { data: MapData; plain?: boolean; title?: string } & StripExtras) {
  const [order, setOrder] = useState<'opening' | 'weakest' | 'strongest'>('opening');
  const phone = useMediaQuery(PHONE_QUERY);
  const { maps, graphs, scope } = data;
  if (!maps || !scope) return null;
  const one = scope.kind === 'chapter';
  const share = (m: ChapterMap) => (m.lines.length ? wellOf(m.lines) / m.lines.length : 0);
  const lapsed = (m: ChapterMap) => m.lines.filter((l) => l.strength === 'lapsed').length;
  const sorted = [...maps].sort(
    (a, b) =>
      (a.lines.length ? 0 : 1) - (b.lines.length ? 0 : 1) ||
      (order === 'weakest' ? share(a) - share(b) || lapsed(b) - lapsed(a) : order === 'strongest' ? share(b) - share(a) : 0),
  );
  const ORDERS = [
    ['opening', 'By opening'],
    ['weakest', 'Needs work first'],
    ['strongest', 'Strongest first'],
  ] as const;
  return (
    <>
      <div className="row chapters-head">
        <h2 style={{ margin: 0 }}>{title ?? (one ? 'Lines' : 'Chapters')}</h2>
        <span className="spacer" />
        {!one && !plain && phone && (
          // (A phone: one control, on the heading's line.)
          <select className="small chapters-order" value={order} onChange={(e) => setOrder(e.target.value as typeof order)} aria-label="Order">
            {ORDERS.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        )}
        {!one && !plain && !phone && (
          <div className="seg" role="group" aria-label="Order">
            {ORDERS.map(([k, label]) => (
              <button key={k} className={`small ${order === k ? 'active' : ''}`} onClick={() => setOrder(k)}>
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
      <ChapterStrips
        maps={sorted}
        color={scope.color}
        graphs={order === 'opening' && !one ? graphs : undefined}
        allGraphs={graphs}
        actions={actions}
        groupExtra={groupExtra}
        status={status}
        one={one}
        plain={plain}
      />
      {!plain && (
      <div className="how-row strip-key">
        <span className="small muted strip-legend">
          {ORDER.map((k) => (
            <span key={k} title={STRENGTH_HINT[k]}>
              <span className={`str-swatch str-${k}`} /> {STRENGTH_LABEL[k]}
            </span>
          ))}
          <span title="Due for review: faded, with an outline">
            <span className="str-swatch str-growing due" /> Due
          </span>
        </span>
        <HowCounted label="What do the blocks show?">
          Each block is one of {one ? 'the chapter’s' : 'a chapter’s'} lines, colored by how well you know its weakest move, strongest first;
          a faded one with an outline is due for review. Tap one to see the line and practice it. The number is how many of the lines you know well (Solid or
          Growing). {one ? '' : 'Tap a chapter’s name for its own overview.'}
        </HowCounted>
      </div>
      )}
    </>
  );
}

/**
 * The Memory view's headline: your lines by strength, each line counting once (how many you know,
 * whatever how often they come up), with the change over the last week. `children`: the history.
 * `colors`: the lines' colors (both, for All chapters); `subject`: what they are ("White", "“Italian”").
 */
export function MemoryHeadline({
  lines,
  today,
  colors,
  subject,
  children,
}: {
  lines: readonly MapLine[];
  today: number;
  colors: Color | readonly Color[];
  subject?: string;
  children?: ReactNode;
}) {
  const week = useWeekGain(lines, today, colors);
  const counts = Object.fromEntries(STRENGTHS.map((k) => [k, 0])) as Record<Strength, number>;
  for (const l of lines) counts[l.strength]++;
  const s = shares(lines, lines.map(() => 1));
  const well = WELL.reduce((a, k) => a + counts[k], 0);
  return (
    <div className="panel readiness view-panel memory">
      <div className="view-eyebrow">How well you know your {subject ? `${subject} lines` : 'lines'}</div>
      <div className="readiness-head">
        <span className="readiness-num">
          {well}
          <span className="readiness-of"> / {lines.length}</span>
        </span>
        <span className="readiness-text">
          lines known well
          {week !== undefined && week !== 0 && <Delta n={week} what="this week" title="Lines known well now, against a week ago" />}
        </span>
      </div>
      <WeightedBar s={s} />
      <div className="readiness-legend">
        {ORDER.filter((k) => counts[k] > 0).map((k) => (
          <span key={k} title={STRENGTH_HINT[k]}>
            <span className={`str-swatch str-${k}`} /> {STRENGTH_LABEL[k]} <b>{counts[k]}</b>
          </span>
        ))}
      </div>
      <HoldingBack lines={lines} today={today} />
      {children}
      <div className="how-row">
        <HowCounted label="What do the colors mean?">
          A line is as strong as its weakest move, and only your answers change that: a day off doesn't. <b>Solid</b>: its next review is a month or more away. <b>Growing</b>: 1–4 weeks.{' '}
          <b>Learning</b>: under a week. <b>Missed</b>: a move on it was wrong the last time it came up. <b>Not learned</b>: a move on it
          hasn't been learned yet. Known well means Solid or Growing.
        </HowCounted>
      </div>
    </div>
  );
}

/** A change, with an arrow and a word as well as its color: "▲ 3 this week". */
/**
 * The moves behind most of the lines not known well right now: one miss near the start takes every line
 * through it down at once, which reads as forgetting hundreds of lines when it's one move to get right again.
 */
function HoldingBack({ lines, today }: { lines: readonly MapLine[]; today: number }) {
  const settings = useSettings();
  const held = useMemo(
    () => heldBack(lines, { requestRetention: settings.requestRetention, maximumIntervalDays: settings.maxIntervalDays }),
    [lines, settings.requestRetention, settings.maxIntervalDays],
  );
  const ids = held.map((h) => h.card.id).join();
  // When each was last missed.
  const missed = useLiveQuery(async () => {
    const out = new Map<string, number>();
    for (const { card } of held)
      for (const l of await db.reviewLog.where('cardId').equals(card.id).toArray())
        if (l.rating === Rating.Again) out.set(card.id, Math.max(out.get(card.id) ?? 0, l.reviewedAt));
    return out;
  }, [ids]);
  if (!held.length || !missed) return null;
  const day = (t: number) => {
    const d = Math.floor((t - today) / DAY);
    return d === 0 ? 'today' : d === -1 ? 'yesterday' : d === 1 ? 'tomorrow' : new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  };
  return (
    <div className="holding-back">
      <div className="chart-title">Holding the most lines back</div>
      <ul className="todo-list">
        {held.map(({ card, path, lines: n, answers }) => {
          const sans = path.map((m) => m.san);
          const at = missed.get(card.id);
          return (
            <li key={card.id}>
              <span className="todo-what">
                <a className="small todo-line" href={href(`repertoire/${card.color}`, { line: sans.join(' ') })} title={`${formatLine(sans)} (open it in the builder)`}>
                  {compactLine(sans)}
                </a>
                <span className="muted small">
                  <span className={`str-swatch str-${strengthOf(card)}`} /> on {n} lines{at ? `, missed ${day(at)}` : ''} · Growing again after{' '}
                  {answers === 1 ? 'one right answer' : `${answers} right answers`}, {answers === 1 ? 'due' : 'the next due'}{' '}
                  {card.due < today + DAY ? 'today' : day(card.due)}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function Delta({ n, what, title }: { n: number; what: string; title?: string }) {
  return (
    <b className={`delta ${n > 0 ? 'up' : 'down'}`} title={title}>
      {' '}
      {n > 0 ? '▲' : '▼'} {Math.abs(n)} {what}
    </b>
  );
}

function WeightedBar({ s, uncovered, slim = false }: { s: Record<Strength, number>; uncovered?: Pick<Uncovered, 'share' | 'rare' | 'oneInN'>; slim?: boolean }) {
  return (
    <div className={`str-bar ${slim ? 'slim' : ''}`} aria-hidden="true">
      {ORDER.filter((k) => s[k] > 0).map((k) => (
        <span key={k} className={`str-seg str-${k}`} style={{ flexGrow: s[k] }} title={`${STRENGTH_LABEL[k]}: ${pct(s[k])}`} />
      ))}
      {uncovered && uncovered.share > 0 && (
        <span className="str-seg str-uncovered" style={{ flexGrow: uncovered.share }} title={`Not covered: ${pct(uncovered.share)} — ${uncoveredHint(uncovered)}`} />
      )}
      {!!uncovered?.rare && (
        <span className="str-seg str-rare" style={{ flexGrow: uncovered.rare }} title={`Rare sidelines: ${pct(uncovered.rare)} — ${rareHint(uncovered)}`} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ strips */

type Open = { chapter: Chapter; line: MapLine; index: number; rect: DOMRect; pinned: boolean };

/** What a page adds to the strips: each chapter's buttons (else a practice button), a group's badges. */
interface StripExtras {
  actions?: (chapter: Chapter) => ReactNode;
  groupExtra?: (chapterIds: string[]) => ReactNode;
  /** A word or two on the chapter, beside its name (what your games left open in it). */
  status?: (chapter: Chapter) => ReactNode;
}

/** Each chapter as a strip of its lines; given `graphs`, grouped by first move and opening. */
function ChapterStrips({
  maps,
  color,
  graphs,
  allGraphs,
  actions,
  groupExtra,
  status,
  one = false,
  plain = false,
}: {
  maps: ChapterMap[];
  color: Color;
  graphs?: ReadonlyMap<string, RepGraph>;
  allGraphs?: ReadonlyMap<string, RepGraph>;
  /** The scope is this one chapter: its name isn't a link to itself. */
  one?: boolean;
  /** Just the names, with their status and buttons: no strips of lines. */
  plain?: boolean;
} & StripExtras) {
  const names = useOpeningIndex();
  const [open, setOpen] = useState<Open | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const keep = () => clearTimeout(closeTimer.current);
  const leave = useCallback(() => {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setOpen((o) => (o?.pinned ? o : null)), 160);
  }, []);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);

  // Each chapter's opening, worked out once (not again whenever a line's popover opens or closes).
  const openings = useMemo(() => {
    const out = new Map<string, string>();
    for (const m of maps) {
      const g = allGraphs?.get(m.chapter.id);
      if (g) out.set(m.chapter.id, compactLine(chapterPosition(g, names, m.chapter.name).moves.map((x) => x.san)));
    }
    return out;
    // (`maps` is re-sorted on every render: keyed by its chapters instead.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maps.map((m) => `${m.chapter.id}|${m.chapter.name}`).join(), allGraphs, names]);
  const rank = (s: Strength) => ORDER.indexOf(s);
  const strip = ({ chapter, lines }: ChapterMap, label: string) => {
    const dueCount = lines.filter((l) => l.due).length;
    const fresh = lines.some((l) => l.strength === 'new');
    const opening = openings.get(chapter.id) ?? '';
    const well = wellOf(lines);
    // Strongest first, so the strip reads like a bar (each block still its own line).
    const blocks = lines.map((line, i) => ({ line, i })).sort((a, b) => rank(a.line.strength) - rank(b.line.strength) || a.i - b.i);
    const practice = () =>
      navigate('train', { rep: chapter.id, mode: dueCount ? 'review' : fresh ? 'learn' : 'drill', t: String(Date.now()) });
    return (
      <div key={chapter.id} className="map-row">
        <div className="map-row-head">
          {one ? (
            <span className="map-row-name" title={chapter.name}>
              {label}
            </span>
          ) : (
            <a className="map-row-name" href={scopeHref(chapter.id)} title={`${chapter.name}: its own overview`}>
              {label}
            </a>
          )}
          {status && !plain && <span className="map-row-status">{status(chapter)}</span>}
          <span className="spacer" />
          {actions
            ? actions(chapter)
            : lines.length > 0 && (
                <button className="small ghost" onClick={practice}>
                  {dueCount ? `Review ${dueCount}` : fresh ? 'Learn' : 'Drill'} ▸
                </button>
              )}
        </div>
        {plain && status ? (
          // The plain list: the opening, then what your games left open in it, on one line under the name.
          <div className="map-row-line map-row-sub">
            {opening && <span>{opening}</span>}
            <span className="map-row-status">{status(chapter)}</span>
          </div>
        ) : (
          opening && <div className="map-row-line">{opening}</div>
        )}
        {plain ? null : lines.length === 0 ? (
          <div className="muted small">No lines yet — add moves in the builder.</div>
        ) : (
          <div className="map-row-strength">
            <div className="strip" role="list" style={{ ['--segs' as string]: lines.length }}>
              {blocks.map(({ line, i }) => (
                <button
                  key={line.id}
                  role="listitem"
                  className={`strip-seg str-${line.strength} ${line.due ? 'due' : ''} ${open?.line.id === line.id ? 'open' : ''}`}
                  aria-label={`Line ${i + 1}: ${formatLine(line.path.map((m) => m.san))} — ${STRENGTH_LABEL[line.strength]}${line.due ? ', due' : ''}`}
                  onMouseEnter={(e) => {
                    keep();
                    const rect = e.currentTarget.getBoundingClientRect();
                    setOpen((o) => (o?.pinned ? o : { chapter, line, index: i, rect, pinned: false }));
                  }}
                  onMouseLeave={leave}
                  onFocus={(e) => setOpen({ chapter, line, index: i, rect: e.currentTarget.getBoundingClientRect(), pinned: false })}
                  onBlur={leave}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setOpen((o) => (o?.pinned && o.line.id === line.id ? null : { chapter, line, index: i, rect, pinned: true }));
                  }}
                />
              ))}
            </div>
            <span className="map-row-count" title={`${well} of ${lines.length} lines known well`}>
              <b>{well}</b>/{lines.length}
            </span>
          </div>
        )}
      </div>
    );
  };
  const byId = new Map(maps.map((m) => [m.chapter.id, m]));

  return (
    <>
      {graphs ? (
        <ChapterTree
          color={color}
          chapters={maps.map((m) => m.chapter)}
          graphs={graphs}
          storageKey="map"
          summary={(ids) => {
            const lines = ids.flatMap((id) => byId.get(id)?.lines ?? []);
            return plain ? (
              <>
                <span className="spacer" />
                {groupExtra?.(ids)}
              </>
            ) : (
              <>
                <WeightedBar s={shares(lines, lines.map(() => 1))} slim />
                <span className="map-row-count" title={`${wellOf(lines)} of ${lines.length} lines known well`}>
                  <b>{wellOf(lines)}</b>/{lines.length}
                </span>
                {groupExtra?.(ids)}
              </>
            );
          }}
          row={(ch, label) => (byId.has(ch.id) ? strip(byId.get(ch.id)!, label) : null)}
        />
      ) : (
        <div className="panel list">{maps.map((m) => <div key={m.chapter.id}>{strip(m, m.chapter.name)}</div>)}</div>
      )}
      {open && <LinePopover open={open} color={color} onEnter={keep} onLeave={leave} onClose={() => setOpen(null)} />}
    </>
  );
}

function LinePopover({ open, color, onEnter, onLeave, onClose }: { open: Open; color: Color; onEnter: () => void; onLeave: () => void; onClose: () => void }) {
  const { chapter, line } = open;
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: open.rect.right + 8, top: open.rect.top });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const right = open.rect.right + 8;
    const left = right + width > window.innerWidth - 8 ? Math.max(8, open.rect.left - width - 8) : right;
    setPos({ left, top: Math.max(8, Math.min(open.rect.top - 20, window.innerHeight - height - 8)) });
  }, [open.rect]);
  useEffect(() => {
    if (!open.pinned) return;
    const away = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (!box.current?.contains(t) && !t.closest('.strip-seg')) onClose();
    };
    const id = setTimeout(() => window.addEventListener('pointerdown', away), 0);
    return () => {
      clearTimeout(id);
      window.removeEventListener('pointerdown', away);
    };
  }, [open.pinned, onClose]);

  const sans = line.path.map((m) => m.san);
  const end = line.path[line.path.length - 1];
  return (
    <div className="map-pop" ref={box} style={pos} onMouseEnter={onEnter} onMouseLeave={onLeave} role="dialog" aria-label={`Line ${open.index + 1} of ${chapter.name}`}>
      <LineCard eyebrow={chapter.name} title={`Line ${open.index + 1}`} line={line} color={color} />
      <div className="row map-pop-actions">
        <button className="primary small" onClick={() => navigate('train', { rep: chapter.id, mode: 'drill', at: end.toKey, t: String(Date.now()) })}>
          Practice ▸
        </button>
        <button className="small" onClick={() => navigate(`repertoire/${chapter.id}`, { line: sans.join(' ') })}>
          Open in builder
        </button>
      </div>
    </div>
  );
}
