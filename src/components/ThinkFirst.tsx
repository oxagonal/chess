/**
 * Think first (András Tóth's way to review a game): Stockfish stays hidden. At each of your mistakes
 * and blunders you write down your candidate moves and calculate the line — on the board, each first
 * move a candidate, the moves after it your line (kept as side lines) — before you compare. Then:
 * Stockfish's move and line, how each candidate scores beside it, where your line parts from its best
 * play, and one tap for why you went wrong. Writing it first keeps you honest; the reasons, added up
 * over your games (the Games tab), show what to work on.
 */
import { useState } from 'react';
import { db } from '../db/db';
import { updateSettings, useSettings } from '../db/settings';
import { formatLine, keyOf, moveNumberPrefix, playUci, type Color } from '../lib/chess';
import type { Chess } from 'chessops/chess';
import { formatEvalShort, JUDGEMENT_GLYPH, type Swing } from '../lib/review';
import { THINK_REASONS, VERDICT_LABEL, verdictOf, whereItParts, type MomentThought, type ThinkReason } from '../lib/thinkFirst';
import type { SavedLine } from '../lib/annotations';
import type { StoredGame } from '../lib/types';
import { compareMoment } from '../services/thinkFirst';

async function saveThought(gameId: string, ply: number, patch: Partial<MomentThought>) {
  const g = await db.games.get(gameId);
  if (!g) return;
  const prev = g.thinking?.[String(ply)] ?? {};
  await db.games.update(gameId, { thinking: { ...(g.thinking ?? {}), [String(ply)]: { ...prev, ...patch } } });
}

export function ThinkFirst({
  game,
  moments,
  hasReview,
  active,
  positions,
  sans,
  lines,
  you,
  onGo,
  more = 0,
  onMore,
}: {
  game: StoredGame;
  /** Your mistakes and blunders (from the computer review). */
  moments: Swing[];
  hasReview: boolean;
  /** The mistake the board is at (or in a line from), if any. */
  active?: number;
  positions: Chess[];
  sans: string[];
  lines: SavedLine[];
  you: Color;
  onGo: (ply: number) => void;
  /** More mistakes than the three biggest shown, and a way to show them. */
  more?: number;
  onMore?: () => void;
}) {
  const settings = useSettings();
  const thinking = game.thinking ?? {};
  const thought = (ply: number): MomentThought => thinking[String(ply)] ?? {};
  const done = moments.filter((m) => thought(m.ply).revealedAt).length;
  const label = (m: Swing) => `${moveNumberPrefix(m.ply, true)}${sans[m.ply] ?? ''}${m.judgement ? JUDGEMENT_GLYPH[m.judgement] : ''}`;
  const next = moments.find((m) => !thought(m.ply).revealedAt && m.ply !== active);

  if (!settings.reviewThinkFirst)
    return (
      <div className="think-first off row small">
        <span className="muted">Think first is off: Stockfish shows everything.</span>
        <button className="linklike small" onClick={() => void updateSettings({ reviewThinkFirst: true })}>
          Turn it on
        </button>
      </div>
    );

  const m = active !== undefined ? moments.find((x) => x.ply === active) : undefined;
  return (
    <div className="think-first col">
      <div className="row">
        <b>Think first</b>
        <span className="muted small">{hasReview ? (moments.length ? `${done} of ${moments.length} done` : 'no mistakes or blunders') : ''}</span>
        <span className="spacer" />
        {!game.engineShown ? (
          <button className="small ghost" title="See Stockfish everywhere in this game (the evaluations, the best moves, the computer review)" onClick={() => void db.games.update(game.id, { engineShown: Date.now() })}>
            Show Stockfish
          </button>
        ) : (
          <button className="small ghost" title="Hide Stockfish again in this game" onClick={() => void db.games.update(game.id, { engineShown: 0 })}>
            Hide Stockfish
          </button>
        )}
      </div>
      {!hasReview ? (
        <div className="muted small">
          Analyze the game first (Computer review; the results stay hidden): it finds your mistakes and blunders, for you to think through
          before you see what Stockfish says.
        </div>
      ) : !moments.length ? (
        <div className="muted small">Stockfish found no mistakes or blunders of yours in this game.</div>
      ) : (
        <div className="think-moments">
          {moments.map((x) => (
            <button key={x.ply} className={`chip small ${x.ply === active ? 'active' : ''} ${thought(x.ply).revealedAt ? 'done' : ''}`} onClick={() => onGo(x.ply)}>
              {thought(x.ply).revealedAt ? '✓ ' : ''}
              {label(x)}
            </button>
          ))}
          {more > 0 && onMore && (
            <button className="linklike small" onClick={onMore} title="Your three biggest mistakes are here (as in Noël Studer's quick review); show the smaller ones too">
              +{more} more
            </button>
          )}
        </div>
      )}
      {m && <Moment key={m.ply} game={game} m={m} thought={thought(m.ply)} pos={positions[m.ply]} played={sans[m.ply]} lines={lines.filter((l) => l.from === m.ply)} you={you} />}
      {m && thought(m.ply).revealedAt && next && (
        <button className="small" style={{ alignSelf: 'flex-start' }} onClick={() => onGo(next.ply)}>
          Next: {label(next)} →
        </button>
      )}
      {!m && hasReview && moments.length > 0 && done < moments.length && (
        <div className="muted small">Go to one of your mistakes above. Before you look, write down your candidate moves and calculate each line.</div>
      )}
    </div>
  );
}

