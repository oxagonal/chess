/**
 * Win back your points, outside its page: the positions and their worth (useWinBack), the tally on the
 * Games tab (WinBackCard), and, in a game's review, the points that slipped in it (WinBackPrompt): the
 * review ends with a way to win them back.
 */
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { gameDrillId, practicalDrillId, thrownId, type EndgameProgress } from '../lib/endgame';
import { findThrown } from '../lib/endgameGames';
import { moveNumberPrefix } from '../lib/chess';
import type { StoredGame } from '../lib/types';
import { halvesText, pointsOf, isWinBackRow, levelCount, levelsWon, oppEloOf, tally, worthOf, type WinBackTally } from '../lib/winback';
import { href, navigate } from '../router';
import { putThrown } from '../services/endgames';

export interface WinBackItem {
  row: EndgameProgress;
  /** Half-points it let slip. */
  worth: number;
  /** Levels won back, of how many. */
  won: number;
  levels: number;
  score?: number;
  reviewed: boolean;
  oppElo?: number;
}

/** The game's result from what's kept with a position from it (an older one: from how it slipped). */
function scoreOf(r: EndgameProgress, g?: { score?: number }): number | undefined {
  if (g?.score !== undefined) return g.score;
  if (r.game?.score !== undefined) return r.game.score;
  const k = r.game?.kind;
  return k === 'resigned' || k === 'hold' ? 0 : k === 'agreed' ? 0.5 : undefined;
}

/** Every position from your games where the result slipped, with its worth, newest first. */
export function useWinBack(): { items: WinBackItem[]; tally: WinBackTally; toReview: number } | undefined {
  const rows = useLiveQuery(() => db.endgames.filter(isWinBackRow).toArray(), []);
  const ids = useMemo(() => [...new Set((rows ?? []).map((r) => r.game!.id))].sort().join('\n'), [rows]);
  // The games' results and whether you've reviewed them (read a few at a time: they carry their reviews).
  const [games, setGames] = useState<Map<string, { score?: number; reviewed: boolean; oppElo?: number }>>();
  useEffect(() => {
    if (!rows) return;
    let off = false;
    void (async () => {
      const list = ids ? ids.split('\n') : [];
      const out = new Map<string, { score?: number; reviewed: boolean; oppElo?: number }>();
      for (let i = 0; i < list.length; i += 20) {
        for (const g of await db.games.bulkGet(list.slice(i, i + 20))) if (g) out.set(g.id, { score: g.userScore, reviewed: !!g.reviewedAt, oppElo: oppEloOf(g) });
        if (off) return;
      }
      setGames(out);
    })();
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, !rows]);
  return useMemo(() => {
    if (!rows || !games) return undefined;
    const byGame = new Map<string, EndgameProgress[]>();
    for (const r of rows) byGame.set(r.game!.id, [...(byGame.get(r.game!.id) ?? []), r]);
    const items: WinBackItem[] = [];
    for (const [id, list] of byGame) {
      const g = games.get(id);
      const score = scoreOf(list[0], g);
      if (score === undefined || score >= 1) continue;
      const worth = worthOf(list, score);
      for (const row of list) {
        const w = worth.get(row.id) ?? 0;
        if (w > 0) items.push({ row, worth: w, won: levelsWon(row), levels: levelCount(row), score, reviewed: !!g?.reviewed, oppElo: g?.oppElo ?? row.game?.oppElo });
      }
    }
    items.sort((a, b) => b.row.game!.playedAt - a.row.game!.playedAt || a.row.game!.ply - b.row.game!.ply);
    const toReview = new Set(items.filter((i) => !i.reviewed && i.won === 0).map((i) => i.row.game!.id)).size;
    return { items, tally: tally(items.map((i) => ({ worth: i.worth, won: i.won > 0 }))), toReview };
  }, [rows, games]);
}

/** Where a position is played: the level to play next (a tablebase one is an endgame drill). */
export function playHref(item: Pick<WinBackItem, 'row' | 'won' | 'levels'>, level?: number): string {
  if (item.levels === 1) return href('endgames', { drill: item.row.id });
  return href('winback', { play: item.row.id, level: String(level ?? Math.min(item.levels, item.won + 1)) });
}

