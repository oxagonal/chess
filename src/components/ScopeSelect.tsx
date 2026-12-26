import { useEffect, useMemo, useRef, useState } from 'react';
import { ALL_SCOPE, colorName, colorsWithChapters, repertoireScopeId } from '../db/scopes';
import { byName, chapterPosition } from '../lib/chapters';
import { compactLine } from '../lib/chess';
import { organize } from '../lib/organize';
import { useChapterGraphs } from '../hooks';
import { useOpeningIndex } from './ChapterTree';
import type { Chapter, Collection } from '../lib/types';

/** The first scope worth showing: all of the first color that has chapters. */
export function defaultScope(chapters: readonly Chapter[]): string | undefined {
  return colorsWithChapters(chapters)[0];
}

/** What a scope is called (the picker's button). */
function scopeName(value: string, chapters: readonly Chapter[], collections: readonly Collection[]): string {
  if (value === ALL_SCOPE) return 'All chapters';
  if (value === 'white' || value === 'black') return `All ${colorName(value)} chapters`;
  const set = collections.find((r) => repertoireScopeId(r.id) === value);
  if (set) return set.name;
  return chapters.find((c) => c.id === value)?.name ?? 'Choose…';
}

/**
 * Pick what a page looks at: every chapter (both colors), all of a color's chapters, a repertoire, or
 * one chapter. All chapters is offered once you have chapters of both colors (with one color it's the
 * same as that color's), or when it's already picked. Our own list, like the builder's chapter switcher: a
 * box to find a chapter, then everything, your repertoires and the chapters by color, first move and opening,
 * each with its moves.
 */
export function ScopeSelect({
  value,
  onChange,
  chapters,
  collections,
}: {
  value: string;
  onChange: (scopeId: string) => void;
  chapters: readonly Chapter[];
  collections: readonly Collection[];
}) {
  const [open, setOpen] = useState(false);
  // Opened near the screen's right edge (the map page's header): the list opens leftward, toward the page.
  const [leftward, setLeftward] = useState(false);
  const [filter, setFilter] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const graphs = useChapterGraphs();
  const names = useOpeningIndex();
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
  const colors = colorsWithChapters(chapters);
  const all = colors.length > 1 || value === ALL_SCOPE;
  // Each chapter's opening (its moves), and the chapters of each color by first move and opening.
  const openings = useMemo(() => {
    const out = new Map<string, string>();
    for (const ch of chapters) {
      const g = graphs?.get(ch.id);
      if (g) out.set(ch.id, compactLine(chapterPosition(g, names, ch.name).moves.map((m) => m.san)));
    }
    return out;
  }, [chapters, graphs, names]);
  const byColor = useMemo(() => colors.map((color) => ({ color, groups: graphs ? organize(chapters, graphs, names, color) : [] })), [colors.join(), chapters, graphs, names]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (id: string) => {
    setOpen(false);
    setFilter('');
    if (id !== value) onChange(id);
  };
  const q = filter.trim().toLowerCase();
  const item = (id: string, name: string, line?: string) => (
    <button key={id} type="button" role="option" data-count="A chapter or repertoire" aria-selected={id === value} className={`cp-item ${id === value ? 'current' : ''}`} onClick={() => pick(id)} title={name}>
      <span className="cp-name">{name}</span>
      {line && <span className="cp-line">{line}</span>}
    </button>
  );
  const sets = [...collections].sort(byName).filter((r) => !q || r.name.toLowerCase().includes(q));
  return (
    <div className="scope-picker" ref={box}>
      <button
        type="button"
        className="scope-btn"
        onClick={() => {
          const r = box.current?.getBoundingClientRect();
          setLeftward(!!r && r.left + 340 > window.innerWidth - 12);
          setOpen(!open);
        }} aria-expanded={open} aria-haspopup="listbox" aria-label="What to look at">
        <span className="scope-btn-name">{scopeName(value, chapters, collections)}</span>
        <span className="chapter-switch-caret" aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className={`scope-pop chapters-panel ${leftward ? 'leftward' : ''}`} role="listbox" aria-label="What to look at">
          <input className="cp-filter" placeholder="Find a chapter" value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
          {!q && (
            <div className="cp-groups">
              <div>
                <div className="cp-label">Everything</div>
                {all && item(ALL_SCOPE, 'All chapters', 'both colors')}
                {colors.map((c) => item(c, `All ${colorName(c)} chapters`))}
              </div>
            </div>
          )}
          {sets.length > 0 && (
            <div>
              <div className="cp-label">Repertoires</div>
              {sets.map((r) => item(repertoireScopeId(r.id), r.name, colorName(r.color)))}
            </div>
          )}
          {byColor.map(({ color, groups }) => {
            const shown = groups
              .map((g) => ({ g, items: g.families.flatMap((f) => f.chapters.filter((c) => !q || c.chapter.name.toLowerCase().includes(q))) }))
              .filter((x) => x.items.length);
            if (!shown.length) return null;
            return (
              <div key={color} className="cp-groups">
                <div className="cp-label scope-color">{colorName(color)} chapters</div>
                {shown.map(({ g, items }) => (
                  <div key={g.firstMove} className="cp-group">
                    <div className="cp-family-name">{g.firstMove}</div>
                    {items.map((c) => item(c.chapter.id, c.chapter.name, openings.get(c.chapter.id)))}
                  </div>
                ))}
              </div>
            );
          })}
          {q && !sets.length && !byColor.some(({ groups }) => groups.some((g) => g.families.some((f) => f.chapters.some((c) => c.chapter.name.toLowerCase().includes(q))))) && (
            <div className="muted small">No chapter called that.</div>
          )}
        </div>
      )}
    </div>
  );
}
