import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import {
  createCollection,
  createRepertoire,
  deleteCollection,
  deleteRepertoire,
  mergeChapter,
  exportPgn,
  fetchLichessStudy,
  importPgn,
  renameRepertoire,
  updateCollection,
} from '../db/repertoire';
import { colorName, repertoireScopeId, useChaptersAndSets } from '../db/scopes';
import { useCards, useChapterGraphs } from '../hooks';
import { byName, cardIdOf, chapterConflicts, type ChapterConflict } from '../lib/chapters';
import { formatLine, type Color } from '../lib/chess';
import { isDue, isNew } from '../lib/srs';
import type { Chapter, Collection, ReviewCard } from '../lib/types';
import type { RepGraph } from '../lib/graph';
import { Chip, ColorPill, MoreMenu } from '../components/ui';
import { download } from '../services/backup';
import { builderHref, href, openBuilder, openScope } from '../router';
import { SuggestChapters } from '../components/SuggestChapters';
import { friendlyError } from '../lib/friendlyError';

/**
 * Pieces of the Openings overview (pages/MapPage) for managing chapters and repertoires — the overview's own
 * buttons, a chapter's ⋯ menu and the panels it opens, and your repertoires (saved sets of chapters,
 * e.g. what you'll play at a tournament).
 */

/**
 * The overview's buttons: the scope in the builder (a chapter, or all of a color's chapters as one tree;
 * `colors`, for All chapters: a button for each color's tree) and New chapter, with Import in its box. `here`: the
 * builder the overview is over (the phone's pull-down, the Overview pane), which needs no button to open it.
 * `help`: more for the ? (how the page's lists work).
 */
export function RepertoireActions({
  color,
  colors,
  chapter,
  here,
  empty,
  onImport,
  newOpen,
  help,
}: {
  color: Color;
  colors?: Color[];
  chapter?: Chapter;
  here?: string;
  /** No chapters yet: nothing to open, so + New chapter is the main button (or the sample, under it). */
  empty?: boolean;
  onImport: () => void;
  /** New chapter's box open from the start (Home's Make my own). */
  newOpen?: boolean;
  help?: ReactNode;
}) {
  const others = colors?.filter((c) => c !== here);
  return (
    <>
      <HelpButton>{help}</HelpButton>
      <span className="spacer" />
      {empty ? null : chapter ? (
        chapter.id !== here && (
          <a className="btn" href={builderHref(chapter.id)} title={`“${chapter.name}” in the builder`}>
            Open in builder
          </a>
        )
      ) : others?.length ? (
        // (Two buttons don't fit beside the title on a phone: one, with a color each in its menu.)
        <MoreMenu label="Open a color's chapters in the builder, as one tree" trigger="Open in builder ▾" triggerClass="rep-open">
          {others.map((c) => (
            <button key={c} onClick={() => openBuilder(c)}>
              All {colorName(c)} chapters
            </button>
          ))}
        </MoreMenu>
      ) : (
        !colors &&
        color !== here && (
          <a className="btn" href={builderHref(color)} title={`Every ${colorName(color)} chapter as one tree, in the builder — new moves go into the chapter they belong to`}>
            Open all {colorName(color)}
          </a>
        )
      )}
      <NewChapterButton color={color} startOpen={newOpen} onImport={onImport} />
    </>
  );
}

/** A panel a chapter's ⋯ menu opens: splitting it, merging it, importing into it. */
export type ChapterPanel = { kind: 'split' | 'merge' | 'import'; id: string } | null;

