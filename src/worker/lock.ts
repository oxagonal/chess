/**
 * The lock message. A web app can't lock another app, and iPhone's Shortcuts (iOS 27) can run something when a
 * notification comes in, but only lists apps from the App Store, not Tabiya. So with a stop the watcher also sends a
 * message to Bark (free, open source: https://github.com/Finb/Bark), which shows it as its own notification: an automation
 * on that starts a blocking app's profile (Foqos). Bark's server gets the title and a fixed sentence, nothing about the games.
 */
import type { Fetcher } from './stop';

/** What the automation looks for in the title. */
export const LOCK_TITLE = 'Time to stop';
/** A phone's key at Bark (the first part of the links it shows). */
export const isLockKey = (k: unknown): k is string => typeof k === 'string' && /^[A-Za-z0-9]{16,40}$/.test(k);

/** Send it: the answer's status (200: Bark has passed it on). */
export async function sendLock(key: string, body: string, fetcher: Fetcher): Promise<number> {
  const res = await fetcher('https://api.day.app/push', {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    // (Time-sensitive: it comes through a Focus.)
    body: JSON.stringify({ device_key: key, title: LOCK_TITLE, body, group: 'Tabiya', level: 'timeSensitive' }),
  });
  return res.status;
}
