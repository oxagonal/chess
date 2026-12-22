/**
 * Study, a third of your training under the 1/3 rule, and its parts: Openings (your repertoire),
 * Positional (pawn structures and their plans) and Endgames. Each part is a page of its own; the Study
 * tab in the bar opens a menu of them (above the bar on a phone, under it on a computer), so the bar
 * keeps its six tabs. #/study lists them too.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { loadDueCount } from '../db/training';
import { endgameDue } from '../services/exercises';
import { useNow } from '../hooks';
import { NAV_ICONS } from './icons';
import { href, useRoute } from '../router';

function Svg({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

const PART_ICONS = {
  openings: NAV_ICONS.repertoire,
  // A pawn.
  positional: (
    <Svg>
      <circle cx="12" cy="6.5" r="2.8" />
      <path d="M9.5 10.5h5l1.5 6.5H8z" />
      <path d="M6.5 20.5h11" />
    </Svg>
  ),
  // A king.
  endgames: (
    <Svg>
      <path d="M12 2.5v4M10 4.5h4" />
      <path d="M8 20.5h8l1-6.5c1.6-.8 2.5-2.1 2.5-3.7 0-2-1.7-3.3-3.6-3.3-1.7 0-3.2 1-3.9 2.6-.7-1.6-2.2-2.6-3.9-2.6-1.9 0-3.6 1.3-3.6 3.3 0 1.6.9 2.9 2.5 3.7z" />
    </Svg>
  ),
};

export type StudyPartId = keyof typeof PART_ICONS;

export const STUDY_PARTS: { id: StudyPartId; label: string; text: string; start: string; paths: string[] }[] = [
  { id: 'openings', label: 'Openings', text: 'Your repertoire: build it, train it, how much of your games it covers', start: href('repertoire'), paths: ['repertoire', 'train', 'model', 'outofbook', 'linesmap'] },
  { id: 'positional', label: 'Positional', text: 'The pawn structures your games reach, and their plans', start: href('positional'), paths: ['positional'] },
  { id: 'endgames', label: 'Endgames', text: 'Drills against perfect defense, and the endgames from your games', start: href('endgames'), paths: ['endgames'] },
];

/** The part of Study a page belongs to (by the first part of its address), if any. */
export function studyPartOf(top: string): StudyPartId | undefined {
  return STUDY_PARTS.find((p) => p.paths.includes(top))?.id;
}

type Counts = Record<StudyPartId, number>;

function PartList({ counts, hrefOf, current, onPick }: { counts: Counts; hrefOf: (id: string, start: string) => string; current?: string; onPick?: () => void }) {
  return (
    <div className="study-parts" role="menu">
      {STUDY_PARTS.map((p) => (
        <a key={p.id} role="menuitem" className={`study-part k-${p.id} ${current === p.id ? 'current' : ''}`} href={hrefOf(p.id, p.start)} onClick={onPick}>
          <span className="study-part-icon">{PART_ICONS[p.id]}</span>
          <span className="study-part-text">
            <b>{p.label}</b>
            <span className="muted small">{p.text}</span>
          </span>
          {counts[p.id] > 0 && <span className="badge due">{counts[p.id]}</span>}
        </a>
      ))}
    </div>
  );
}

/** The Study tab in the bar: a menu of its parts. */
export function StudyMenu({ active, counts, hrefOf, current }: { active: boolean; counts: Counts; hrefOf: (id: string, start: string) => string; current?: string }) {
  // Where the menu opens: under the tab (a computer), or null for above the bar (a phone, by CSS).
  const [open, setOpen] = useState<{ top: number; left: number } | null | false>(false);
  const box = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const route = useRoute();
  // Closed by a tap elsewhere, Escape, or going to another page.
  useEffect(() => setOpen(false), [route]);
  useEffect(() => {
    if (open === false) return;
    const away = (e: Event) => !box.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const total = counts.openings + counts.positional + counts.endgames;
  const toggle = () => {
    if (open !== false) return setOpen(false);
    // (Out of the bar, which clips what hangs off it: the page's own layer.)
    const r = box.current?.getBoundingClientRect();
    const phone = window.matchMedia('(max-width: 700px)').matches;
    setOpen(phone || !r ? null : { top: r.bottom + 6, left: Math.max(8, Math.min(r.left, window.innerWidth - 328)) });
  };
  return (
    <span className="study-item" ref={box}>
      <a
        href={href('study')}
        className={active ? 'active' : ''}
        aria-current={active ? 'page' : undefined}
        aria-haspopup="menu"
        aria-expanded={open !== false}
        onClick={(e) => {
          e.preventDefault();
          toggle();
        }}
      >
        <span className="nav-icon">{NAV_ICONS.repertoire}</span>
        <span className="nav-label">Study</span>
        {total > 0 && <span className="badge due">{total}</span>}
      </a>
      {open !== false &&
        createPortal(
          <div ref={pop} className={`study-pop ${open ? 'under' : 'above-bar'}`} style={open ? { top: open.top, left: open.left } : undefined}>
            <PartList counts={counts} hrefOf={hrefOf} current={current} onPick={() => setOpen(false)} />
          </div>,
          document.body,
        )}
    </span>
  );
}

/** #/study: the parts, for when you land on the tab itself. */
export function StudyPage() {
  const now = useNow(60_000);
  const due = useLiveQuery(() => loadDueCount(now), [now]);
  const endgames = useLiveQuery(() => db.endgames.filter((p) => endgameDue(p, now)).count(), [now]);
  const notes = useLiveQuery(() => db.structureNotes.where('due').belowOrEqual(now).count(), [now]);
  return (
    <div className="col study-page" style={{ gap: 14 }}>
      <div className="col" style={{ gap: 4 }}>
        <h1 style={{ margin: 0 }}>Study</h1>
        <p className="muted lead" style={{ margin: 0 }}>
          A third of your training, one topic at a time (tactics and your games are the other two thirds). Openings at most a third of your study.
        </p>
      </div>
      <div className="panel">
        <PartList counts={{ openings: due ?? 0, positional: notes ?? 0, endgames: endgames ?? 0 }} hrefOf={(_, start) => start} />
      </div>
    </div>
  );
}
