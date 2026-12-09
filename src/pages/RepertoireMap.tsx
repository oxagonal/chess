import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useSettings } from '../db/settings';
import { scopeOf, type Scope } from '../db/scopes';
import { PHONE_QUERY, startOfToday, useCards, useChapterGraphs, useCoverage, useMediaQuery } from '../hooks';
import { chapterGames, chapterLines, STRENGTH_HINT, STRENGTH_LABEL, STRENGTHS, strengthHistory, type ChapterGames, type MapLine, type Strength } from '../lib/map';
import { catchAllOf, chapterPosition } from '../lib/chapters';
import { compactLine, formatLine, START_KEY, turnOfKey, type Color } from '../lib/chess';
import type { Chapter, Collection, CoverageResult } from '../lib/types';
import { isCoverageFresh } from '../services/coverage';
import { LineCard } from '../components/LineCard';
import { HowCounted } from '../components/HowCounted';
import { ChapterTree, useOpeningIndex } from '../components/ChapterTree';
import type { RepGraph } from '../lib/graph';
import { href, navigate, scopeHref } from '../router';

/** Known well: the next review is a week or more away. */
const WELL: Strength[] = ['growing', 'solid'];
/** Strongest first, for bars and the legend. */
const ORDER: Strength[] = ['solid', 'growing', 'learning', 'lapsed', 'new'];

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
  `games where the opponent leaves your lines with a move rarer than 1 in ${u.oneInN} before they reach your target depth — beyond your target, so they stay outside your prep even with every gap filled (games that reach your target depth count as your lines)`;

/** Share known well (growing or solid), weighted. */
export { readyOf, shares, WeightedBar };

export type MapData = ReturnType<typeof useMapData>;

