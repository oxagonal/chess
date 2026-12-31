/**
 * The 3×3 review at one of the game's moments: your move, how long you took over it and the
 * engine's better move in a line, then the three whys and what you'll do next time — saved as you go,
 * shown under the move in the scoresheet. Skip a moment whose better move you can't see the point of
 * yet (a wrong lesson is worse than none), or swap it for another.
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Chess } from 'chessops/chess';
import { db } from '../db/db';
import { useSettings } from '../db/settings';
import { moveNumberPrefix, playSan, playUci } from '../lib/chess';
import { formatMoveTime } from '../lib/clocks';
import { levelChance, levelOf } from '../lib/levelChance';
import { formatEvalShort, JUDGEMENT_GLYPH, type Score } from '../lib/review';
import { guesses, NATURAL, tapWhy, whyLabel } from '../lib/whyPlayed';
import { WHY_REASONS, type Moment, type MomentThought, type WhyReason } from '../lib/threeWhys';
import type { StoredGame } from '../lib/types';
import type { Position } from 'chessops/chess';
import { insteadContext, type NoteMove } from '../lib/noteMoves';
import { NoteInput } from './NoteInput';
import { MoveIdea } from './MoveIdea';
import { NoteBox } from './NoteText';
import { SlipMark } from './SlipMark';
import { MoreMenu } from './ui';

/** Save one answer (in a transaction: two boxes left in quick succession mustn't undo each other). */
export async function saveThought(gameId: string, ply: number, patch: Partial<MomentThought>) {
  await db.transaction('rw', db.games, async () => {
    const g = await db.games.get(gameId);
    if (!g) return;
    const prev = g.thinking?.[String(ply)] ?? {};
    await db.games.update(gameId, { thinking: { ...(g.thinking ?? {}), [String(ply)]: { ...prev, ...patch } } });
  });
}

/**
 * Your one try at a better move at a moment: found or not. A miss also marks the moment's card, if it has one
 * already, to come before one that cost as much (a card made later is marked as it's made).
 */
export async function markFound(gameId: string, ply: number, found: boolean) {
  await saveThought(gameId, ply, { found });
  if (!found) {
    const id = `g:${gameId}:${ply}`;
    await db.transaction('rw', db.tacticCards, async () => {
      const c = await db.tacticCards.get(id);
      if (c?.game && !c.game.missed) await db.tacticCards.put({ ...c, game: { ...c.game, missed: true } });
    });
  }
}

export const LEVEL_TITLE =
  "White's win chance (a draw counts as half a win), from Lichess blitz and rapid games between players of about the two ratings in this game. It's what the evaluation is worth to people; which moves count as mistakes still goes by Stockfish's evaluation alone.";

type Field = 'note' | 'wrong' | 'works' | 'next';
const FIELDS: Field[] = ['note', 'wrong', 'works', 'next'];
/** Saved this long after you stop typing (as the takeaways are), and when you leave the box or the moment. */
const SAVE_AFTER_MS = 600;

/** A tap that mustn't take the cursor out of the box (the phone's keyboard would close). */
const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault();

