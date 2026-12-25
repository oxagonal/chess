/**
 * Model games for one of your games (From your games → a loss after the opening → Find one): strong games
 * that went the same way to where it left your prep, and what they did from there, from the Lichess masters
 * database and Lumbra's Gigabase. Where too few reached that position, also the games through the position
 * where your prep ended. Add keeps one with the chapter, to play through guessing your side's moves.
 */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { compactLine, keyOf, playSan, playUci, startPos, type Color } from '../lib/chess';
import { lumbraCandidate, lumbraThrough, rankCandidates, type ModelCandidate } from '../lib/gameModels';
import { modelGameId, type ModelGame } from '../lib/modelGames';
import { gameStructures, structureKey } from '../lib/structureKey';
import { notAReference } from '../lib/structureSearch';
import type { PrepGame } from '../lib/prepPayoff';
import type { TopGame } from '../lib/types';
import { addModelGame } from '../db/modelGames';
import { masterGames } from '../services/explorer';
import { attachModelGame } from '../services/modelGames';
import { structureGames } from '../services/otbExplorer';
import { ConnectLichessButton } from './LichessConnect';
import type { Position } from 'chessops/chess';
import { friendlyError } from '../lib/friendlyError';
import { Button } from './ui';

const SHOWN = 8;
/** Fewer than this through where the game left your prep: also the games through where your prep ended. */
const ENOUGH = 4;

function positionAfter(sans: readonly string[]): Position | undefined {
  let pos: Position = startPos();
  for (const s of sans) {
    const r = playSan(pos, s);
    if (!r) return undefined;
    pos = r.pos;
  }
  return pos;
}

interface Search {
  /** The moves to the position, and what it's called. */
  path: string[];
  label: string;
  found?: ModelCandidate[];
  masters?: TopGame[];
  error?: string;
  login?: boolean;
}

