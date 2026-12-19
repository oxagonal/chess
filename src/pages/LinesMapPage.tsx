/**
 * The map of your lines (Study → Openings): a scope's whole repertoire as branches, with the coverage
 * run's holes (components/LinesMap). Reached from the openings overview and
 * from a chapter's menu in the builder.
 */
import { useMemo, useState } from 'react';
import type { PageProps } from '../App';
import { LinesMap } from '../components/LinesMap';
import { ScopeSelect } from '../components/ScopeSelect';
import { useCards, useCoverage } from '../hooks';
import { useChaptersAndSets, useScopeGraph } from '../db/scopes';
import { href, navigate } from '../router';
import { keysAlong } from '../lib/pgn';

export function LinesMapPage({ route }: PageProps) {
  const { chapters, collections } = useChaptersAndSets();
  const scopeId = route.query.get('scope') || 'white';
  const { scope, graph } = useScopeGraph(scopeId);
  const run = useCoverage(scope?.color);
  const cards = useCards();
  const byId = useMemo(() => (cards ? new Map(cards.map((c) => [c.id, c])) : undefined), [cards]);
  const prob = useMemo(() => (run ? (k: string) => run.probs[k] : undefined), [run]);
  // Opened from the builder: the position you were on, shown first.
  const at = route.query.get('at');
  const select = useMemo(() => (at ? keysAlong(at.split(' ')).keys.at(-1) : undefined), [at]);
  // The builder of the chapter (or of all the color's chapters) at the position.
  const open = (sans: string[]) => navigate(`repertoire/${scope?.kind === 'chapter' ? scope.id : (scope?.color ?? 'white')}`, { line: sans.join(' ') });
  // (On a phone the page is one screen: what the map shows is behind ?, on a computer it's always there.)
  const [about, setAbout] = useState(false);
  return (
    <div className="col lines-map-page" style={{ gap: 12 }}>
      <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <a className="btn small ghost" href={href('repertoire', { scope: scopeId })}>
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
      {graph && scope ? (
        graph.size ? (
          <LinesMap graph={graph} prob={prob} gaps={run?.gaps} unanswered={run?.unfinished} cards={byId} orientation={scope.color} onOpen={open} select={select} />
        ) : (
          <div className="muted">No lines here yet.</div>
        )
      ) : (
        <div className="muted">Loading…</div>
      )}
    </div>
  );
}
