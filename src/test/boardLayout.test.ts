import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/db';
import { getSettings, updateSettings } from '../db/settings';
import { mergeSettings, patchSettings } from '../lib/settingsMerge';
import { BOARD_LAYOUTS } from '../components/BoardButtons';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe('the board buttons layout', () => {
  it('is compact until one is picked: nothing changes for settings saved before it', async () => {
    const s = await getSettings();
    expect([s.boardLayout, s.boardLayoutPicked]).toEqual(['compact', false]);
    await updateSettings({ thumbRight: true });
    expect((await getSettings()).boardLayout).toBe('compact');
  });

  it('keeps the one picked', async () => {
    await updateSettings({ boardLayout: 'named', boardLayoutPicked: true });
    const s = await getSettings();
    expect([s.boardLayout, s.boardLayoutPicked]).toEqual(['named', true]);
  });

  it('is synced like the thumb: picked on the computer, the phone gets it, its own thumb choice kept', () => {
    const computer = patchSettings(undefined, undefined, { boardLayout: 'bar', boardLayoutPicked: true }, 20);
    const phone = patchSettings(undefined, undefined, { thumbRight: true }, 10);
    const m = mergeSettings(phone, 10, computer, 20);
    expect([m.boardLayout, m.boardLayoutPicked, m.thumbRight]).toEqual(['bar', true, true]);
  });

  it('offers three, each with a name and a line', () => {
    expect(BOARD_LAYOUTS.map((l) => l.id)).toEqual(['compact', 'bar', 'named']);
    for (const l of BOARD_LAYOUTS) expect(l.name && l.line).toBeTruthy();
  });
});
