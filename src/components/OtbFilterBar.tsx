/**
 * The explorer's OTB tab: which over-the-board games count, by rating band (the two players' average),
 * years and time control. One slim row of three menus, each a short checklist (none ticked: all).
 */
import { useEffect, useRef, useState } from 'react';
import { RATING_BANDS, TIME_CLASSES, YEAR_BANDS, type OtbFilter } from '../lib/otbExplorer';
import { updateSettings, useSettings } from '../db/settings';

const TIME_LABELS: Record<(typeof TIME_CLASSES)[number], string> = { classical: 'Classical', rapid: 'Rapid', blitz: 'Blitz' };

/** "All", one choice's label, "2200–2399 +1"… */
function summary(labels: string[], picked: number[]): string {
  if (!picked.length || picked.length === labels.length) return 'All';
  const sorted = [...picked].sort((a, b) => a - b);
  return sorted.length === 1 ? labels[sorted[0]] : `${labels[sorted[0]]} +${sorted.length - 1}`;
}

function Pick({ name, labels, picked, onChange }: { name: string; labels: string[]; picked: number[]; onChange: (next: number[]) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const toggle = (i: number) => onChange(picked.includes(i) ? picked.filter((x) => x !== i) : [...picked, i].sort((a, b) => a - b));
  return (
    <div className="otb-pick" ref={box}>
      <button className={`small ${picked.length ? 'set' : ''}`} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="muted">{name}</span> {summary(labels, picked)} ▾
      </button>
      {open && (
        <div className="otb-pop" role="group" aria-label={name}>
          {labels.map((l, i) => (
            <label key={l} className="check small">
              <input type="checkbox" checked={picked.includes(i)} onChange={() => toggle(i)} />
              {l}
            </label>
          ))}
          {picked.length > 0 && (
            <button className="link-btn small" onClick={() => onChange([])}>
              All
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function OtbFilterBar({ games }: { games?: number }) {
  const f: OtbFilter = useSettings().otbFilter;
  const set = (patch: Partial<OtbFilter>) => updateSettings({ otbFilter: { ...f, ...patch } });
  return (
    <div className="otb-bar">
      <Pick name="Rating" labels={RATING_BANDS.map((b) => b.label)} picked={f.ratings} onChange={(ratings) => set({ ratings })} />
      <Pick name="Years" labels={YEAR_BANDS.map((b) => b.label)} picked={f.years} onChange={(years) => set({ years })} />
      <Pick
        name="Time"
        labels={TIME_CLASSES.map((t) => TIME_LABELS[t])}
        picked={f.times.map((t) => TIME_CLASSES.indexOf(t))}
        onChange={(idx) => set({ times: idx.map((i) => TIME_CLASSES[i]) })}
      />
      {games !== undefined && <span className="muted small otb-of">of {games.toLocaleString()} games</span>}
    </div>
  );
}
