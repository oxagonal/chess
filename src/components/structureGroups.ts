/**
 * Your games' pawn structures (lib/structureKey), read a slice at a time so a page stays responsive, grouped for
 * each of your colors as Positional shows them, with what each costs you (lib/positionalProject: points slipped a
 * game in it × how often you reach it). Read on this device, once per game per visit (a game's moves don't change).
 */
import { useEffect, useMemo, useState } from 'react';
import type { Position } from 'chessops/chess';
import { playSan, startPos, type Color } from '../lib/chess';
import { gameStructures, groupByStructure, type HeldStructure } from '../lib/structureKey';
import { rankByCost, slippedIn, type StructureCost } from '../lib/positionalProject';
import { gamePoints } from '../lib/winback';
import type { StoredGame } from '../lib/types';

/** Read once per game per visit to the app (a game's moves don't change). */
const readCache = new Map<string, HeldStructure | null>();
/** What a reviewed game slipped with its structure on the board, by game and review (a review can come later or go deeper). */
const costCache = new Map<string, number | null>();
const costKey = (game: StoredGame) => `${game.id}|${game.review?.analyzedAt ?? 0}|${Object.keys(game.liveEvals ?? {}).length}`;

/** The points a game slipped in its structure (from `ply`), when it has a computer review (lib/positionalProject). */
export function costOf(game: StoredGame, ply: number): number | undefined {
  if (!game.review) return undefined;
  const k = costKey(game);
  if (!costCache.has(k)) {
    const points = gamePoints(game);
    costCache.set(k, points ? slippedIn(points, ply) : null);
  }
  return costCache.get(k) ?? undefined;
}

/** Your games' structures, read a slice at a time so the page stays responsive. */
export function useStructures(games: readonly StoredGame[] | undefined) {
  const [done, setDone] = useState(0);
  useEffect(() => {
    if (!games) return;
    let i = 0;
    let stop = false;
    const step = () => {
      if (stop) return;
      const end = Math.min(games.length, i + 60);
      for (; i < end; i++) {
        const g = games[i];
        if (!readCache.has(g.id)) readCache.set(g.id, gameStructures(g.sans).main ?? null);
        const s = readCache.get(g.id);
        if (s) costOf(g, s.ply);
      }
      setDone(i);
      if (i < games.length) setTimeout(step, 0);
    };
    step();
    return () => {
      stop = true;
    };
  }, [games]);
  return { done, total: games?.length ?? 0 };
}

export interface Group {
  key: string;
  you: Color;
  /** Your games with it (newest first), each with the ply it first holds at. */
  games: { game: StoredGame; s: HeldStructure }[];
  /** Rarer structures within a small difference, folded in. */
  merged: number;
}

export function positionAt(sans: readonly string[], ply: number): Position {
  let pos: Position = startPos();
  for (let i = 0; i < ply && i < sans.length; i++) {
    const r: { pos: Position } | undefined = playSan(pos, sans[i]);
    if (!r) break;
    pos = r.pos;
  }
  return pos;
}

/** Your games grouped by structure (a group from three games, or 0.2% of them), and the groups by what they cost you. */
export function useStructureGroups(games: readonly StoredGame[] | undefined) {
  const read = useStructures(games);
  const { groups, rare } = useMemo(() => {
    // By exact structure (lib/structureKey), apart for each of your colors (the plans aren't the same):
    // a structure with a few of your games is a group; rarer ones join a near one, else count as rare.
    const list = (games ?? []).flatMap((game) => {
      const s = readCache.get(game.id);
      return s ? [{ key: s.key, item: { game, s } }] : [];
    });
    const min = Math.max(3, Math.round(list.length * 0.002));
    const out: Group[] = [];
    let rare = 0;
    for (const you of ['white', 'black'] as Color[]) {
      const g = groupByStructure(
        list.filter((x) => x.item.game.userColor === you),
        min,
      );
      for (const x of g.groups) out.push({ key: x.key, you, games: x.items.sort((a, b) => b.game.playedAt - a.game.playedAt), merged: x.merged.length });
      rare += g.rare.length;
    }
    return { groups: out.sort((a, b) => b.games.length - a.games.length), rare };
    // `read.done` re-reads the cache as it fills.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [games, read.done]);
  // Each structure by what it costs you: points slipped a game in it × how often you reach it.
  const ranked = useMemo(() => {
    const total = (games ?? []).filter((g) => readCache.has(g.id)).length;
    const byKey = new Map(groups.map((g) => [`${g.you}|${g.key}`, g]));
    return rankByCost(
      groups.map((g) => ({ key: g.key, you: g.you, games: g.games.length, costs: g.games.flatMap(({ game, s }) => (costOf(game, s.ply) ?? []) as number[]) })),
      total,
    ).map((rank): { rank: StructureCost; group: Group } => ({ rank, group: byKey.get(`${rank.you}|${rank.key}`)! }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, read.done]);
  return { read, groups, rare, ranked };
}
