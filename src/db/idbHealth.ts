/**
 * Safari on iPhones and iPads sometimes loses the app's connection to its database (WebKit's IndexedDB
 * process ends while the app is in the background): every read then fails with "Attempt to get records
 * from database without an in-progress transaction" or "Connection to Indexed Database server lost",
 * though the data itself is fine. Reopening the database usually brings it back; failing that, a reload.
 */
import type Dexie from 'dexie';

export function isConnectionLost(e: unknown): boolean {
  const msg = `${(e as Error)?.name ?? ''} ${(e as Error)?.message ?? ''} ${String((e as { inner?: unknown })?.inner ?? '')}`;
  return /without an in-progress transaction|Indexed Database server lost|database connection is closing|Database deleted by request/i.test(msg);
}

/** Close and reopen the database (true: it answers again). */
export async function reopen(db: Dexie): Promise<boolean> {
  try {
    db.close();
    await db.open();
    await db.table('kv').count();
    return true;
  } catch {
    return false;
  }
}

const RELOAD_KEY = 'chess-prep:idbReloadAt';

/** Reload the page to get a fresh connection — at most once every ten minutes (no reload loops). */
export function reloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < 10 * 60_000) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    return false;
  }
  location.reload();
  return true;
}

/** Anywhere in the app: a lost connection is reopened, else the page reloads (once). */
export function watchConnection(db: Dexie) {
  let busy = false;
  const handle = async (e: unknown) => {
    if (busy || !isConnectionLost(e)) return;
    busy = true;
    try {
      if (!(await reopen(db))) reloadOnce();
    } finally {
      busy = false;
    }
  };
  window.addEventListener('unhandledrejection', (ev) => void handle(ev.reason));
  window.addEventListener('error', (ev) => void handle(ev.error ?? ev.message));
}
