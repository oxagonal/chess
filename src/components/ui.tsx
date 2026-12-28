import { useEffect, useLayoutEffect, useRef, useState, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { Color } from '../lib/chess';
import { moveNumberPrefix } from '../lib/chess';

export function ColorPill({ color }: { color: Color }) {
  return <span className={`pill ${color}`}>{color === 'white' ? 'White' : 'Black'}</span>;
}

/** Where one color's part of a page of both colors starts (All chapters: White's, then Black's). */
export function ColorHead({ color }: { color: Color }) {
  return (
    <h2 className="color-head">
      <span className={`color-swatch ${color}`} aria-hidden />
      {color === 'white' ? 'White' : 'Black'}
    </h2>
  );
}

export function Stat({ value, label, hint }: { value: ReactNode; label: string; hint?: string }) {
  return (
    <div className="stat" title={hint}>
      <div className="v">{value}</div>
      <div className="l">{label}</div>
    </div>
  );
}

export function WdlBar({ white, draws, black }: { white: number; draws: number; black: number }) {
  const total = white + draws + black || 1;
  const w = (white / total) * 100;
  const d = (draws / total) * 100;
  const b = (black / total) * 100;
  const label = (x: number) => (x >= 12 ? `${Math.round(x)}%` : '');
  // In a narrow bar (a phone's explorer) only the big parts keep their number (styles.css).
  const size = (x: number) => (x >= 25 ? 'l' : 's');
  return (
    <div className="wdl" title={`White ${w.toFixed(0)}% · Draw ${d.toFixed(0)}% · Black ${b.toFixed(0)}%`}>
      <div className="w" data-size={size(w)} style={{ width: `${w}%` }}>{label(w)}</div>
      <div className="d" data-size={size(d)} style={{ width: `${d}%` }}>{label(d)}</div>
      <div className="b" data-size={size(b)} style={{ width: `${b}%` }}>{label(b)}</div>
    </div>
  );
}

export interface LineItem {
  san: string;
  className?: string;
  title?: string;
  /** The move's note, shown inline after it like a PGN comment. */
  note?: string;
}

/** Clickable "1. e4 c5 2. Nf3" rendering. `current` = number of plies shown (0 = start). */
export function LineView({
  items,
  current,
  onSelect,
  startPly = 0,
  editor,
}: {
  items: LineItem[];
  current?: number;
  onSelect?: (plies: number) => void;
  startPly?: number;
  /** Rendered after the current move, in place of its note (the builder's inline note editor). */
  editor?: ReactNode;
}) {
  if (!items.length) return <span className="muted">Starting position</span>;
  return (
    <div className="line">
      {items.map((it, i) => {
        const ply = startPly + i;
        // After a note, Black's move gets its number again ("2... Nf6"), as in PGN.
        const prefix = moveNumberPrefix(ply, i === 0 || (!!items[i - 1].note && current !== i));
        const isCurrent = current === i + 1;
        return (
          <span key={i} style={{ display: 'contents' }}>
            {prefix && <span className="num">{prefix}</span>}
            <span className={`mv ${isCurrent ? 'current' : ''} ${it.className ?? ''}`} title={it.title} onClick={() => onSelect?.(i + 1)}>
              {it.san}
            </span>
            {isCurrent && editor
              ? editor
              : it.note && (
                  <span className="mv-note" title="Click to edit" onClick={() => onSelect?.(i + 1)}>
                    {it.note}
                  </span>
                )}
          </span>
        );
      })}
    </div>
  );
}

/** Percentage with more precision for small values: 40.0%, 4.25%, 0.43%. */
export function fmtPct(p: number): string {
  const x = p * 100;
  if (x >= 99.95) return '100%';
  if (x >= 10) return `${x.toFixed(1)}%`;
  if (x >= 1) return `${x.toFixed(2)}%`;
  if (x <= 0) return '0%';
  return `${x.toPrecision(2)}%`;
}

// One formatter for every date (making one per call is slow — a table of games calls it per row).
const DATE_FORMAT = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
export function fmtDate(ts: number): string {
  return DATE_FORMAT.format(new Date(ts));
}

export function timeAgo(ts: number): string {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });

