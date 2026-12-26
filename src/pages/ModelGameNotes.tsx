/**
 * #/model/<id>/notes: a model game's moves, notes and variations, to work on away from the guessing.
 *   - A game you enter yourself: play its moves on the board (a move at the end goes on the game; Undo takes
 *     the last one back), and say who played it.
 *   - Its notes: paste them from your course (Chessable copies the notes and move numbers but not the moves,
 *     so they go on the game's moves by their numbers), or write your own on the move you're on.
 *   - Variations: a different move anywhere in the game. For one of your side's moves: why the game's move
 *     rather than this one, and which is better. For one of theirs: your reply, and why.
 * Nothing here is trained: it's what you keep with the game (and what the study shows after each move).
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { uid } from '../db/db';
import { editModelGame, useModelGame } from '../db/modelGames';
import { Board } from '../components/Board';
import { EnginePass, engineSan } from '../components/ModelGameEngine';
import { NoteInput } from '../components/NoteInput';
import { MoveStrip } from '../components/MoveStrip';
import { BoardControls, StepButtons } from '../components/BoardControls';
import { Empty } from '../components/ui';
import { modelGameHref, modelGamesHref } from '../components/ModelGames';
import { PHONE_QUERY, useMediaQuery } from '../hooks';
import { sanWithGlyphs } from '../lib/annotations';
import { compactLine, moveNumberPrefix, playUci, positionsOf } from '../lib/chess';
import type { NoteContext } from '../lib/noteMoves';
import { formatEvalShort } from '../lib/review';
import { gameUcis, isOwnGame, isYourPly, planIdeas, planOf, positionAt, resultLabel, variationSide, withPastedNotes, type ModelGame, type ModelVariation } from '../lib/modelGames';
import { IdeasFields } from '../components/ModelGameIdeas';
import { GameNoteText, NoteText } from '../components/NoteText';
import { LEARN_TAB, usePieceLetters, WorkedOutPieces } from '../components/PieceLetters';
import { readPastedLine } from '../lib/pasteLine';
import { typingIn } from '../lib/typing';
import type { StoredGame } from '../lib/types';

const shortName = (name: string) => name.split(',')[0].trim() || name;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function ModelGameNotesPage({ id }: { id: string }) {
  const game = useModelGame(id);
  if (game === null) return <Empty>This model game isn't here any more.</Empty>;
  if (!game) return <div className="muted">Loading…</div>;
  return <NotesEditor key={game.id} game={game} />;
}

/** A variation being made (or one kept, opened again): where, its moves, and what you wrote. */
interface Draft {
  ply: number;
  sans: string[];
  why: string;
  /** Opened from one kept. */
  id?: string;
}