/** On the Games tab: how much you've won back, and a way in. */
export function WinBackCard() {
  const wb = useWinBack();
  if (!wb || !wb.items.length) return null;
  const { tally: t, toReview } = wb;
  return (
    <div className="panel row game-mistakes" style={{ gap: 12, alignItems: 'center' }}>
      <div className="col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
        <b>
          Win back your points: {pointsOf(t.won)} of {halvesText(t.thrown)} won back
        </b>
        <span className="muted small">
          The points that slipped after the opening, to win back against Stockfish.
          {t.open ? ` ${t.open} to go` : ''}
          {toReview ? `; ${toReview} of those games not reviewed yet` : ''}.
        </span>
      </div>
      <a className={`btn ${t.open ? 'primary' : ''}`} href={href('winback')}>
        {t.open ? 'Win them back' : 'See them'}
      </a>
    </div>
  );
}

/** "34." / "34..." before the move where it slipped. */
export const moveText = (ply: number) => moveNumberPrefix(ply, true);

/**
 * In a game's review (a game you didn't win): the points that slipped in it and where, each to win back
 * from there. A slip the computer review shows that isn't kept yet (its check comes later) is kept when
 * you play it.
 */
export function WinBackPrompt({ game }: { game: StoredGame }) {
  const id = game.id;
  const rows = useLiveQuery(() => db.endgames.bulkGet([gameDrillId(id), practicalDrillId(id), thrownId(id)]), [id]);
  const lost = game.userScore !== undefined && game.userScore < 1;
  const reviewed = !!game.review?.evals?.length && game.review.complete !== false;
  const live = useMemo(() => (lost && reviewed ? findThrown(game) : undefined), [lost, reviewed, game]);
  if (!rows || !lost) return null;
  const have = rows.filter((r): r is EndgameProgress => !!r && isWinBackRow(r));
  const pending: EndgameProgress | undefined =
    live && !rows[2]
      ? { id: thrownId(id), source: 'thrown', fen: live.fen, goal: live.goal, practical: true, game: { id, opponent: '', playedAt: game.playedAt, you: game.userColor, ply: live.ply, played: live.played, best: [], kind: live.kind }, tries: 0, clean: 0, streak: 0, step: 0 }
      : undefined;
  const list = pending ? [...have, pending] : have;
  const worth = worthOf(list, game.userScore!);
  const items = list
    .map((row) => ({ row, worth: worth.get(row.id) ?? 0, won: levelsWon(row), levels: levelCount(row) }))
    .filter((i) => i.worth > 0)
    .sort((a, b) => a.row.game!.ply - b.row.game!.ply);
  if (!items.length) return null;
  const open = items.filter((i) => i.won === 0);
  const sum = (xs: typeof items) => xs.reduce((n, i) => n + i.worth, 0);
  const play = async (i: (typeof items)[number]) => {
    if (i.row === pending) await putThrown(game);
    window.location.hash = playHref(i);
  };
  return (
    <div className="panel col winback-prompt" style={{ gap: 6 }}>
      <b>{open.length ? `You let ${halvesText(sum(open))} slip in this game` : `Won back: ${halvesText(sum(items))}`}</b>
      <span className="muted small">
        {open.length
          ? 'Win it back against Stockfish, from where it went (at about your opponent’s strength first).'
          : 'Every point that slipped here is won back. The next levels: on the clock, then against its best defense.'}
      </span>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {items.map((i) => (
          <button key={i.row.id} className={i.won === 0 ? 'small primary' : 'small'} onClick={() => void play(i)}>
            {moveText(i.row.game!.ply)} {i.row.game!.played}: {i.won === 0 ? 'win it back' : i.won < i.levels ? `level ${i.won + 1}` : 'play again'} ▸
          </button>
        ))}
        <button className="small ghost" onClick={() => navigate('winback')}>
          All of them
        </button>
      </div>
    </div>
  );
}