/** A chapter's ⋯ menu; `children` go first (a page's own items for it). */
export function ChapterMenu({ chapter: r, onPanel, children }: { chapter: Chapter; onPanel: (p: ChapterPanel) => void; children?: ReactNode }) {
  return (
    <MoreMenu label="Chapter">
      {children}
      <button onClick={() => onPanel({ kind: 'split', id: r.id })}>Split into chapters…</button>
      <button onClick={() => onPanel({ kind: 'merge', id: r.id })}>Merge into…</button>
      <button onClick={() => onPanel({ kind: 'import', id: r.id })}>Import PGN or study…</button>
      <button onClick={async () => download(`${r.name.replace(/[^\w-]+/g, '_')}.pgn`, await exportPgn(r.id), 'application/x-chess-pgn')}>Export PGN</button>
      <button
        onClick={() => {
          const n = prompt('Rename chapter', r.name);
          if (n?.trim()) void renameRepertoire(r.id, n.trim());
        }}
      >
        Rename…
      </button>
      <button
        className="danger"
        onClick={() => {
          if (confirm(`Delete “${r.name}”? Its lines go with it, and the training progress on moves no other chapter has.`)) void deleteRepertoire(r.id);
        }}
      >
        Delete…
      </button>
    </MoreMenu>
  );
}

/** The panel a chapter's menu opened, if its chapter is still there. */
export function ChapterPanelView({ panel, onClose }: { panel: ChapterPanel; onClose: () => void }) {
  const { chapters } = useChaptersAndSets();
  const graphs = useChapterGraphs();
  const chapter = panel && chapters?.find((c) => c.id === panel.id);
  if (!panel || !chapter || !chapters) return null;
  if (panel.kind === 'import') return <ImportPanel repId={chapter.id} onClose={onClose} />;
  if (panel.kind === 'merge') return <MergePanel chapter={chapter} chapters={chapters} onClose={onClose} />;
  const graph = graphs?.get(chapter.id);
  return graph ? <SuggestChapters chapter={chapter} graph={graph} onClose={onClose} /> : null;
}

/** A color's repertoires (saved sets of its chapters), with their counts. */
export function RepertoireSets({ color }: { color: Color }) {
  const { chapters, collections } = useChaptersAndSets();
  const graphs = useChapterGraphs();
  const cards = useCards();
  if (!chapters || !collections || !graphs || !cards) return null;
  if (!chapters.some((c) => c.color === color)) return null;
  const byId = new Map(cards.map((c) => [c.id, c]));
  /** Your moves in these chapters (shared moves once): how many, due, new. */
  const countsOf = (chapterIds: readonly string[]) => {
    const ids = new Set<string>();
    for (const id of chapterIds) for (const m of graphs.get(id)?.byId.values() ?? []) if (m.mine) ids.add(cardIdOf(m));
    const rc = [...ids].map((id) => byId.get(id)).filter((c): c is ReviewCard => !!c);
    return { total: rc.length, due: rc.filter((c) => isDue(c)).length, fresh: rc.filter(isNew).length };
  };
  return <Repertoires color={color} chapters={chapters} collections={collections.filter((c) => c.color === color)} graphs={graphs} countsOf={countsOf} />;
}

/**
 * A small popover anchored to its button; closes on a click outside or Escape. It's moved sideways to
 * stay on screen (on a phone the button can wrap to either side, and a box lined up with its right
 * edge went off the left of the screen).
 */
