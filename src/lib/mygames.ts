import { opposite, playSan, posFromFen, START_KEY, startPos, stdUci, type Color } from './chess';
import { makeSan, parseSan } from 'chessops/san';
import { pawnAttacks } from 'chessops/attacks';
import type { Position } from 'chessops/chess';
import { SquareSet } from 'chessops/squareSet';
import type { MoveStat, PositionStats, StoredGame } from './types';

/** How deep into each game the explorers built from games look. */
export const EXPLORER_PLIES = 40;

/**
 * The moves by which a game reaches position `key` — and, given `san`, goes on with that move there —
 * counted as the explorers count (a move must be played from the position, within the first
 * `maxPly` plies). Undefined if it never does. Lists "the games in this position" behind an explorer.
 */
export function pathToPosition(sans: readonly string[], key: string, san?: string, maxPly = EXPLORER_PLIES): string[] | undefined {
  return positionFinder(key, san, maxPly)(sans);
}

/**
 * pathToPosition for many games: set up once, then call with each game's moves. A game is dropped
 * as soon as it can no longer reach the position (see stillReaches), so most are read only a few
 * moves deep.
 */
export function positionFinder(key: string, san?: string, maxPly = EXPLORER_PLIES): (sans: readonly string[]) => string[] | undefined {
  const target = posFromFen(key);
  if (!target) return () => undefined;
  const reaches = stillReaches(target);
  return (sans) => {
    let pos: Position = startPos();
    let here = START_KEY;
    const path: string[] = [];
    for (let i = 0; i < Math.min(maxPly, sans.length); i++) {
      if (here !== key && !reaches(pos)) return undefined;
      const played = playSan(pos, sans[i]);
      if (!played) return undefined;
      if (here === key && (!san || played.san === san)) return path;
      path.push(played.san);
      pos = played.pos;
      here = played.key;
    }
    return undefined;
  };
}

/**
 * Whether a position can still turn into `target`, by what can't be undone: a pawn that has left its
 * first square never goes back, a captured piece never returns, and castling rights once lost stay
 * lost.
 */
function stillReaches(target: Position): (pos: Position) => boolean {
  const t = target.board;
  const whiteHome = t.pawn.intersect(t.white).intersect(SquareSet.fromRank(1));
  const blackHome = t.pawn.intersect(t.black).intersect(SquareSet.fromRank(6));
  const whites = t.white.size();
  const blacks = t.black.size();
  const rights = target.castles.castlingRights;
  return (pos) => {
    const b = pos.board;
    return (
      b.white.size() >= whites &&
      b.black.size() >= blacks &&
      whiteHome.diff(b.pawn.intersect(b.white)).isEmpty() &&
      blackHome.diff(b.pawn.intersect(b.black)).isEmpty() &&
      rights.diff(pos.castles.castlingRights).isEmpty()
    );
  };
}

/** Lets the page answer and draw, then carries on (straight after, where the browser has a way to ask for that). */
const breathe = (): Promise<unknown> => {
  const s = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  return s?.yield ? s.yield() : new Promise((r) => setTimeout(r, 0));
};

/** Which games an index counts (`color`: only those the player had White or Black in), and which are from other accounts. */
export interface IndexFilter {
  color?: Color;
  isAlt?: (g: StoredGame) => boolean;
}

/**
 * An opening explorer built from your own games: for every position, which moves were played
 * and how those games ended. Used both as an explorer tab and as a probability source for the
 * "1 in N" analysis (what *your* opponents actually play against you).
 */
