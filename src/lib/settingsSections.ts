/**
 * Settings' sections (pages/Settings): the one long page split in five, one shown at a time, picked in the bar at
 * its top (#/settings?s=board). Each lists the ids of the parts in it, so a link to a part (#/settings?go=set-videos,
 * from Home's Getting started or the video finder) opens its section and scrolls to it.
 */
export const SETTINGS_SECTIONS = [
  { id: 'accounts', label: 'Accounts', parts: ['set-connections', 'set-sync', 'set-import'] },
  { id: 'training', label: 'Training', parts: ['set-training', 'set-rating', 'set-ratings-shown'] },
  { id: 'board', label: 'Board', parts: ['set-board', 'set-engine'] },
  { id: 'videos', label: 'Videos', parts: ['set-videos', 'yt-privacy'] },
  { id: 'data', label: 'Data', parts: ['set-data', 'set-about'] },
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]['id'];

/** The section to show: the one asked for (`s`), else the one with the part a link goes to (`go`), else the first. */
export function settingsSection(s?: string | null, go?: string | null): SettingsSection {
  const asked = SETTINGS_SECTIONS.find((x) => x.id === s);
  if (asked) return asked.id;
  const withPart = go ? SETTINGS_SECTIONS.find((x) => (x.parts as readonly string[]).includes(go)) : undefined;
  return (withPart ?? SETTINGS_SECTIONS[0]).id;
}
