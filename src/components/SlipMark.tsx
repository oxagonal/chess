import { JUDGEMENT_GLYPH, type Judgement } from '../lib/review';

const WORD: Record<Judgement, string> = { inaccuracy: 'An inaccuracy', mistake: 'A mistake', blunder: 'A blunder' };

/**
 * A mistake's mark as a small tile: ??, ? or ?! until it's won back, then a green ! in its place. `flip` turns it
 * over once, as it's won back (with reduced motion it's just the !).
 */
export function SlipMark({ judgement, won = false, flip = false, title }: { judgement?: Judgement; won?: boolean; flip?: boolean; title?: string }) {
  const was = judgement && JUDGEMENT_GLYPH[judgement];
  if (!won && !judgement) return null;
  const says = title ?? (won ? `Won back${was ? ` (it was ${was})` : ''}` : `${WORD[judgement!]}, not won back yet`);
  if (won && flip && judgement)
    return (
      <span className="slip-turn" role="img" aria-label={says} title={says}>
        <span className={`slip-mark ${judgement}`}>{was}</span>
        <span className="slip-mark won">!</span>
      </span>
    );
  return (
    <span className={`slip-mark ${won ? 'won' : judgement}`} role="img" aria-label={says} title={says}>
      {won ? '!' : was}
    </span>
  );
}
