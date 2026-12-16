/**
 * Pawn structures (Naroditsky's notebook, after Dvoretsky): the shape of the pawns tells you the plan
 * more reliably than any one position. A position's structure is read from its central pawns (c-, d-,
 * e- and f-files, the b- and g-files where they define it), and a game's from the structure that holds
 * most of the time between moves 8 and 20.
 *
 * The plans are short summaries of standard ideas, in our own words: a starting point to check against
 * master games, and to write your own plan under.
 */
import type { Position } from 'chessops/chess';
import { playSan, startPos, type Color } from './chess';

export type StructureId =
  | 'iqp'
  | 'hanging'
  | 'carlsbad'
  | 'carlsbad-reversed'
  | 'caro-slav'
  | 'french-chain'
  | 'stonewall'
  | 'maroczy'
  | 'hedgehog'
  | 'dragon'
  | 'scheveningen'
  | 'boleslavsky'
  | 'closed-center'
  | 'benoni'
  | 'closed-e4e5'
  | 'symmetrical'
  | 'open-center';

export interface StructureInfo {
  id: StructureId;
  name: string;
  /** What the pawns look like, in a line. */
  shape: string;
  /** For structures one side "has" (an isolated pawn, a bind, a chain): what that side is called. */
  holderLabel?: string;
  /** The plans, for the side that has it (or White) and the other side (or Black). */
  plans: { holder: string[]; other: string[] };
}

