/**
 * Why you might have played a move, in the words you'd use yourself: "To win the pawn on e5", "To get my knight out of
 * attack", "To play Ng4 next". A few guesses to tap at the review's first question, never an answer filled in: only you
 * know. Read off the board one move deep (what the move takes, attacks, protects, frees or opens) and off the game (the
 * move you went on to play), never off the engine: the engine knows what the move does, not what you hoped it would.
 * Pure.
 */
import { attacks, between } from 'chessops/attacks';
import type { Position } from 'chessops/chess';
import { SquareSet } from 'chessops/squareSet';
import type { NormalMove, Role, Square } from 'chessops/types';
import { makeSquare, parseUci, squareFile, squareRank } from 'chessops/util';
import { opposite, passed, playUci, type Color } from './chess';

export type WhyKind =
  | 'check' | 'retake' | 'win' | 'trade' | 'give' | 'mate' | 'stopMate' | 'save' | 'attack' | 'kick' | 'defend' | 'pin'
  | 'next' | 'castle' | 'develop' | 'file' | 'seventh' | 'double' | 'passer' | 'break' | 'space' | 'air' | 'king' | 'offer'
  | 'toKing' | 'better' | 'promote' | 'stop' | 'more' | 'press' | 'free' | 'block' | 'rook';

export interface Why {
  kind: WhyKind;
  /** As you'd write it. */
  text: string;
  /** How likely it is to be the reason (only to order them). */
  weight: number;
}

const VALUE: Record<Role, number> = { pawn: 1, knight: 3, bishop: 3.1, rook: 5, queen: 9, king: 100 };
/** The reasons a capture has of its own. */
const TAKING: ReadonlySet<WhyKind> = new Set(['retake', 'win', 'trade', 'give', 'promote', 'check', 'mate', 'stopMate']);
const file = (s: Square) => 'abcdefgh'[squareFile(s)];
/** A square's rank from `side`'s end (0 its own back rank). */
const rankFor = (s: Square, side: Color) => (side === 'white' ? squareRank(s) : 7 - squareRank(s));

/**
 * What `by` wins by taking on `sq`, trading on there while it pays (points; 0 when the first capture loses material).
 * Cheapest taker first; a piece behind another joins in.
 */
function takes(pos: Position, sq: Square, by: Color): number {
  const board = pos.board;
  const target = board.get(sq);
  if (!target || target.color === by) return 0;
  let occupied = board.occupied;
  const gains: number[] = [];
  let side = by;
  let onSquare = VALUE[target.role];
  for (;;) {
    const from = pos.kingAttackers(sq, side, occupied).intersect(occupied);
    let taker: Square | undefined;
    for (const a of from) if (taker === undefined || VALUE[board.getRole(a)!] < VALUE[board.getRole(taker)!]) taker = a;
    if (taker === undefined) break;
    const role = board.getRole(taker)!;
    // (A king can't take what's still protected.)
    if (role === 'king' && pos.kingAttackers(sq, opposite(side), occupied.without(taker)).intersect(occupied).nonEmpty()) break;
    gains.push(onSquare);
    onSquare = VALUE[role];
    occupied = occupied.without(taker);
    side = opposite(side);
  }
  let won = 0;
  for (let i = gains.length - 1; i >= 0; i--) won = Math.max(0, gains[i] - won);
  return won;
}

/** `side`'s pieces and pawns the other side could take with profit, and how much. */
function hanging(pos: Position, side: Color): Map<Square, number> {
  const out = new Map<Square, number>();
  const by = opposite(side);
  for (const sq of pos.board[side].diff(pos.board.king)) {
    const won = takes(pos, sq, by);
    if (won >= 0.9) out.set(sq, won);
  }
  return out;
}

/** The square a mate in one goes to, for the side to move. */
function mateInOne(pos: Position): Square | undefined {
  if (pos.isCheck()) return undefined;
  for (const [from, dests] of pos.allDests()) {
    const pawn = pos.board.getRole(from) === 'pawn';
    for (const to of dests) {
      const q = pos.clone();
      q.play({ from, to, ...(pawn && (to >> 3 === 0 || to >> 3 === 7) ? { promotion: 'queen' as const } : {}) });
      if (q.isCheck() && q.isCheckmate()) return to;
    }
  }
  return undefined;
}

