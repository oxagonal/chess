/**
 * Add a position yourself (Endgames → Add a position): one from a video, a book or a lesson. Paste a
 * FEN, a Lichess link or a PGN from the position, or set it up on the board; say what the side to move
 * should get (with 7 pieces or fewer the tablebase checks it); give it a name, the video's link (with
 * its time) and the idea in your words; and, if you like, the moves shown, to guess through before
 * you play it out. It's played against the tablebase with 7 pieces or fewer, against a weaker
 * Stockfish with more, and comes back spaced like the rest. Kept on this device and synced.
 */
import { createElement, useEffect, useMemo, useState } from 'react';
import { makeFen, parseFen } from 'chessops/fen';
import type { Role } from 'chessops/types';
import type { Color } from '../lib/chess';
import { formatLine } from '../lib/chess';
import { outcomeOf, TB_PIECES } from '../lib/endgame';
import { parseLine, parsePositionInput, positionOf } from '../lib/endgameInput';
import { deleteEndgame, saveCustomEndgame, type CustomInput } from '../services/endgames';
import { probe } from '../services/tablebase';
import type { EndgameProgress } from '../lib/endgame';
import { friendlyError } from '../lib/friendlyError';

const EMPTY = '4k3/8/8/8/8/8/8/4K3 w - - 0 1';
const ROLES: Role[] = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'];
type Tool = { color: Color; role: Role } | 'erase';
const LETTER: Record<Role, string> = { king: 'k', queen: 'q', rook: 'r', bishop: 'b', knight: 'n', pawn: 'p' };

/** The board as 64 squares (a1 = 0) from a FEN's first field. */
function squaresOf(fen: string): ({ color: Color; role: Role } | undefined)[] {
  const out: ({ color: Color; role: Role } | undefined)[] = Array(64).fill(undefined);
  const setup = parseFen(fen);
  if (!setup.isOk) return out;
  for (const [sq, p] of setup.value.board) out[sq] = { color: p.color, role: p.role };
  return out;
}
function fenOf(squares: ({ color: Color; role: Role } | undefined)[], turn: Color): string {
  const rows: string[] = [];
  for (let rank = 7; rank >= 0; rank--) {
    let row = '';
    let gap = 0;
    for (let file = 0; file < 8; file++) {
      const p = squares[rank * 8 + file];
      if (!p) gap++;
      else {
        if (gap) row += gap;
        gap = 0;
        const l = LETTER[p.role];
        row += p.color === 'white' ? l.toUpperCase() : l;
      }
    }
    if (gap) row += gap;
    rows.push(row);
  }
  return `${rows.join('/')} ${turn === 'white' ? 'w' : 'b'} - - 0 1`;
}

/** A board to set a position up on: pick a piece (or the eraser), then tap squares. */
export function SetupBoard({ fen, onChange, orientation }: { fen: string; onChange: (fen: string) => void; orientation: Color }) {
  const [tool, setTool] = useState<Tool>({ color: 'white', role: 'pawn' });
  const squares = useMemo(() => squaresOf(fen), [fen]);
  const turn: Color = fen.split(' ')[1] === 'b' ? 'black' : 'white';
  const at = (sq: number) => {
    const file = sq & 7;
    const rank = sq >> 3;
    const x = orientation === 'white' ? file : 7 - file;
    const y = orientation === 'white' ? 7 - rank : rank;
    return { transform: `translate(${x * 100}%, ${y * 100}%)` };
  };
  const tap = (sq: number) => {
    const next = [...squares];
    const here = next[sq];
    if (tool === 'erase' || (here && here.color === tool.color && here.role === tool.role)) next[sq] = undefined;
    else {
      // One king a side: placing it moves it.
      if (tool.role === 'king') next.forEach((p, i) => p?.role === 'king' && p.color === tool.color && (next[i] = undefined));
      next[sq] = { ...tool };
    }
    onChange(fenOf(next, turn));
  };
  const pieceBtn = (color: Color, role: Role) => {
    const on = tool !== 'erase' && tool.color === color && tool.role === role;
    return (
      <button key={`${color}${role}`} type="button" className={`setup-piece ${on ? 'on' : ''}`} onClick={() => setTool({ color, role })} aria-label={`${color} ${role}`} aria-pressed={on}>
        <span className="cg-wrap setup-piece-img">{createElement('piece', { className: `${role} ${color}` })}</span>
      </button>
    );
  };
  return (
    <div className="col setup-board" style={{ gap: 6 }}>
      <div className="setup-wrap">
        <div className="cg-wrap mini-board" style={{ width: '100%', height: '100%' }}>
          {createElement(
            'cg-board',
            null,
            squares.map((p, sq) => (p ? createElement('piece', { key: sq, className: `${p.role} ${p.color}`, style: at(sq) }) : null)),
          )}
        </div>
        <div className="setup-hits">
          {Array.from({ length: 64 }, (_, i) => {
            // Rows from the top of the board as shown.
            const row = Math.floor(i / 8);
            const col = i % 8;
            const sq = orientation === 'white' ? (7 - row) * 8 + col : row * 8 + (7 - col);
            const name = `${'abcdefgh'[sq & 7]}${(sq >> 3) + 1}`;
            return <button key={i} type="button" className="setup-hit" onClick={() => tap(sq)} aria-label={name} title={name} />;
          })}
        </div>
      </div>
      <div className="setup-palette">{ROLES.map((r) => pieceBtn('white', r))}</div>
      <div className="setup-palette">
        {ROLES.map((r) => pieceBtn('black', r))}
        <button type="button" className={`setup-piece erase ${tool === 'erase' ? 'on' : ''}`} onClick={() => setTool('erase')} aria-pressed={tool === 'erase'} title="Take a piece off">
          ✕
        </button>
      </div>
    </div>
  );
}

