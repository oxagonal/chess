import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SETTINGS_SECTIONS, settingsSection } from '../lib/settingsSections';

/** Every source file under src/ (not the tests). */
function sources(dir = join(__dirname, '..')): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === 'test' ? [] : sources(p);
    return /\.tsx?$/.test(f) ? [p] : [];
  });
}

describe("Settings' sections", () => {
  it('are five, in the order the bar shows them', () => {
    expect(SETTINGS_SECTIONS.map((s) => s.label)).toEqual(['Accounts', 'Training', 'Board', 'Videos', 'Data']);
  });

  it('opens the one asked for, else the one with the part a link goes to, else Accounts', () => {
    expect(settingsSection('board')).toBe('board');
    expect(settingsSection(null, 'set-videos')).toBe('videos');
    expect(settingsSection(undefined, 'yt-privacy')).toBe('videos');
    expect(settingsSection(null, 'set-sync')).toBe('accounts');
    expect(settingsSection('data', 'set-videos')).toBe('data');
    expect(settingsSection('nonsense', 'nothing')).toBe('accounts');
    expect(settingsSection()).toBe('accounts');
  });

  it('has a section for every part a link in the app goes to (#/settings?go=…)', () => {
    const gone = new Set<string>();
    for (const f of sources()) for (const m of readFileSync(f, 'utf8').matchAll(/['"]settings['"],\s*\{\s*go:\s*['"]([\w-]+)['"]/g)) gone.add(m[1]);
    expect(gone.size).toBeGreaterThan(0);
    const parts = new Set(SETTINGS_SECTIONS.flatMap((s) => [...s.parts] as string[]));
    for (const id of gone) expect(parts, id).toContain(id);
  });

  it("has every part it lists on the page (each id is an element's in Settings or its panels)", () => {
    const text = sources()
      .filter((f) => /Settings\.tsx|SyncPanel|YouTubeSettings|AboutPanel/.test(f))
      .map((f) => readFileSync(f, 'utf8'))
      .join('\n');
    for (const s of SETTINGS_SECTIONS) for (const id of s.parts) expect(text, id).toContain(`id="${id}"`);
  });
});
