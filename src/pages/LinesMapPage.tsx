/**
 * The map of your lines (Study → Openings): a scope's whole repertoire as branches, with the coverage
 * run's holes (components/LinesMap). Reached from the openings overview and
 * from a chapter's menu in the builder. All chapters shows White's map, then Black's: the two colors'
 * lines can't share one tree (1.e4 is your move in one and your opponent's in the other).
 */
import { useMemo, useState } from 'react';
import type { PageProps } from '../App';
import { LinesMap } from '../components/LinesMap';
import { ScopeSelect } from '../components/ScopeSelect';
import { ColorHead } from '../components/ui';
import { useCards, useCoverage } from '../hooks';
import { ALL_SCOPE, colorsWithChapters, useChaptersAndSets, useScopeGraph } from '../db/scopes';
import { href, navigate } from '../router';
import { keysAlong } from '../lib/pgn';
import type { ReviewCard } from '../lib/types';

export function LinesMapPage({ route }: PageProps) {
  const { chapters, collections } = useChaptersAndSets();
  const scopeId = route.query.get('scope') || 'white';
  const cards = useCards();
  const byId = useMemo(() => (cards ? new Map(cards.map((c) => [c.id, c])) : undefined), [cards]);
  // Opened from the builder: the position you were on, shown first.
  const at = route.query.get('at');
  const select = useMemo(() => (at ? keysAlong(at.split(' ')).keys.at(-1) : undefined), [at]);
  const colors = scopeId === ALL_SCOPE && chapters ? colorsWithChapters(chapters) : undefined;
  // (On a phone the page is one screen: what the map shows is behind ?, on a computer it's always there.)
  const [about, setAbout] = useState(false);
  return (
    // (All chapters, two maps: on a phone the page scrolls instead of being one screen.)
    <div className={`col lines-map-page ${scopeId === ALL_SCOPE ? 'two-maps' : ''}`} style={{ gap: 12 }}>
      <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <a className="btn small ghost lm-back" href={href('repertoire', { scope: scopeId })}>
          ‹<span className="lm-back-word"> Openings</span>
        </a>
        <h1 style={{ margin: 0 }}>Map of your lines</h1>
        <button className={`small ghost lm-about-btn ${about ? 'active' : ''}`} onClick={() => setAbout(!about)} aria-expanded={about} title="What the map shows">
          ?
        </button>
        <span className="spacer" />
        {chapters && collections && <ScopeSelect value={scopeId} onChange={(id) => navigate('linesmap', { scope: id })} chapters={chapters} collections={collections} />}
      </div>
      <p className={`muted lm-about ${about ? 'open' : ''}`} style={{ margin: 0 }}>
        Your whole repertoire, a column per move: the thicker a branch, the more often you meet that position. Click a dot to zoom in on its lines.
        Yellow dashes are holes (a common reply you don’t answer yet); gray dashes are another move order into a position. Look for thick branches
        that stop early, and for weak patches when it’s colored by how well you know it.
      </p>
      {scopeId !== ALL_SCOPE ? (
        <ScopeMap scopeId={scopeId} cards={byId} select={select} />
      ) : !colors ? (
        <div className="muted">Loading…</div>
      ) : !colors.length ? (
        <div className="muted">No lines here yet.</div>
      ) : (
        colors.map((c) => <ScopeMap key={c} scopeId={c} cards={byId} heading={colors.length > 1} />)
      )}
    </div>
  );
}

/** One scope's map (`heading`: with its color above it, on All chapters). */
function ScopeMap({ scopeId, cards, select, heading = false }: { scopeId: string; cards?: ReadonlyMap<string, ReviewCard>; select?: string; heading?: boolean }) {
  const { scope, graph } = useScopeGraph(scopeId);
  const run = useCoverage(scope?.color);
  const prob = useMemo(() => (run ? (k: string) => run.probs[k] : undefined), [run]);
  // The builder of the chapter (or of all the color's chapters) at the position.
  const open = (sans: string[]) => navigate(`repertoire/${scope?.kind === 'chapter' ? scope.id : (scope?.color ?? 'white')}`, { line: sans.join(' ') });
  return (
    <>
      {heading && scope && <ColorHead color={scope.color} />}
      {graph && scope ? (
        graph.size ? (
          <LinesMap graph={graph} prob={prob} gaps={run?.gaps} unanswered={run?.unfinished} cards={cards} orientation={scope.color} onOpen={open} select={select} />
        ) : (
          <div className="muted">No lines here yet.</div>
        )
      ) : (
        <div className="muted">Loading…</div>
      )}
    </>
  );
}
