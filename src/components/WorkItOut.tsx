/**
 * Work it out: where a game left your lines, a read of the position by five factors (who has the
 * better of material, king safety, piece activity, the center and pawn structure), your plan in a
 * sentence, then the engine's best moves to check it against — and your move added to your file
 * with the read as its note (the one-move rule). Learn picks a move up only where the position is as
 * common as your goal, so a rare one stays in your file without being drilled.
 */
import { useState } from 'react';
import type { Chess } from 'chessops/chess';
import { db } from '../db/db';
import { addLine, gapTarget, setMoveComment } from '../db/repertoire';
import { playUci, type Color } from '../lib/chess';
import { FACTORS, forYou, readText, type Read, type Side } from '../lib/outOfBook';
import { evalScore, type EngineLine } from '../services/engine';
import { formatEvalShort } from '../lib/review';
import { bestMoves } from '../services/outOfBook';
import { navigate } from '../router';
import { friendlyError } from '../lib/friendlyError';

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

export function WorkItOut({
  color,
  pos,
  fenKey,
  path,
  played,
  onOpen,
}: {
  color: Color;
  /** The position (your move), its key, and the moves to it. */
  pos: Chess;
  fenKey: string;
  path: readonly string[];
  /** What you played there in the game. */
  played?: string;
  /** Opening it: show that position on the board. */
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState<Read>({});
  const [plan, setPlan] = useState('');
  const [lines, setLines] = useState<EngineLine[] | 'busy' | 'none'>();
  const [added, setAdded] = useState<string>();
  const [error, setError] = useState<string>();
  if (!open)
    return (
      <button
        className="small"
        title="Read the position by five factors, write your plan, then check it with the engine"
        onClick={() => {
          setOpen(true);
          onOpen?.();
        }}
      >
        Work it out
      </button>
    );
  const check = async () => {
    setLines('busy');
    const l = await bestMoves(fenKey, 3).catch(() => []);
    setLines(l.length ? l : 'none');
  };
  const best = Array.isArray(lines) ? engineMoves(pos, lines, color) : [];
  const add = async (san: string) => {
    setError(undefined);
    try {
      if ((await addToFile(color, path, fenKey, san, readText(read, plan))).where === 'added') setAdded(san);
    } catch (e) {
      setError(friendlyError(e, 'your openings'));
    }
  };
  return (
    <div className="work-it-out">
      <div className="small">
        <b>Work it out.</b> <span className="muted">Who has the better of each? Then your plan: attack what they have, build on what you have.</span>
      </div>
      <FactorRead read={read} onChange={setRead} />
      <textarea rows={2} value={plan} onChange={(e) => setPlan(e.target.value)} placeholder="e.g. their center is all they have: hit it with ...c5" />
      {lines === undefined && (
        <button className="small" onClick={() => void check()}>
          Check with the engine
        </button>
      )}
      {lines === 'busy' && <div className="muted small">Asking the engine…</div>}
      {lines === 'none' && <div className="muted small">No engine evaluation here right now.</div>}
      {best.length > 0 && (
        <>
          <div className="small">
            Engine:{' '}
            {best.map((m, i) => (
              <span key={m.uci}>
                {i ? ' · ' : ''}
                <b>{m.san}</b> {m.text}
              </span>
            ))}
            {played && !best.some((m) => m.san === played) && <span className="muted"> (you played {played})</span>}
          </div>
          {!added && (
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <button className="primary small" onClick={() => void add(best[0].san)}>
                Add {best[0].san} to your file
              </button>
              {played && played !== best[0].san && (
                <button className="small" onClick={() => void add(played)}>
                  Add {played} (what you played)
                </button>
              )}
            </div>
          )}
        </>
      )}
      {added && (
        <div className="good-text small">
          ✓ {added} is in your file{readText(read, plan) ? ', with your read as its note' : ''}. It's only drilled if the position is as common as your goal.
        </div>
      )}
      {error && <div className="warn-text small">{error}</div>}
    </div>
  );
}