export const STRUCTURES: Record<StructureId, StructureInfo> = {
  iqp: {
    id: 'iqp',
    name: 'Isolated queen’s pawn',
    shape: 'A d-pawn with no pawns of its own on the c- and e-files beside it',
    holderLabel: 'the side with the isolated pawn',
    plans: {
      holder: [
        'Play actively while the pieces are on: the pawn gives you space and two outposts (e5 and c5 for White, e4 and c4 for Black).',
        'Put a knight on the outpost in front of the e-file, lift a rook, and aim at the king.',
        'Look for the d-pawn advance to open lines when your pieces are ready; avoid drifting into an endgame.',
      ],
      other: [
        'Blockade the square in front of the pawn, ideally with a knight that no pawn can chase away.',
        'Trade pieces, the minor pieces above all: the fewer pieces, the weaker the pawn.',
        'Pile up on the pawn with rooks and queen once the attacking chances are gone.',
      ],
    },
  },
  hanging: {
    id: 'hanging',
    name: 'Hanging pawns',
    shape: 'The c- and d-pawns side by side, with no pawns of their own on the b- and e-files',
    holderLabel: 'the side with the hanging pawns',
    plans: {
      holder: [
        'Keep them side by side, where they control four squares in front of them.',
        'Push one of them at the moment it opens lines for your pieces (d5, or c5 for a queenside grip).',
        'Use the space behind them for active pieces; avoid being forced to push without a reason.',
      ],
      other: [
        'Attack them with pieces (and a pawn lever) to make one advance.',
        'Once one advances, blockade the square in front and target the one left behind.',
        'Trade pieces toward an endgame where the pawns are a target.',
      ],
    },
  },
  carlsbad: {
    id: 'carlsbad',
    name: 'Carlsbad',
    shape: 'White d4 (often e3) against Black c6–d5: White has the half-open c-file, Black the e-file',
    plans: {
      holder: [
        'The minority attack: b4–b5 to swap on c6 and leave Black a weak c-pawn or a hole on c6.',
        'Or the central plan: f3 and e3–e4, with the pieces behind it.',
        'A knight on e5 and a rook on the c-file support both.',
      ],
      other: [
        'Play on the kingside and in the center: a knight on e4, ...f5, rooks on the e-file.',
        'Meet the minority attack with ...a5 or with ...b5, keeping the c-pawn defended.',
        'Trade the light-squared bishop for its White counterpart if it has no good square.',
      ],
    },
  },
  'carlsbad-reversed': {
    id: 'carlsbad-reversed',
    name: 'Reversed Carlsbad',
    shape: 'White c3–d4 against Black d5 (often e6): Black has the half-open c-file (Exchange Caro-Kann, Exchange Slav)',
    plans: {
      holder: [
        'White plays on the kingside: Bd3, a knight on e5, f4 and a pawn storm.',
        'Keep the d4 pawn solid and watch the c-file.',
      ],
      other: [
        'Black’s minority attack: ...b5–b4 to leave White a weak c-pawn.',
        'Pressure on the c-file with rooks; a knight on c4 or e4.',
      ],
    },
  },
  'caro-slav': {
    id: 'caro-slav',
    name: 'Caro-Kann / Slav center',
    shape: 'White d4 (no e-pawn) against Black c6 and e6 (no d-pawn)',
    plans: {
      holder: [
        'White keeps more space: a knight on e5, c4 to fight for d5, sometimes h4–h5 to gain kingside space.',
        'Castle long and attack, or squeeze slowly in the center.',
      ],
      other: [
        'Black frees the game with ...c5 (or ...e5) when the pieces are out.',
        'Develop the light-squared bishop outside the pawn chain before ...e6 when you can.',
        'Solid and patient: trade a pair of minor pieces to ease the lack of space.',
      ],
    },
  },
  'french-chain': {
    id: 'french-chain',
    name: 'French chain',
    shape: 'White d4–e5 against Black d5–e6',
    holderLabel: 'White (with the chain pointing at the kingside)',
    plans: {
      holder: [
        'Play where the chain points: the kingside (f4–f5, a bishop on d3, the queen to g4).',
        'Keep the base, d4, supported (c3, a knight on f3); a knight to d4 if the pawn is traded.',
      ],
      other: [
        'Attack the chain at its base: ...c5 against d4, then ...f6 against e5.',
        'Pressure on d4 from the queen on b6 and the knights on c6 and e7–f5.',
        'Play on the queenside, where you have more space.',
      ],
    },
  },
  stonewall: {
    id: 'stonewall',
    name: 'Stonewall',
    shape: 'd4–e3–f4 for White (or d5–e6–f5 for Black), usually with c3 (c6)',
    holderLabel: 'the side with the Stonewall',
    plans: {
      holder: [
        'A knight on the e-file outpost (e5, or e4 for Black) and an attack on the king: a rook lift, g4 (or ...g5).',
        'Find a job for the bishop on the same color as the pawns, or trade it.',
      ],
      other: [
        'Trade the knight on the outpost, or take the outpost square from it.',
        'The hole in front of the e-pawn is permanent: put a piece on it.',
        'Break on the queenside (c4 or ...c5 with b-pawn support) to open lines.',
      ],
    },
  },
  maroczy: {
    id: 'maroczy',
    name: 'Maróczy Bind',
    shape: 'White c4 and e4 (no d-pawn) against Black d6 (no c-pawn)',
    holderLabel: 'White (with the bind)',
    plans: {
      holder: [
        'Keep the bind: stop ...b5 and ...d5, and squeeze with more space.',
        'A knight on d5 when it can’t be swapped for nothing; slow pressure on d6.',
      ],
      other: [
        'Trade pieces: the cramped side gains from every trade.',
        'Prepare a break: ...b5, ...d5 or ...f5 at the right moment.',
        'Use the dark squares: a fianchettoed bishop, a knight on c5, ...a5 to secure it.',
      ],
    },
  },
  hedgehog: {
    id: 'hedgehog',
    name: 'Hedgehog',
    shape: 'Black a6–b6–d6–e6 against White c4 and e4',
    holderLabel: 'White (with the space)',
    plans: {
      holder: [
        'Keep everything under control: stop ...b5 and ...d5 for as long as you can.',
        'Build up slowly for e5, or a kingside advance (f4, g4) when Black has no break.',
      ],
      other: [
        'Wait with your pieces well placed; the breaks ...b5 and ...d5 come when White overreaches.',
        'When a break works, it opens lines toward White’s overextended pawns.',
      ],
    },
  },
  dragon: {
    id: 'dragon',
    name: 'Dragon',
    shape: 'Black d6 and g6 with the bishop on g7, against White e4 (no d-pawn)',
    holderLabel: 'White',
    plans: {
      holder: [
        'Castle long, then f3, Be3, Qd2 and Bh6 to trade the bishop on g7.',
        'Open the h-file with h4–h5: in opposite-side castling, speed is everything.',
      ],
      other: [
        'Counter on the c-file: rooks on c8, the exchange sacrifice on c3 is a standard resource.',
        'Push the queenside pawns at White’s king; the bishop on g7 is your best piece, keep it.',
      ],
    },
  },
  scheveningen: {
    id: 'scheveningen',
    name: 'Small center (Scheveningen)',
    shape: 'Black d6 and e6 (no c-pawn) against White e4 (no d-pawn)',
    holderLabel: 'White',
    plans: {
      holder: [
        'Attack the king: g4–g5 (the Keres idea) or f4 with f5 and a kingside storm.',
        'The e4–e5 break when Black’s pieces are not ready for it.',
      ],
      other: [
        'Play on the queenside: the c-file, ...b5–b4 at the knight on c3.',
        'The ...d5 break, when it can be made, frees the game; ...e5 changes the structure.',
      ],
    },
  },
  boleslavsky: {
    id: 'boleslavsky',
    name: 'Boleslavsky hole',
    shape: 'Black d6 and e5 (no c-pawn) against White e4 (no d-pawn): a hole on d5',
    holderLabel: 'White',
    plans: {
      holder: [
        'Control d5: knights to d5, trade the defenders (Bg5xf6, Nd5), and keep ...d5 from happening.',
        'Queenside space with a4, or c4 to fix d5.',
      ],
      other: [
        'Make ...d5 work: once it lands, the hole and the backward pawn are gone.',
        'Active queenside play (...b5, the c-file) and, in some lines, ...f5.',
      ],
    },
  },
  'closed-center': {
    id: 'closed-center',
    name: 'Closed center (King’s Indian type)',
    shape: 'White d5 and e4 against Black d6 and e5',
    holderLabel: 'White',
    plans: {
      holder: [
        'Play on the queenside, where your chain points: c4–c5, b4, a knight to c4.',
        'Slow Black’s kingside attack; open the c-file before Black arrives on the kingside.',
      ],
      other: [
        'Play on the kingside, where your chain points: ...f5, then ...f4 and ...g5–g4.',
        'Every tempo counts: it’s a race.',
      ],
    },
  },
  benoni: {
    id: 'benoni',
    name: 'Benoni',
    shape: 'White d5 (no c-pawn) against Black c5 and d6 (no e-pawn)',
    holderLabel: 'White',
    plans: {
      holder: [
        'The central break e4–e5, prepared with f4 or Nd2–c4.',
        'Restrain Black’s queenside majority: a4 against ...b5.',
      ],
      other: [
        'The queenside majority: ...a6 and ...b5.',
        'Pressure on e4 down the e-file; a knight on e5, the bishop on g7 on the long diagonal.',
      ],
    },
  },
  'closed-e4e5': {
    id: 'closed-e4e5',
    name: 'Italian / Ruy center',
    shape: 'White e4 and d3 (or c3–d3) against Black e5 and d6',
    plans: {
      holder: [
        'Maneuver: the knight from b1 through d2–f1 to g3, c3 and the d3–d4 break.',
        'Gain queenside space with a4 when Black has played ...b5.',
      ],
      other: [
        'Prepare ...d5 (or ...f5 in some lines) when your pieces support it.',
        'Expand on the queenside: ...a5, ...b5; a knight to e7–g6 to cover the king.',
      ],
    },
  },
  symmetrical: {
    id: 'symmetrical',
    name: 'Symmetrical d-pawns',
    shape: 'White d4 against Black d5, neither with a c- or e-pawn',
    plans: {
      holder: [
        'The open e- and c-files: rooks on them first.',
        'Small edges decide: a good knight against a bad bishop, a queenside majority.',
      ],
      other: [
        'The same plans for Black: the open files and the better minor piece.',
        'Don’t let the symmetry make you passive: trade into the endgame you want.',
      ],
    },
  },
  'open-center': {
    id: 'open-center',
    name: 'Open center',
    shape: 'No d- or e-pawns: the center is open',
    plans: {
      holder: [
        'Development and king safety first; rooks to the open files.',
        'The bishops are strong in open positions: keep the bishop pair, open more lines for it.',
      ],
      other: ['The same: activity decides. Trade the opponent’s most active piece.'],
    },
  },
};

