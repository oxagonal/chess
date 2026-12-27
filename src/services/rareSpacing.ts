/**
 * One-time: rarer moves are spaced wider from now on (lib/rareMoves), and the ones already learned get the wait they'd
 * have had if they always were, so what's piled up of them goes at once instead of being reviewed one last time. Only
 * later, never sooner. Runs once (the note that it ran syncs), after this device is up to date with the others and
 * once it's known how often your lines come up.
 */
import { db } from '../db/db';
import { getSettings } from '../db/settings';
import { colorRuns, spacingFor } from '../db/spacing';
import { isRare, laterAt } from '../lib/rareMoves';
import { State } from '../lib/srs';

export const RARE_SPACING_KEY = 'migration:rareSpacing';

/** How many moves it moved, or undefined when it ran before or can't yet. */
export async function spaceRareMoves(): Promise<number | undefined> {
  if (await db.kv.get(RARE_SPACING_KEY)) return undefined;
  const settings = await getSettings();
  const runs = await colorRuns();
  const srs = await spacingFor(settings);
  return db.transaction('rw', [db.cards, db.kv], async () => {
    const cards = (await db.cards.toArray()).filter((c) => c.state === State.Review);
    if (!cards.length || cards.some((c) => !runs[c.color])) return undefined;
    const wider = settings.rareRetention < settings.requestRetention;
    const later = wider ? cards.flatMap((c) => (isRare(c, runs[c.color]) ? (laterAt(c, srs(c)) ?? []) : [])) : [];
    await db.cards.bulkPut(later);
    await db.kv.put({ key: RARE_SPACING_KEY, value: { at: Date.now(), count: later.length } });
    return later.length;
  });
}