function NotesEditor({ game }: { game: ModelGame }) {
  const own = isOwnGame(game);
  const sans = game.sans;
  const phone = useMediaQuery(PHONE_QUERY);
  // A game you're entering opens at its end (to go on with it); another at its start.
  const [cursor, setCursor] = useState(() => (own ? sans.length : 0));
  const [draft, setDraft] = useState<Draft | null>(null);
  const shown = useMemo(() => (draft ? [...sans.slice(0, draft.ply), ...draft.sans] : sans.slice(0, cursor)), [draft, sans, cursor]);
  const pos = useMemo(() => positionAt(shown, shown.length), [shown]);
  const lastMove = useMemo(() => gameUcis(shown).at(-1), [shown]);
  const you = shortName(game.color === 'white' ? game.white : game.black);
  // After the engine pass: the position's evaluation, and the engine's move (an arrow, unless turned off).
  const [engineArrow, setEngineArrow] = useState(true);
  const engineHere = !draft && game.engine && cursor < game.engine.evals.length ? { score: game.engine.evals[cursor], best: game.engine.best[cursor], san: engineSan(game, cursor) } : undefined;
  // (On a phone the board is above the panels: back up to it.)
  const toBoard = () => phone && document.querySelector('.mg-notes .board-col')?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  // ← / → step through the game (not while making a variation).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (draft || e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return;
      if (e.key === 'ArrowLeft') setCursor((c) => Math.max(0, c - 1));
      if (e.key === 'ArrowRight') setCursor((c) => Math.min(sans.length, c + 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draft, sans.length]);

  const onMove = (uci: string) => {
    const r = playUci(pos, uci);
    if (!r) return;
    if (draft) return setDraft({ ...draft, sans: [...draft.sans, r.san] });
    if (cursor < sans.length) {
      // The game's move: on through it. Another: a variation, instead of it.
      if (sans[cursor] === r.san) return setCursor(cursor + 1);
      return setDraft({ ply: cursor, sans: [r.san], why: '' });
    }
    // At the end: a game you're entering goes on (a master game's moves are what they are).
    if (own) {
      void editModelGame(game.id, { sans: [...sans, r.san] });
      setCursor(cursor + 1);
    }
  };
  const undo = () => {
    if (!sans.length) return;
    const ply = sans.length - 1;
    const { [ply]: _n, ...notes } = game.notes ?? {};
    const { [ply]: _g, ...glyphs } = game.glyphs ?? {};
    void editModelGame(game.id, { sans: sans.slice(0, -1), notes, glyphs, variations: (game.variations ?? []).filter((v) => v.ply < ply) });
    setCursor(Math.min(cursor, ply));
  };

  const saveDraft = async (d: Draft) => {
    const v: ModelVariation = { id: d.id ?? uid(), ply: d.ply, sans: d.sans, ...(d.why.trim() ? { why: d.why.trim() } : {}), createdAt: Date.now() };
    await editModelGame(game.id, { variations: [...(game.variations ?? []).filter((x) => x.id !== v.id), v].sort((a, b) => a.ply - b.ply || a.createdAt - b.createdAt) });
    setDraft(null);
    setCursor(d.ply);
  };
  const removeVariation = (v: ModelVariation) => {
    if (!confirm(`Remove ${compactLine(v.sans, v.ply)}?`)) return;
    void editModelGame(game.id, { variations: (game.variations ?? []).filter((x) => x.id !== v.id) });
    if (draft?.id === v.id) setDraft(null);
  };

  const board = (
    <Board
      pos={pos}
      orientation={game.color}
      interactive
      lastMove={lastMove}
      onMove={onMove}
      arrows={engineArrow && engineHere?.best ? [{ uci: engineHere.best, brush: 'paleBlue' }] : undefined}
    />
  );
  const undoButton = own && !draft && (
    <button className={phone ? undefined : 'small bp-text'} disabled={!sans.length} onClick={undo} title="Take the game's last move back (with its note)">
      {phone ? 'Undo' : 'Undo last move'}
    </button>
  );
  const nav = phone ? (
    <div className="row otb-nav">
      {!draft && (
        <MoveStrip
          moves={sans.map((san, i) => ({ san: sanWithGlyphs(san, game.glyphs?.[i]) }))}
          current={cursor}
          onSelect={setCursor}
          onBack={() => setCursor(Math.max(0, cursor - 1))}
          onForward={() => setCursor(Math.min(sans.length, cursor + 1))}
        />
      )}
      {undoButton}
    </div>
  ) : (
    // On a computer the studio's row under the board, as on the model game's own page and every other board.
    <BoardControls
      moves={
        <StepButtons
          first={() => setCursor(0)}
          back={() => setCursor((c) => Math.max(0, c - 1))}
          forward={() => setCursor((c) => Math.min(sans.length, c + 1))}
          last={() => setCursor(sans.length)}
          atStart={cursor === 0}
          atEnd={cursor >= sans.length}
          firstTitle="Start of the game"
          lastTitle="End of the game"
        />
      }
    >
      {undoButton}
    </BoardControls>
  );

  return (
    <div className="board-layout mg-notes">
      <div className="board-col col">
        {board}
        {!draft && nav}
        {engineHere?.score && (
          <div className="row small mg-engine-here">
            <span>
              Engine: <b>{formatEvalShort(engineHere.score)}</b>
              {engineHere.san && (
                <>
                  {' '}
                  · its move <span className="mono">{compactLine([engineHere.san], cursor)}</span>
                </>
              )}
            </span>
            <label className="check small">
              <input type="checkbox" checked={engineArrow} onChange={(e) => setEngineArrow(e.target.checked)} />
              arrow
            </label>
          </div>
        )}
        {draft ? (
          <VariationForm game={game} draft={draft} you={you} onChange={setDraft} onSave={(d) => void saveDraft(d)} onCancel={() => setDraft(null)} />
        ) : (
          cursor > 0 && <MoveNote game={game} ply={cursor - 1} />
        )}
      </div>
      <div className="col">
        <div className="panel col" style={{ gap: 8 }}>
          <div className="row">
            <a className="btn small" href={modelGamesHref(game.chapterId)}>
              ← Model games
            </a>
            <span className="spacer" />
            {sans.length > 0 && (
              <a className={`btn small ${game.studiedAt ? '' : 'primary'}`} href={modelGameHref(game.id)}>
                Study
              </a>
            )}
          </div>
          {own ? <OwnDetails game={game} /> : <h2 style={{ margin: 0 }}>{`${game.white} – ${game.black}`}</h2>}
          <p className="muted small" style={{ margin: 0 }}>
            {own
              ? sans.length
                ? 'Play the game’s next moves on the board. A different move earlier in the game is a variation, not the game.'
                : 'Play the game’s moves on the board from the start, both sides. Then paste the notes from your course.'
              : 'Play a different move anywhere in the game to look at it: a variation.'}{' '}
            For one of {game.color === 'white' ? 'White' : 'Black'}’s moves, say why the game’s move and which is better; for one of the other
            side’s, play your reply and say why.
          </p>
        </div>
        <div className="panel col" style={{ gap: 8 }}>
          <h3 style={{ margin: 0 }}>The game</h3>
          <GameText game={game} current={draft ? undefined : cursor - 1} open={draft?.id} onGo={(ply) => { setDraft(null); setCursor(ply); }} onOpen={(v) => setDraft({ ply: v.ply, sans: v.sans, why: v.why ?? '', id: v.id })} onRemove={removeVariation} />
        </div>
        {sans.length > 0 && <GameIdeas game={game} />}
        {sans.length > 0 && (
          <EnginePass
            game={game}
            onGo={(i) => {
              setDraft(null);
              setCursor(i);
              toBoard();
            }}
            onVariation={(ply, san) => {
              setCursor(ply);
              setDraft({ ply, sans: [san], why: '' });
              toBoard();
            }}
          />
        )}
        <PasteNotes game={game} />
      </div>
    </div>
  );
}

