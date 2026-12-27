/**
 * Study's position on Home's Today list (components/StudyPosition): which one to show, by your study focus.
 *   - Openings: the position before your move on the most pressing review that's due (drill it), else your
 *     likeliest gap (an opponent's reply with no answer yet, or your move with nothing prepared: add to it), else
 *     somewhere to start (openingStart).
 *   - Endgames: the next drill, as the Endgames page plays them (?drill=next): what's due, your games' first,
 *     then the ones you added, then the classics; else the next classic you haven't played.
 *   - Positional: a plan due for recall (the top of the Positional page), else your commonest structure, as
 *     the page suggests, from your game's position where it appeared; an example of one before that.
 * Pure: the database is read in components/StudyPosition.
 */
import type { Position } from 'chessops/chess';
import { compactLine, fenOf, playSan, posFromFen, START_KEY, startPos, type Color } from './chess';
import { isDue as endgameIsDue, type EndgameProgress } from './endgame';
import { plainText } from './endgameVariants';
import { groupByStructure, type HeldStructure } from './structureKey';
import { structureOf, STRUCTURES } from './structures';
import type { StoredGame, StructureNote } from './types';
import type { EndgameDrill } from '../data/endgames';
import { cardsOf } from './chapters';
import type { RepGraph } from './graph';

export type StudyFocus = 'openings' | 'endgames' | 'positional';

/** The study focus a setting stands for (as Today's Study row reads it: anything else is openings). */
export function studyFocusOf(topic: string | undefined): StudyFocus {
  return topic === 'endgames' || topic === 'positional' ? topic : 'openings';
}

/** Where a tap on the position goes (components/StudyPosition makes it an address). */
export type StudyGo =
  /** A review session of the line to `at` and what follows it, in that color's chapters. */
  | { to: 'review'; color: Color; at: string }
  /** The same for moves you haven't learned yet. */
  | { to: 'learn'; color: Color; at: string }
  /** The builder, all of a color's chapters, along `line`. */
  | { to: 'builder'; color: Color; line: string[] }
  /** An endgame drill. */
  | { to: 'endgame'; id: string }
  /** Positional, where the plans due for recall come first. */
  | { to: 'recall' }
  /** Positional itself. */
  | { to: 'positional' }
  /** Your game's position where the structure appeared, played out against Stockfish. */
  | { to: 'playout'; gameId: string; ply: number }
  /** A structure's card on Positional (its Practice). */
  | { to: 'structure'; color: Color; key: string };

/** A position to show, what to do there, and where the tap goes. */
export interface StudyPick {
  fen: string;
  orientation: Color;
  lastMove?: string;
  caption: string;
  go: StudyGo;
}

/** A move on its way there: as played ("Nf3") and as UCI. */
interface PathMove {
  san: string;
  uci: string;
}

/** The position after `sans` from the start, with the moves as UCI; undefined if one isn't legal. */
function replay(sans: readonly string[]): { pos: Position; moves: PathMove[] } | undefined {
  let pos: Position = startPos();
  const moves: PathMove[] = [];
  for (const san of sans) {
    const r = playSan(pos, san);
    if (!r) return undefined;
    moves.push({ san: r.san, uci: r.uci });
    pos = r.pos;
  }
  return { pos, moves };
}

/** "3...c5": a move written with its number, the ply it's played at (0: White's first). */
const moveText = (san: string, ply: number) => compactLine([san], ply);

/* -------------------------------------------------------------- openings */

/** A review card, as far as picking one goes. */
export interface DueCard {
  id: string;
  color: Color;
  fromKey: string;
  due: number;
  lapses: number;
}

/**
 * Due cards, the most pressing first: the most lapses or misses (the times you answered Again, from the
 * review log), then the longest overdue.
 */
export function byPressing<C extends DueCard>(cards: readonly C[], misses: ReadonlyMap<string, number>): C[] {
  const score = (c: C) => Math.max(c.lapses, misses.get(c.id) ?? 0);
  return [...cards].sort((a, b) => score(b) - score(a) || a.due - b.due || a.id.localeCompare(b.id));
}

