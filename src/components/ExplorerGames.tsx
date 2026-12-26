/**
 * The games through the explorer's position, under its moves (like ChessMonitor Studio's games list):
 * when each was played, who played it, the result, the move played here and the moves after it, with
 * a board preview on each move as you point at it (as in Stockfish's lines). Your games and a scouted
 * player's: every one of them, newest first (found a slice at a time). Lichess and the masters: the
 * explorer's example games (the highest rated, and Lichess's most recent), their moves loaded when you
 * open one.
 */
import { useMemo, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Position } from 'chessops/chess';
import { boardInView, cameTo } from '../lib/boardPeek';
import { MiniBoard } from './MiniBoard';
import { useBoardPeek } from './useBoardPeek';
import { fmtDate } from './ui';
import { usePositionSearch } from '../hooks';
import { keyOf, moveNumberPrefix, playSan, playUci, posFromFen, type Color } from '../lib/chess';
import { modelGameFromPgn } from '../lib/modelGames';
import type { StoredGame, TopGame } from '../lib/types';
import { href } from '../router';
import { sampleGamePgn } from '../services/explorer';

/** Moves shown after the position. */
const AFTER = 10;
/** Games shown before "Show more". */
const FIRST = 8;
const PREVIEW = 200;

interface Row {
  key: string;
  when?: string;
  white: string;
  whiteElo?: number;
  black: string;
  blackElo?: number;
  result: string;
  /** Your result, in your games (colors the result). */
  yours?: 'win' | 'loss' | 'draw';
  /** The moves from the position (the first is the move played here), when known. */
  sans?: string[];
  /** The game's ply at the position (for move numbers), when known. */
  ply?: number;
  /** The move played here when the rest isn't loaded yet. */
  reply?: string;
  /** An example game: load its moves (and its ply here). */
  load?: () => Promise<{ sans: string[]; ply: number }>;
  /** Open the game (your games). */
  open?: string;
  /** Speed or event, small. */
  note?: string;
}

