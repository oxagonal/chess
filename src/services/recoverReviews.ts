/**
 * One-time repair: game reviews lost in sync. Until the fix in lib/syncMerge (mergeGame), a game
 * downloaded on one device after you'd reviewed it on another came out "newer" and replaced the
 * reviewed copy, dropping "done", your takeaways and what to work on. GitHub keeps every earlier
 * version of the sync gist, so this goes back through the last few weeks of them and puts back what
 * your games are missing — once per device, after a sync, before the next one sends it everywhere.
 */
import { db } from '../db/db';
import type { StoredGame } from '../lib/types';
import { decode, gh, MANIFEST } from './gist';
import { syncAccount } from './cloudSync';

const DONE_KEY = 'chess-prep:recoveredGameReviews';
const FIELDS = ['reviewedAt', 'takeaways', 'workOn', 'annotations', 'lines', 'review', 'liveEvals', 'bestLines', 'thinking'] as const;
type Field = (typeof FIELDS)[number];
const DAY = 86_400_000;
/** How far back: versions of the gist, and the games in them. */
const VERSIONS_DAYS = 21;
const MAX_VERSIONS = 60;
/** Versions read through the API (each is the whole database): fewer. */
const MAX_API_VERSIONS = 12;

const done = () => {
  try {
    return !!localStorage.getItem(DONE_KEY);
  } catch {
    return true;
  }
};

/** What a game is missing that an older copy had (only fields this copy never had). */
export function missingFrom(local: StoredGame, older: StoredGame): Partial<StoredGame> {
  const patch: Partial<Record<Field, unknown>> = {};
  for (const k of FIELDS) if (local[k] === undefined && older[k] !== undefined) patch[k] = older[k];
  return patch as Partial<StoredGame>;
}

async function raw(url: string): Promise<string | undefined> {
  const res = await fetch(url).catch(() => undefined);
  return res?.ok ? res.text() : undefined;
}

/** Put back reviews the sync dropped. Resolves with how many games got something back. */
export async function recoverGameReviews(): Promise<number> {
  const acc = syncAccount();
  if (done() || !acc?.login) return 0;
  const now = Date.now();
  const local = new Map((await db.games.where('playedAt').aboveOrEqual(now - (VERSIONS_DAYS + 31) * DAY).toArray()).map((g) => [g.id, g]));
  const months = new Set([...local.values()].map((g) => new Date(g.playedAt).toISOString().slice(0, 7)));
  const commits = await gh<{ version: string; committed_at: string }[]>(acc.token, `/gists/${acc.gistId}/commits?per_page=100`);
  const patches = new Map<string, Partial<StoredGame>>();
  // Newest first: the latest copy that had something wins. Each version's files are read by their raw
  // address (only the manifest and the games); if that doesn't work, through the API (the whole version).
  let viaApi = 0;
  for (const c of commits.filter((x) => now - Date.parse(x.committed_at) < VERSIONS_DAYS * DAY).slice(0, MAX_VERSIONS)) {
    const base = `https://gist.githubusercontent.com/${acc.login}/${acc.gistId}/raw/${c.version}/`;
    let file = async (name: string) => raw(base + name);
    let mfText = await file(MANIFEST);
    if (!mfText && viaApi < MAX_API_VERSIONS) {
      viaApi++;
      const g = await gh<{ files: Record<string, { content?: string; truncated?: boolean; raw_url?: string }> }>(acc.token, `/gists/${acc.gistId}/${c.version}`).catch(() => undefined);
      if (!g) continue;
      file = async (name) => {
        const f = g.files[name];
        if (!f) return undefined;
        return !f.truncated && f.content !== undefined ? f.content : f.raw_url ? raw(f.raw_url) : undefined;
      };
      mfText = await file(MANIFEST);
    }
    if (!mfText) continue;
    let groups: Record<string, { enc: 'gzip-base64' | 'json'; files: string[] }>;
    try {
      groups = (JSON.parse(mfText) as { groups?: typeof groups }).groups ?? {};
    } catch {
      continue;
    }
    for (const [group, { enc, files }] of Object.entries(groups)) {
      if (!group.startsWith('games.') || group.endsWith('.tombs') || !months.has(group.slice('games.'.length))) continue;
      const parts = await Promise.all(files.map(file));
      if (parts.some((p) => p === undefined)) continue;
      let rows: StoredGame[];
      try {
        rows = JSON.parse(await decode(parts.join(''), enc)) as StoredGame[];
      } catch {
        continue;
      }
      for (const r of rows) {
        const g = local.get(r.id);
        if (!g) continue;
        const patch = { ...missingFrom(g, r), ...(patches.get(r.id) ?? {}) };
        if (Object.keys(patch).length) patches.set(r.id, patch);
      }
    }
  }
  for (const [id, p] of patches) await db.games.update(id, p);
  try {
    localStorage.setItem(DONE_KEY, String(now));
  } catch {
    /* it runs again next time: harmless */
  }
  return patches.size;
}
