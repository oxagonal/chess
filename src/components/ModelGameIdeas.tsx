/**
 * What a model game teaches, in two or three ideas (Andras Toth's reflection after each game: the plan your side
 * plays for, a typical move or break, a motif you won't forget): a box for each, one more as you fill them.
 */
import { useRef } from 'react';

const PROMPTS = [
  { label: 'The plan', placeholder: 'What your side plays for: e.g. pressure on h7 and f7' },
  { label: 'A typical move, break or maneuver', placeholder: 'e.g. g4 to win the pawn back; the f5 break if their king stays in the middle' },
  { label: 'A motif to remember', placeholder: 'e.g. Bd5 hitting f7; the sacrifice on g6; the endgame is good for you' },
];

/** At least three boxes; one more once those are all written in (a fourth idea, if the game has one). */
export const ideaBoxes = (ideas: readonly string[]) => {
  const n = Math.max(PROMPTS.length, ideas.length + (ideas.length >= PROMPTS.length && ideas.every((x) => x.trim()) ? 1 : 0));
  return Array.from({ length: n }, (_, i) => ideas[i] ?? '');
};

export function IdeasFields({ ideas, onChange, onBlur }: { ideas: readonly string[]; onChange: (ideas: string[]) => void; onBlur?: () => void }) {
  const boxes = ideaBoxes(ideas);
  const refs = useRef<(HTMLTextAreaElement | null)[]>([]);
  return (
    <div className="col mg-ideas-fields" style={{ gap: 6 }}>
      {boxes.map((text, i) => (
        <label key={i} className="field" data-typing-with>
          <span>
            {i + 1}. {PROMPTS[i]?.label ?? 'Another idea'}
          </span>
          <textarea
            ref={(el) => {
              refs.current[i] = el;
            }}
            rows={2}
            value={text}
            placeholder={PROMPTS[i]?.placeholder ?? ''}
            onChange={(e) => onChange(boxes.map((x, j) => (j === i ? e.target.value.replace(/\n/g, ' ') : x)))}
            onBlur={onBlur}
            onKeyDown={(e) => {
              e.stopPropagation();
              // (One idea a box: Enter goes on to the next.)
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                refs.current[i + 1]?.focus();
              }
            }}
          />
        </label>
      ))}
    </div>
  );
}
