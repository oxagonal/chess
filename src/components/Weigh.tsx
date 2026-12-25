/**
 * Moves weighed against each other (lib/tradeoffs), where you choose between them — in Your choices
 * and as the explorer's Score and To know columns: how you'd score with each at your level (through
 * your lines after it), what the engine says it gives up, what it costs to learn, and how it's gone in
 * your own games. Side by side, not rolled into one number: a move you play on purpose for practical
 * chances is marked as such, and its evaluation stops being pointed out.
 */
import { useEffect, useMemo, useState } from 'react';
import { useSettings } from '../db/settings';
import { setOnPurpose } from '../db/repertoire';
import { useRecentGames } from '../hooks';
import type { Color } from '../lib/chess';
import type { RepGraph } from '../lib/graph';
import { GameStatsIndex } from '../lib/mygames';
import { gamesOf, moveScore, NOTABLE_LOSS, scoreFor, shrink, weighFrom, type Weighed } from '../lib/tradeoffs';
import type { RepMove, StoredGame } from '../lib/types';
import { fetchExplorer } from '../services/explorer';
import { lichessParams } from '../services/coverage';
import { knownLoss, prefetchResults, resultsLookup, useMoveLosses } from '../services/tradeoffs';
import { friendlyError } from '../lib/friendlyError';

export interface MoveWeight {
  /** Your expected score (0–1) with it at your level: through your lines after it where you have them, else its own result. */
  score?: number;
  /** Through your lines (a move you've saved): the walk, with what there is to know under it. */
  lines?: Weighed;
  /** Its own result at your level (pulled toward the position's), and how many games that's from. */
  own?: number;
  games?: number;
}

/** Your own games' results with each move, from the games the explorer's My games tab counts. */
let indexed: { sig: string; color: Color; idx: GameStatsIndex } | undefined;
function yourIndex(games: readonly StoredGame[], color: Color): GameStatsIndex {
  const sig = games.map((g) => `${g.id}:${g.sans.length}:${g.result}`).join('|');
  if (indexed?.sig !== sig || indexed.color !== color) indexed = { sig, color, idx: new GameStatsIndex(games, { color }) };
  return indexed.idx;
}

export function useYourResults(color: Color, key: string): Map<string, { games: number; score: number }> | undefined {
  const games = useRecentGames('opponentRange');
  return useMemo(() => {
    if (!games) return undefined;
    const stats = yourIndex(games, color).get(key);
    const out = new Map<string, { games: number; score: number }>();
    for (const m of stats?.moves ?? []) {
      const n = gamesOf(m);
      if (n) out.set(m.san, { games: n, score: scoreFor(m, color)! });
    }
    return out;
  }, [games, color, key]);
}

/**
 * Each move's weight in a position (`sans`, saved or not): its result at your level, and through your
 * lines (`graph`) for the ones you've saved. Looked up a moment after the position settles.
 */
export function useWeights(opts: {
  graph?: RepGraph;
  fenKey: string;
  sans: readonly string[];
  color: Color;
  /** How often the position comes up (the coverage run's); unknown: as if it came up 50 times your goal. */
  reach?: number;
  threshold: number;
  isLearned?: (m: RepMove) => boolean;
  enabled?: boolean;
}): { weights: Map<string, MoveWeight>; error?: string; loading: boolean } {
  const s = useSettings();
  const [state, setState] = useState<{ key: string; weights: Map<string, MoveWeight>; error?: string; done: boolean }>();
  const sig = opts.sans.join(' ');
  const enabled = opts.enabled !== false && s.loaded && opts.sans.length > 0;
  const params = lichessParams(s);
  const paramsSig = `${params.speeds.join()}|${params.ratings.join()}`;
  useEffect(() => {
    if (!enabled) return;
    const ctrl = new AbortController();
    const { graph, fenKey, color, threshold, isLearned } = opts;
    const reach = opts.reach && opts.reach > 0 ? opts.reach : threshold * 50;
    const t = setTimeout(async () => {
      const weights = new Map<string, MoveWeight>();
      const show = (done: boolean, error?: string) => !ctrl.signal.aborted && setState({ key: fenKey, weights: new Map(weights), error, done });
      try {
        const here = await fetchExplorer(params, fenKey, ctrl.signal, 'high');
        const around = shrink(scoreFor(here, color), here.total, 0.5);
        for (const san of opts.sans) {
          const ms = here.moves.find((m) => m.san === san);
          const own = moveScore(here, san, color, around);
          weights.set(san, { own, score: own, games: ms ? gamesOf(ms) : 0 });
        }
        show(false);
        if (graph) await prefetchResults(s, graph.reachableKeys());
        const lookup = resultsLookup(s, { signal: ctrl.signal, budget: 30, priority: 'low' });
        for (const san of opts.sans) {
          const edge = graph?.edge(fenKey, san);
          if (!graph || !edge || edge.noTrain) continue;
          const w = weights.get(san)!;
          const lines = await weighFrom(graph, edge.toKey, lookup, { color, reach, threshold, prior: w.own ?? around, isLearned, signal: ctrl.signal });
          weights.set(san, { ...w, lines, score: lines.score });
          show(false);
        }
        show(true);
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
        show(true, (e as Error).name === 'LichessLoginRequired' ? 'Connect your Lichess account to see results at your level.' : friendlyError(e, 'the opening explorer'));
      }
    }, 300);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, opts.fenKey, sig, opts.graph, opts.color, opts.reach, opts.threshold, paramsSig]);
  const current = state?.key === opts.fenKey ? state : undefined;
  return { weights: current?.weights ?? EMPTY, error: current?.error, loading: enabled && !current?.done };
}
const EMPTY = new Map<string, MoveWeight>();