/** "2026-03" as "Mar 2026" (the explorer gives a month, or only a year). */
const monthText = (month?: string, year?: number) => {
  const m = month && /^(\d{4})-(\d{2})$/.exec(month);
  if (m) return new Date(+m[1], +m[2] - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  return year ? String(year) : undefined;
};

const resultText = (r: string) => (r === '1/2-1/2' ? '½–½' : r === '1-0' ? '1–0' : r === '0-1' ? '0–1' : '*');

/** The moves of a game from where it reached `key` (the first `AFTER` of them; the explorer's key: board, side, castling, en passant), and its ply there. */
function movesFrom(sans: readonly string[], key: string): { sans: string[]; ply: number } | undefined {
  let pos: Position | undefined = posFromFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -');
  for (let i = 0; i <= sans.length && pos; i++) {
    if (keyOf(pos) === key) return { sans: sans.slice(i, i + AFTER), ply: i };
    if (i === sans.length) break;
    pos = playSan(pos, sans[i])?.pos;
  }
  return undefined;
}

function GamesTable({ fenKey, rows, orientation, onPlay, searching, empty, ply }: { fenKey: string; rows: Row[] | undefined; orientation: Color; onPlay?: (san: string) => void; searching?: { done: number; total: number }; empty: string; ply?: number }) {
  const [shown, setShown] = useState(FIRST);
  // Only the games with this reply (kept per position).
  const [only, setOnly] = useState<{ key: string; san: string }>();
  const pick = only?.key === fenKey ? only.san : undefined;
  const replies = useMemo(() => {
    const n = new Map<string, number>();
    for (const r of rows ?? []) {
      const san = r.sans?.[0] ?? r.reply;
      if (san) n.set(san, (n.get(san) ?? 0) + 1);
    }
    return [...n].sort((a, b) => b[1] - a[1]);
  }, [rows]);
  const [loaded, setLoaded] = useState<Record<string, { sans: string[]; ply: number } | 'busy' | 'failed'>>({});
  const [preview, setPreview] = useState<{ pos: Position; uci?: string; board?: Element; x: number; y: number }>();
  useBoardPeek(useMemo(() => preview?.board && { board: preview.board, pos: preview.pos, lastMove: preview.uci, onClose: () => setPreview(undefined) }, [preview]));
  const start = useMemo(() => posFromFen(fenKey), [fenKey]);
  // Move numbers: the game's own ply here, else the board's (the explorer's key has no move number).
  const sideOffset = start?.turn === 'black' ? 1 : 0;
  const plyHere = (n?: number) => n ?? (ply !== undefined && ply % 2 === sideOffset ? ply : sideOffset);
  if (!rows) return <div className="muted small">{searching && searching.total ? `Looking through ${searching.done.toLocaleString()} of ${searching.total.toLocaleString()} games…` : 'Looking…'}</div>;
  if (!rows.length) return <div className="muted small">{empty}</div>;
  const list = pick ? rows.filter((r) => (r.sans?.[0] ?? r.reply) === pick) : rows;
  const hover = (e: ReactPointerEvent<HTMLElement>, pos: Position, uci?: string) => {
    // (A move that came under a mouse at rest shows once the mouse moves on it.)
    if (e.pointerType !== 'mouse' || e.buttons || (e.type === 'pointerenter' ? !cameTo(e) : !(e.movementX || e.movementY))) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.min(Math.max(4, r.left + r.width / 2 - PREVIEW / 2), window.innerWidth - PREVIEW - 4);
    const y = r.bottom + 6 + PREVIEW > window.innerHeight ? r.top - PREVIEW - 6 : r.bottom + 6;
    setPreview({ pos, uci, board: boardInView(), x, y });
  };
  const open = (row: Row) => {
    if (!row.load || loaded[row.key]) return;
    setLoaded((l) => ({ ...l, [row.key]: 'busy' }));
    row.load().then(
      (sans) => setLoaded((l) => ({ ...l, [row.key]: sans })),
      () => setLoaded((l) => ({ ...l, [row.key]: 'failed' })),
    );
  };
  return (
    <div className="ex-games">
      {replies.length > 1 && (
        <div className="ex-g-filter" role="group" aria-label="Reply">
          <button className={`chip ${!pick ? 'active' : ''}`} onClick={() => setOnly(undefined)}>
            All <span className="muted">{rows.length}</span>
          </button>
          {replies.map(([san, n]) => (
            <button key={san} className={`chip ${pick === san ? 'active' : ''}`} onClick={() => setOnly(pick === san ? undefined : { key: fenKey, san })}>
              {san} <span className="muted">{n}</span>
            </button>
          ))}
        </div>
      )}
      <table className="ex-games-table">
        <tbody>
          {list.slice(0, shown).map((row) => {
            const got = loaded[row.key];
            const fetched = typeof got === 'object' ? got : undefined;
            const sans = row.sans ?? fetched?.sans;
            const ply0 = plyHere(row.ply ?? fetched?.ply);
            // The positions along the moves (for the previews).
            const steps: { san: string; uci: string; pos: Position }[] = [];
            let pos: Position | undefined = start;
            for (const san of sans ?? []) {
              const r = pos && playSan(pos, san);
              if (!r) break;
              steps.push({ san: r.san, uci: r.uci, pos: r.pos });
              pos = r.pos;
            }
            return (
              <tr key={row.key}>
                <td className={`ex-g-result ${row.yours ?? ''}`}>{resultText(row.result)}</td>
                <td className="ex-g-when small nowrap">{row.when}</td>
                <td className="ex-g-players small">
                  <span className="keep-case">{row.white}</span>
                  {row.whiteElo ? <span className="muted"> {row.whiteElo}</span> : null}
                  <span className="muted"> – </span>
                  <span className="keep-case">{row.black}</span>
                  {row.blackElo ? <span className="muted"> {row.blackElo}</span> : null}
                  {row.note && <span className="muted"> · {row.note}</span>}
                </td>
                <td className="ex-g-moves small">
                  {steps.length ? (
                    steps.map((s, j) => {
                      const prefix = moveNumberPrefix(ply0 + j, j === 0);
                      return (
                        <span key={j}>
                          {j > 0 && ' '}
                          {prefix && `${prefix} `}
                          <span
                            className={`ex-g-move ${j === 0 ? 'first' : ''}`}
                            onPointerEnter={(e) => hover(e, s.pos, s.uci)}
                            onPointerMove={(e) => !preview && hover(e, s.pos, s.uci)}
                            onPointerLeave={() => setPreview(undefined)}
                            onClick={j === 0 && onPlay ? () => onPlay(s.san) : undefined}
                            title={j === 0 && onPlay ? `Play ${s.san}` : undefined}
                          >
                            {s.san}
                          </span>
                        </span>
                      );
                    })
                  ) : (
                    <>
                      {row.reply && (
                        <span className="ex-g-move first" onClick={onPlay ? () => onPlay(row.reply!) : undefined} title={onPlay ? `Play ${row.reply}` : undefined}>
                          {moveNumberPrefix(ply0, true)} {row.reply}
                        </span>
                      )}{' '}
                      {row.load &&
                        (got === 'busy' ? (
                          <span className="muted">…</span>
                        ) : got === 'failed' ? (
                          <span className="warn-text">couldn’t load</span>
                        ) : (
                          <button className="link-btn small" onClick={() => open(row)} title="Load the game's moves from here">
                            moves ▸
                          </button>
                        ))}
                    </>
                  )}
                </td>
                <td className="ex-g-open">
                  {row.open && (
                    <a className="btn ghost small icon-btn" href={row.open} title="Open the game here">
                      ↗
                    </a>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {list.length > shown && (
        <button className="small ghost show-all" onClick={() => setShown((n) => n + 20)}>
          Show more ({list.length - shown} more)
        </button>
      )}
      {preview &&
        !preview.board &&
        createPortal(
          <div className="engine-preview" style={{ left: preview.x, top: preview.y }}>
            <MiniBoard pos={preview.pos} orientation={orientation} lastMove={preview.uci} size={PREVIEW} />
          </div>,
          document.body,
        )}
    </div>
  );
}

/** Your games (or a scouted player's) through the position: every one, newest first. */
export function LocalGames({
  fenKey,
  games,
  orientation,
  onPlay,
  mine,
}: {
  fenKey: string;
  games: readonly StoredGame[] | undefined;
  orientation: Color;
  onPlay?: (san: string) => void;
  /** Your own games: results colored by yours, and a link to open each. */
  mine: boolean;
}) {
  const search = usePositionSearch(games, fenKey);
  const rows = useMemo(() => {
    if (!games || !search.paths) return undefined;
    const out: (Row & { at: number })[] = [];
    for (const g of games) {
      const path = search.paths.get(g.id);
      if (!path) continue;
      const ply = path.length;
      const yours = g.userScore === 1 ? 'win' : g.userScore === 0 ? 'loss' : g.userScore === 0.5 ? 'draw' : undefined;
      out.push({
        key: g.id,
        when: fmtDate(g.playedAt),
        white: g.white,
        whiteElo: g.whiteElo,
        black: g.black,
        blackElo: g.blackElo,
        result: g.result,
        ...(mine && yours ? { yours } : {}),
        sans: g.sans.slice(ply, ply + AFTER),
        ply,
        ...(mine ? { open: href(`games/${encodeURIComponent(g.id)}`, { ply: String(ply) }) } : {}),
        note: g.timeClass,
        at: g.playedAt,
      });
    }
    return out.sort((a, b) => b.at - a.at);
  }, [games, search.paths]);
  return <GamesTable fenKey={fenKey} rows={rows} orientation={orientation} onPlay={onPlay} searching={search} empty="No games reached this position." />;
}

/** The explorer's example games for the position (masters or Lichess), their moves loaded on demand. */
export function SampleGames({ fenKey, db, top, recent, orientation, onPlay, ply }: { fenKey: string; db: 'masters' | 'lichess'; top?: TopGame[]; recent?: TopGame[]; orientation: Color; onPlay?: (san: string) => void; ply?: number }) {
  const start = useMemo(() => posFromFen(fenKey), [fenKey]);
  const rows = useMemo(() => {
    const list = [...(recent ?? []).map((g) => ({ g, kind: 'recent' })), ...(top ?? []).map((g) => ({ g, kind: 'top' }))];
    const seen = new Set<string>();
    const out: Row[] = [];
    for (const { g, kind } of list) {
      if (seen.has(g.id)) continue;
      seen.add(g.id);
      const reply = g.uci && start ? playUci(start, g.uci)?.san : undefined;
      out.push({
        key: g.id,
        when: monthText(g.month, g.year),
        white: g.white.name,
        whiteElo: g.white.rating,
        black: g.black.name,
        blackElo: g.black.rating,
        result: g.winner === 'white' ? '1-0' : g.winner === 'black' ? '0-1' : '1/2-1/2',
        reply,
        note: [g.speed, db === 'lichess' ? (kind === 'recent' ? 'recent' : 'top rated') : undefined].filter(Boolean).join(' · ') || undefined,
        load: async () => {
          const read = modelGameFromPgn(await sampleGamePgn(db, g.id));
          const from = read && movesFrom(read.sans, fenKey);
          if (!from) throw new Error('not found');
          return from;
        },
      });
    }
    return out;
  }, [top, recent, fenKey, start, db]);
  return (
    <GamesTable
      fenKey={fenKey}
      rows={top || recent ? rows : undefined}
      orientation={orientation}
      onPlay={onPlay}
      ply={ply}
      empty={db === 'masters' ? 'No master games here.' : 'No example games here.'}
    />
  );
}