/** The pawns of each color as [file, rank] (0-based: a = 0, first rank = 0). */
function pawnsOf(pos: Position, color: Color): Set<number> {
  const out = new Set<number>();
  for (const sq of pos.board.pawn.intersect(pos.board[color])) out.add(sq);
  return out;
}
const FILES = { a: 0, b: 1, c: 2, d: 3, e: 4, f: 5, g: 6, h: 7 } as const;
type File = keyof typeof FILES;

interface Side {
  /** A pawn on this file at all. */
  on(file: File): boolean;
  /** A pawn on this square, e.g. at('d', 4) = d4 (ranks 1–8). */
  at(file: File, rank: number): boolean;
  /** The rank (1–8) of its pawn on this file (the most advanced), else 0. */
  rank(file: File): number;
}
function side(pawns: Set<number>, color: Color): Side {
  const has = (f: number, r: number) => pawns.has(r * 8 + f);
  return {
    on: (file) => [1, 2, 3, 4, 5, 6].some((r) => has(FILES[file], r)),
    at: (file, rank) => has(FILES[file], rank - 1),
    rank: (file) => {
      const ranks = [1, 2, 3, 4, 5, 6].filter((r) => has(FILES[file], r)).map((r) => r + 1);
      return ranks.length ? (color === 'white' ? Math.max(...ranks) : Math.min(...ranks)) : 0;
    },
  };
}