export const pctScore = (x: number) => `${Math.round(x * 100)}%`;

/** The tooltip for a score: what it's from. */
export function scoreHint(w: MoveWeight, params: string): string {
  const own = w.own !== undefined ? `On its own, ${pctScore(w.own)} from ${(w.games ?? 0).toLocaleString()} games` : 'Not in the database here';
  return w.lines
    ? `Your expected score with it against ${params}, following your lines after it (your moves as often as you play each, their replies as often as the database has them, and its results where your lines end). ${own}.`
    : `Your score with it against ${params}. ${own}${w.games !== undefined && w.games < 100 ? ': few games, so it’s pulled toward the position’s average' : ''}.`;
}

/** A move of yours that gives up evaluation: you play it on purpose, or not. */
export function OnPurposeToggle({ move, compact }: { move: { fromKey: string; san: string; onPurpose?: boolean }; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const flip = async () => {
    setBusy(true);
    try {
      await setOnPurpose(move, !move.onPurpose);
    } finally {
      setBusy(false);
    }
  };
  return move.onPurpose ? (
    <button className="chip on-purpose" disabled={busy} onClick={() => void flip()} title="You play it on purpose though the engine prefers another move. Tap to take that back.">
      on purpose ✓
    </button>
  ) : (
    <button
      className={`small ghost on-purpose-ask ${compact ? 'compact' : ''}`}
      disabled={busy}
      onClick={() => void flip()}
      title="You play it knowing the engine prefers another move (practical chances, a line you know better, a gambit that scores at your level): it stops being pointed out"
    >
      On purpose?
    </button>
  );
}

/**
 * One of your moves, weighed: for Your choices, under each move — the same four things for each, so
 * you compare down the list.
 */
export function WeighLine({
  move,
  weight,
  you,
  loading,
  params,
}: {
  move: RepMove;
  weight?: MoveWeight;
  you?: { games: number; score: number };
  loading: boolean;
  params: string;
}) {
  useMoveLosses([{ fromKey: move.fromKey, uci: move.uci }], true);
  const loss = knownLoss(move.fromKey, move.uci);
  const lines = weight?.lines;
  return (
    <div className="weigh small">
      <span className="weigh-cell" title={weight?.score !== undefined ? scoreHint(weight, params) : 'Your score with it at your level'}>
        <span className="muted">At your level</span> <b>{weight?.score !== undefined ? pctScore(weight.score) : loading ? '…' : '—'}</b>
      </span>
      <span className="weigh-cell" title="Lichess's cloud analysis: how much it gives up against the engine's best move here (a tenth of a pawn either way counts as equal)">
        <span className="muted">Engine</span>{' '}
        {loss === undefined ? (
          '…'
        ) : loss === null ? (
          <span className="muted">not known</span>
        ) : loss <= 0 ? (
          <b>best</b>
        ) : (
          <b className={loss >= NOTABLE_LOSS && !move.onPurpose ? 'weigh-loss' : ''}>−{(loss / 100).toFixed(1)}</b>
        )}
        {loss !== undefined && loss !== null && (loss >= NOTABLE_LOSS || move.onPurpose) && (
          <>
            {' '}
            <OnPurposeToggle move={move} compact />
          </>
        )}
      </span>
      <span
        className="weigh-cell"
        title={
          lines
            ? `Your moves under it that come up in at least 1 in your goal's games (as if you always played it here): ${lines.learned} learned. ${lines.replies} replies of theirs answered${lines.open ? `, ${lines.open} still to answer` : ''}.`
            : 'Your moves under it, to your coverage goal'
        }
      >
        <span className="muted">To know</span>{' '}
        {lines ? (
          <>
            <b>{lines.know}</b> <span className="muted">({lines.learned} learned{lines.open ? `, ${lines.open} open` : ''})</span>
          </>
        ) : loading ? (
          '…'
        ) : (
          '—'
        )}
      </span>
      <span className="weigh-cell" title="Your own games with it here (the My games tab's period)">
        <span className="muted">Your games</span> {you ? <b>{`${pctScore(you.score)} in ${you.games}`}</b> : <span className="muted">none</span>}
      </span>
    </div>
  );
}
