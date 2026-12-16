/**
 * After a deploy, a tab still running the old version can't load the old version's lazily loaded files
 * (the builder's studio): Cloudflare only serves the new ones. The fix is a reload into the new version,
 * done by itself, once (not again within a minute, so a real network failure doesn't reload forever).
 */
const KEY = 'chess-prep:staleReload';

/** Is this the browser failing to load one of the app's own files (Chrome, Safari, Firefox wording)? */
export function isStaleChunkError(error: unknown): boolean {
  const msg = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|ChunkLoadError/i.test(msg);
}

/** Reload into the new version, unless it was just tried. True if it's reloading. */
export function reloadForNewVersion(now = Date.now()): boolean {
  try {
    const last = Number(sessionStorage.getItem(KEY));
    if (last && now - last < 60_000) return false;
    sessionStorage.setItem(KEY, String(now));
  } catch {
    return false; // no way to tell a loop from a first try: leave it to the Reload button
  }
  window.location.reload();
  return true;
}