export class GameStatsIndex {
  // Built for players with tens of thousands of games: positions are found by a 64-bit hash of what
  // their key holds (no FEN strings), in an open-addressing table, and counts live in typed arrays —
  // a fifth of the memory of maps of objects, and faster to build.
  private readonly color?: Color;
  private readonly isAlt?: (g: StoredGame) => boolean;
  private readonly maxPly: number;
  private cap = 1 << 12;
  private h1 = new Int32Array(this.cap);
  private h2 = new Int32Array(this.cap);
  /** Table cell → position + 1 (0 = empty). */
  private cell = new Int32Array(this.cap);
  private count = 0;
  // Per position.
  private total = new Int32Array(1024);
  private white = new Int32Array(1024);
  private draws = new Int32Array(1024);
  private black = new Int32Array(1024);
  private last = new Float64Array(1024);
  /** Its most recently added move + 1 (0 = none); moves chain through `next`. */
  private head = new Int32Array(1024);
  // Per move played from a position.
  private moves = 0;
  private next = new Int32Array(1024);
  private moveUci = new Int32Array(1024);
  private moveSan = new Int32Array(1024);
  private mWhite = new Int32Array(1024);
  private mDraws = new Int32Array(1024);
  private mBlack = new Int32Array(1024);
  private mLast = new Float64Array(1024);
  /** With `isAlt`: games from a scouted player's other accounts, per position and per move. */
  private alt?: Int32Array;
  private mAlt?: Int32Array;
  private readonly strings: string[] = [];
  private readonly stringIds = new Map<string, number>();

  constructor(games: readonly StoredGame[] = [], filter?: IndexFilter, maxPly = EXPLORER_PLIES) {
    this.color = filter?.color;
    this.isAlt = filter?.isAlt;
    if (this.isAlt) {
      this.alt = new Int32Array(this.total.length);
      this.mAlt = new Int32Array(this.next.length);
    }
    this.maxPly = maxPly;
    this.add(games);
  }

  /**
   * Built a few milliseconds at a time, letting the page carry on in between (three thousand games take a tenth of a
   * second, a player with tens of thousands of them seconds). Stops with an AbortError when `signal` aborts.
   */
  static async build(games: readonly StoredGame[], filter?: IndexFilter, opts: { signal?: AbortSignal; onProgress?: (done: number) => void } = {}): Promise<GameStatsIndex> {
    const idx = new GameStatsIndex([], filter);
    await idx.addInSlices(games, opts);
    return idx;
  }

  /** add(), about ten milliseconds at a time. */
  async addInSlices(games: readonly StoredGame[], opts: { signal?: AbortSignal; onProgress?: (done: number) => void } = {}): Promise<void> {
    const FEW = 10;
    let until = performance.now() + 10;
    for (let i = 0; i < games.length; i += FEW) {
      if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      this.add(games.slice(i, i + FEW));
      if (performance.now() < until && i + FEW < games.length) continue;
      opts.onProgress?.(Math.min(games.length, i + FEW));
      if (i + FEW < games.length) await breathe();
      until = performance.now() + 10;
    }
  }

  /** Count more games in. */
  add(games: readonly StoredGame[]): void {
    for (const g of games) if (!this.color || g.userColor === this.color) this.addGame(g);
  }

  private addGame(g: StoredGame) {
    const w = g.result === '1-0' ? 1 : 0;
    const b = g.result === '0-1' ? 1 : 0;
    const d = g.result === '1/2-1/2' ? 1 : 0;
    const at = g.playedAt || 0;
    const a = this.isAlt?.(g) ? 1 : 0;
    const pos = startPos();
    for (let i = 0; i < Math.min(this.maxPly, g.sans.length); i++) {
      const move = parseSan(pos, cleanSan(g.sans[i]));
      if (!move) break;
      hashPosition(pos);
      const p = this.slot(H1, H2, true);
      this.total[p]++;
      this.white[p] += w;
      this.black[p] += b;
      this.draws[p] += d;
      if (at > this.last[p]) this.last[p] = at;
      if (a) this.alt![p]++;
      const uci = this.intern(stdUci(pos, move));
      let m = this.head[p] - 1;
      while (m >= 0 && this.moveUci[m] !== uci) m = this.next[m] - 1;
      // The move's SAN as chessops writes it, worked out once per position and move.
      if (m < 0) m = this.newMove(p, uci, this.intern(makeSan(pos, move)));
      this.mWhite[m] += w;
      this.mBlack[m] += b;
      this.mDraws[m] += d;
      // (0 = undated, e.g. pasted PGN without a date)
      if (at > this.mLast[m]) this.mLast[m] = at;
      // (As the move's games are counted: those with a result.)
      if (a && w + b + d) this.mAlt![m]++;
      pos.play(move);
    }
  }