const passedPawn = (pos: Position, sq: Square, side: Color): boolean => {
  const them = pos.board[opposite(side)].intersect(pos.board.pawn);
  for (const p of them) if (Math.abs(squareFile(p) - squareFile(sq)) <= 1 && rankFor(p, side) > rankFor(sq, side)) return false;
  return true;
};

/** The king's neighborhood: the squares around it, and the rank in front of those. */
function kingZone(pos: Position, side: Color): SquareSet {
  const k = pos.board.kingOf(side);
  if (k === undefined) return SquareSet.empty();
  let z = attacks({ role: 'king', color: side }, k, SquareSet.empty()).with(k);
  for (const s of z) {
    const f = s + (side === 'white' ? 8 : -8);
    if (f >= 0 && f < 64) z = z.with(f);
  }
  return z;
}

const list = (parts: string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);

export interface WhyAsk {
  /** The position before the move, and the move (standard UCI). */
  pos: Position;
  uci: string;
  /** Their last move (UCI), if any: where they took, what they attacked. */
  last?: string;
  /** The position before their last move, if known (did it capture?). */
  before?: Position;
  /** Your next move in the game (UCI) and the position it was played in. */
  then?: { uci: string; pos: Position };
}

/** Everything the move might have been for, likeliest first. */
export function whyPlayed({ pos, uci, last, before, then }: WhyAsk): Why[] {
  const r = playUci(pos, uci);
  const move = parseUci(uci) as NormalMove | undefined;
  if (!r || !move || !('from' in move)) return [];
  const you = pos.turn;
  const them = opposite(you);
  const after = r.pos;
  const role = pos.board.getRole(move.from)!;
  const castles = r.san.startsWith('O-O');
  const to = move.to;
  const taken = castles ? undefined : pos.board.getRole(to) ?? (role === 'pawn' && squareFile(move.from) !== squareFile(to) ? 'pawn' : undefined);
  const out: Why[] = [];
  // (Taking something is nearly always the point of taking it: what else it does comes after.)
  const add = (kind: WhyKind, weight: number, text: string) => out.push({ kind, weight: taken && !TAKING.has(kind) ? Math.min(weight, 62) : weight, text });
  const on = (sq: Square, board = after.board) => `${board.getRole(sq)} on ${makeSquare(sq)}`;
  const endgame = pos.board.occupied.diff(pos.board.pawn).diff(pos.board.king).size() <= 6;
  const inCheck = pos.isCheck();
  const lastTo = last ? (parseUci(last) as NormalMove | undefined)?.to : undefined;
  const theyTook = lastTo !== undefined && !!before && before.board.occupied.has(lastTo);

  // What it takes.
  if (taken && !castles) {
    const back = pos.kingAttackers(to, them, pos.board.occupied.without(move.from)).nonEmpty();
    const gain = VALUE[taken] - (back ? VALUE[role] : 0);
    if (theyTook && to === lastTo) add('retake', 100, `To take back on ${makeSquare(to)}`);
    else if (!back || gain >= 0.9) add('win', 90, `To win the ${taken} on ${makeSquare(to)}`);
    else if (gain > -0.9) add('trade', 80, taken === 'pawn' ? 'To trade pawns' : taken === role ? `To trade ${taken}s` : `To trade my ${role} for their ${taken}`);
    else add('give', 80, `To give up my ${role} for ${taken === 'pawn' ? 'the pawn' : `the ${taken}`} on ${makeSquare(to)}`);
  }
  if (move.promotion) add('promote', 100, `To get a ${move.promotion}`);
  if (inCheck) add('check', 60, 'To get out of check');

  // Mates threatened, theirs stopped.
  const again = passed(after);
  const mate = again && mateInOne(again);
  if (mate !== undefined && mateInOne(pos) !== mate) add('mate', 88, `To threaten mate on ${makeSquare(mate)}`);
  const free = passed(pos);
  const theirMate = free && mateInOne(free);
  if (theirMate !== undefined && mateInOne(after) === undefined) add('stopMate', 92, `To stop mate on ${makeSquare(theirMate)}`);

  // What was in trouble before, and isn't now: the piece that moved, or one it protects.
  const danger = inCheck ? new Map<Square, number>() : hanging(pos, you);
  const still = hanging(after, you);
  if (danger.has(move.from) && !still.has(to) && !taken) add('save', 84, `To get my ${role} out of attack`);
  else if (danger.has(move.from) && !taken) add('save', 60, `To move my ${role} away from the attack`);
  const safe = [...danger.keys()].filter((s) => s !== move.from && after.board[you].has(s) && !still.has(s));
  if (safe.length && !castles) {
    safe.sort((a, b) => VALUE[after.board.getRole(b)!] - VALUE[after.board.getRole(a)!]);
    add('defend', 78, `To protect the ${on(safe[0])}`);
  }

  // One more defender for something they attack that holds as it is.
  else if (!castles && !inCheck) {
    const held = (p: Position, s: Square) => p.kingAttackers(s, you, p.board.occupied).size();
    const more = [...after.board[you].diff(after.board.king).without(to)].filter((s) => after.kingAttackers(s, them, after.board.occupied).nonEmpty() && !still.has(s) && held(after, s) > held(pos, s) && attacks({ role, color: you }, to, after.board.occupied).has(s));
    if (more.length) {
      more.sort((a, b) => VALUE[after.board.getRole(b)!] - VALUE[after.board.getRole(a)!]);
      add('more', 56, `To protect the ${on(more[0])}`);
    }
  }

  // What it attacks now that it didn't: a piece that could be won, by the moved piece or by one it uncovers.
  const was = hanging(pos, them);
  const now = [...hanging(after, them)].filter(([s, won]) => won > (was.get(s) ?? 0) + 0.5).map(([s]) => s);
  if (now.length) {
    now.sort((a, b) => VALUE[after.board.getRole(b)!] - VALUE[after.board.getRole(a)!]);
    const pieces = now.filter((s) => after.board.getRole(s) !== 'pawn');
    const shown = (pieces.length ? pieces : now).slice(0, 2);
    if (role === 'pawn' && pieces.length) add('kick', 86, `To push the ${on(shown[0])} away`);
    else add('attack', (pieces.length ? 82 : 66) + (shown.length > 1 ? 6 : 0), `To attack the ${list(shown.map((s) => on(s)))}`);
  }
  else if (!taken && !castles) {
    // One more attacker on something that holds for now.
    const hits = [...attacks({ role, color: you }, to, after.board.occupied).intersect(after.board[them]).diff(after.board.king)].filter((s) => role === 'king' || !attacks({ role, color: you }, move.from, pos.board.occupied).has(s));
    hits.sort((a, b) => after.kingAttackers(b, you, after.board.occupied).size() - after.kingAttackers(a, you, after.board.occupied).size() || VALUE[after.board.getRole(b)!] - VALUE[after.board.getRole(a)!]);
    if (hits.length && role !== 'pawn' && after.board.getRole(hits[0]) !== role) add('press', 58, `To put pressure on the ${on(hits[0])}`);
  }
  if (after.isCheck()) add('check', now.length ? 70 : 76, now.length ? 'To give check and win something' : 'To check their king');

  // A new pin: their piece between yours and their king or queen.
  const pinned = (p: Position, from: Square, big: Square) => (attacks({ role, color: you }, from, SquareSet.empty()).has(big) ? between(from, big).intersect(p.board.occupied).singleSquare() : undefined);
  if (role === 'bishop' || role === 'rook' || role === 'queen') {
    for (const big of after.board[them].intersect(after.board.king.union(after.board.queen))) {
      const one = pinned(after, to, big);
      if (one === undefined || !after.board[them].has(one) || after.board.getRole(one) === 'pawn' || now.includes(one) || pinned(pos, move.from, big) === one) continue;
      if (VALUE[after.board.getRole(big)!] > VALUE[role]) add('pin', 72, `To pin the ${on(one)}`);
    }
  }

  // The move you went on to play, when this one made it possible.
  if (then && !inCheck) {
    const n = playUci(then.pos, then.uci);
    const m2 = parseUci(then.uci) as NormalMove | undefined;
    if (n && m2 && 'from' in m2) {
      const same = m2.from === to && !castles;
      // (Possible before too, but this move backs it up: Rg1, then g4.)
      const reach = (p: Position, s: Square) => attacks({ role, color: you }, s, p.board.occupied.without(m2.from)).has(m2.to);
      const possible = !same && !!playUci(pos, then.uci) && !(role !== 'king' && !castles && reach(after, to) && !reach(pos, move.from));
      const attacked = hanging(then.pos, you).has(to);
      const forced = then.pos.isCheck();
      if (!forced && ((same && !attacked && m2.to !== move.from) || (!same && !possible && !then.pos.board.occupied.has(m2.to)))) add('next', same ? 64 : 74, `To play ${n.san.replace(/[+#]$/, '')} next`);
    }
  }

  if (castles) add('castle', 86, 'To get my king safe');

  if (role === 'pawn' && !taken) {
    const hits = attacks({ role: 'pawn', color: you }, to, SquareSet.empty()).intersect(after.board[them].intersect(after.board.pawn));
    if (passedPawn(after, to, you) && rankFor(to, you) >= 3) add('passer', 80, 'To push my passed pawn');
    else if (hits.nonEmpty()) add('break', 70, `To challenge the pawn on ${makeSquare(hits.first()!)}`);
    const f = squareFile(to);
    if (f >= 2 && f <= 5 && rankFor(to, you) >= 3) add('space', 55, 'To take space in the center');
    else if ((f < 2 || f > 5) && rankFor(to, you) >= 3) add('space', 48, f < 2 ? 'To take space on the queenside' : 'To take space on the kingside');
    const k = after.board.kingOf(you);
    if (k !== undefined && rankFor(k, you) === 0 && rankFor(to, you) === 2 && Math.abs(squareFile(k) - f) <= 1 && (f <= 2 || f >= 6)) add('air', 60, 'To give my king some air');
    // One step more and it hits a piece.
    const up = (to + (you === 'white' ? 8 : -8)) as Square;
    if (up >= 0 && up < 64 && !after.board.occupied.has(up)) {
      const kicks = attacks({ role: 'pawn', color: you }, up, SquareSet.empty()).intersect(after.board[them].diff(after.board.pawn).diff(after.board.king));
      if (kicks.nonEmpty() && !now.length) add('next', 59, `To push the ${on(kicks.first()!)} away with ${makeSquare(up)}`);
    }
    // A bishop at home behind it gets out.
    for (const b of after.board[you].intersect(after.board.bishop)) {
      const sees = (p: Position) => attacks({ role: 'bishop', color: you }, b, p.board.occupied).diff(p.board[you]).size();
      if (rankFor(b, you) === 0 && sees(after) >= 1 && sees(after) - sees(pos) >= 1 && pos.fullmoves <= 25) {
        add('free', sees(pos) === 0 ? 60 : 50, 'To free my bishop');
        break;
      }
    }
    const g = guards(pos, after, to, you);
    if (g) add('stop', f === 0 || f === 7 ? 58 : 47, `To keep their pieces off ${g}`);
  }

  // In the way of a passed pawn of theirs.
  if (role !== 'pawn' && !castles) {
    for (const p of after.board[them].intersect(after.board.pawn)) {
      if (squareFile(p) === squareFile(to) && rankFor(p, them) >= 3 && rankFor(to, them) > rankFor(p, them) && squareFile(move.from) !== squareFile(to) && passedPawn(after, p, them)) {
        add('block', 67, `To stop the ${file(p)}-pawn`);
        break;
      }
    }
  }
  if (role === 'rook' && !castles && !taken && rankFor(move.from, you) === 0 && (squareFile(move.from) === 0 || squareFile(move.from) === 7) && rankFor(to, you) === 0) add('rook', 54, 'To bring my rook into the game');

  if (role === 'rook' || role === 'queen') {
    const pawns = (c: Color) => after.board[c].intersect(after.board.pawn).intersect(SquareSet.fromFile(squareFile(to))).isEmpty();
    if (squareFile(to) !== squareFile(move.from) && role === 'rook' && pawns(you) && !taken) add('file', 68, `To put my rook on the ${pawns(them) ? 'open' : 'half-open'} ${file(to)}-file`);
    if (rankFor(to, you) === 6 && rankFor(move.from, you) !== 6 && role === 'rook') add('seventh', 72, `To get my rook to the ${you === 'white' ? 'seventh' : 'second'} rank`);
    if (role === 'rook' && !castles) {
      const mate2 = after.board[you].intersect(after.board.rook).without(to);
      for (const o of mate2) if (squareFile(o) === squareFile(to) && between(o, to).intersect(after.board.occupied).isEmpty() && squareFile(move.from) !== squareFile(to)) add('double', 73, `To double my rooks on the ${file(to)}-file`);
    }
  }

  // Facing a piece of the same kind: a trade offered.
  if (!taken && role !== 'pawn' && role !== 'king') {
    for (const s of attacks({ role, color: you }, to, after.board.occupied).intersect(after.board[them])) {
      if (after.board.getRole(s) === role && after.kingAttackers(to, you, after.board.occupied).nonEmpty()) {
        add('offer', 71, `To offer a trade of ${role}s`);
        break;
      }
    }
  }

  if ((role === 'knight' || role === 'bishop') && rankFor(move.from, you) === 0 && !taken && pos.fullmoves <= 20) add('develop', 62, `To develop my ${role}`);
  if (role === 'king' && !castles && !inCheck) add('king', endgame ? 66 : 50, endgame ? 'To bring my king into the game' : 'To move my king to a safer square');

  // More pieces at their king.
  if (role !== 'pawn' && role !== 'king' && !castles) {
    const zone = kingZone(after, them);
    const near = (p: Position, s: Square) => attacks({ role, color: you }, s, p.board.occupied).intersect(zone).size();
    if (!endgame && near(after, to) >= 2 && near(after, to) > near(pos, move.from)) add('toKing', 57, 'To go after their king');
    const reach = (p: Position, s: Square) => attacks({ role, color: you }, s, p.board.occupied).diff(p.board[you]).size();
    add('better', reach(after, to) > reach(pos, move.from) ? 46 : 34, `To put my ${role} on a better square`);
  }
  return out.sort((a, b) => b.weight - a.weight);
}