export interface Structure {
  id: StructureId;
  /** The side that "has" it, for structures one side has (an isolated pawn, a bind, a chain). */
  holder?: Color;
}

/** The structure of a position, if it's one of the named ones. */
export function structureOf(pos: Position): Structure | undefined {
  const w = side(pawnsOf(pos, 'white'), 'white');
  const b = side(pawnsOf(pos, 'black'), 'black');
  const sides: [Color, Side, Side][] = [
    ['white', w, b],
    ['black', b, w],
  ];
  // An isolated d-pawn (the other side has no d-pawn).
  for (const [c, me, them] of sides) if (me.on('d') && !me.on('c') && !me.on('e') && !them.on('d') && !them.on('c')) return { id: 'iqp', holder: c };
  // Hanging pawns: c and d side by side, nothing on b or e, and the other side has no c- or d-pawn.
  for (const [c, me, them] of sides)
    if (me.on('c') && me.on('d') && me.rank('c') === me.rank('d') && !me.on('b') && !me.on('e') && !them.on('c') && !them.on('d')) return { id: 'hanging', holder: c };
  // Stonewalls.
  if (w.at('d', 4) && w.at('e', 3) && w.at('f', 4)) return { id: 'stonewall', holder: 'white' };
  if (b.at('d', 5) && b.at('e', 6) && b.at('f', 5)) return { id: 'stonewall', holder: 'black' };
  // Locked chains.
  if (w.at('d', 4) && w.at('e', 5) && b.at('d', 5) && b.at('e', 6)) return { id: 'french-chain', holder: 'white' };
  if (w.at('d', 5) && w.at('e', 4) && b.at('d', 6) && b.at('e', 5)) return { id: 'closed-center', holder: 'white' };
  if (w.at('d', 5) && !w.on('c') && b.at('c', 5) && b.at('d', 6) && !b.on('e')) return { id: 'benoni', holder: 'white' };
  // Carlsbad, both ways.
  if (w.at('d', 4) && !w.on('c') && w.on('e') && b.at('d', 5) && b.at('c', 6) && !b.on('e')) return { id: 'carlsbad', holder: 'white' };
  if (w.at('d', 4) && w.at('c', 3) && !w.on('e') && b.at('d', 5) && !b.on('c') && b.on('e')) return { id: 'carlsbad-reversed', holder: 'white' };
  // Sicilian-type: White e4 without a d-pawn, Black without a c-pawn.
  if (w.at('e', 4) && !w.on('d') && !b.on('c')) {
    if (w.at('c', 4) && b.at('a', 6) && b.at('b', 6) && b.at('d', 6) && b.at('e', 6)) return { id: 'hedgehog', holder: 'white' };
    if (w.at('c', 4) && (b.at('d', 6) || b.at('d', 7))) return { id: 'maroczy', holder: 'white' };
    if (b.at('d', 6) && b.at('g', 6) && b.at('e', 7)) return { id: 'dragon', holder: 'white' };
    if (b.at('d', 6) && b.at('e', 6)) return { id: 'scheveningen', holder: 'white' };
    if (b.at('d', 6) && b.at('e', 5)) return { id: 'boleslavsky', holder: 'white' };
  }
  // Caro-Kann / Slav: White d4 without an e-pawn against Black c6–e6 without a d-pawn.
  if (w.at('d', 4) && !w.on('e') && b.at('c', 6) && b.at('e', 6) && !b.on('d')) return { id: 'caro-slav', holder: 'white' };
  // Open games, closed: e4 and d3 against e5 and d6.
  if (w.at('e', 4) && w.at('d', 3) && b.at('e', 5) && b.at('d', 6)) return { id: 'closed-e4e5' };
  // Symmetrical d-pawns.
  if (w.at('d', 4) && b.at('d', 5) && !w.on('c') && !w.on('e') && !b.on('c') && !b.on('e')) return { id: 'symmetrical' };
  if (!w.on('d') && !w.on('e') && !b.on('d') && !b.on('e')) return { id: 'open-center' };
  return undefined;
}