export function ThreeWhys({
  game,
  m,
  best,
  stockfish,
  pos,
  played,
  took,
  wonBack = false,
  bestEval,
  playedEval,
  next,
  onNext,
  finish,
  compared = false,
  named = false,
  again,
  stepped = false,
  onStep,
  under,
  positions,
  orientation = 'white',
  onShowMove,
  thinking,
  onSave,
}: {
  /** The game the moment is in (its answers are kept with it), or none with `thinking` and `onSave` (an endgame try's). */
  game?: StoredGame;
  /** What's written at the moment, and where answers go, when it isn't a game's (an endgame try). */
  thinking?: MomentThought;
  onSave?: (patch: Partial<MomentThought>) => void;
  m: Moment;
  /** The better move (UCI): fixed while the moment is open, whatever a deeper search finds meanwhile. */
  best?: string;
  /** Stockfish's move when `best` is your own better one, and your move to set beside it (UCI). */
  stockfish?: { best: string; against: string };
  /** The position before your move. */
  pos: Chess;
  played: string;
  /** How long you took over the move (seconds), if the clocks say. */
  took?: number;
  /** Won back since the game: its mark is a green ! in place of the ??. */
  wonBack?: boolean;
  /** The evaluation with the better move, and after yours (White's view). */
  bestEval?: Score;
  playedEval?: Score;
  /** The next moment not done yet, to go to. */
  next?: { label: string; ply: number };
  onNext: (ply: number) => void;
  /** At the last moment (no next one): what ends the review ("Done reviewing"). */
  finish?: ReactNode;
  /** Your sealed move and Stockfish's are side by side just above: the line on top needn't name them again. */
  compared?: boolean;
  /** The move is named just above (the review's menu): the line on top says only how it went. */
  named?: boolean;
  /** A mistake you keep making, with the earlier ones ("4th time in a month"). */
  again?: ReactNode;
  /** One question at a time, with Next under your thumb (a phone, where the keyboard takes half the screen). Else all four are listed, one of them open. */
  stepped?: boolean;
  /** Then: another question picked, and what goes under the box, above the buttons at the foot. */
  onStep?: () => void;
  under?: (question: number) => ReactNode;
  /** The game's positions (for moves written with their number in an answer), the board's side, and showing an answer's move on the board. */
  positions?: readonly Position[];
  orientation?: 'white' | 'black';
  onShowMove?: (m: NoteMove) => void;
}) {
  const t = thinking ?? game?.thinking?.[String(m.ply)] ?? {};
  const latestSave = useRef(onSave);
  latestSave.current = onSave;
  const gameId = game?.id;
  const save = useCallback(
    (patch: Partial<MomentThought>) => (latestSave.current ? latestSave.current(patch) : gameId && void saveThought(gameId, m.ply, patch)),
    [gameId, m.ply],
  );
  // The evaluations beside the better move stay as they were too (a deeper search's go with its own move).
  const evals = useRef<{ best?: Score; played: Score } | undefined>(undefined);
  if (playedEval && (!evals.current || (!evals.current.best && bestEval))) evals.current = { best: bestEval, played: playedEval };
  const bestSan = best ? playUci(pos, best)?.san : undefined;
  const better = bestSan && bestSan !== played ? bestSan : undefined;
  const questions: { field: Field; text: string }[] = [
    { field: 'note', text: `Why did I play ${played}?` },
    { field: 'wrong', text: `Why isn't ${played} ideal?` },
    { field: 'works', text: better ? `Why is ${better} better?` : 'Why is the better move better?' },
    { field: 'next', text: 'Next time I will…' },
  ];

  // What you're typing, and what was saved last: saved a moment after you stop typing, when you leave
  // the box and when you leave the moment (switching to another app mid-answer loses nothing).
  const [drafts, setDrafts] = useState(() => Object.fromEntries(FIELDS.map((f) => [f, t[f] ?? ''])) as Record<Field, string>);
  const saved = useRef<Record<Field, string>>(Object.fromEntries(FIELDS.map((f) => [f, (t[f] ?? '').trim()])) as Record<Field, string>);
  const latest = useRef({ drafts, better: t.better, best });
  latest.current = { drafts, better: t.better, best };
  const flush = useCallback(() => {
    const { drafts: d, better: kept, best: b } = latest.current;
    const patch: Partial<MomentThought> = {};
    for (const f of FIELDS) {
      const v = d[f].trim();
      if (v === saved.current[f]) continue;
      patch[f] = v || undefined;
      saved.current[f] = v;
    }
    if (!Object.keys(patch).length) return;
    // Your answers are about this better move: it stays with them.
    if (!kept && b) patch.better = b;
    save(patch);
  }, [save]);
  useEffect(() => {
    const timer = setTimeout(flush, SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [drafts, flush]);
  useEffect(() => {
    // Switching to another app: now, not after the pause (a phone may not run it in the background).
    const hidden = () => document.visibilityState === 'hidden' && flush();
    document.addEventListener('visibilitychange', hidden);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      flush();
    };
  }, [flush]);
  const edit = (f: Field, v: string) => setDrafts((d) => ({ ...d, [f]: v }));
  // Moves in an answer: from after your move, or before it (the better move), or by their number in the game.
  const noteCtx = useMemo(() => {
    const after = playSan(pos, played)?.pos;
    const known = positions?.[m.ply] === pos ? m.ply : undefined;
    return { bases: after ? [after, pos] : [pos], ...(known !== undefined ? { basePlies: after ? [known + 1, known] : [known] } : {}), game: positions };
  }, [pos, played, positions, m.ply]);
  // (Why the better move is better: from after that move.)
  const betterCtx = useMemo(() => {
    const known = positions?.[m.ply] === pos ? m.ply : undefined;
    return insteadContext(pos, best, known, positions) ?? noteCtx;
  }, [pos, best, positions, m.ply, noteCtx]);
  const ctxOf = (f: Field) => (f === 'works' ? betterCtx : noteCtx);

  // What went wrong, in a tap (Why isn't it ideal?): words under it are optional. Its tip is a ready answer to
  // Next time I will… (one tap to use it).
  const [reason, setReason] = useState<WhyReason | undefined>(t.reason);
  const pick = (r: WhyReason) => {
    const v = reason === r ? undefined : r;
    setReason(v);
    save({ reason: v, ...(!t.better && best ? { better: best } : {}) });
  };
  const reasonChips = (
    <div className="row whys-reasons" role="group" aria-label="What went wrong">
      {WHY_REASONS.map((r) => (
        <button key={r.key} className={`small chip ${reason === r.key ? 'active' : ''}`} aria-pressed={reason === r.key} aria-label={r.label} title={`${r.label}. ${r.tip}`} onMouseDown={keepFocus} onClick={() => pick(r.key)}>
          {r.short}
        </button>
      ))}
    </div>
  );
  // Why you played it, in a tap: a few guesses from the board and from what you played next (lib/whyPlayed), never one
  // picked for you. A tap writes it in the box, where you can go on; again takes it out.
  const whys = useMemo(() => {
    const uci = playSan(pos, played)?.uci;
    if (!uci) return [];
    const at = positions?.[m.ply] === pos ? positions : undefined;
    const move = (ply: number) => (at?.[ply] && game?.sans[ply] ? playSan(at[ply], game.sans[ply])?.uci : undefined);
    const then = move(m.ply + 2);
    return [...guesses({ pos, uci, last: move(m.ply - 1), before: at?.[m.ply - 1], then: then ? { uci: then, pos: at![m.ply + 2] } : undefined }).map((w) => w.text), NATURAL];
  }, [pos, played, positions, game?.sans, m.ply]);
  const whyChips = whys.length > 0 && (
    <div className="row whys-reasons" role="group" aria-label={`Why did I play ${played}?`}>
      {whys.map((text) => {
        const on = drafts.note.includes(text);
        return (
          <button key={text} className={`small chip ${on ? 'active' : ''}`} aria-pressed={on} title={on ? 'Take it out' : 'Put it in the box (one of a few guesses: only you know)'} onMouseDown={keepFocus} onClick={() => edit('note', tapWhy(drafts.note, text))}>
            {whyLabel(text)}
          </button>
        );
      })}
      {/* (On a phone the box can be under the buttons at the foot: this opens it with the keyboard.) */}
      {stepped && (
        <button className="small chip" onClick={() => document.getElementById(`why-${m.ply}`)?.focus()} title="Write it in your own words">
          Other…
        </button>
      )}
    </div>
  );
  const tip = reason && WHY_REASONS.find((r) => r.key === reason)?.tip;
  const useTip = tip && !drafts.next.trim() && (
    <button className="linklike small whys-tip" onMouseDown={keepFocus} onClick={() => edit('next', tip)} title="Put this in Next time I will…">
      Use: “{tip}”
    </button>
  );
  const answered = (f: Field) => !!drafts[f].trim() || (f === 'wrong' && !!reason);

  // One question at a time: the first one not answered yet.
  const [step, setStep] = useState(() => Math.max(0, FIELDS.findIndex((f) => !(t[f] ?? '').trim() && !(f === 'wrong' && t.reason))));
  const box = useRef<HTMLTextAreaElement>(null);
  const goStep = (i: number) => {
    flush();
    onStep?.();
    const typing = document.activeElement === box.current;
    setStep(i);
    // The same box stays, so the keyboard stays up for the next question.
    if (typing) box.current?.focus();
  };

  // Listed: the one that's open, the first not answered yet (none: all are), the others a line each with your answer.
  const [open, setOpen] = useState(() => FIELDS.findIndex((f) => !answered(f)));
  const list = useRef<HTMLDivElement>(null);
  const write = useRef(false);
  /** Open one, with the cursor in its box where there's nothing to tap first. */
  const openAt = (i: number) => {
    flush();
    write.current = i > 1;
    setOpen(i);
  };
  useEffect(() => {
    if (write.current) list.current?.querySelector<HTMLTextAreaElement>('.whys-item.on textarea')?.focus();
    write.current = false;
  }, [open]);

  // Stockfish's idea behind its move, once you've said yours. (Your saved answer, so it can't open while you write it.)
  const top = stockfish?.best ?? best;
  const against = stockfish?.against ?? playSan(pos, played)?.uci;
  const idea = top && against && (
    <MoveIdea id={`${gameId ?? ''}|${m.ply}|${top}`} pos={pos} best={top} against={against} ply={m.ply} ready={!!t.works?.trim() || !!t.skipped} orientation={orientation} onShow={onShowMove} />
  );

  const skipIt = () => save({ skipped: true, ...(!t.better && best ? { better: best } : {}) });
  const dropIt = () => save({ dropped: true, picked: undefined });
  // (Green once this one's answered: it's the next step then.)
  const open3 = t.skipped ? -1 : FIELDS.slice(0, 3).findIndex((f) => !answered(f));
  const ready = open3 < 0;
  const onward = next ? (
    <button className={`small ${ready ? 'primary next-step' : ''}`} onClick={() => onNext(next.ply)}>
      Next: {next.label} →
    </button>
  ) : (
    finish
  );

  // What the two evaluations come to in games between players like you two (nothing is judged by it).
  const settings = useSettings();
  const points = (s: Score) => Math.round(levelChance(s, levelOf(game, settings)));
  const no = moveNumberPrefix(m.ply, true);
  const level = game && settings.loaded && evals.current && (
    <div className="muted whys-level" title={LEVEL_TITLE} data-typing-hide>
      At your level White wins{' '}
      {better && evals.current.best && (
        <>
          <b>{points(evals.current.best)}%</b> after {better},{' '}
        </>
      )}
      <b>{points(evals.current.played)}%</b> after {played}.
    </div>
  );
  const evalsSaid = evals.current && (
    <span className="muted whys-evals">
      {' '}
      {evals.current.best ? `(${formatEvalShort(evals.current.best)}, not ${formatEvalShort(evals.current.played)})` : `(${played} was ${formatEvalShort(evals.current.played)})`}
    </span>
  );
  // (First on its line, with the move named above it.)
  const lead = named && took === undefined;
  const said: ReactNode[] = [
    !named && (
      <>
        <b>
          {no}
          {played}
          {m.judgement && !wonBack ? JUDGEMENT_GLYPH[m.judgement] : ''}
        </b>
        {wonBack && (
          <>
            {' '}
            <SlipMark won judgement={m.judgement} />
          </>
        )}
      </>
    ),
    took !== undefined && <span className="muted">{named ? 'You' : 'you'} took {formatMoveTime(took)}</span>,
    !compared && t.found !== undefined && <span className={t.found ? 'good-text' : 'bad-text'}>{t.found ? `${lead ? 'You' : 'you'} found a better move` : lead ? 'Missed' : 'missed'}</span>,
    compared && evals.current && <span className="muted">{formatEvalShort(evals.current.played)} after it</span>,
    !compared && !named && better && (
      <>
        better: <b>{better}</b>
        {evalsSaid}
      </>
    ),
  ].filter(Boolean);
  const head = (
    <div className={`small whys-head ${named ? 'named' : ''}`}>
      {said.map((x, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="muted"> · </span>}
          {x}
        </Fragment>
      ))}
      {!compared && named && better && (
        <div>
          Better: <b>{better}</b>
          {evalsSaid}
        </div>
      )}
      {level}
      {again}
    </div>
  );
  const skipped = t.skipped && (
    <div className="muted small">
      Skipped: no lesson from this one for now.{' '}
      <button className="linklike small" onClick={() => save({ skipped: undefined })}>
        Undo
      </button>
    </div>
  );

  if (stepped) {
    const q = questions[step];
    // 1 2 3 4: at the foot, and on the question's line while you type (useTypingView's screen, which has room for no
    // more than the box above the keyboard): from one question to another without closing the keyboard.
    const steps = (where: 'foot' | 'line') =>
      !t.skipped && (
        <span className={`whys-steps ${where === 'line' ? 'on-line' : ''}`}>
          {questions.map((x, i) => (
            <button
              key={x.field}
              className={`whys-step ${i === step ? 'on' : ''} ${answered(x.field) ? 'filled' : ''}`}
              aria-label={`Question ${i + 1}: ${x.text}`}
              aria-current={i === step ? 'step' : undefined}
              title={x.text}
              onMouseDown={keepFocus}
              onClick={() => goStep(i)}
            >
              {i + 1}
            </button>
          ))}
        </span>
      );
    return (
      <div className={`whys col stepped ${compared ? 'compared' : ''} ${step === 2 ? 'on-works' : ''}`} data-typing-with>
        {head}
        {skipped && idea}
        {skipped || (
          <>
            <div className="row small whys-q-row">
              <label className="whys-q" htmlFor={`why-${m.ply}`}>
                {q.text}
              </label>
              <span className="spacer" />
              {/* (the less used ways out, where they apply) */}
              {step === 0 && (
                <span className="whys-way-out" data-typing-hide>
                  <button className="linklike small" onClick={dropIt}>
                    Not this moment
                  </button>
                </span>
              )}
              {step === 2 && (
                <span className="whys-way-out" data-typing-hide>
                  <button className="linklike small" title="A wrong lesson is worse than none" onClick={skipIt}>
                    Can't see why? Skip it
                  </button>
                </span>
              )}
              {steps('line')}
            </div>
            {q.field === 'note' && whyChips}
            {q.field === 'wrong' && reasonChips}
            <NoteInput
              id={`why-${m.ply}`}
              boxRef={box}
              ctx={ctxOf(q.field)}
              orientation={orientation}
              className="whys-box"
              rows={q.field === 'wrong' || (q.field === 'note' && whyChips) ? 1 : 2}
              placeholder={q.field === 'wrong' ? 'A few words (optional)' : q.field === 'note' && whyChips ? 'Or in your own words' : undefined}
              value={drafts[q.field]}
              // The keyboard's return key goes on to the next question (answers are a line or two).
              enterKeyHint={step < questions.length - 1 ? 'next' : 'done'}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                if (step < questions.length - 1) goStep(step + 1);
                else box.current?.blur();
              }}
              onChange={(e) => edit(q.field, e.target.value)}
              onBlur={flush}
            />
            {q.field === 'next' && useTip}
            {(q.field === 'works' || (q.field === 'next' && !!t.works?.trim())) && idea}
          </>
        )}
        {under && <div data-typing-hide>{under(step + 1)}</div>}
        <div className="row small whys-foot" data-typing-hide>
          {steps('foot')}
          <span className="spacer" />
          {!t.skipped && step < questions.length - 1 ? (
            <button className="small primary next-step" onMouseDown={keepFocus} onClick={() => goStep(step + 1)}>
              Next question →
            </button>
          ) : !ready && !next && finish ? (
            // (The review can't be done yet: back to the one that's missing.)
            <button className="small primary next-step" onMouseDown={keepFocus} onClick={() => goStep(open3)}>
              ← Question {open3 + 1}
            </button>
          ) : (
            onward
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="whys col">
      {head}
      {skipped || (
        <div className="whys-list" ref={list}>
          {questions.map((q, i) => {
            const on = i === open;
            const chips = q.field === 'note' ? whyChips : q.field === 'wrong' && reasonChips;
            const tapped = q.field === 'wrong' && reason && WHY_REASONS.find((r) => r.key === reason)?.short;
            const answer = [tapped, drafts[q.field].trim()].filter(Boolean).join('. ');
            return (
              <div key={q.field} className={`whys-item ${on ? 'on' : ''}`}>
                <button className="whys-ask" aria-expanded={on} title={(!on && answer) || undefined} onClick={() => (on ? openAt(-1) : openAt(i))}>
                  <span className={`whys-no ${answered(q.field) ? 'filled' : ''}`}>{answered(q.field) ? '✓' : i + 1}</span>
                  <span className="whys-asked">{q.text}</span>
                  {!on && <span className="whys-said">{answer || (q.field === 'next' && 'optional')}</span>}
                  <span className="chev" aria-hidden />
                </button>
                {on && (
                  <div className="col whys-field" data-typing-with>
                    {/* (A ready answer tapped goes on to the next question; one taken out again doesn't.) */}
                    {chips && <div onClick={(e) => (e.target as Element).closest('button[aria-pressed="false"]') && openAt(i + 1)}>{chips}</div>}
                    <NoteBox
                      className="whys-box"
                      placeholder={q.field === 'wrong' ? 'A few words (optional)' : chips ? 'Or in your own words' : q.field === 'next' ? 'Optional' : 'In a line or two'}
                      value={drafts[q.field]}
                      onChange={(v) => edit(q.field, v)}
                      onBlur={flush}
                      ctx={ctxOf(q.field)}
                      orientation={orientation}
                      onShow={onShowMove}
                    />
                    {q.field === 'next' && useTip}
                    {q.field === 'works' && idea}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {skipped && idea}
      <div className="row small whys-foot">
        {/* (The less used ways out.) */}
        <MoreMenu label="This moment">
          {!t.skipped && (
            <button title="A wrong lesson is worse than none" onClick={skipIt}>
              Can't see why {better ?? 'it'}'s better? Skip it
            </button>
          )}
          <button onClick={dropIt}>Not this moment</button>
        </MoreMenu>
        <span className="spacer" />
        {onward}
      </div>
    </div>
  );
}
