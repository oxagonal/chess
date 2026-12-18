import { updateSettings, useSettings } from '../db/settings';

/**
 * Which thumb the phone's buttons are for: the main ones go on that side of a bottom row, and when the
 * board is made small enough, the move strip (the builder, training) or the buttons (the game review) stand
 * beside it on that side. (One choice for training, puzzles, the builder and the game review.)
 */
export function ThumbChoice({ className = '' }: { className?: string }) {
  const right = useSettings().thumbRight;
  return (
    <div className={`row thumb-choice ${className}`}>
      <span>Buttons for your</span>
      <span className="segmented" role="group" aria-label="Which thumb the buttons are for">
        <button type="button" className={`small ${right ? '' : 'active'}`} aria-pressed={!right} onClick={() => updateSettings({ thumbRight: false })}>
          Left thumb
        </button>
        <button type="button" className={`small ${right ? 'active' : ''}`} aria-pressed={right} onClick={() => updateSettings({ thumbRight: true })}>
          Right thumb
        </button>
      </span>
    </div>
  );
}
