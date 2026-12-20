/**
 * Positional's position search: strong over-the-board games (both players 2200+) with the same pawn
 * structure as yours, from any opening, the closest piece placement first; what the players did next;
 * and each game at the structure, with the moves after it. Any of them can be played through (Play it through:
 * guessing your side's moves from where the structure starts, as a model game), the closest one you haven't
 * played first.
 */
import { useEffect, useMemo, useState } from 'react';
import type { Position } from 'chessops/chess';
import type { Color } from '../lib/chess';
import { matchStructure, nextIdeas, NEXT_PLIES, type NextIdea, type StructureMatch } from '../lib/structureSearch';
import { structureGames } from '../services/otbExplorer';
import type { StructureGame } from '../lib/otbExplorer';
import { MiniBoard } from './MiniBoard';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { practiceTally, structureChapterId, structureModelGame } from '../lib/structurePractice';
import { modelGameHref } from './ModelGames';
import type { ModelGame } from '../lib/modelGames';

/** A strong game played through: kept as a model game (once), then opened to guess your moves. */
async function playThrough(color: Color, structure: string, m: StructureMatch) {
  const g = structureModelGame(color, structure, m.game, m.sans);
  if (!(await db.modelGames.get(g.id))) await db.modelGames.put(g);
  window.location.hash = modelGameHref(g.id);
}

const RESULT = { 1: '1–0', 2: '0–1', 3: '½–½' } as const;