function Moment({ game, m, thought, pos, played, lines, you }: { game: StoredGame; m: Swing; thought: MomentThought; pos: Chess; played: string; lines: SavedLine[]; you: Color }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [note, setNote] = useState(thought.note ?? '');
  const [wrong, setWrong] = useState(thought.wrong ?? '');
  const [works, setWorks] = useState(thought.works ?? '');
  const what = m.judgement === 'blunder' ? 'a blunder' : 'a mistake';
  // A comment you wrote on the move before (the scoresheet's), shown with what you write here.
  const earlier = game.annotations?.[String(m.ply)]?.comment?.trim();
  const moveNo = moveNumberPrefix(m.ply, true);
  const compare = async (withLines: string[][]) => {
    setBusy(true);
    setError(undefined);
    try {
      const r = await compareMoment(keyOf(pos), withLines, m.best);
      if (!r) throw new Error("Stockfish couldn't look at this position just now. Try again.");
      await saveThought(game.id, m.ply, { revealedAt: Date.now(), candidates: r.candidates, best: r.best, note: note.trim() || undefined });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const noteBox = (
    <textarea
      className="think-note"
      rows={2}
      placeholder={`Why did you play ${played}? What did you see, what were you going for?`}
      value={note}
      onChange={(e) => setNote(e.target.value)}
      onBlur={() => void saveThought(game.id, m.ply, { note: note.trim() || undefined })}
    />
  );

  if (!thought.revealedAt)
    return (
      <div className="think-moment col">
        <div>
          <b>
            {moveNo}
            {played}
          </b>{' '}
          was {what}. Before you look: what are your candidate moves, and what happens after each?
        </div>
        <div className="muted small">
          Play each candidate on the board, and the moves you calculate after it (theirs too). Each first move is a candidate; the rest is your line.
          Take your time, as if it were the game.
        </div>
        {lines.length > 0 ? (
          <ul className="think-lines">
            {lines.map((l) => (
              <li key={l.id} className="mono small">
                {formatLine(l.sans, m.ply)}
              </li>
            ))}
          </ul>
        ) : (
          <div className="small warn-text">No candidates yet: play your first one on the board.</div>
        )}
        {earlier && <div className="small muted">Your comment on this move: “{earlier}”</div>}
        {noteBox}
        {error && <div className="error small">{error}</div>}
        <div className="row" style={{ gap: 8 }}>
          <button className="primary small" disabled={busy || !lines.length} onClick={() => void compare(lines.map((l) => l.sans))} title={lines.length ? 'See what Stockfish says about your candidates' : 'Write down at least one candidate first'}>
            {busy ? 'Asking Stockfish…' : 'Compare with Stockfish'}
          </button>
          {!lines.length && (
            <button className="linklike small" disabled={busy} onClick={() => void compare([])}>
              I've no idea, show me
            </button>
          )}
        </div>
      </div>
    );

  const best = thought.best;
  const bestSan = best?.line[0];
  return (
    <div className="think-moment col">
      <div>
        <b>
          {moveNo}
          {played}
        </b>{' '}
        was {what}. Stockfish: <b>{best?.line.length ? formatLine(best.line, m.ply) : m.best ? playUci(pos, m.best)?.san : '?'}</b>
        {best?.eval && <span className="muted"> ({formatEvalShort(best.eval)})</span>}
      </div>
      {thought.candidates?.length ? (
        <ul className="think-lines">
          {thought.candidates.map((c, i) => {
            const v = c.eval && best?.eval ? verdictOf(c.eval, best.eval, you) : undefined;
            const same = c.line[0] === bestSan;
            const parts = whereItParts(c.line, same ? best!.line : (c.engine ?? []));
            return (
              <li key={i} className="small">
                <span className="mono">{formatLine(c.line, m.ply)}</span>
                <div className={v ? (v.verdict === 'bad' ? 'warn-text' : v.verdict === 'playable' ? 'muted' : 'good-text') : 'muted'}>
                  {same ? '✓ Stockfish’s move' : v ? VERDICT_LABEL[v.verdict] : 'not checked'}
                  {c.eval && ` (${formatEvalShort(c.eval)})`}
                </div>
                {parts && (
                  <div className="muted">
                    {parts.whose === 'them' ? (
                      <>
                        You expected <b>{parts.yours}</b>; Stockfish answers <b>{parts.engine}</b>.
                      </>
                    ) : (
                      <>
                        Then you'd play <b>{parts.yours}</b>; Stockfish prefers <b>{parts.engine}</b>.
                      </>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="muted small">You compared without writing a candidate.</div>
      )}
      {thought.note && (
        <div className="small muted">
          Why you played {played}: “{thought.note}”
        </div>
      )}
      <textarea
        className="think-note"
        rows={2}
        placeholder={`Why is ${played} wrong?`}
        value={wrong}
        onChange={(e) => setWrong(e.target.value)}
        onBlur={() => void saveThought(game.id, m.ply, { wrong: wrong.trim() || undefined })}
      />
      {bestSan && bestSan !== played && (
        <textarea
          className="think-note"
          rows={2}
          placeholder={`Why does ${bestSan} work?`}
          value={works}
          onChange={(e) => setWorks(e.target.value)}
          onBlur={() => void saveThought(game.id, m.ply, { works: works.trim() || undefined })}
        />
      )}
      <div className="col" style={{ gap: 4 }}>
        <span className="small">Why did you go wrong here?</span>
        <div className="think-reasons">
          {THINK_REASONS.map((r) => (
            <button key={r.key} className={`chip small ${thought.reason === r.key ? 'active' : ''}`} onClick={() => void saveThought(game.id, m.ply, { reason: thought.reason === r.key ? undefined : (r.key as ThinkReason) })}>
              {r.label}
            </button>
          ))}
        </div>
        {thought.reason && <div className="muted small">{THINK_REASONS.find((r) => r.key === thought.reason)!.tip}</div>}
      </div>
    </div>
  );
}