function usePopover(startOpen = false) {
  const [open, setOpen] = useState(startOpen);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pop = open ? box.current?.querySelector<HTMLElement>('.pop-box') : undefined;
    if (!pop) return;
    const fit = () => {
      pop.style.transform = '';
      const r = pop.getBoundingClientRect();
      const margin = 12;
      const shift = r.left < margin ? margin - r.left : r.right > window.innerWidth - margin ? window.innerWidth - margin - r.right : 0;
      if (shift) pop.style.transform = `translateX(${Math.round(shift)}px)`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  return { open, setOpen, box };
}

function NewChapterButton({ color: initial, startOpen, onImport }: { color: Color; startOpen?: boolean; onImport: () => void }) {
  const { open, setOpen, box } = usePopover(startOpen);
  const [name, setName] = useState('');
  const [color, setColor] = useState<Color>(initial);
  useEffect(() => setColor(initial), [initial]);
  const create = async () => {
    const rep = await createRepertoire(name || (color === 'white' ? 'New White chapter' : 'New Black chapter'), color);
    setName('');
    setOpen(false);
    // Its page, not the builder: a new opening starts with a few model games (see ModelGamesPanel).
    openScope(rep.id);
  };
  return (
    <div className="pop-anchor" ref={box}>
      <button onClick={() => setOpen(!open)} aria-expanded={open}>
        + New chapter ▾
      </button>
      {open && (
        <div className="pop-box col takes-green" style={{ gap: 8 }}>
          <input
            autoFocus
            // (Not "Name": iOS took it for a person's and offered your contact card.)
            name="chapter-title"
            autoComplete="off"
            aria-label="The chapter's title"
            placeholder="Chapter title, e.g. “Italian”"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void create()}
          />
          <div className="row">
            <select value={color} onChange={(e) => setColor(e.target.value as Color)}>
              <option value="white">I play White</option>
              <option value="black">I play Black</option>
            </select>
            <span className="spacer" />
            <button className="primary small" onClick={create}>
              Create
            </button>
          </div>
          <div className="new-import">
            <button
              className="small"
              onClick={() => {
                setOpen(false);
                onImport();
              }}
              title="A Lichess study (yours too, private or unlisted) or a PGN"
            >
              Import a PGN or Lichess study
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** What chapters and repertoires are, and how the page's lists work (`children`): on demand, not taking up the page. */
function HelpButton({ children }: { children?: ReactNode }) {
  const { open, setOpen, box } = usePopover();
  return (
    <div className="pop-anchor" ref={box}>
      <button className="help-btn" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="How this page works">
        ?
      </button>
      {open && (
        <div className="pop-box help-pop">
          <p>
            A <b>chapter</b> is one opening, from the first move — “Italian”, “Caro-Kann, Exchange”. A move that's in several chapters is
            learned once: your progress belongs to positions, not chapters.
          </p>
          <p>
            <b>Open all</b> shows every chapter of a color as one tree in the builder; moves you add there go into the chapter they belong to
            (or a new one named after the opening).
          </p>
          <p style={{ marginBottom: 0 }}>
            A <b>repertoire</b> is a set of chapters you play together — to cram before a tournament. Training “All White” covers every White
            chapter.
          </p>
          {children}
        </div>
      )}
    </div>
  );
}

function Counts({ total, due, fresh }: { total: number; due: number; fresh: number }) {
  return (
    <div className="list-meta">
      <span title="Your moves to know">
        {total} move{total === 1 ? '' : 's'}
      </span>
      {due > 0 && <span className="badge due">{due} due</span>}
      {fresh > 0 && <span className="badge new">{fresh} new</span>}
    </div>
  );
}

/** Merge a chapter into another of its color. */
function MergePanel({ chapter, chapters, onClose }: { chapter: Chapter; chapters: Chapter[]; onClose: () => void }) {
  const options = chapters.filter((c) => c.color === chapter.color && c.id !== chapter.id).sort(byName);
  const [into, setInto] = useState(options[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'center' });
  }, []);
  return (
    <div className="panel col merge-panel takes-green" ref={box} style={{ gap: 10 }}>
      <div className="row">
        <h2 style={{ margin: 0 }}>Merge “{chapter.name}”</h2>
        <span className="spacer" />
        <button className="ghost" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      {options.length === 0 ? (
        <div className="note">No other {colorName(chapter.color)} chapter to merge it into.</div>
      ) : (
        <>
          <div className="row">
            <span>into</span>
            <select value={into} onChange={(e) => setInto(e.target.value)} style={{ flex: '1 1 240px' }}>
              {options.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            Its moves and notes join that chapter and “{chapter.name}” goes away; repertoires that had it get the other chapter instead.
            Your progress is kept.
          </p>
          {error && <div className="error">{error}</div>}
          <div className="row">
            <span className="spacer" />
            <button className="ghost" onClick={onClose}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={!into}
              onClick={async () => {
                try {
                  await mergeChapter(chapter.id, into);
                  onClose();
                } catch (e) {
                  setError(friendlyError(e, 'your openings'));
                }
              }}
            >
              Merge
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ repertoires */

function Repertoires({
  color,
  chapters,
  collections,
  graphs,
  countsOf,
}: {
  color: Color;
  chapters: Chapter[];
  collections: Collection[];
  graphs: Map<string, RepGraph>;
  countsOf: (ids: readonly string[]) => { total: number; due: number; fresh: number };
}) {
  // null: closed; 'new': creating one; otherwise the id of the one being edited.
  const [editing, setEditing] = useState<string | null>(null);
  const name = (id: string) => chapters.find((c) => c.id === id)?.name ?? '?';
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="row">
        <h2 style={{ margin: 0 }}>{colorName(color)} repertoires</h2>
        <span className="spacer" />
        {editing !== 'new' && (
          <button className="small" onClick={() => setEditing('new')}>
            New repertoire
          </button>
        )}
      </div>
      {editing === 'new' && <CollectionEditor chapters={chapters} defaultColor={color} onDone={() => setEditing(null)} />}
      {collections.length === 0 && editing !== 'new' && (
        <p className="muted small" style={{ margin: 0 }}>
          None yet. A repertoire is a few chapters you train together, say for one tournament.
        </p>
      )}
      {collections.length > 0 && (
        <div className="panel list">
          {collections.map((set) => {
            const ids = set.chapterIds.filter((id) => graphs.has(id));
            const conflicts = chapterConflicts(
              set.color,
              ids.flatMap((id) => [...(graphs.get(id)?.byId.values() ?? [])]),
            );
            if (editing === set.id) return <CollectionEditor key={set.id} chapters={chapters} set={set} onDone={() => setEditing(null)} />;
            return (
              <div key={set.id} className="list-item">
                <div className="list-main">
                  <div className="list-head">
                    <ColorPill color={set.color} />
                    <span className="list-title">{set.name}</span>
                  </div>
                  <div className="list-meta">
                    {ids.length ? ids.map((id) => <Chip key={id}>{name(id)}</Chip>) : <span>No chapters</span>}
                  </div>
                  <Counts {...countsOf(ids)} />
                  {conflicts.length > 0 && <Conflicts conflicts={conflicts} name={name} color={set.color} />}
                </div>
                <div className="list-buttons">
                  <a className="btn small" href={href('train', { rep: repertoireScopeId(set.id), mode: 'review' })}>
                    Train
                  </a>
                  <button className="small" onClick={() => setEditing(set.id)}>
                    Edit
                  </button>
                  <MoreMenu>
                    <button onClick={() => openScope(repertoireScopeId(set.id))}>Overview</button>
                    <button
                      className="danger"
                      onClick={() => {
                        if (confirm(`Delete the repertoire “${set.name}”? Its chapters and your progress stay.`)) deleteCollection(set.id);
                      }}
                    >
                      Delete…
                    </button>
                  </MoreMenu>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Positions where the repertoire's chapters give you different moves. */
function Conflicts({ conflicts, name, color }: { conflicts: ChapterConflict[]; name: (id: string) => string; color: Color }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="conflicts">
      <button className="ghost small conflicts-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        ⚠ Chapters disagree in {conflicts.length} position{conflicts.length === 1 ? '' : 's'} {open ? '▴' : '▾'}
      </button>{' '}
      <a className="small" href={href(`repertoire/${color}`, { choices: 'all' })} title="One position at a time, with the board, the explorers and Stockfish: keep the moves you'll play">
        Go through them
      </a>
      {open && (
        <ul className="conflicts-list">
          {conflicts.slice(0, 12).map((c) => (
            <li key={c.key}>
              <span className="muted">after {formatLine(c.path) || 'the start'}:</span>{' '}
              {c.options.map((o, i) => (
                <span key={o.san}>
                  {i > 0 && ' · '}
                  <b>{o.san}</b> <span className="muted">({o.chapters.map(name).join(', ')})</span>
                </span>
              ))}
            </li>
          ))}
          {conflicts.length > 12 && <li className="muted">…and {conflicts.length - 12} more</li>}
        </ul>
      )}
    </div>
  );
}

function CollectionEditor({ chapters, set, defaultColor = 'white', onDone }: { chapters: Chapter[]; set?: Collection; defaultColor?: Color; onDone: () => void }) {
  const [name, setName] = useState(set?.name ?? '');
  const [color, setColor] = useState<Color>(set?.color ?? defaultColor);
  const [picked, setPicked] = useState<Set<string>>(new Set(set?.chapterIds ?? []));
  const options = chapters.filter((c) => c.color === color);
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };
  const save = async () => {
    const ids = options.filter((c) => picked.has(c.id)).map((c) => c.id);
    if (set) await updateCollection(set.id, { name: name.trim() || set.name, chapterIds: ids });
    else await createCollection(name, color, ids);
    onDone();
  };
  return (
    <div className="panel col collection-editor takes-green" style={{ gap: 10 }}>
      <div className="row">
        <input placeholder="Name, e.g. “November open”" value={name} onChange={(e) => setName(e.target.value)} style={{ minWidth: 240 }} autoFocus />
        {!set && (
          <select value={color} onChange={(e) => setColor(e.target.value as Color)}>
            <option value="white">White</option>
            <option value="black">Black</option>
          </select>
        )}
      </div>
      {options.length === 0 ? (
        <p className="muted small">No {colorName(color)} chapters yet.</p>
      ) : (
        <div className="collection-picks">
          {options.map((c) => (
            <label key={c.id} className="check">
              <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} />
              {c.name}
            </label>
          ))}
        </div>
      )}
      <div className="row">
        <button className="primary small" onClick={save} disabled={!options.some((c) => picked.has(c.id))}>
          {set ? 'Save' : 'Create'}
        </button>
        <button className="small ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- import */

export function ImportPanel({ repId, onClose }: { repId: string; onClose: () => void }) {
  const rep = useLiveQuery(() => db.repertoires.get(repId), [repId]);
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panelRef.current?.scrollIntoView({ block: 'start' });
  }, [repId]);
  const [text, setText] = useState('');
  const [study, setStudy] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  const run = async (pgn: string) => {
    setBusy(true);
    setResult(null);
    setErrors([]);
    try {
      const r = await importPgn(repId, pgn);
      setResult(`Imported ${r.games} game(s)/chapter(s): ${r.mineAdded} new move${r.mineAdded === 1 ? '' : 's'} to learn.`);
      setErrors(r.errors);
    } catch (e) {
      setErrors([friendlyError(e, 'your openings')]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel takes-green" ref={panelRef} style={{ scrollMarginTop: 12 }}>
      <div className="row">
        <h2>Import into “{rep?.name}”</h2>
        <span className="spacer" />
        <button className="ghost" onClick={onClose}>
          ✕
        </button>
      </div>
      <p className="muted">
        Paste PGN (variations and comments are kept), upload a .pgn file, or pull a public Lichess study. Moves merge into the chapter;
        transpositions are joined automatically.
      </p>
      <div className="col">
        <textarea rows={6} placeholder="1. e4 c5 2. Nf3 (2. c3 d5) d6 3. d4 ..." value={text} onChange={(e) => setText(e.target.value)} />
        <div className="row">
          <button className="primary" disabled={busy || !text.trim()} onClick={() => run(text)}>
            Import PGN
          </button>
          <label className="btn">
            Upload .pgn
            <input
              type="file"
              accept=".pgn,text/plain"
              style={{ display: 'none' }}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) run(await f.text());
              }}
            />
          </label>
          <span className="spacer" />
          <input placeholder="https://lichess.org/study/…" value={study} onChange={(e) => setStudy(e.target.value)} style={{ minWidth: 260 }} />
          <button
            disabled={busy || !study.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                await run(await fetchLichessStudy(study));
              } catch (e) {
                setErrors([friendlyError(e, 'Lichess for the study')]);
                setBusy(false);
              }
            }}
          >
            Import study
          </button>
        </div>
        {result && <div className="note">{result}</div>}
        {errors.length > 0 && (
          <div className="error">
            {errors.slice(0, 8).map((e, i) => (
              <div key={i}>{e}</div>
            ))}
            {errors.length > 8 && <div>…and {errors.length - 8} more</div>}
          </div>
        )}
      </div>
    </div>
  );
}