/** Short counts: 21, 5.8K, 1.4M. */
export function shortCount(n: number): string {
  return compact.format(n);
}

/** "today", "yesterday", "5 days ago", "1 month ago", "3 years ago" (calendar days). */
export function agoLabel(ts: number, now = Date.now()): string {
  const day = (t: number) => {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  };
  const days = Math.round((day(now) - day(ts)) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 31) return `${days} days ago`;
  const months = Math.floor(days / 30.44);
  if (months < 12) return `${months} month${months === 1 ? '' : 's'} ago`;
  const years = Math.floor(days / 365.25);
  return `${years} year${years === 1 ? '' : 's'} ago`;
}

/** agoLabel for narrow columns: "today", "3d", "5w", "2mo", "1y". */
export function agoShort(ts: number, now = Date.now()): string {
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(ts).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return 'today';
  if (days < 14) return `${days}d`;
  if (days < 61) return `${Math.floor(days / 7)}w`;
  if (days < 365) return `${Math.floor(days / 30.44)}mo`;
  return `${Math.floor(days / 365.25)}y`;
}

export function ProgressBar({ value }: { value: number }) {
  return (
    <div className="progress">
      <div style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} />
    </div>
  );
}

/**
 * The head of a top-level page, the same everywhere: the way back (a page under another, as Out of book under
 * Openings), the title, small things beside it (`extra`: a ? or a count), the page's main action on the right, and
 * an optional line under it.
 */
export function PageHeader({
  title,
  sub,
  action,
  extra,
  back,
  className = '',
}: {
  title: ReactNode;
  sub?: ReactNode;
  action?: ReactNode;
  extra?: ReactNode;
  back?: { href: string; label: string };
  className?: string;
}) {
  return (
    <header className={`page-head ${className}`}>
      <div className="page-head-row">
        {back && (
          <a className="btn small ghost page-back" href={back.href} title={`Back to ${back.label}`} aria-label={`Back to ${back.label}`}>
            ‹<span className="page-back-word"> {back.label}</span>
          </a>
        )}
        <h1>{title}</h1>
        {extra}
        {action && <div className="page-head-action">{action}</div>}
      </div>
      {sub && <p className="muted page-sub">{sub}</p>}
    </header>
  );
}

/**
 * The button hierarchy. `primary` is the screen's one next step: the filled green with white text, at most one per
 * screen. `secondary` is the plain button, for any other choice. `ghost` is a quiet one (no fill until hovered).
 */
