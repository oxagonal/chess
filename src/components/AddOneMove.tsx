/**
 * A review's first step, where the game left your lines (they played something you had no answer to, or your line
 * ended): how often you'll have that position, and your move there added with one tap, without leaving the review.
 *
 * Nate Solon's one-move rule: after a game, add the first move you'd play differently, and go on. So a rare position
 * says one move is enough, and a common one that it's on the list to fix in Study; neither sends you into the builder,
 * which used to be the only quick way to add a move from here.
 */
import { useEffect, useState } from 'react';
import type { Chess } from 'chessops/chess';
import { liveChapters, liveCollections, liveCoverage } from '../db/live';
import { scopeOf } from '../db/scopes';
import { useSettings } from '../db/settings';
import { keyOf, moveNumberPrefix, type Color } from '../lib/chess';
import { oneInNumber, worthPreparing } from '../lib/coverage';
import { friendlyError } from '../lib/friendlyError';
import type { RepGraph } from '../lib/graph';
import { coverageMatchesSettings, reachOf, statsProvider } from '../services/coverage';
import { addToFile } from './WorkItOut';

type Place = { prob: number; worth: ReturnType<typeof worthPreparing> };

/** How often the position after `sans` comes up, from your color's coverage run: null when that can't be told. */
function usePlace(color: Color, positions: readonly Chess[], sans: readonly string[], graph: RepGraph | undefined): Place | null | undefined {
  const settings = useSettings();
  const runs = liveCoverage.use();
  const chapters = liveChapters.use();
  const collections = liveCollections.use();
  const [place, setPlace] = useState<Place | null>();
  const scope = settings.loaded && chapters && collections ? scopeOf(color, chapters, collections, settings) : undefined;
  const ready = settings.loaded && !!runs && !!chapters && !!collections;
  const run = scope && runs?.find((r) => r.repId === color && coverageMatchesSettings(r, scope, settings));
  const line = sans.join(' ');
  useEffect(() => {
    if (!ready) return;
    if (!run) return setPlace(null);
    const ctrl = new AbortController();
    void (async () => {
      const path = sans.map((san, i) => ({ fromKey: keyOf(positions[i]), san, key: keyOf(positions[i + 1]) }));
      const { prob } = await reachOf(path, color, await statsProvider(settings, color, ctrl.signal), graph, run);
      const last = path.at(-1);
      if (!ctrl.signal.aborted) setPlace({ prob, worth: worthPreparing(prob, run, { fromKey: last?.fromKey, san: last?.san, key: keyOf(positions[sans.length]) }) });
    })().catch(() => {
      // (Offline, or Lichess can't say: adding a move works all the same.)
      if (!ctrl.signal.aborted) setPlace(null);
    });
    return () => ctrl.abort();
    // The run says what it was made with, and the line where: nothing else changes the answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, run?.computedAt, line, color]);
  return place;
}

function HowOften({ place }: { place: Place | null | undefined }) {
  if (place === null) return null;
  // (Its line is kept while it's worked out, so the buttons under it don't move.)
  if (!place) return <div className="small muted">How often it comes up…</div>;
  // ("1 of 2.5" says less than a share does.)
  const often = place.prob >= 0.1 ? `${Math.round(place.prob * 100)}%` : `1 of ${oneInNumber(place.prob)}`;
  return (
    <div className="small">
      {place.prob <= 0 ? 'Hardly anyone plays this.' : `Comes up in about ${often} of your games.`}{' '}
      <span className="muted">
        {place.worth === 'rare' ? 'Too rare to prepare: add one move and go on.' : place.worth === 'listed' ? "It's on your list to fix, in Study." : 'Common enough to prepare.'}
      </span>
    </div>
  );
}

export function AddOneMove({
  color,
  positions,
  sans,
  graph,
  tried,
  best,
  played,
  sealed,
  onAdded,
  children,
}: {
  color: Color;
  /** The game's positions, and its moves up to yours. */
  positions: readonly Chess[];
  sans: readonly string[];
  graph: RepGraph | undefined;
  /** Your move there, in the order offered: played on the board now, Stockfish's best, and the game's own. */
  tried?: string;
  best?: string;
  played?: string;
  /** The game's move was a mistake you haven't found the better move for yet: Stockfish's isn't given away. */
  sealed: boolean;
  onAdded: (a: { san: string; undo: () => Promise<void> }) => void;
  /** The other ways on from here. */
  children?: React.ReactNode;
}) {
  const place = usePlace(color, positions, sans, graph);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const no = moveNumberPrefix(sans.length, true);
  const offered = [
    { san: tried, why: 'on the board' },
    { san: sealed ? undefined : best, why: 'best' },
    // (One you've just put on the board is the one you mean.)
    { san: tried ? undefined : played, why: 'played' },
  ].filter((o, i, all): o is { san: string; why: string } => !!o.san && all.findIndex((x) => x.san === o.san) === i);
  const add = async (san: string) => {
    setBusy(true);
    setError(undefined);
    try {
      const r = await addToFile(color, sans, keyOf(positions[sans.length]), san);
      if (r.where === 'added') onAdded({ san, undo: r.undo });
    } catch (e) {
      setError(friendlyError(e, 'your openings'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <HowOften place={place} />
      <div className="row add-one-move">
        {offered.map((o) => (
          <button key={o.san} className="small" disabled={busy} title={`Put ${no}${o.san} in your file, with the moves to it. (Or play another move on the board to add that one.)`} onClick={() => void add(o.san)}>
            Add {no}
            {o.san} <span className="muted">({o.why})</span>
          </button>
        ))}
        {children}
      </div>
      {sealed && <div className="small muted">Your move there was a mistake: find the better one, and you can add it here.</div>}
      {error && <div className="warn-text small">{error}</div>}
    </>
  );
}
