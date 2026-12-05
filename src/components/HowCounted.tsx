import { useState, type ReactNode } from 'react';

/**
 * An explanation kept out of the way: a small link ("How is this counted?") that opens it in place,
 * just under it. In a wrapping row the text takes a line of its own at the end of the row.
 */
export function HowCounted({ label = 'How is this counted?', children }: { label?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="linklike small how-link" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
      </button>
      {open && <div className="muted small how-text">{children}</div>}
    </>
  );
}
