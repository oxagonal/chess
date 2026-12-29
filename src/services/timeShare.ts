/**
 * Your chess time for a planner of yours (Settings → Accounts → Share your chess time): minutes a day for the last five
 * weeks, kept in your account and read with a code of its own. Sent after a sync, when this device has what the
 * others recorded too, and only if it changed.
 */
import { db } from '../db/db';
import { getSettings, updateSettings } from '../db/settings';
import { chessDays } from '../lib/chessTime';
import { addDays, dayStart } from '../lib/plan';
import type { ChessDay } from '../worker/account';
import { AccountError, endChessTime, saveChessTime } from './account';
import { accountSession, onSynced } from './cloudSync';

const DAYS = 35;

async function recentDays(): Promise<Record<string, ChessDay>> {
  const from = addDays(dayStart(Date.now()), 1 - DAYS);
  const [activity, games] = await Promise.all([db.activity.where('start').aboveOrEqual(from).toArray(), db.games.where('playedAt').aboveOrEqual(from).toArray()]);
  return chessDays(activity, games);
}

/** What was last sent from here. */
let sent = '';

/** Send the days if they changed since. Nothing unless it's shared. */
export async function publishChessTime(): Promise<void> {
  const acc = accountSession();
  const { timeKey } = await getSettings();
  if (!acc || !timeKey) return;
  const days = await recentDays();
  const content = `${acc.id}|${timeKey}|${JSON.stringify(days)}`;
  if (content === sent) return;
  try {
    await saveChessTime(acc.session, days);
    sent = content;
  } catch (e) {
    // Not shared any more (the account was deleted and made again): Settings offers it afresh.
    if (e instanceof AccountError && e.status === 404) await updateSettings({ timeKey: '' });
  }
}

/** Start sharing. */
export async function shareChessTime(): Promise<void> {
  const acc = accountSession();
  if (!acc) return;
  const { key } = await saveChessTime(acc.session, await recentDays(), true);
  await updateSettings({ timeKey: key });
}

/** Stop: the code stops working. */
export async function stopChessTime(): Promise<void> {
  const acc = accountSession();
  if (!acc) return;
  await endChessTime(acc.session);
  await updateSettings({ timeKey: '' });
}

/** The code the planner reads it with. */
export function chessTimeCode(timeKey: string | undefined): string | undefined {
  const acc = accountSession();
  return acc && timeKey ? `${acc.id}.${timeKey}` : undefined;
}

export function startTimeShare(): void {
  onSynced(() => void publishChessTime().catch(() => {}));
}