/** The position before your move on a due card (`path`: the moves to it from the start), to review it. */
export function drillPick(card: DueCard, path: readonly PathMove[]): StudyPick {
  const last = path[path.length - 1];
  return {
    // The card's position with its move number (a position key has no clocks).
    fen: `${card.fromKey} 0 ${Math.floor(path.length / 2) + 1}`,
    orientation: card.color,
    lastMove: last?.uci,
    caption: last ? `Your move after ${moveText(last.san, path.length - 1)}: due to review` : 'Your first move: due to review',
    go: { to: 'review', color: card.color, at: card.fromKey },
  };
}

/**
 * A gap to fill (pages/Coverage scopeGaps): with `san`, the opponent's move you have no answer to (the last
 * of `path`); without, your move after `path` with nothing prepared. Opens the builder there.
 */
export function gapPick(gap: { color: Color; path: readonly string[]; san?: string }): StudyPick | undefined {
  const r = replay(gap.path);
  if (!r) return undefined;
  const last = r.moves[r.moves.length - 1];
  const at = last && moveText(last.san, r.moves.length - 1);
  return {
    fen: fenOf(r.pos),
    orientation: gap.color,
    lastMove: last?.uci,
    caption: gap.san && at ? `Add your answer to ${at}` : at ? `Add your move after ${at}` : 'Add your first move',
    go: { to: 'builder', color: gap.color, line: [...gap.path] },
  };
}

/**
 * Openings' position: the position before your move on the most pressing review that's due (byPressing), among
 * your trained lines (`graphOf` a color: its chapters' graph of trained moves, as the due counts take them);
 * else the first gap of `gaps` that plays (the likeliest first; only asked for when nothing due is in your lines).
 */
export function openingPick<C extends DueCard>(
  due: readonly C[],
  misses: ReadonlyMap<string, number>,
  graphOf: (color: Color) => RepGraph | undefined,
  gaps: () => readonly { color: Color; path: readonly string[]; san?: string }[],
): StudyPick | undefined {
  const graphs = new Map<Color, RepGraph | undefined>();
  const graph = (color: Color) => {
    if (!graphs.has(color)) graphs.set(color, graphOf(color));
    return graphs.get(color);
  };
  const colors = (['white', 'black'] as Color[]).filter((color) => due.some((c) => c.color === color));
  const trained = colors.flatMap((color) => {
    const g = graph(color);
    return g ? cardsOf(g, due.filter((c) => c.color === color)) : [];
  });
  for (const card of byPressing(trained, misses)) {
    const path = graph(card.color)?.pathTo(card.fromKey);
    if (path) return drillPick(card, path);
  }
  for (const gap of gaps()) {
    const pick = gapPick(gap);
    if (pick) return pick;
  }
  return undefined;
}

/** Fewer games than this say little about what you play. */
const FEW_GAMES = 3;

/**
 * Openings with nothing due and no gap worked out yet, as for someone new: the first move you haven't learned (the
 * shallowest, White's first); else where a chapter's first line ends, to go on from there; and with no chapters, the
 * position your own games reach most, to start one from (`games`: only asked for then).
 */