/** A square a pawn one step up newly covers that a knight or bishop of theirs could come to: "g4", for h3. */
function guards(before: Position, after: Position, to: Square, you: Color): string | undefined {
  const them = opposite(you);
  if (rankFor(to, you) !== 2) return undefined;
  const minor = after.board.knight.union(after.board.bishop);
  for (const s of attacks({ role: 'pawn', color: you }, to, SquareSet.empty()).diff(after.board.occupied)) {
    const covered = attacks({ role: 'pawn', color: them }, s, SquareSet.empty()).intersect(before.board[you].intersect(before.board.pawn)).nonEmpty();
    if (!covered && after.kingAttackers(s, them, after.board.occupied).intersect(minor).nonEmpty()) return makeSquare(s);
  }
  return undefined;
}

/** What the first question offers to tap: the likeliest few, a vague one only when there's little else. */
export function guesses(ask: WhyAsk, most = GUESSES): Why[] {
  const seen = new Set<string>();
  const all = whyPlayed(ask).filter((w) => !seen.has(w.text) && !!seen.add(w.text));
  const clear = all.filter((w) => w.kind !== 'better');
  return (clear.length ? clear : all).slice(0, most);
}
export const GUESSES = 3;
/** The one that's always there (Studer: did you just play the first move that came to mind?). */
export const NATURAL = 'It just looked natural';

/** On its button: "Win the pawn on e5" for "To win the pawn on e5". */
export const whyLabel = (text: string) => (text.startsWith('To ') ? text.slice(3, 4).toUpperCase() + text.slice(4) : text);

/** A reason tapped: put after what's written, or taken out again when it's there. */
export function tapWhy(note: string, text: string): string {
  const at = note.indexOf(text);
  if (at < 0) {
    const had = note.trim();
    return had ? `${had}${/[.!?…]$/.test(had) ? '' : '.'} ${text}` : text;
  }
  const before = note.slice(0, at).trimEnd();
  const after = note.slice(at + text.length).replace(/^\s*[.!?…]?\s*/, '');
  return [before, after].filter(Boolean).join(' ');
}
