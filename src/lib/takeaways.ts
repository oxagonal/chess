/**
 * What a reviewed game says to work on: tags chosen in the game review, shown beside the game on the
 * Games tab, and counted up on the Plan tab to suggest what to study. Pure: no DOM, no database.
 */
import type { StudyTopic } from './types';

/** Offered on every game; tags you add yourself follow them. */
export const WORK_ON_TAGS = [
  'Tactics',
  'Calculation',
  'Opening prep',
  'Opening trap',
  'Endgames',
  'Time management',
  'King safety',
  'Positional misunderstanding',
  'Converting',
  'Defending',
];

/** The built-in tags, then yours, then any on this game that are neither — each once. */
export function tagOptions(custom: readonly string[], onGame: readonly string[] = []): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of [...WORK_ON_TAGS, ...custom, ...onGame]) {
    const k = t.trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(t.trim());
  }
  return out;
}

/** The tags with `tag` added or removed (case doesn't matter), in the order of `order`. */
export function toggleTag(tags: readonly string[], tag: string, order: readonly string[]): string[] {
  const k = tag.trim().toLowerCase();
  const on = tags.some((t) => t.toLowerCase() === k);
  const next = on ? tags.filter((t) => t.toLowerCase() !== k) : [...tags, tag.trim()];
  const rank = (t: string) => {
    const i = order.findIndex((o) => o.toLowerCase() === t.toLowerCase());
    return i < 0 ? order.length : i;
  };
  return [...next].sort((a, b) => rank(a) - rank(b));
}

/**
 * The study topic a tag points to. Tactics, calculation and time management aren't study: they're the
 * tactics third and your games. Tags you made yourself don't point anywhere.
 */
export const TAG_TOPIC: Readonly<Record<string, StudyTopic>> = {
  'opening prep': 'openings',
  'opening trap': 'openings',
  endgames: 'endgames',
  'king safety': 'positional',
  'positional misunderstanding': 'positional',
  converting: 'positional',
  defending: 'positional',
};

/** What your reviews say to study. */
export interface TagFocus {
  /** Each tag and how many games have it, most first. */
  tags: [string, number][];
  /** The topic the most tags point to (ties: your current focus, else in this order), if any. */
  topic?: StudyTopic;
  /** Games tagged for that topic. */
  topicGames: number;
}

const TOPIC_ORDER: StudyTopic[] = ['openings', 'endgames', 'positional', 'other'];

/** Your games' Work-on tags, counted (once per game), and the study topic they point to. */
export function focusFromTags(games: readonly { workOn?: readonly string[] }[], current?: StudyTopic): TagFocus {
  const tags = new Map<string, { label: string; n: number }>();
  const topics = new Map<StudyTopic, number>();
  for (const g of games) {
    const seen = new Set<string>();
    const hit = new Set<StudyTopic>();
    for (const raw of g.workOn ?? []) {
      const k = raw.trim().toLowerCase();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      const t = tags.get(k) ?? { label: raw.trim(), n: 0 };
      t.n++;
      tags.set(k, t);
      if (TAG_TOPIC[k]) hit.add(TAG_TOPIC[k]);
    }
    for (const t of hit) topics.set(t, (topics.get(t) ?? 0) + 1);
  }
  let topic: StudyTopic | undefined;
  let topicGames = 0;
  for (const t of current ? [current, ...TOPIC_ORDER] : TOPIC_ORDER) {
    const n = topics.get(t) ?? 0;
    if (n > topicGames) [topic, topicGames] = [t, n];
  }
  return { tags: [...tags.values()].sort((a, b) => b.n - a.n).map((t) => [t.label, t.n]), topic, topicGames };
}