  get(key: string): PositionStats | undefined {
    const pos = posFromFen(key);
    if (!pos) return undefined;
    hashPosition(pos);
    const p = this.slot(H1, H2, false);
    if (p < 0) return undefined;
    const moves: MoveStat[] = [];
    for (let m = this.head[p] - 1; m >= 0; m = this.next[m] - 1) {
      moves.push({
        san: this.strings[this.moveSan[m]],
        uci: this.strings[this.moveUci[m]],
        white: this.mWhite[m],
        draws: this.mDraws[m],
        black: this.mBlack[m],
        ...(this.mLast[m] ? { lastPlayed: this.mLast[m] } : {}),
        ...(this.mAlt?.[m] ? { alt: this.mAlt[m] } : {}),
      });
    }
    // In the order first played (they're chained newest first), then the most played first.
    moves.reverse().sort((a, b) => b.white + b.draws + b.black - (a.white + a.draws + a.black));
    const last = this.last[p];
    const alt = this.alt?.[p];
    return { total: this.total[p], white: this.white[p], draws: this.draws[p], black: this.black[p], moves, ...(last ? { lastPlayed: last } : {}), ...(alt ? { alt } : {}) };
  }

  get positions(): number {
    return this.count;
  }

  private intern(s: string): number {
    let id = this.stringIds.get(s);
    if (id === undefined) {
      id = this.strings.length;
      this.strings.push(s);
      this.stringIds.set(s, id);
    }
    return id;
  }

  /** The position with hashes (a, b): found, added (`create`), or -1. */
  private slot(a: number, b: number, create: boolean): number {
    let i = a & (this.cap - 1);
    for (;;) {
      const v = this.cell[i];
      if (v === 0) break;
      if (this.h1[i] === a && this.h2[i] === b) return v - 1;
      i = (i + 1) & (this.cap - 1);
    }
    if (!create) return -1;
    const p = this.count++;
    if (p >= this.total.length) this.growPositions();
    this.h1[i] = a;
    this.h2[i] = b;
    this.cell[i] = p + 1;
    if (this.count * 2 > this.cap) this.rehash();
    return p;
  }

  private rehash() {
    const { h1, h2, cell } = this;
    this.cap *= 2;
    this.h1 = new Int32Array(this.cap);
    this.h2 = new Int32Array(this.cap);
    this.cell = new Int32Array(this.cap);
    for (let j = 0; j < cell.length; j++) {
      if (!cell[j]) continue;
      let i = h1[j] & (this.cap - 1);
      while (this.cell[i]) i = (i + 1) & (this.cap - 1);
      this.h1[i] = h1[j];
      this.h2[i] = h2[j];
      this.cell[i] = cell[j];
    }
  }

  private growPositions() {
    const n = this.total.length * 2;
    this.total = grown(this.total, n);
    this.white = grown(this.white, n);
    this.draws = grown(this.draws, n);
    this.black = grown(this.black, n);
    this.last = grown(this.last, n);
    this.head = grown(this.head, n);
    if (this.alt) this.alt = grown(this.alt, n);
  }

  private newMove(p: number, uci: number, san: number): number {
    const m = this.moves++;
    if (m >= this.next.length) {
      const n = this.next.length * 2;
      this.next = grown(this.next, n);
      this.moveUci = grown(this.moveUci, n);
      this.moveSan = grown(this.moveSan, n);
      this.mWhite = grown(this.mWhite, n);
      this.mDraws = grown(this.mDraws, n);
      this.mBlack = grown(this.mBlack, n);
      this.mLast = grown(this.mLast, n);
      if (this.mAlt) this.mAlt = grown(this.mAlt, n);
    }
    this.moveUci[m] = uci;
    this.moveSan[m] = san;
    this.next[m] = this.head[p];
    this.head[p] = m + 1;
    return m;
  }
}

function grown<T extends Int32Array | Float64Array>(a: T, n: number): T {
  const b = new (a.constructor as new (n: number) => T)(n);
  b.set(a);
  return b;
}