export type ButtonKind = 'primary' | 'secondary' | 'ghost';
function buttonClass(kind: ButtonKind, small: boolean | undefined, className: string): string {
  return [kind === 'secondary' ? '' : kind, small ? 'small' : '', className].filter(Boolean).join(' ');
}
export function Button({ kind = 'secondary', small, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: ButtonKind; small?: boolean }) {
  return <button {...rest} className={buttonClass(kind, small, className) || undefined} />;
}
/** A link that looks like a Button (it goes to another page). */
export function ButtonLink({ kind = 'secondary', small, className = '', ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { kind?: ButtonKind; small?: boolean }) {
  return <a {...rest} className={`btn ${buttonClass(kind, small, className)}`.trim()} />;
}

/**
 * A chip: a short piece of text in a pill. Three kinds, told apart at a glance:
 * - a label (only children): says what something is ("Beginner", "from your game"); no hover, it does nothing;
 * - a link (`href` or `onClick`): opens something, so it ends in a › and lights up under the pointer;
 * - a status (`tone`): a tinted chip (Solved, Lost, a warning), no hover.
 */
export type ChipTone = 'good' | 'bad' | 'warn' | 'info';
export function Chip({
  children,
  href,
  onClick,
  tone,
  title,
  className = '',
}: {
  children: ReactNode;
  href?: string;
  onClick?: () => void;
  tone?: ChipTone;
  title?: string;
  className?: string;
}) {
  if (href !== undefined || onClick) {
    const inner = (
      <>
        <span className="chip-text">{children}</span>
        <span className="chip-go" aria-hidden>
          ›
        </span>
      </>
    );
    const cls = `chip chip-link ${className}`.trim();
    return href !== undefined ? (
      <a className={cls} href={href} title={title} onClick={onClick}>
        {inner}
      </a>
    ) : (
      <button type="button" className={cls} title={title} onClick={onClick}>
        {inner}
      </button>
    );
  }
  return (
    <span className={`chip ${tone ? `chip-${tone}` : ''} ${className}`.replace(/\s+/g, ' ').trim()} title={title}>
      {children}
    </span>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

/** Lets a wide table scroll sideways inside its panel instead of widening the whole page (phones). */
export function TableWrap({ children }: { children: ReactNode }) {
  return <div className="table-wrap">{children}</div>;
}

/**
 * A group in a ⋯ menu that opens and closes in place (the menu stays open), to keep a long menu short: its
 * items show under its name while it's open.
 */
export function MenuGroup({ label, children, open: startOpen = false }: { label: ReactNode; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <>
      <button
        className={`menu-group ${open ? 'open' : ''}`}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
      >
        <span>{label}</span>
        <span className="menu-caret" aria-hidden="true">
          ›
        </span>
      </button>
      {open && <div className="menu-group-items">{children}</div>}
    </>
  );
}

/** A "⋯" button (or `trigger`, e.g. "Help") that opens a small menu of less-used actions. */
export function MoreMenu({ children, label = 'More actions', trigger = '⋯', triggerClass }: { children: ReactNode; label?: string; trigger?: ReactNode; triggerClass?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = pop.current;
    if (!open || !el) return;
    Object.assign(el.style, { position: '', top: '', bottom: '', left: '', right: '' });
    // It hangs from the button's right edge; near the left of a narrow screen that would push it
    // off-screen, so it hangs from the left edge instead.
    if (el.getBoundingClientRect().left < 8) Object.assign(el.style, { left: '0', right: 'auto' });
    // Inside something that scrolls (the move list's toolbar on a phone) it would be cut off: pin it to
    // the screen there instead, below the button (or above, if there's no room), until something scrolls.
    const r = el.getBoundingClientRect();
    let clipped = false;
    for (let a = el.parentElement; a && a !== document.body && !clipped; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      const b = a.getBoundingClientRect();
      clipped = r.top < b.top - 1 || r.bottom > b.bottom + 1 || r.left < b.left - 1 || r.right > b.right + 1;
    }
    if (!ref.current) return;
    const t = ref.current.getBoundingClientRect();
    // Past the screen's foot (a phone's review, its ⋯ under a big board), and it fits over the button: it opens upward.
    clipped ||= r.bottom > window.innerHeight - 8 && t.top - 6 - r.height >= 8;
    if (!clipped) return;
    const room = t.bottom + 6 + r.height <= window.innerHeight - 8 || t.top - 6 - r.height < 8;
    const top = room ? t.bottom + 6 : t.top - 6 - r.height;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - r.width - 8));
    Object.assign(el.style, { position: 'fixed', top: `${top}px`, bottom: 'auto', left: `${left}px`, right: 'auto' });
    const close = () => setOpen(false);
    // (Only once the button has moved: a scroll that was over as it opened, or another pane's, leaves it.)
    const scrolled = () => {
      const now = ref.current?.getBoundingClientRect();
      if (!now || Math.abs(now.top - t.top) > 1 || Math.abs(now.left - t.left) > 1) close();
    };
    window.addEventListener('scroll', scrolled, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', scrolled, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div className="menu" ref={ref}>
      <button className={`small menu-trigger ${triggerClass ?? ''}`} aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)}>
        {trigger}
      </button>
      {open && (
        <div className="menu-pop" role="menu" ref={pop} onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  );
}