/** Moves 8 to 20: where a game's structure is read. */
const FROM_PLY = 14;
const TO_PLY = 40;

export interface GameStructure extends Structure {
  /** The first ply in that window with it. */
  ply: number;
}

/** A game's structure: the named one that holds at the most positions between moves 8 and 20. */
export function gameStructure(sans: readonly string[]): GameStructure | undefined {
  let pos: Position = startPos();
  const seen = new Map<string, { s: Structure; n: number; first: number }>();
  for (let i = 0; i < Math.min(sans.length, TO_PLY); i++) {
    const r: { pos: Position } | undefined = playSan(pos, sans[i]);
    if (!r) break;
    pos = r.pos;
    const ply = i + 1;
    if (ply < FROM_PLY) continue;
    const s = structureOf(pos);
    if (!s) continue;
    const k = `${s.id}|${s.holder ?? ''}`;
    const e = seen.get(k);
    if (e) e.n++;
    else seen.set(k, { s, n: 1, first: ply });
  }
  let best: { s: Structure; n: number; first: number } | undefined;
  for (const e of seen.values()) if (!best || e.n > best.n) best = e;
  return best && { ...best.s, ply: best.first };
}

/** A position with only its pawns (and kings): the structure on its own, Dvoretsky's diagram. */
export function pawnsOnly(pos: Position): Position {
  const p = pos.clone();
  for (const [sq, piece] of pos.board) if (piece.role !== 'pawn' && piece.role !== 'king') p.board.take(sq);
  return p;
}

/** "the side with the isolated pawn" → whether that's you, in words. */
export function holderText(s: Structure, you: Color): string | undefined {
  const info = STRUCTURES[s.id];
  if (!s.holder || !info.holderLabel) return undefined;
  return s.holder === you ? `You are ${info.holderLabel}` : `Your opponent is ${info.holderLabel}`;
}

/** Your plans in it: the holder's list when you hold it (or play White in a structure nobody holds), else the other's. */
export function yourPlans(s: Structure, you: Color): { yours: string[]; theirs: string[] } {
  const info = STRUCTURES[s.id];
  const youHold = s.holder ? s.holder === you : you === 'white';
  return youHold ? { yours: info.plans.holder, theirs: info.plans.other } : { yours: info.plans.other, theirs: info.plans.holder };
}
