/**
 * What a game says to work on, filled in by the app: each of your mistakes with what it was (lib/slipPattern) and the
 * part of your training it belongs to, sorted as a lesson's positions are (lib/lessonPart). A review lists them once
 * you've answered them, and the Plan tab counts them over a month to suggest what to study. Pure.
 */
import { LESSON_PARTS, PART_LABEL, type LessonPart } from './lessonPart';
import { PATTERN_SAYS, type Mistake } from './slipPattern';
import type { StudyTopic } from './types';

/** The part a mistake belongs to: undefined when the review can't tell what it was. */
export function mistakePart({ how, pattern, phase }: Pick<Mistake, 'how' | 'pattern' | 'phase'>): LessonPart | undefined {
  if (pattern?.endsWith(':mate')) return 'tactics';
  if (phase === 'endgame') return 'endgames';
  // (Wherever the game still counts as the opening: at move 18, with a side's pieces at home, a bishop given away is calculation.)
  if (how === 'allowed' || how === 'missed' || how === 'miscalc') return 'tactics';
  if (phase === 'opening') return 'openings';
  return how === 'positional' ? 'positional' : undefined;
}

const HOW_SAYS: Partial<Record<Mistake['how'], string>> = {
  allowed: 'you allowed their tactic',
  missed: 'you missed your tactic',
  miscalc: 'you miscalculated',
  positional: 'nothing lost by force: a worse plan',
};

/** What a mistake was, in a few words ("you walked into a fork"): undefined when the review can't tell. */
export const mistakeSays = (m: Pick<Mistake, 'how' | 'pattern'>): string | undefined => (m.pattern ? PATTERN_SAYS[m.pattern] : HOW_SAYS[m.how]);

/** Your mistakes by the part of your training they belong to. */
export type PartCounts = Partial<Record<LessonPart, number>>;

export function countParts(mistakes: Iterable<Pick<Mistake, 'how' | 'pattern' | 'phase'>>): PartCounts {
  const out: PartCounts = {};
  for (const m of mistakes) {
    const p = mistakePart(m);
    if (p) out[p] = (out[p] ?? 0) + 1;
  }
  return out;
}

/** What your games say to study. */
export interface WorkOn {
  /** Each part and how many of your mistakes belong to it, most first. */
  parts: { part: LessonPart; label: string; n: number }[];
  /** The topic of study with the most of them (a tie: your current focus). Tactics isn't one: it's a third of its own. */
  topic?: StudyTopic;
  topicMistakes: number;
}

export function workOn(counts: PartCounts, current?: StudyTopic): WorkOn {
  const parts = LESSON_PARTS.flatMap((part) => (counts[part] ? [{ part, label: PART_LABEL[part], n: counts[part] }] : [])).sort((a, b) => b.n - a.n);
  const topics = parts.filter((p) => p.part !== 'tactics');
  const top = topics.find((p) => p.part === current && p.n === topics[0].n) ?? topics[0];
  return { parts, topic: top?.part as StudyTopic | undefined, topicMistakes: top?.n ?? 0 };
}