/** Who played it, when and how it ended (a game you entered yourself). */
function OwnDetails({ game }: { game: ModelGame }) {
  const [white, setWhite] = useState(game.white === '?' ? '' : game.white);
  const [black, setBlack] = useState(game.black === '?' ? '' : game.black);
  const [year, setYear] = useState(game.year ? String(game.year) : '');
  const save = (patch: Parameters<typeof editModelGame>[1]) => void editModelGame(game.id, patch);
  const setResult = (result: StoredGame['result']) =>
    save({ result, winner: result === '1-0' ? 'white' : result === '0-1' ? 'black' : undefined });
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="row">
        <label className="field" style={{ flex: '1 1 140px' }}>
          <span>White</span>
          <input value={white} placeholder="Name" onChange={(e) => setWhite(e.target.value)} onBlur={() => save({ white: white.trim() || '?' })} />
        </label>
        <label className="field" style={{ flex: '1 1 140px' }}>
          <span>Black</span>
          <input value={black} placeholder="Name" onChange={(e) => setBlack(e.target.value)} onBlur={() => save({ black: black.trim() || '?' })} />
        </label>
      </div>
      <div className="row">
        <label className="field" style={{ width: 90 }}>
          <span>Year</span>
          <input
            inputMode="numeric"
            value={year}
            onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))}
            onBlur={() => save({ year: Number(year) > 1000 ? Number(year) : undefined })}
          />
        </label>
        <div className="field">
          <span>Result</span>
          <div className="segmented">
            {(['1-0', '1/2-1/2', '0-1'] as const).map((r) => (
              <button key={r} className={game.result === r ? 'active' : ''} onClick={() => setResult(game.result === r ? '*' : r)}>
                {resultLabel(r)}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The note on the move you're on: write your own, or change the one pasted. */
function MoveNote({ game, ply }: { game: ModelGame; ply: number }) {
  const saved = game.notes?.[ply] ?? '';
  const [text, setText] = useState(saved);
  const ctx = useMemo((): NoteContext => {
    const at = positionsOf(game.sans);
    return { bases: [at[ply + 1], at[ply]].filter(Boolean), basePlies: [ply + 1, ply], game: at };
  }, [game.sans, ply]);
  useEffect(() => setText(saved), [saved, ply]);
  const save = () => {
    if (text.trim() === saved.trim()) return;
    const { [ply]: _old, ...rest } = game.notes ?? {};
    void editModelGame(game.id, { notes: text.trim() ? { ...rest, [ply]: text.trim() } : rest });
  };
  return (
    <label className="field mg-note-field" data-typing-with>
      <span>
        Note on <b>{compactLine([game.sans[ply]], ply)}</b>
      </span>
      <NoteInput ctx={ctx} orientation={game.color} rows={3} value={text} placeholder="What's the idea of the move? (yours, or the course's pasted below)" onChange={(e) => setText(e.target.value)} onBlur={save} />
    </label>
  );
}

/** A variation on the board: the questions for it, and Save. */
function VariationForm({ game, draft, you, onChange, onSave, onCancel }: { game: ModelGame; draft: Draft; you: string; onChange: (d: Draft) => void; onSave: (d: Draft) => void; onCancel: () => void }) {
  const side = variationSide(draft, game.color);
  const gameMove = <b>{compactLine([game.sans[draft.ply]], draft.ply)}</b>;
  const other = <b>{compactLine([draft.sans[0]], draft.ply)}</b>;
  const needsReply = side === 'theirs' && draft.sans.length < 2;
  const question: ReactNode =
    side === 'yours' ? (
      <>
        Why did <span className="keep-case">{you}</span> play {gameMove} rather than {other}? Which is better, and why?
      </>
    ) : needsReply ? (
      <>What's your reply to {other}? Play it on the board.</>
    ) : (
      <>Why {<b>{compactLine([draft.sans[1]], draft.ply + 1)}</b>} against {other}?</>
    );
  const ctx = useMemo(() => variationContext(game.sans, draft), [game.sans, draft.ply, draft.sans]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="panel col mg-variation-form" data-typing-with style={{ gap: 8 }}>
      <div className="small">
        Instead of {gameMove}: <span className="mono">{compactLine(draft.sans, draft.ply)}</span>
      </div>
      <div>{question}</div>
      {!needsReply && (
        <NoteInput ctx={ctx} orientation={game.color} rows={3} value={draft.why} placeholder={side === 'yours' ? 'The game’s move does… this one…' : 'It meets the threat of… and then…'} onChange={(e) => onChange({ ...draft, why: e.target.value })} />
      )}
      <div className="row">
        <button className="small" disabled={needsReply} onClick={() => onSave(draft)}>
          {draft.id ? 'Save' : 'Keep this variation'}
        </button>
        {draft.sans.length > 1 && (
          <button className="small" onClick={() => onChange({ ...draft, sans: draft.sans.slice(0, -1) })}>
            Take back a move
          </button>
        )}
        <button className="small ghost" onClick={onCancel}>
          {draft.id ? 'Close' : 'Cancel'}
        </button>
      </div>
      <div className="muted small">More moves on the board go on the variation.</div>
    </div>
  );
}

/** Where a variation's words read their moves from: its end, then the game's move. */
function variationContext(sans: readonly string[], v: { ply: number; sans: string[] }): NoteContext {
  const at = positionsOf([...sans.slice(0, v.ply), ...v.sans]);
  const n = at.length - 1;
  return { bases: [at[n], at[v.ply]], basePlies: [n, v.ply], game: at };
}

/** Why a variation's move is better or worse, as you wrote it, its moves as links. */
function VariationWhy({ game, v }: { game: ModelGame; v: ModelVariation }) {
  const ctx = useMemo(() => variationContext(game.sans, v), [game.sans, v]);
  return <NoteText text={v.why!} ctx={ctx} orientation={game.color} />;
}

/** The game as a book writes it: each move with its symbols and note, its variations under it. */
function GameText({
  game,
  current,
  open,
  onGo,
  onOpen,
  onRemove,
}: {
  game: ModelGame;
  current?: number;
  open?: string;
  onGo: (ply: number) => void;
  onOpen: (v: ModelVariation) => void;
  onRemove: (v: ModelVariation) => void;
}) {
  const { sans } = game;
  const at = useMemo(() => positionsOf(sans), [sans]);
  if (!sans.length) return <div className="muted small">No moves yet: make the first move on the board.</div>;
  const out: ReactNode[] = [];
  let numbered = true;
  sans.forEach((san, i) => {
    const vars = (game.variations ?? []).filter((v) => v.ply === i);
    const note = game.notes?.[i];
    out.push(
      <span key={`m${i}`}>
        <button className={`linklike mg-move ${current === i ? 'current' : ''} ${isYourPly(i, game.color) ? 'yours' : ''}`} onClick={() => onGo(i + 1)}>
          {moveNumberPrefix(i, numbered)}
          {sanWithGlyphs(san, game.glyphs?.[i])}
        </button>{' '}
      </span>,
    );
    numbered = false;
    if (note) {
      out.push(
        <div key={`n${i}`} className="mg-text-note small">
          <GameNoteText text={note} positions={at} ply={i} orientation={game.color} />
        </div>,
      );
      numbered = true;
    }
    if (vars.length) {
      out.push(
        <div key={`v${i}`} className="mg-vars">
          {vars.map((v) => (
            <div key={v.id} className={`mg-var ${open === v.id ? 'open' : ''}`}>
              <button className="linklike mono" onClick={() => onOpen(v)} title="Show it on the board">
                ({compactLine(v.sans, v.ply)})
              </button>{' '}
              <span className="muted small">{variationSide(v, game.color) === 'yours' ? 'instead of yours' : 'instead of theirs'}</span>{' '}
              <button className="linklike small" onClick={() => onRemove(v)} aria-label="Remove this variation" title="Remove">
                ✕
              </button>
              {v.why && <div className="mg-var-why small"><VariationWhy game={game} v={v} /></div>}
            </div>
          ))}
        </div>,
      );
      numbered = true;
    }
  });
  return (
    <div className="mg-text">
      {game.intro && <div className="mg-text-note small"><GameNoteText text={game.intro} positions={at} ply={-1} orientation={game.color} /></div>}
      {out}
    </div>
  );
}

/**
 * The notes from your course, pasted: a copy with the moves in it (a book, a PGN with comments, Chessable's Learn tab,
 * whose missing piece letters are worked out) is read with its moves (and, for a game you're entering, its moves past
 * the ones on the board go on the game too). Chessable's Explorer tab has the move numbers and notes but not the
 * moves: they go on the game's moves by number.
 */
function PasteNotes({ game }: { game: ModelGame }) {
  const [text, setText] = useState('');
  const [said, setSaid] = useState<string>();
  const own = isOwnGame(game);
  const letters = usePieceLetters(text);
  const { fixed, book } = letters;
  const pasted = useMemo(
    () => (text.trim() ? readPastedLine(text, game.sans, game.sans.length, game.color, { book: book && ((k) => book.has(k)), fixed }) : undefined),
    [text, game.sans, game.color, book, fixed],
  );
  const typed = (v: string) => {
    letters.clear();
    setText(v);
  };
  const result = useMemo(() => (pasted ? withPastedNotes(game, pasted, own) : undefined), [pasted, game, own]);
  const missing = pasted?.byNumber?.missing ?? 0;
  const add = async () => {
    if (!result) return;
    await editModelGame(game.id, { sans: result.sans, notes: result.notes, glyphs: result.glyphs, ...(result.intro ? { intro: result.intro } : {}) });
    setSaid(`Added ${plural(result.notesAdded, 'note')}${result.movesAdded ? ` and ${plural(result.movesAdded, 'move')}` : ''}.`);
    // (Notes for moves not entered yet stay, for when they are.)
    if (!missing) typed('');
  };
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(undefined), 4000);
    return () => clearTimeout(t);
  }, [said]);
  return (
    <div className="panel col" style={{ gap: 8 }}>
      <h3 style={{ margin: 0 }}>Notes from your course</h3>
      <textarea rows={3} value={text} placeholder="Select the game and its notes in your course, copy, and paste here" onChange={(e) => typed(e.target.value)} />
      {pasted?.byNumber && (
        <div className="muted small">
          This copy has the notes but not the moves, so they go on the game's moves by their move numbers: check they're on the right moves. {LEARN_TAB}
          {missing > 0 && (
            <>
              {' '}
              <b className="warn-text">
                {plural(missing, 'note')} {missing === 1 ? 'is' : 'are'} for moves not entered yet (the course's game goes to move {Math.floor((pasted.byNumber.length - 1) / 2) + 1}).
              </b>{' '}
              {own ? 'Play the rest of the game on the board and add them again.' : ''}
            </>
          )}
        </div>
      )}
      {pasted && own && result && result.movesAdded > 0 && <WorkedOutPieces p={pasted} letters={letters} />}
      {pasted && !pasted.byNumber && !pasted.moves.length && <div className="muted small">No moves or move numbers found in that.</div>}
      {result && (result.notesAdded > 0 || result.movesAdded > 0) ? (
        <div className="row">
          <button className="small" onClick={() => void add()}>
            Add {plural(result.notesAdded, 'note')}
            {result.movesAdded ? ` and ${plural(result.movesAdded, 'move')}` : ''}
          </button>
          <button className="small ghost" onClick={() => typed('')}>
            Clear
          </button>
        </div>
      ) : (
        pasted && (pasted.byNumber || pasted.moves.length > 0) && <div className="muted small">Nothing new to add.</div>
      )}
      {said && <div className="small good-text">{said}</div>}
    </div>
  );
}

/** What the game teaches, in two or three ideas (its plan, one idea a line): the same as at the end of the study. */
function GameIdeas({ game }: { game: ModelGame }) {
  const [ideas, setIdeas] = useState(() => planIdeas(game.plan));
  // (Written elsewhere meanwhile, at the end of the study: taken on.)
  useEffect(() => setIdeas(planIdeas(game.plan)), [game.plan]);
  const save = () => {
    const plan = planOf(ideas);
    if ((plan ?? '') !== (game.plan ?? '')) void editModelGame(game.id, { plan });
  };
  return (
    <div className="panel col" style={{ gap: 6 }}>
      <h3 style={{ margin: 0 }}>What this game teaches</h3>
      <span className="muted small">Two or three ideas, a sentence each: how does it help you play this opening?</span>
      <IdeasFields ideas={ideas} onChange={setIdeas} onBlur={save} />
    </div>
  );
}
