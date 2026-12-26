/**
 * The profile the speed check runs on (scripts/speed.cjs): two years of made-up use (homeSeed's `heavy`) with the
 * sample profile on top of it, so every view has something to show. A page of its own in the check's build.
 */
import { seedSample } from '../../src/dev/seed';
import * as endSeed from '../../src/dev/endSeed';
import { updateSettings } from '../../src/db/settings';
import { seed } from './homeSeed';

const w = window as unknown as { __seed: () => Promise<unknown>; __end: (fn: string, args: unknown[]) => Promise<string> };
w.__seed = async () => {
  const counts = await seed('heavy');
  const s = await seedSample();
  await updateSettings({ hideGettingStarted: true, boardLayoutPicked: true, autoAnalyze: false });
  return { counts, s };
};
/** A finished session written, and the way to its page (as phone-overflow's openEnd does on the dev server). */
w.__end = async (fn, args) => {
  await endSeed.seedHistory();
  return (endSeed as unknown as Record<string, (...a: unknown[]) => Promise<string>>)[fn](...args);
};