async function search(path: string[], gameSans: readonly string[], signal: AbortSignal): Promise<{ found: ModelCandidate[]; masters: TopGame[]; error?: string; login?: boolean }> {
  const pos = positionAfter(path);
  if (!pos) return { found: [], masters: [] };
  const out: ModelCandidate[] = [];
  let masters: TopGame[] = [];
  let error: string | undefined;
  let login = false;
  // The masters database: its top games through the position (any move order).
  try {
    masters = await masterGames(keyOf(pos), signal);
    for (const t of masters) {
      const next = t.uci ? playUci(pos, t.uci)?.san : undefined;
      out.push({
        source: 'masters',
        id: t.id,
        white: t.white.name,
        black: t.black.name,
        whiteElo: t.white.rating,
        blackElo: t.black.rating,
        year: t.year,
        winner: t.winner,
        next: next ? [next] : [],
      });
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    login = (e as Error).name === 'LichessLoginRequired';
    error = login ? 'The masters database needs your Lichess account.' : friendlyError(e, 'the masters database');
  }
  // Lumbra: the strong games filed with the position's pawn structure, or the one the game went on to,
  // that played exactly these moves.
  try {
    const keys = new Set([structureKey(pos), gameStructures(gameSans).main?.key].filter((k): k is string => !!k));
    for (const k of keys) {
      const games = (await structureGames(k)).filter((g) => !notAReference(g));
      for (const g of lumbraThrough(games, path)) out.push(lumbraCandidate(g, path));
    }
  } catch {
    /* not set up, or offline: the masters database's alone */
  }
  return { found: out, masters, error, login };
}

export function GameModelFinder({ chapter, game, onClose }: { chapter: { id: string; color: Color }; game: PrepGame; onClose: () => void }) {
  const sans = game.game.sans;
  const outPath = game.outIndex !== undefined ? sans.slice(0, game.outIndex) : game.path;
  const [searches, setSearches] = useState<Search[]>([]);
  const [adding, setAdding] = useState<string>();
  const [added, setAdded] = useState<string>();
  useEffect(() => {
    const ctrl = new AbortController();
    const first: Search = { path: outPath, label: outPath.length ? `after ${compactLine(outPath.slice(-1), outPath.length - 1)}, where your game left your prep` : 'from the start' };
    setSearches([first]);
    void (async () => {
      try {
        const a = await search(outPath, sans, ctrl.signal);
        const done: Search[] = [{ ...first, ...a, found: rankCandidates(a.found, chapter.color) }];
        setSearches(done);
        // Too few: the games through where your prep ended too (one move earlier, usually).
        if (a.found.length < ENOUGH && game.path.length && game.path.length < outPath.length) {
          const second: Search = { path: game.path, label: `after ${compactLine(game.path.slice(-1), game.path.length - 1)}, where your prep ended` };
          setSearches([...done, second]);
          const b = await search(game.path, sans, ctrl.signal);
          const seen = new Set(done[0].found!.map((c) => c.id));
          setSearches([...done, { ...second, ...b, found: rankCandidates(b.found.filter((c) => !seen.has(c.id)), chapter.color) }]);
        }
      } catch {
        /* closed */
      }
    })();
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.game.id]);

  const add = async (s: Search, c: ModelCandidate) => {
    setAdding(c.id);
    try {
      if (c.source === 'masters') {
        const top = s.masters?.find((t) => t.id === c.id);
        if (top) await attachModelGame(chapter, top, s.path);
      } else {
        const row: ModelGame = {
          id: modelGameId(chapter.id, c.id),
          chapterId: chapter.id,
          color: chapter.color,
          white: c.white,
          black: c.black,
          ...(c.whiteElo ? { whiteElo: c.whiteElo } : {}),
          ...(c.blackElo ? { blackElo: c.blackElo } : {}),
          ...(c.year ? { year: c.year } : {}),
          result: c.winner === 'white' ? '1-0' : c.winner === 'black' ? '0-1' : '1/2-1/2',
          ...(c.winner ? { winner: c.winner } : {}),
          gameId: c.id,
          sans: c.sans ?? [],
          branch: [...s.path],
          createdAt: Date.now(),
        };
        await addModelGame(row);
      }
      setAdded(c.id);
    } catch (e) {
      alert(friendlyError(e, 'Lichess for the game'));
    } finally {
      setAdding(undefined);
    }
  };

  return createPortal(
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel col gmf" role="dialog" aria-label="Model games for this game" style={{ gap: 10 }}>
        <div className="row" style={{ alignItems: 'baseline' }}>
          <h3 style={{ margin: 0 }}>Model games for this game</h3>
          <span className="spacer" />
          <Button kind="ghost" small onClick={onClose} aria-label="Close">
            ✕
          </Button>
        </div>
        <div className="muted small">
          Strong games that went the way yours did ({compactLine(outPath)}), your side's wins first: the masters database, and Lumbra's games between
          2200+ players that played exactly these moves.
        </div>
        {searches.map((s) => (
          <div key={s.path.join(' ')} className="col" style={{ gap: 6 }}>
            <div className="struct-label">Games {s.label}</div>
            {s.error && (
              <div className="muted small">
                {s.error} {s.login && <ConnectLichessButton />}
              </div>
            )}
            {!s.found ? (
              <div className="muted small">Looking…</div>
            ) : !s.found.length ? (
              <div className="muted small">None found here.</div>
            ) : (
              s.found.slice(0, SHOWN).map((c) => (
                <div key={c.id} className="gmf-row">
                  <div className="col" style={{ gap: 2, minWidth: 0, flex: 1 }}>
                    <span className="small">
                      <b className={chapter.color === 'white' ? 'mg-you' : ''}>
                        <span className="keep-case">{c.white}</span>
                        {c.whiteElo ? ` ${c.whiteElo}` : ''}
                      </b>{' '}
                      –{' '}
                      <b className={chapter.color === 'black' ? 'mg-you' : ''}>
                        <span className="keep-case">{c.black}</span>
                        {c.blackElo ? ` ${c.blackElo}` : ''}
                      </b>
                    </span>
                    <span className="muted small">
                      <span className={`mg-result ${c.winner === chapter.color ? 'won' : c.winner ? 'lost' : ''}`}>
                        {c.winner === 'white' ? '1–0' : c.winner === 'black' ? '0–1' : '½–½'}
                      </span>
                      {c.year ? ` · ${c.year}` : ''} · {c.source === 'masters' ? 'Masters' : 'Lumbra'}
                      {c.event ? ` · ${c.event}` : ''}
                      {c.next.length ? ` · then ${compactLine(c.next.slice(0, 6), s.path.length)}` : ''}
                    </span>
                  </div>
                  {added === c.id ? (
                    <span className="badge good">Added</span>
                  ) : (
                    <button className="small primary" disabled={!!adding} onClick={() => void add(s, c)}>
                      {adding === c.id ? 'Adding…' : 'Add'}
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        ))}
      </div>
    </div>,
    document.body,
  );
}
