/**
 * Replays a game's moves from the start for the position index (lib/positionIndex), quickly: a board
 * of 64 squares and nothing allocated per move, where chessops (parseSan, play) makes new square
 * sets at every step and took most of the time counting a player's games. For each move it gives
 * what the index keeps: the hashes of the position the move is played from (as positionHashes
 * gives them) and the move's code (as moveCode gives it).
 *
 * It only answers when it's sure to answer as chessops would. Anything else (notation it doesn't
 * read, a move that's illegal or ambiguous, which chessops stops at) gives -1, and the game is
 * replayed with chessops instead.
 */
import { hashWords } from './mygames';

// Pieces: a role (1 pawn, 2 knight, 3 bishop, 4 rook, 5 queen, 6 king), plus 8 for Black.
const PAWN = 1;
const KNIGHT = 2;
const BISHOP = 3;
const ROOK = 4;
const QUEEN = 5;
const KING = 6;
const BLACK = 8;

const file = (s: number) => s & 7;
const rank = (s: number) => s >> 3;

// Per square, the knight's and king's squares (-1 after the last).
const KNIGHT_TO = new Int8Array(64 * 8).fill(-1);
const KING_TO = new Int8Array(64 * 8).fill(-1);
// Per square and direction (4 straight, then 4 diagonal), the squares outward (-1 after the last).
const RAYS = new Int8Array(64 * 8 * 8).fill(-1);
{
  const jumps = [
    [1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2],
  ];
  const steps = [
    [0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [-1, 1], [1, -1], [-1, -1],
  ];
  const on = (f: number, r: number) => f >= 0 && f < 8 && r >= 0 && r < 8;
  for (let s = 0; s < 64; s++) {
    let k = 0;
    for (const [df, dr] of jumps) if (on(file(s) + df, rank(s) + dr)) KNIGHT_TO[s * 8 + k++] = s + df + 8 * dr;
    k = 0;
    for (const [df, dr] of steps) if (on(file(s) + df, rank(s) + dr)) KING_TO[s * 8 + k++] = s + df + 8 * dr;
    steps.forEach(([df, dr], d) => {
      let f = file(s) + df;
      let r = rank(s) + dr;
      for (let i = 0; on(f, r); i++, f += df, r += dr) RAYS[(s * 8 + d) * 8 + i] = f + 8 * r;
    });
  }
}

const START = [ROOK, KNIGHT, BISHOP, QUEEN, KING, BISHOP, KNIGHT, ROOK];

/** One replay's board (reused game after game). */
const sq = new Int8Array(64);
/**
 * The words a position is hashed by (see mygames hashPosition): the colors' and roles' square sets
 * as chessops keeps them (two 32-bit halves each: White, Black, pawns, knights, bishops, rooks,
 * queens, kings), the castling rights (the rooks' squares), then the side to move and en passant.
 */
const words = new Int32Array(19);
const kingAt = new Int8Array(2);
/** The rook each side may still castle with, by side (a, h), or -1 (as chessops' castles.rook). */
const rookA = new Int8Array(2);
const rookH = new Int8Array(2);
const hashes = [0, 0] as [number, number];

/** Puts `piece` on or takes it off square `s` in the square sets. */
function toggle(s: number, piece: number) {
  const half = s >>> 5;
  const bit = 1 << (s & 31);
  words[2 * (piece >> 3) + half] ^= bit;
  words[2 * ((piece & 7) + 1) + half] ^= bit;
}

function put(s: number, piece: number) {
  sq[s] = piece;
  toggle(s, piece);
}

function reset() {
  sq.fill(0);
  words.fill(0);
  for (let f = 0; f < 8; f++) {
    put(f, START[f]);
    put(8 + f, PAWN);
    put(48 + f, PAWN | BLACK);
    put(56 + f, START[f] | BLACK);
  }
  // Castling rights: a1, h1, a8, h8.
  words[16] = 0x81;
  words[17] = 0x81000000 | 0;
  kingAt[0] = 4;
  kingAt[1] = 60;
  rookA[0] = 0;
  rookH[0] = 7;
  rookA[1] = 56;
  rookH[1] = 63;
}

/** Whether square `s` is attacked by side `by` (0 White, 1 Black) on the board as it is. */
function attacked(s: number, by: number): boolean {
  const c = by << 3;
  for (let i = s * 8, e = i + 8; i < e; i++) {
    const t = KNIGHT_TO[i];
    if (t < 0) break;
    if (sq[t] === (c | KNIGHT)) return true;
  }
  for (let i = s * 8, e = i + 8; i < e; i++) {
    const t = KING_TO[i];
    if (t < 0) break;
    if (sq[t] === (c | KING)) return true;
  }
  const f = file(s);
  if (by === 0) {
    if (f > 0 && s >= 9 && sq[s - 9] === PAWN) return true;
    if (f < 7 && s >= 7 && sq[s - 7] === PAWN) return true;
  } else {
    if (f > 0 && s + 7 < 64 && sq[s + 7] === (PAWN | BLACK)) return true;
    if (f < 7 && s + 9 < 64 && sq[s + 9] === (PAWN | BLACK)) return true;
  }
  for (let d = 0; d < 8; d++) {
    const a = d < 4 ? c | ROOK : c | BISHOP;
    for (let i = (s * 8 + d) * 8, e = i + 8; i < e; i++) {
      const t = RAYS[i];
      if (t < 0) break;
      const p = sq[t];
      if (!p) continue;
      if (p === a || p === (c | QUEEN)) return true;
      break;
    }
  }
  return false;
}

/**
 * Whether moving the piece from `from` to `to` (taking what's on `capAt`, if anything: the square
 * moved to, or the pawn taken en passant) leaves the mover's king safe. The board is put back.
 */
function safe(us: number, from: number, to: number, capAt: number): boolean {
  const piece = sq[from];
  const taken = sq[capAt];
  sq[capAt] = 0;
  sq[from] = 0;
  const had = sq[to];
  sq[to] = piece;
  const ok = !attacked((piece & 7) === KING ? to : kingAt[us], us ^ 1);
  sq[to] = had;
  sq[from] = piece;
  sq[capAt] = taken;
  return ok;
}

/** The en passant square if a pawn of the side to move can legally take there, else 64 (as legalEp). */
function legalEp(us: number, ep: number): number {
  if (ep < 0) return 64;
  const pawn = PAWN | (us << 3);
  const capAt = us === 0 ? ep - 8 : ep + 8;
  const f = file(ep);
  // The pawns that could take: beside the pawn that just moved two squares.
  if (f > 0 && sq[capAt - 1] === pawn && safe(us, capAt - 1, ep, capAt)) return ep;
  if (f < 7 && sq[capAt + 1] === pawn && safe(us, capAt + 1, ep, capAt)) return ep;
  return 64;
}

function discardRook(s: number) {
  const half = s >>> 5;
  const bit = 1 << (s & 31);
  if (!(words[16 + half] & bit)) return;
  words[16 + half] &= ~bit;
  for (let c = 0; c < 2; c++) {
    if (rookA[c] === s) rookA[c] = -1;
    if (rookH[c] === s) rookH[c] = -1;
  }
}

function discardColor(c: number) {
  if (c === 0) words[16] &= ~0xff;
  else words[17] &= ~(0xff000000 | 0);
  rookA[c] = -1;
  rookH[c] = -1;
}

/** Castling (side 0: a, 1: h) for `us` if chessops allows it (see its castlingDest), else -1: the rook's square. */
function castle(us: number, side: number): number {
  const rook = side ? rookH[us] : rookA[us];
  if (rook < 0) return -1;
  const king = kingAt[us];
  const base = us ? 56 : 0;
  // The squares that must be empty (castles.path), where the king goes and where the rook goes.
  if (side) {
    if (sq[base + 5] || sq[base + 6]) return -1;
  } else if (sq[base + 1] || sq[base + 2] || sq[base + 3]) return -1;
  const kingTo = base + (side ? 6 : 2);
  const rookTo = base + (side ? 5 : 3);
  const them = us ^ 1;
  if (attacked(king, them)) return -1;
  const kp = sq[king];
  const rp = sq[rook];
  sq[king] = 0;
  // The squares the king passes (between where it is and where it goes).
  const lo = Math.min(king, kingTo);
  const hi = Math.max(king, kingTo);
  let ok = true;
  for (let s = lo + 1; s < hi && ok; s++) if (attacked(s, them)) ok = false;
  if (ok) {
    sq[rook] = 0;
    sq[rookTo] = rp;
    sq[kingTo] = kp;
    ok = !attacked(kingTo, them);
    sq[kingTo] = 0;
    sq[rookTo] = 0;
    sq[rook] = rp;
  }
  sq[king] = kp;
  return ok ? rook : -1;
}

const ROLE_OF: Record<string, number> = { N: KNIGHT, B: BISHOP, R: ROOK, Q: QUEEN, K: KING };
const PROMO_OF: Record<string, number> = { N: KNIGHT, B: BISHOP, R: ROOK, Q: QUEEN };

// What a move's notation says (set by read()).
let mRole = 0;
let mTo = 0;
let mFile = -1;
let mRank = -1;
let mPromo = 0;
/** 0 not castling, 1 queenside, 2 kingside. */
let mCastle = 0;

/**
 * Reads SAN as chessops' parseSan reads it, for the forms games use: [NBRQK][file][rank][x]square,
 * a pawn's =N/B/R/Q, castling as O-O or O-O-O, one + or # at the end. False for anything else.
 */
function read(s: string): boolean {
  let n = s.length;
  const last = s.charCodeAt(n - 1);
  if (last === 43 || last === 35) n--; // + #
  mCastle = 0;
  if (n === 3 && s.startsWith('O-O')) {
    mCastle = 2;
    return true;
  }
  if (n === 5 && s.startsWith('O-O-O')) {
    mCastle = 1;
    return true;
  }
  mPromo = 0;
  if (n >= 4 && s.charCodeAt(n - 2) === 61) {
    // =
    mPromo = PROMO_OF[s[n - 1]] ?? -1;
    if (mPromo < 0) return false;
    n -= 2;
  }
  if (n < 2) return false;
  const tf = s.charCodeAt(n - 2) - 97;
  const tr = s.charCodeAt(n - 1) - 49;
  if (tf < 0 || tf > 7 || tr < 0 || tr > 7) return false;
  mTo = tf + 8 * tr;
  n -= 2;
  let i = 0;
  mRole = PAWN;
  if (n > 0) {
    const r = ROLE_OF[s[0]];
    if (r) {
      mRole = r;
      i = 1;
    }
  }
  mFile = -1;
  mRank = -1;
  if (i < n) {
    const f = s.charCodeAt(i) - 97;
    if (f >= 0 && f < 8) {
      mFile = f;
      i++;
    }
  }
  if (i < n) {
    const r = s.charCodeAt(i) - 49;
    if (r >= 0 && r < 8) {
      mRank = r;
      i++;
    }
  }
  if (i < n && s.charCodeAt(i) === 120) i++; // x
  return i === n;
}

/** What one move needs played (set by resolve()). */
let pFrom = 0;
let pTo = 0;
let pCapAt = 0;
let pCode = 0;

/** The one piece that can make the move (resolve()), or -1. */
let found = -1;

/** A piece that could make the move read: false if another already can (ambiguous). */
function take(us: number, from: number, to: number): boolean {
  if (mFile >= 0 && file(from) !== mFile) return true;
  if (mRank >= 0 && rank(from) !== mRank) return true;
  if (!safe(us, from, to, to)) return true;
  if (found >= 0) return false;
  found = from;
  return true;
}

/** Finds the move the notation read means, as parseSan would; false if it's not one legal move. */
function resolve(us: number, ep: number): boolean {
  if (mCastle) {
    const rook = castle(us, mCastle - 1);
    if (rook < 0) return false;
    pFrom = kingAt[us];
    pTo = rook;
    pCode = pFrom | (rook << 6);
    return true;
  }
  const to = mTo;
  const c = us << 3;
  const target = sq[to];
  // Onto your own piece, or the other king (in a game that can't have happened): chessops decides.
  if (target && ((target & BLACK) === c || (target & 7) === KING)) return false;
  const backrank = rank(to) === 0 || rank(to) === 7;
  if (mRole === PAWN) {
    if (!!mPromo !== backrank || mRank >= 0) return false;
    const dir = us ? -8 : 8;
    const pawn = PAWN | c;
    let from: number;
    let capAt = to;
    if (mFile < 0 || mFile === file(to)) {
      if (mFile >= 0 || target) return false;
      from = to - dir;
      if (from < 0 || from > 63) return false;
      if (sq[from] !== pawn) {
        if (sq[from] || rank(to) !== (us ? 4 : 3) || sq[to - 2 * dir] !== pawn) return false;
        from = to - 2 * dir;
      }
    } else {
      if (Math.abs(mFile - file(to)) !== 1) return false;
      from = to - dir + (mFile - file(to));
      if (from < 0 || from > 63 || sq[from] !== pawn) return false;
      if (!target) {
        if (to !== ep) return false;
        capAt = to - dir;
      }
    }
    if (!safe(us, from, to, capAt)) return false;
    pFrom = from;
    pTo = to;
    pCapAt = capAt;
    pCode = from | (to << 6) | (mPromo ? (mPromo - 1) << 12 : 0);
    return true;
  }
  if (mPromo) return false;
  const piece = mRole | c;
  found = -1;
  if (mRole === KNIGHT || mRole === KING) {
    const table = mRole === KNIGHT ? KNIGHT_TO : KING_TO;
    for (let i = to * 8, e = i + 8; i < e; i++) {
      const t = table[i];
      if (t < 0) break;
      if (sq[t] === piece && !take(us, t, to)) return false;
    }
  } else {
    const d0 = mRole === BISHOP ? 4 : 0;
    const d1 = mRole === ROOK ? 4 : 8;
    for (let d = d0; d < d1; d++) {
      for (let i = (to * 8 + d) * 8, e = i + 8; i < e; i++) {
        const t = RAYS[i];
        if (t < 0) break;
        const p = sq[t];
        if (!p) continue;
        if (p === piece && !take(us, t, to)) return false;
        break;
      }
    }
  }
  if (found < 0) return false;
  pFrom = found;
  pTo = to;
  pCapAt = to;
  pCode = found | (to << 6);
  return true;
}

/** Plays the move resolve() found (as chessops' play does); the en passant square after it, or -1. */
function play(us: number): number {
  const from = pFrom;
  const to = pTo;
  const piece = sq[from];
  const role = piece & 7;
  if (mCastle) {
    const base = us ? 56 : 0;
    const kingTo = base + (mCastle === 2 ? 6 : 2);
    const rookTo = base + (mCastle === 2 ? 5 : 3);
    const rook = sq[to];
    toggle(from, piece);
    sq[from] = 0;
    toggle(to, rook);
    sq[to] = 0;
    put(kingTo, piece);
    put(rookTo, rook);
    kingAt[us] = kingTo;
    discardColor(us);
    return -1;
  }
  let ep = -1;
  if (role === ROOK) discardRook(from);
  else if (role === KING) {
    discardColor(us);
    kingAt[us] = to;
  } else if (role === PAWN && Math.abs(from - to) === 16) ep = (from + to) >> 1;
  const taken = sq[pCapAt];
  if (taken) {
    toggle(pCapAt, taken);
    sq[pCapAt] = 0;
    if ((taken & 7) === ROOK) discardRook(pCapAt);
  }
  toggle(from, piece);
  sq[from] = 0;
  put(to, mPromo ? mPromo | (us << 3) : piece);
  return ep;
}

/**
 * Replays up to `maxPly` of a game's moves from the start: per move, the hashes of the position
 * it's played from (into `h1`, `h2`) and its moveCode (into `codes`). The number of moves replayed
 * (all of them up to `maxPly`), or -1 where chessops must decide (see above).
 */
export function replayCodes(sans: readonly string[], maxPly: number, h1: Uint32Array, h2: Uint32Array, codes: Uint16Array): number {
  const plies = Math.min(maxPly, sans.length);
  if (plies > codes.length) return -1;
  reset();
  let ep = -1;
  for (let i = 0; i < plies; i++) {
    const us = i & 1;
    if (!read(sans[i]) || !resolve(us, ep)) return -1;
    words[18] = (us ? 2 : 1) + 4 * legalEp(us, ep);
    hashWords(words, hashes);
    h1[i] = hashes[0];
    h2[i] = hashes[1];
    codes[i] = pCode;
    ep = play(us);
  }
  return plies;
}
