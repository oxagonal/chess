/**
 * The phone stop check's copy of your stop rule, kept up to date by Tabiya, which the check at
 * /api/stop reads each time you open the Chess.com app — so it follows the rule you set here, from any
 * device. Signed in with Lichess, it's kept in your account next to your synced data (its link carries
 * a key of its own). It holds only the rule and your Chess.com / Lichess names, so its link gives nothing
 * else away.
 */
import { accountSession } from './cloudSync';
import { saveAccountStopRule } from './account';
import { updateSettings, type AppSettings } from '../db/settings';
import { normalRule, type StopRuleDoc } from '../lib/stopRule';

const LAST_KEY = 'chess-prep:stopRulePublished';

/** What the check reads. */
export function stopRuleDoc(s: Pick<AppSettings, 'stopRule' | 'chesscomUsername' | 'lichessUsername'>): StopRuleDoc {
  return { ...normalRule(s.stopRule), chesscom: s.chesscomUsername.trim() || undefined, lichess: s.lichessUsername.trim() || undefined };
}

/** The link the Shortcut calls: your rule from your account (`id`: your lowercased Lichess username). */
export function accountStopCheckLink(id: string, key: string): string {
  return `${location.origin}/api/stop?acct=${id.toLowerCase()}/${key}`;
}

/** The same check with the rule in the link itself (no sync): changing the rule means a new link. */
export function plainStopCheckLink(s: Pick<AppSettings, 'stopRule' | 'chesscomUsername' | 'lichessUsername'>): string {
  const d = stopRuleDoc(s);
  const p = new URLSearchParams();
  if (d.chesscom) p.set('cc', d.chesscom);
  if (d.lichess) p.set('li', d.lichess);
  p.set('games', String(d.games));
  p.set('losses', String(d.losses));
  p.set('drop', String(d.drop));
  p.set('ontime', d.onTime ? '1' : '0');
  return `${location.origin}/api/stop?${p}`;
}

/** The link of your check: from your account with sync on (`login`; undefined until its copy is made), or with the rule in it. */
export function stopCheckLink(s: AppSettings, sync: { connected: boolean; login?: string }): string | undefined {
  if (!sync.connected) return plainStopCheckLink(s);
  return s.stopKey && sync.login ? accountStopCheckLink(sync.login, s.stopKey) : undefined;
}

/** What the stop watcher is handed: the link's query (undefined: no username to look at). */
export function stopCheckQuery(s: AppSettings, sync: { connected: boolean; login?: string }): string | undefined {
  if (!s.chesscomUsername.trim() && !s.lichessUsername.trim()) return undefined;
  return new URL(stopCheckLink(s, sync) ?? plainStopCheckLink(s)).search.slice(1);
}

const lastWritten = () => {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
};
const noteWritten = (v: string) => {
  try {
    localStorage.setItem(LAST_KEY, v);
  } catch {
    /* written again next time */
  }
};

/**
 * Write your rule to your account (making its copy the first time — `create`), if it changed since this
 * device last wrote it. Needs device sync. Its key is saved in your (synced) settings, so every device updates
 * the same one. Someone with a link from when sync went through a GitHub gist (`stopGist`) gets the account's
 * copy by itself (the link changes: paste it in the Shortcut again).
 */
export async function publishStopRule(s: AppSettings, opts: { create?: boolean } = {}): Promise<string | undefined> {
  const acc = accountSession();
  if (!acc || (!s.stopKey && !s.stopGist && !opts.create)) return undefined;
  const doc = stopRuleDoc(s);
  const content = `acct:${acc.id}|${s.stopKey ?? ''}|${JSON.stringify(doc)}`;
  if (s.stopKey && lastWritten() === content) return s.stopKey;
  const { key } = await saveAccountStopRule(acc.session, doc);
  if (key !== s.stopKey) await updateSettings({ stopKey: key });
  noteWritten(`acct:${acc.id}|${key}|${JSON.stringify(doc)}`);
  return key;
}
