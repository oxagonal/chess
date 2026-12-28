/**
 * Working out a position your lines don't have: the read by five factors (who has the better of material, king
 * safety, piece activity, the center and pawn structure), the engine's best moves to check it against, and a move
 * added to your file. For a game's review (PrepStep) and the Out of book exercise.
 */
import type { Chess } from 'chessops/chess';
import { db } from '../db/db';
import { addLine, gapTarget, setMoveComment } from '../db/repertoire';
import { playUci, type Color } from '../lib/chess';
import { FACTORS, forYou, type Read, type Side } from '../lib/outOfBook';
import { evalScore, type EngineLine } from '../services/engine';
import { formatEvalShort } from '../lib/review';
import { navigate } from '../router';

const SIDES: [Side, string][] = [
  ['you', 'You'],
  ['even', 'Even'],
  ['them', 'Them'],
];

/** The five factors as taps: who has the better of each (tap again to clear). */
export function FactorRead({ read, onChange }: { read: Read; onChange: (r: Read) => void }) {
  return (
    <div className="factor-read">
      {FACTORS.map((f) => (
        <div key={f} className="factor-row">
          <span className="small">{f}</span>
          <div className="segmented" role="group" aria-label={f}>
            {SIDES.map(([s, label]) => (
              <button key={s} className={`small ${read[f] === s ? 'active' : ''}`} onClick={() => onChange({ ...read, [f]: read[f] === s ? undefined : s })}>
                {label}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * An engine line's first move and evaluation: `score` from your side (to compare moves), `text` the
 * way every evaluation is written here, from White's side (+ White is better, − Black is better).
 */
export function engineMoves(pos: Chess, lines: readonly EngineLine[], color: Color): { uci: string; san: string; score: number; text: string }[] {
  return lines.flatMap((l) => {
    const uci = l.moves[0];
    const r = uci ? playUci(pos, uci) : undefined;
    if (!r) return [];
    const score = forYou(evalScore(l.eval), color);
    return [{ uci, san: r.san, score, text: formatEvalShort(l.eval) }];
  });
}

/**
 * Add your move in a position to your file, in the chapter whose lines lead there, with `note` as its
 * comment. 'chosen': no one chapter has it, so the builder opens there to choose (adding asks, or
 * starts the right chapter). `undo` takes back what was added.
 */
export async function addToFile(
  color: Color,
  path: readonly string[],
  fenKey: string,
  san: string,
  note?: string,
): Promise<{ where: 'added'; undo: () => Promise<void> } | { where: 'chosen' }> {
  const target = await gapTarget(color, path);
  if (target.id === 'white' || target.id === 'black') {
    navigate(`repertoire/${target.id}`, { line: [...target.line, san].join(' ') });
    return { where: 'chosen' };
  }
  const { undo } = await addLine(target.id, [...target.line, san]);
  if (note) {
    const m = await db.moves.where('[repId+fromKey]').equals([target.id, fenKey]).filter((x) => x.san === san).first();
    if (m) await setMoveComment(m.id, note);
  }
  return { where: 'added', undo };
}
