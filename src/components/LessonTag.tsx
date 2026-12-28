/**
 * A lesson position's tag: the part of your training it belongs to (lib/lessonPart). The app picks it; a tap changes it.
 * A middlegame position not answered yet only says "Middlegame": tactics or not would be a hint.
 */
import { MoreMenu } from './ui';
import { LESSON_PARTS, PART_LABEL, type LessonPart, type PartTag } from '../lib/lessonPart';

export function LessonTag({ tag, onPick }: { tag: PartTag; /** Undefined: the app's pick again. */ onPick: (p: LessonPart | undefined) => void }) {
  return (
    <MoreMenu
      label={`Tagged ${tag.label}. Change it`}
      triggerClass="ghost lesson-tag"
      trigger={
        <>
          {tag.label} <span aria-hidden>▾</span>
        </>
      }
    >
      {!tag.part && <p className="muted small lesson-tag-why">Tactics or positional shows once you’ve answered it, so it’s no hint.</p>}
      {LESSON_PARTS.map((p) => (
        <button key={p} role="menuitemradio" aria-checked={p === tag.part} onClick={() => onPick(p)}>
          {PART_LABEL[p]}
          {p === tag.part && <span className="good-text">✓</span>}
        </button>
      ))}
      {tag.yours && <button onClick={() => onPick(undefined)}>Let the app pick</button>}
    </MoreMenu>
  );
}