export function openingStart<C extends DueCard>(fresh: readonly C[], graphOf: (color: Color) => RepGraph | undefined, games: readonly Pick<StoredGame, 'userColor' | 'sans'>[]): StudyPick | undefined {
  const graphs = (['white', 'black'] as Color[]).flatMap((color) => {
    const graph = graphOf(color);
    return graph?.size ? [{ color, graph }] : [];
  });
  for (const { color, graph } of graphs) {
    const depths = graph.depths();
    const depth = (c: C) => depths.get(c.fromKey) ?? Infinity;
    const [first] = cardsOf(graph, fresh.filter((c) => c.color === color)).sort((a, b) => depth(a) - depth(b));
    const path = first && graph.pathTo(first.fromKey);
    if (!path) continue;
    const last = path[path.length - 1];
    return {
      ...drillPick(first, path),
      caption: last ? `Your move after ${moveText(last.san, path.length - 1)}: new, to learn` : 'Your first move: new, to learn',
      go: { to: 'learn', color, at: first.fromKey },
    };
  }
  for (const { color, graph } of graphs) {
    const line: string[] = [];
    const been = new Set<string>();
    for (let key = START_KEY; !been.has(key); ) {
      been.add(key);
      const next = graph.childrenOf(key)[0];
      if (!next) break;
      line.push(next.san);
      key = next.toKey;
    }
    const pick = gapPick({ color, path: line });
    if (!pick) continue;
    const yours = (line.length % 2 === 0) === (color === 'white');
    return yours ? pick : { ...pick, caption: `Your line ends at ${moveText(line[line.length - 1], line.length - 1)}: see what they play next` };
  }
  if (graphs.length || !games.length) return undefined;
  const of = (color: Color) => games.filter((g) => g.userColor === color);
  const color: Color = of('black').length > of('white').length ? 'black' : 'white';
  let here = of(color);
  const enough = Math.max(FEW_GAMES, 0.3 * here.length);
  const line: string[] = [];
  while (line.length < 6) {
    const next = new Map<string, number>();
    for (const g of here) if (g.sans[line.length]) next.set(g.sans[line.length], (next.get(g.sans[line.length]) ?? 0) + 1);
    const [san, n] = [...next].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
    if (n < enough) break;
    here = here.filter((g) => g.sans[line.length] === san);
    line.push(san);
  }
  // (Your move next.)
  if (line.length % 2 !== (color === 'white' ? 0 : 1)) line.pop();
  const pick = gapPick({ color, path: line });
  return pick && { ...pick, caption: line.length ? `Your games as ${sideName(color)} come here most: start a chapter` : 'Start your first chapter here' };
}

/* -------------------------------------------------------------- endgames */

const sideName = (c: Color) => (c === 'white' ? 'White' : 'Black');
const turnOfFen = (fen: string): Color => (fen.split(' ')[1] === 'b' ? 'black' : 'white');

interface Playable {
  id: string;
  title: string;
  fen: string;
  goal: 'win' | 'draw';
  progress?: EndgameProgress;
  /** One of yours (from a game, or added): due at once until you've played it. */
  own: boolean;
}

/**
 * The next endgame drill, in the Endgames page's order (its ?drill=next): what's due, the drills from your
 * games first (newest game first), then the ones you added (newest first), then the classics in order; else
 * the first classic you haven't played. You play the side to move.
 */
export function endgamePick(rows: readonly EndgameProgress[], drills: readonly Pick<EndgameDrill, 'id' | 'title' | 'fen' | 'goal'>[], now: number): StudyPick | undefined {
  const progress = new Map(rows.map((r) => [r.id, r]));
  const games: Playable[] = rows
    .filter((r) => r.source === 'game' && r.fen && r.goal && r.game)
    .sort((a, b) => b.game!.playedAt - a.game!.playedAt)
    .map((r) => ({ id: r.id, title: `Your game vs ${r.game!.opponent}`, fen: r.fen!, goal: r.goal!, progress: r, own: true }));
  const yours: Playable[] = rows
    .filter((r) => r.source === 'custom' && r.fen && r.goal && r.custom)
    .sort((a, b) => (b.custom?.addedAt ?? 0) - (a.custom?.addedAt ?? 0))
    .map((r) => ({ id: r.id, title: r.custom!.title, fen: r.fen!, goal: r.goal!, progress: r, own: true }));
  const classics: Playable[] = drills.map((d) => ({ id: d.id, title: plainText(d.title), fen: d.fen, goal: d.goal, progress: progress.get(d.id), own: false }));
  const all = [...games, ...yours, ...classics];
  const due = all.find((p) => endgameIsDue(p.progress, now) || (p.own && !p.progress?.tries));
  const fresh = classics.find((p) => !p.progress?.tries);
  const p = due ?? fresh;
  if (!p) return undefined;
  const side = turnOfFen(p.fen);
  const what = p === fresh ? 'next to learn' : p.progress?.tries ? 'due again' : `${sideName(side)} to play and ${p.goal}`;
  // (A title with a colon of its own, "Lucena: build a bridge", takes a dot before what to do.)
  return { fen: p.fen, orientation: side, caption: `${p.title}${p.title.includes(':') ? ' ·' : ':'} ${what}`, go: { to: 'endgame', id: p.id } };
}

/* ------------------------------------------------------------ positional */