function Ideas({ title, list, side }: { title: string; list: NextIdea[]; side: Color }) {
  if (!list.length) return null;
  return (
    <div className="ss-ideas">
      <div className="muted small">{title}</div>
      <div className="ss-chips">
        {list.map((i) => (
          <span key={i.move} className="ss-chip small" title={`${side === 'white' ? 'White' : 'Black'} played ${i.move} in ${i.games} of these games, scoring ${Math.round(100 * i.score)}%`}>
            <b>{side === 'black' ? '…' : ''}{i.move}</b> <span className="muted">{i.games}× · {Math.round(100 * i.score)}%</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function GameRow({ m, you, open, onToggle, played, onPlay }: { m: StructureMatch; you: Color; open: boolean; onToggle: () => void; played?: ModelGame; onPlay: () => void }) {
  const [, white, black, we, be, date, result, ply, event] = m.game;
  const year = Math.floor(date / 10000);
  const next = m.sans.slice(ply, ply + NEXT_PLIES);
  return (
    <div className={`ss-game ${open ? 'open' : ''}`}>
      <button className="ss-game-head small" onClick={onToggle} aria-expanded={open}>
        <span className="ss-names">
          {white} {we ? `(${we})` : ''} – {black} {be ? `(${be})` : ''}
        </span>
        <span className="muted">
          {RESULT[result]} · {[event, year || ''].filter(Boolean).join(' ')} · from move {Math.ceil(ply / 2)}
          {m.distance ? ' · near variant' : ''}
          {m.placement >= 0.5 ? ` · ${Math.round(100 * m.placement)}% of pieces on your squares` : ''}
          {played?.studiedAt ? ` · played through${played.guesses?.total ? `: ${played.guesses.right} of ${played.guesses.total} guessed` : ''}` : ''}
        </span>
      </button>
      {open && (
        <div className="ss-game-body">
          <MiniBoard pos={m.pos} orientation={you} size={180} />
          <div className="small ss-next">
            <div className="muted">Then</div>
            {next.map((san, i) => {
              const at = ply + i;
              return (
                <span key={i}>
                  {at % 2 === 0 ? `${at / 2 + 1}. ` : i === 0 ? `${Math.ceil(at / 2)}… ` : ''}
                  {san}{' '}
                </span>
              );
            })}
            <div style={{ marginTop: 8 }}>
              <button className="small" onClick={onPlay} title="Guess your side's moves from here on, as in a model game">
                ▶ {played?.studiedAt ? 'Play it through again' : 'Play it through'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function StructureSearch({ structure, pos, you, only }: { structure: string; pos: Position; you: Color; /** Just the button to play the next one through, or just what they did and the games. */ only?: 'practice' | 'games' }) {
  const [games, setGames] = useState<StructureGame[]>();
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState<number>();
  const [more, setMore] = useState(false);
  useEffect(() => {
    let off = false;
    setGames(undefined);
    setError(undefined);
    structureGames(structure).then(
      (g) => !off && setGames(g),
      (e: Error) => !off && setError(e.message),
    );
    return () => {
      off = true;
    };
  }, [structure]);
  const matches = useMemo(() => (games ? matchStructure(games, structure, pos) : undefined), [games, structure, pos]);
  // The games of this structure you've played through (model games under the structure's "chapter").
  const playedRows = useLiveQuery(() => db.modelGames.where('chapterId').equals(structureChapterId(you, structure)).toArray(), [you, structure]);
  const played = useMemo(() => new Map((playedRows ?? []).map((g) => [g.gameId, g])), [playedRows]);
  const exact = useMemo(() => matches?.filter((m) => !m.distance) ?? [], [matches]);
  // What was played next: in the games with exactly these pawns, or the near ones too when there are few.
  const ideas = useMemo(() => (matches ? nextIdeas(exact.length >= 8 ? exact : matches) : undefined), [matches, exact]);
  if (error) return only === 'practice' ? null : <div className="muted small">{error}</div>;
  if (!matches) return <div className="muted small">Looking for strong games with these pawns…</div>;
  if (!matches.length) return only === 'practice' ? null : <div className="muted small">No games between 2200+ players with this structure in the database.</div>;
  const me = you === 'white' ? 'White' : 'Black';
  const them = you === 'white' ? 'Black' : 'White';
  const shown = more ? matches.slice(0, 30) : matches.slice(0, 6);
  const playedOf = (m: StructureMatch) => played.get(`lumbra:${m.game[0]}`);
  // The next to play: the closest of these pawns exactly (else a near variant) you haven't played through.
  const next = [...exact, ...matches].find((m) => !playedOf(m)?.studiedAt);
  const tally = practiceTally(playedRows ?? []);
  if (only === 'practice' && !next)
    return <div className="muted small">You've played through every game with these pawns here{tally.total ? `, ${Math.round((100 * tally.right) / tally.total)}% of your moves guessed` : ''}: play one again from the list below.</div>;
  return (
    <div className="col ss" style={{ gap: 8 }}>
      {next && only !== 'games' && (
        <div className="ss-practice">
          <button className="primary" onClick={() => void playThrough(you, structure, next)}>
            ▶ Play a strong game through
          </button>
          <span className="muted small">
            {next.game[1]} – {next.game[2]}, from move {Math.ceil(next.game[7] / 2)}: you guess {me}'s moves, then sum up the plan in a sentence.
            {tally.played ? ` Played through so far: ${tally.played} game${tally.played === 1 ? '' : 's'}${tally.total ? `, ${Math.round((100 * tally.right) / tally.total)}% of your moves guessed` : ''}.` : ''}
          </span>
        </div>
      )}
      {only !== 'practice' && (
        <>
      <div className="muted small">
        {exact.length ? `${exact.length.toLocaleString()} game${exact.length === 1 ? '' : 's'}` : 'No games'} between 2200+ players with these exact pawns
        {matches.length > exact.length
          ? `${exact.length ? ', and' : '; '} ${(matches.length - exact.length).toLocaleString()} with a near variant (a flank pawn more or less, or a c- or f-pawn on another square)`
          : ''}
        , from any opening. In the next {NEXT_PLIES / 2} moves:
      </div>
      {ideas && (
        <div className="ss-ideas-grid">
          <Ideas title={`${me} (you): pawn moves`} list={ideas[you].pawns} side={you} />
          <Ideas title={`${me} (you): pieces went to`} list={ideas[you].pieces} side={you} />
          <Ideas title={`${them}: pawn moves`} list={ideas[you === 'white' ? 'black' : 'white'].pawns} side={you === 'white' ? 'black' : 'white'} />
          <Ideas title={`${them}: pieces went to`} list={ideas[you === 'white' ? 'black' : 'white'].pieces} side={you === 'white' ? 'black' : 'white'} />
        </div>
      )}
      <div className="muted small">The games, closest to your piece placement first:</div>
      <div className="col" style={{ gap: 2 }}>
        {shown.map((m, i) => (
          <GameRow key={i} m={m} you={you} open={open === i} onToggle={() => setOpen(open === i ? undefined : i)} played={playedOf(m)} onPlay={() => void playThrough(you, structure, m)} />
        ))}
      </div>
      {matches.length > 6 && (
        <button className="link-btn small" style={{ alignSelf: 'flex-start' }} onClick={() => setMore(!more)}>
          {more ? 'Fewer' : `More games (${Math.min(30, matches.length)})`}
        </button>
      )}
        </>
      )}
    </div>
  );
}