/** Lines known well now, against a week ago. */
function useWeekGain(data: MapData): number | undefined {
  const settings = useSettings();
  const color = data.scope?.color ?? 'white';
  const logs = useLiveQuery(() => db.reviewLog.where('color').equals(color).toArray(), [color]);
  const { allLines, today } = data;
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
          <b>Not covered</b>: games that leave your lines while still common (1 in {uncovered.oneInN} or more)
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
              <b>Rare sidelines</b>: opponent moves rarer than that, before your lines reach your goal's depth. They stay out even with every
              gap filled.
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
 * A scope at a glance, weighted by how often things come up: how much of your games go down lines you
 * know well, as one bar — your lines by strength, then the games they don't cover and the rare
 * sidelines — with what's in it. `subject` names the scope in the headline ("Black", "“Najdorf”");
 * `onGaps` jumps to the list of gaps; `children` go at the bottom (the coverage run's bar). How it's
 * counted waits behind a link; the same lines counted one each are in the overview's Details.
 */
export function Readiness({ data, subject, onGaps, children }: { data: MapData; subject: string; onGaps?: () => void; children?: ReactNode }) {
  const { allLines, cov, overall, uncovered } = data;
  const week = useWeekGain(data);
  // Only what's in the bar: a band at 0% has nothing to point to.
  const shown = ORDER.filter((s) => overall[s] >= 0.005);
  return (
    <div className="panel readiness">
      <div className="readiness-head">
        <span className="readiness-num">{allLines.length ? pct(readyOf(overall)) : '—'}</span>
        <span className="readiness-text">
          {cov ? `of your ${subject} games go down lines you know well` : `of your ${subject} lines you know well`}
          {week !== undefined && week !== 0 && (
            <b className={`readiness-week ${week > 0 ? 'good-text' : 'warn-text'}`} title="Lines known well now, against a week ago">
              {' '}
              {week > 0 ? `+${week}` : week} this week
            </b>
          )}
        </span>
      </div>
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
                Not covered
              </button>
            ) : (
              'Not covered'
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

/** For the overview's Details: the same lines counted one each, and how the bar is counted. */
export function ReadinessDetails({ data, onGaps }: { data: MapData; onGaps?: () => void }) {
  const { allLines, cov } = data;
  return (
    <div className="col" style={{ gap: 10 }}>
      {/* (Without a Coverage run the bar already counts each line the same.) */}
      {cov && allLines.length > 0 && <ByLine lines={allLines} />}
      <div className="muted small">
        <ReadinessHow data={data} onGaps={onGaps} />
      </div>
    </div>
  );
}

/**
 * The scope's chapters, each as a strip of its lines — as wide as they come up in your games, colored
 * by how well you know each line's weakest move (hover or tap one for the details); by opening, or
 * weakest / strongest first. One chapter: just its strip, as "Lines".
 */
export function ChapterSection({ data, actions, groupExtra }: { data: MapData } & StripExtras) {
  const [order, setOrder] = useState<'opening' | 'weakest' | 'strongest'>('opening');
  const phone = useMediaQuery(PHONE_QUERY);
  const { maps, graphs, cov, uncovered, scope } = data;
  if (!maps || !scope) return null;
  const one = scope.kind === 'chapter';
  const sorted = [...maps].sort((a, b) => (a.lines.length ? 0 : 1) - (b.lines.length ? 0 : 1) || (order === 'weakest' ? a.ready - b.ready : b.ready - a.ready));
  return (
    <>
      <div className="row chapters-head">
        <h2 style={{ margin: 0 }}>{one ? 'Lines' : 'Chapters'}</h2>
        <HowCounted label="What do they show?">
          Each strip is {one ? 'the chapter’s' : 'a chapter’s'} lines, colored by how well you know each one's weakest move
          {cov ? ', each as wide as it comes up in your games' : ''}. Hollow: due for review. Tap one for its position.
        </HowCounted>
        <span className="spacer" />
        {!one && phone && (
          // (A phone: one control, on the heading's line.)
          <select className="small chapters-order" value={order} onChange={(e) => setOrder(e.target.value as typeof order)} aria-label="Order">
            <option value="opening">By opening</option>
            <option value="weakest">Weakest first</option>
            <option value="strongest">Strongest first</option>
          </select>
        )}
        {!one && !phone && (
          <div className="seg" role="group" aria-label="Order">
            <button className={`small ${order === 'opening' ? 'active' : ''}`} onClick={() => setOrder('opening')}>
              By opening
            </button>
            <button className={`small ${order === 'weakest' ? 'active' : ''}`} onClick={() => setOrder('weakest')}>
              Weakest first
            </button>
            <button className={`small ${order === 'strongest' ? 'active' : ''}`} onClick={() => setOrder('strongest')}>
              Strongest first
            </button>
          </div>
        )}
      </div>
      <ChapterStrips
        maps={sorted}
        color={scope.color}
        graphs={order === 'opening' && !one ? graphs : undefined}
        allGraphs={graphs}
        gaps={uncovered}
        actions={actions}
        groupExtra={groupExtra}
      />
    </>
  );
}

/** Your lines by strength, each line counting once: how many you know, whatever how often they come up. */
function ByLine({ lines }: { lines: readonly MapLine[] }) {
  const counts = Object.fromEntries(STRENGTHS.map((k) => [k, 0])) as Record<Strength, number>;
  for (const l of lines) counts[l.strength]++;
  const s = shares(lines, lines.map(() => 1));
  const well = WELL.reduce((a, k) => a + counts[k], 0);
  return (
    <div className="col by-line" style={{ gap: 6 }}>
      <div className="small">
        <b>
          {well} of {lines.length}
        </b>{' '}
        <span className="muted">lines known well ({pct(well / lines.length)}), each line counting the same</span>
      </div>
      <WeightedBar s={s} />
      <div className="readiness-legend">
        {ORDER.filter((k) => counts[k] > 0).map((k) => (
          <span key={k} title={STRENGTH_HINT[k]}>
            <span className={`str-swatch str-${k}`} /> {STRENGTH_LABEL[k]} <b>{counts[k]}</b>
          </span>
        ))}
      </div>
    </div>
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
}

/** Each chapter as a strip of its lines; given `graphs`, grouped by first move and opening. */
function ChapterStrips({
  maps,
  color,
  graphs,
  allGraphs,
  gaps,
  actions,
  groupExtra,
}: {
  maps: ChapterMap[];
  color: Color;
  graphs?: ReadonlyMap<string, RepGraph>;
  allGraphs?: ReadonlyMap<string, RepGraph>;
  /** The coverage run behind the not-covered shares (its target, and whose gaps to link to). */
  gaps?: Uncovered;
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
  // Each strip is as long as its chapter is common: the most common one fills the row.
  const longest = Math.max(0, ...maps.map((m) => m.games ?? 0));
  const strip = ({ chapter, lines, weights, ready, uncovered, uncoveredWeight, rare, rareWeight, games }: ChapterMap, label: string) => {
    const sum = weights.reduce((a, w) => a + w, 0) + uncoveredWeight + rareWeight || 1;
    const length = games !== undefined && longest > 0 ? { width: `${(100 * games) / longest}%` } : undefined;
    const segs = lines.length + (uncovered > 0 && gaps ? 1 : 0) + (rare > 0 && gaps ? 1 : 0);
    const dueCount = lines.filter((l) => l.due).length;
    const fresh = lines.some((l) => l.strength === 'new');
    const opening = openings.get(chapter.id) ?? '';
    const practice = () =>
      navigate('train', { rep: chapter.id, mode: dueCount ? 'review' : fresh ? 'learn' : 'drill', t: String(Date.now()) });
    return (
      <div key={chapter.id} className="map-row">
        <div className="map-row-head">
          <a className="map-row-name" href={href(`repertoire/${chapter.id}`)} title={chapter.name}>
            {label}
          </a>
          {opening && <span className="map-row-line">{opening}</span>}
          <span className="spacer" />
          {lines.length > 0 && (
            <span
              className="map-row-ready"
              title={`Share of this chapter's games that go down lines you know well (weighted by how often they come up)${uncovered ? ` — ${pct(uncovered)} of them leave its lines while still common` : ''}${rare ? `${uncovered ? ',' : ' —'} ${pct(rare)} by rare sidelines` : ''}`}
            >
              {pct(ready)}
            </span>
          )}
          {actions
            ? actions(chapter)
            : lines.length > 0 && (
                <button className="small ghost" onClick={practice}>
                  {dueCount ? `Review ${dueCount}` : fresh ? 'Learn' : 'Drill'} ▸
                </button>
              )}
        </div>
        {lines.length === 0 ? (
          <div className="muted small">No lines yet — add moves in the builder.</div>
        ) : (
          // Each line at least 6px wide while they fit; with many lines (a filled-in chapter) they share
          // the row instead of pushing the page sideways.
          <div className="strip" role="list" style={{ ...length, minWidth: `min(100%, ${segs * 8 - 2}px)`, ['--segs' as string]: segs }}>
            {lines.map((line, i) => (
              <button
                key={line.id}
                role="listitem"
                className={`strip-seg str-${line.strength} ${line.due ? 'due' : ''} ${open?.line.id === line.id ? 'open' : ''}`}
                style={{ flexGrow: weights[i] / sum }}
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
            {uncovered > 0 && gaps && (
              <a
                role="listitem"
                className="strip-seg str-uncovered"
                style={{ flexGrow: uncoveredWeight / sum }}
                href={scopeHref(chapter.id)}
                title={`Not covered: ${pct(uncovered)} of this chapter's games — ${uncoveredHint(gaps)}. Open the chapter's overview for its gaps.`}
                aria-label={`Not covered: ${pct(uncovered)} of this chapter's games`}
              />
            )}
            {rare > 0 && gaps && (
              <span
                role="listitem"
                className="strip-seg str-rare"
                style={{ flexGrow: rareWeight / sum }}
                title={`Rare sidelines: ${pct(rare)} of this chapter's games — ${rareHint(gaps)}`}
                aria-label={`Rare sidelines: ${pct(rare)} of this chapter's games`}
              />
            )}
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
            const ms = ids.map((id) => byId.get(id)).filter((m): m is ChapterMap => !!m);
            const { s, uncovered, rare } = chapterShares(ms);
            return (
              <>
                <WeightedBar s={s} slim uncovered={gaps && (uncovered || rare) ? { ...gaps, share: uncovered, rare } : undefined} />
                <span className="map-row-ready">{pct(readyOf(s))}</span>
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