/** A structure's name (lib/structures) where the position is a named one. */
function structureName(pos: Position): string | undefined {
  const named = structureOf(pos);
  return named && STRUCTURES[named.id].name;
}

/** A plan due for recall (the Positional notebook), on the position it was written for. */
export function notePick(note: Pick<StructureNote, 'color' | 'fenKey'>): StudyPick | undefined {
  const pos = note.fenKey ? posFromFen(note.fenKey) : undefined;
  if (!pos) return undefined;
  const name = structureName(pos);
  return { fen: fenOf(pos), orientation: note.color, caption: name ? `${name}: your plan here?` : 'Your plan for these pawns?', go: { to: 'recall' } };
}

/** Positional before your games have shown a structure: an isolated queen's pawn, as an example of one. */
export const STRUCTURE_START: StudyPick = {
  fen: 'r2q1rk1/pb1nbppp/1p2pn2/8/3P4/P1NB1N2/1P2QPPP/R1BR2K1 w - - 0 13',
  orientation: 'white',
  caption: 'The pawn structure your games reach most shows up here',
  go: { to: 'positional' },
};

type StructureGame = Pick<StoredGame, 'id' | 'userColor' | 'playedAt' | 'sans'>;

/** A structure in your games: its key, as which color, and its newest game with the ply it appeared at. */
export interface StructureGroupPick {
  key: string;
  you: Color;
  game: StructureGame;
  ply: number;
  games: number;
  /** It's your Positional project. */
  project?: boolean;
}

/**
 * Your commonest structure, as the Positional page groups your games (its "Start with your commonest
 * structure"): by exact structure for each of your colors, a group from three games (or 0.2% of them), rarer
 * ones joining a near group; the biggest, with its newest game. `held`: each game's main structure (lib/
 * structureKey gameStructures), null for none.
 */
export function commonestStructure(
  games: readonly StructureGame[],
  held: (id: string) => HeldStructure | null | undefined,
  /** Your Positional project: its group instead, while your games still reach it. */
  prefer?: { color: Color; key: string },
): StructureGroupPick | undefined {
  const read = [...games]
    .sort((a, b) => b.playedAt - a.playedAt)
    .flatMap((game) => {
      const s = held(game.id);
      return s ? [{ key: s.key, item: { game, s } }] : [];
    });
  const min = Math.max(3, Math.round(read.length * 0.002));
  let best: StructureGroupPick | undefined;
  for (const you of ['white', 'black'] as Color[]) {
    const all = groupByStructure(
      read.filter((x) => x.item.game.userColor === you),
      min,
    ).groups;
    const mine = prefer?.color === you ? all.find((x) => x.key === prefer.key) : undefined;
    if (mine) {
      const first = [...mine.items].sort((a, b) => b.game.playedAt - a.game.playedAt)[0];
      return { key: mine.key, you, game: first.game, ply: first.s.ply, games: mine.items.length, project: true };
    }
    const g = all[0];
    if (!g || (best && best.games >= g.items.length)) continue;
    const first = [...g.items].sort((a, b) => b.game.playedAt - a.game.playedAt)[0];
    best = { key: g.key, you, game: first.game, ply: first.s.ply, games: g.items.length };
  }
  return best;
}

/**
 * Your commonest structure on your newest game with it, from your move where it appeared (the structure's
 * ply, or the one after it); the tap opens the structure's card on Positional, to practice it.
 */
export function structurePick(group: StructureGroupPick): StudyPick | undefined {
  const r = replay(group.game.sans.slice(0, group.ply));
  if (!r) return undefined;
  const name = structureName(r.pos);
  let { pos } = r;
  let last = r.moves[r.moves.length - 1];
  if (pos.turn !== group.you && group.ply < group.game.sans.length) {
    const next = playSan(pos, group.game.sans[group.ply]);
    if (next) {
      pos = next.pos;
      last = { san: next.san, uci: next.uci };
    }
  }
  return {
    fen: fenOf(pos),
    orientation: group.you,
    lastMove: last?.uci,
    caption: group.project ? `Your project${name ? `, ${name}` : ''}: your plan here?` : name ? `${name}: your plan here?` : 'Your commonest structure: your plan here?',
    go: { to: 'structure', color: group.you, key: group.key },
  };
}
