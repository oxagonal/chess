/**
 * Your chess time for a planner of yours (Settings → Accounts → Share your chess time): minutes a day for the last five
 * weeks and the week's plan, kept in your account and read with a code of its own. Sent after a sync, when this device has
 * what the others recorded too. The week's hours go both ways: whichever of Plan and the planner changed them last.
 */
import { db } from '../db/db';
import { getSettings, settingChangedAt, updateSettings } from '../db/settings';
import { chessDays } from '../lib/chessTime';
import { addDays, dayStart } from '../lib/plan';
import type { ChessDay, ChessPlan } from '../worker/account';
import { AccountError, endChessTime, saveChessTime } from './account';
import { accountSession, onSynced } from './cloudSync';

const DAYS = 35;

async function recentDays(): Promise<Record<string, ChessDay>> {
  const from = addDays(dayStart(Date.now()), 1 - DAYS);
  const [activity, games] = await Promise.all([db.activity.where('start').aboveOrEqual(from).toArray(), db.games.where('playedAt').aboveOrEqual(from).toArray()]);
  return chessDays(activity, games);
}

async function weekPlan(): Promise<ChessPlan> {
  const { weeklyMinutes, planSlots } = await getSettings();
  return {
    minutes: Math.min(6000, Math.max(0, Math.round(weeklyMinutes))),
    at: await settingChangedAt('weeklyMinutes'),
    slots: planSlots
      .filter((x) => /^\d\d:\d\d$/.test(x.time) && x.minutes >= 1)
      .slice(0, 100)
      .map(({ id, day, time, minutes, task }) => ({ id, day, time, minutes: Math.min(1440, Math.round(minutes)), task })),
  };
}

/** The planner changed the week's hours after you did. */
async function takeHours(mine: ChessPlan, kept: ChessPlan | undefined): Promise<void> {
  if (!kept || kept.at <= mine.at || kept.minutes === mine.minutes) return;
  // (Unless you changed them again while it was being sent.)
  if ((await settingChangedAt('weeklyMinutes')) === mine.at) await updateSettings({ weeklyMinutes: kept.minutes });
}

/** What was last sent from here, and when. */
let sent = '';
let sentAt = 0;
/** With nothing new to send, ask this often whether the planner changed the week's hours. */
const ASK_MS = 10 * 60_000;

/** Send the days and plan if they changed since, and take the planner's hours. Nothing unless it's shared. */
export async function publishChessTime(): Promise<void> {
  const acc = accountSession();
  const { timeKey } = await getSettings();
  if (!acc || !timeKey) return;
  const days = await recentDays();
  const plan = await weekPlan();
  const content = `${acc.id}|${timeKey}|${JSON.stringify([days, plan])}`;
  if (content === sent && Date.now() - sentAt < ASK_MS) return;
  try {
    const { plan: kept } = await saveChessTime(acc.session, days, plan);
    sent = content;
    sentAt = Date.now();
    await takeHours(plan, kept);
  } catch (e) {
    // Not shared any more (the account was deleted and made again): Settings offers it afresh.
    if (e instanceof AccountError && e.status === 404) await updateSettings({ timeKey: '' });
  }
}

/** Start sharing. */
export async function shareChessTime(): Promise<void> {
  const acc = accountSession();
  if (!acc) return;
  const { key } = await saveChessTime(acc.session, await recentDays(), await weekPlan(), true);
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