export function AddEndgame({ editing, initialFen, onDone }: { editing?: EndgameProgress; /** A position to start from (e.g. from a game's review). */ initialFen?: string; onDone: (id?: string) => void }) {
  const [paste, setPaste] = useState('');
  const [fen, setFen] = useState(editing?.fen ?? initialFen ?? EMPTY);
  const [goal, setGoal] = useState<'win' | 'draw'>(editing?.goal ?? 'win');
  const [title, setTitle] = useState(editing?.custom?.title ?? '');
  const [url, setUrl] = useState(editing?.custom?.url ?? '');
  const [idea, setIdea] = useState(editing?.custom?.idea ?? '');
  const [lineText, setLineText] = useState(editing?.custom?.line?.join(' ') ?? '');
  const [pasteError, setPasteError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const turn: Color = fen.split(' ')[1] === 'b' ? 'black' : 'white';
  const [orientation, setOrientation] = useState<Color>(turn);
  const legal = positionOf(fen);
  const pieces = legal.pos?.board.occupied.size() ?? 0;
  const line = useMemo(() => (legal.pos && lineText.trim() ? parseLine(fen, lineText) : { sans: [] as string[] }), [fen, lineText, legal.pos]);
  // With 7 pieces or fewer: what the tablebase says the side to move gets.
  const [tb, setTb] = useState<{ fen: string; verdict?: 'win' | 'draw' | 'loss'; error?: string }>();
  useEffect(() => {
    if (!legal.pos || pieces > TB_PIECES) return;
    const c = new AbortController();
    const t = setTimeout(() => {
      probe(fen, c.signal).then(
        (a) => {
          const o = outcomeOf(a.category);
          setTb({ fen, verdict: o });
          if (o === 'win' || o === 'draw') setGoal(o);
        },
        (e: Error) => e.name !== 'AbortError' && setTb({ fen, error: friendlyError(e, 'Lichess’s tablebase') }),
      );
    }, 400);
    return () => {
      clearTimeout(t);
      c.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, pieces]);
  const verdict = tb?.fen === fen ? tb : undefined;

  const readPaste = (text: string) => {
    setPaste(text);
    const r = parsePositionInput(text);
    setPasteError(r.error);
    if (r.fen) {
      setFen(r.fen);
      setOrientation(r.fen.split(' ')[1] === 'b' ? 'black' : 'white');
    }
    if (r.line?.length) setLineText(r.line.join(' '));
  };
  const setTurn = (c: Color) => setFen(`${fen.split(' ')[0]} ${c === 'white' ? 'w' : 'b'} - - 0 1`);
  const lost = verdict?.verdict === 'loss';
  const canSave = !!legal.pos && !line.error && !lost && !saving;
  const save = async () => {
    if (!legal.pos) return;
    setSaving(true);
    const input: CustomInput = {
      fen: makeFen(legal.pos.toSetup()),
      goal,
      title: title.trim() || 'My position',
      ...(idea.trim() ? { idea: idea.trim() } : {}),
      ...(url.trim() ? { url: url.trim() } : {}),
      ...(line.sans.length ? { line: line.sans } : {}),
    };
    const id = await saveCustomEndgame(input, editing?.id);
    setSaving(false);
    onDone(id);
  };
  const remove = async () => {
    if (!editing || !window.confirm(`Delete “${editing.custom?.title ?? 'this position'}” and your record with it?`)) return;
    await deleteEndgame(editing.id);
    onDone();
  };
  const startPly = legal.pos ? (legal.pos.fullmoves - 1) * 2 + (legal.pos.turn === 'black' ? 1 : 0) : 0;

  return (
    <div className="col add-endgame" style={{ gap: 14 }}>
      <div className="row">
        <button className="small" onClick={() => onDone()}>
          ← Endgames
        </button>
      </div>
      <div className="col" style={{ gap: 4 }}>
        <h1 style={{ margin: 0 }}>{editing ? 'Edit your position' : 'Add a position'}</h1>
        <p className="muted small" style={{ margin: 0 }}>
          From a video, a book or a lesson. With 7 pieces or fewer it’s played against Lichess’s tablebase; with more, against Stockfish playing at
          your chosen strength, and judged by the result. It comes back spaced like the rest.
        </p>
      </div>
      <div className="add-eg-grid">
        <div className="col" style={{ gap: 8 }}>
          <label className="field">
            <span>Paste a FEN, a Lichess analysis link, or a PGN from the position</span>
            <textarea rows={2} value={paste} onChange={(e) => readPaste(e.target.value)} placeholder="8/8/3rk3/8/3RK3/4P3/8/8 w - - 0 1" spellCheck={false} />
          </label>
          {pasteError && <div className="error-text small">{pasteError}</div>}
          <div className="muted small">Or set it up: pick a piece, then tap squares (tap again to take it off).</div>
          <SetupBoard fen={fen} onChange={setFen} orientation={orientation} />
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <div className="segmented" role="group" aria-label="Side to move">
              {(['white', 'black'] as const).map((c) => (
                <button key={c} type="button" className={`small ${turn === c ? 'active' : ''}`} onClick={() => setTurn(c)}>
                  {c === 'white' ? 'White' : 'Black'} to move
                </button>
              ))}
            </div>
            <button type="button" className="small ghost" onClick={() => setOrientation(orientation === 'white' ? 'black' : 'white')}>
              Flip board
            </button>
            <button type="button" className="small ghost" onClick={() => setFen(`4k3/8/8/8/8/8/8/4K3 ${turn === 'white' ? 'w' : 'b'} - - 0 1`)}>
              Clear
            </button>
          </div>
          {legal.error ? (
            <div className="error-text small">{legal.error}</div>
          ) : (
            <div className="muted small mono">{makeFen(legal.pos!.toSetup())}</div>
          )}
        </div>
        <div className="col" style={{ gap: 10 }}>
          <div className="field">
            <span>
              {turn === 'white' ? 'White' : 'Black'} to move should get, with best play
            </span>
            <div className="segmented" role="group" aria-label="Goal">
              {(['win', 'draw'] as const).map((g) => (
                <button key={g} type="button" className={`small ${goal === g ? 'active' : ''}`} onClick={() => setGoal(g)}>
                  {g === 'win' ? 'A win' : 'A draw'}
                </button>
              ))}
            </div>
            <small className="muted field-hint">
              {!legal.pos
                ? ''
                : pieces > TB_PIECES
                  ? `${pieces} pieces: more than the tablebase knows, so it’s played against Stockfish and judged by the result.`
                  : verdict?.error
                    ? `Couldn’t ask the tablebase (${verdict.error}).`
                    : !verdict
                      ? 'Asking Lichess’s tablebase…'
                      : lost
                        ? 'The tablebase says the side to move loses here: change the side to move, or set up the other side’s position.'
                        : `The tablebase says it’s a ${verdict.verdict}.`}
            </small>
          </div>
          <label className="field">
            <span>Name</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Rook endgame: cut the king off" maxLength={80} />
          </label>
          <label className="field">
            <span>Video or page (optional)</span>
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://youtu.be/…?t=754 (with the time)" inputMode="url" />
          </label>
          <label className="field">
            <span>The idea, in your words (optional: shown as the hint)</span>
            <textarea rows={3} value={idea} onChange={(e) => setIdea(e.target.value)} placeholder="What’s the plan? What did the video say to watch for?" />
          </label>
          <label className="field">
            <span>The moves shown (optional: you guess your side’s moves before you play it out)</span>
            <textarea rows={2} value={lineText} onChange={(e) => setLineText(e.target.value)} placeholder="1. Rd1+ Ke7 2. Rd4 …" spellCheck={false} />
          </label>
          {line.error ? (
            <div className="error-text small">{line.error}</div>
          ) : (
            line.sans.length > 0 && <div className="muted small mono">{formatLine(line.sans, startPly)}</div>
          )}
          <div className="row" style={{ gap: 8 }}>
            <button className="primary" disabled={!canSave} onClick={() => void save()}>
              {saving ? 'Saving…' : editing ? 'Save' : 'Add it'}
            </button>
            <button className="ghost" onClick={() => onDone()}>
              Cancel
            </button>
            <span className="spacer" />
            {editing && (
              <button className="ghost danger" onClick={() => void remove()}>
                Delete
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