/** As playSan reads a move: no annotation, no move number. */
export const cleanSan = (san: string) => san.replace(/[!?]+$/g, '').replace(/^\d+\.+/, '').trim();

// The hashes of the last position hashed (two numbers, so nothing is allocated per move).
let H1 = 0;
let H2 = 0;

/**
 * The two 32-bit hashes an explorer index finds a position by (as unsigned numbers), into `out`:
 * the same for every move order that reaches it (see hashPosition).
 */
export function positionHashes(pos: Position, out: { 0: number; 1: number }): void {
  hashPosition(pos);
  out[0] = H1 >>> 0;
  out[1] = H2 >>> 0;
}

/**
 * Two independent 32-bit hashes (murmur3-style) of what a position key holds: the pieces, the side
 * to move, castling rights and an en passant square only where a capture there is legal — so
 * transpositions meet, as with keys.
 */
function hashPosition(pos: Position) {
  // The words hashed, in order (filled here, then mixed in one loop: a closure per call, as this
  // was, kept its running hashes off the stack and took most of the time counting a player's games).
  const w = HASH_WORDS;
  const board = pos.board;
  w[0] = board.white.lo;
  w[1] = board.white.hi;
  w[2] = board.black.lo;
  w[3] = board.black.hi;
  w[4] = board.pawn.lo;
  w[5] = board.pawn.hi;
  w[6] = board.knight.lo;
  w[7] = board.knight.hi;
  w[8] = board.bishop.lo;
  w[9] = board.bishop.hi;
  w[10] = board.rook.lo;
  w[11] = board.rook.hi;
  w[12] = board.queen.lo;
  w[13] = board.queen.hi;
  w[14] = board.king.lo;
  w[15] = board.king.hi;
  const rights = pos.castles.castlingRights;
  w[16] = rights.lo;
  w[17] = rights.hi;
  w[18] = (pos.turn === 'white' ? 1 : 2) + 4 * (legalEp(pos) ?? 64);
  mixWords(w);
}
const HASH_WORDS = new Int32Array(19);

/** Hashes 19 words into H1, H2 (murmur3-style, two ways). */
function mixWords(w: Int32Array) {
  let a = 0x9747b28c | 0;
  let b = 0x2545f491;
  for (let i = 0; i < 19; i++) {
    const x = w[i];
    let k = Math.imul(x, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    a ^= Math.imul(k, 0x1b873593);
    a = (a << 13) | (a >>> 19);
    a = (Math.imul(a, 5) + 0xe6546b64) | 0;
    let l = Math.imul(x ^ 0x5bd1e995, 0x85ebca6b);
    l = (l << 17) | (l >>> 15);
    b ^= Math.imul(l, 0xc2b2ae35);
    b = (b << 11) | (b >>> 21);
    b = (Math.imul(b, 9) + 0x7a3d2f19) | 0;
  }
  H1 = fmix(a);
  H2 = fmix(b ^ 0x3c6ef372);
}

/**
 * positionHashes from the words hashPosition would hash (lib/fastReplay keeps a position as them):
 * the colors' and roles' square sets (lo, hi each: white, black, pawn, knight, bishop, rook, queen,
 * king), the castling rights (lo, hi), then 1 or 2 for the side to move plus 4 × the legal en
 * passant square (64 if none).
 */
export function hashWords(w: Int32Array, out: { 0: number; 1: number }): void {
  mixWords(w);
  out[0] = H1 >>> 0;
  out[1] = H2 >>> 0;
}

function fmix(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return h ^ (h >>> 16);
}

/** The en passant square, where a pawn can legally take there (as in a FEN key). */
function legalEp(pos: Position): number | undefined {
  const ep = pos.epSquare;
  if (ep === undefined) return undefined;
  const ctx = pos.ctx();
  for (const from of pos.board.pieces(pos.turn, 'pawn').intersect(pawnAttacks(opposite(pos.turn), ep))) {
    if (pos.dests(from, ctx).has(ep)) return ep;
  }
  return undefined;
}
