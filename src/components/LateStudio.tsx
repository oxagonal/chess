import { late } from '../lib/late';

/** The computer's panes (dockview), their code fetched once: when the app has been up for a moment, or when they're first opened. Phones never fetch it. */
export const Studio = late(() => import('./Studio').then((m) => m.Studio), <div className="muted small">Loading…</div>);
