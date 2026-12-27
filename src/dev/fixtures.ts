/**
 * Made-up data for local testing (dev server only): the stand-ins for the network data the app reads
 * (src/dev/answers.ts) and the sample profile (src/dev/seed.ts) are built from it.
 *
 * Every game here is invented: a few common opening lines, each played on with random legal moves (seeded,
 * so the same every time); the players, events and usernames are invented too, some deliberately long to
 * stress layouts. Nothing comes from the real games database or a real account: the usernames have a dot,
 * which neither Lichess nor Chess.com allows, so they can't be anyone's.
 *
 * The strong games share their openings with your games, so your games' pawn structures are in the
 * structure index (Similar games, Positional, model games) and your openings in the explorers.
 */
import type { Position } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { legalMoves, playSan, startPos, type Color, type PlayedMove } from '../lib/chess';
import { gameStructures } from '../lib/structureKey';
import { encodeMoves, MAX_PLIES } from '../lib/gamesdb';
import type { StructureGame } from '../lib/otbExplorer';
import type { TbAnswer, TbCategory, TbMove } from '../lib/endgame';
import type { GameReview, Score } from '../lib/review';
import { isForcing, type SlipKind } from '../lib/slipKinds';
import type { WhyReason } from '../lib/threeWhys';
import type { StoredGame } from '../lib/types';

/** A small seeded random generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

/** You, on Lichess and Chess.com. */
export const YOU = 'sample.player';

/**
 * The openings everything is built from: your side in them, and the moves to where the pawns settle. Each ends
 * with a pawn move that changes the structure after move 8 (ply 16), so it's the games' main structure
 * (lib/structureKey's heldStructures): your games and the strong games are filed under the same one.
 */
export const OPENINGS = {
  qgd: { name: "Queen's Gambit Declined with a long chapter name", color: 'white' as Color, line: 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3 O-O Bd3 Nbd7 Qc2 Re8 Nge2 Nf8 O-O c6 f3 Ne6 Bh4 Nh5 Bxe7 Qxe7 e4' },
  caro: { name: 'Caro-Kann', color: 'black' as Color, line: 'e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 Be3 cxd4 Nxd4 Ne7 c4 Nbc6 Qa4 Be4 O-O Nc8 Nc3 Bg6 Rad1 a6 f4' },
  italian: { name: 'Italian Game', color: 'white' as Color, line: 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O a4 a6 Re1 Ba7 h3 h6 Nbd2 Re8 Nf1 Be6 d4' },
};
export type OpeningId = keyof typeof OPENINGS;

/** Your repertoire's lines (the builder, the variation picker): two chapters with branches. */
export const REPERTOIRE_LINES = [
  'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3 O-O Bd3 Nbd7 Qc2 Re8 Nge2 Nf8 O-O c6 f3 Ne6 Bh4 Nh5 Bxe7 Qxe7',
  'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 c6 Qc2 Be7 e3 Nbd7 Bd3 O-O Nge2 Re8 O-O Nf8 f3 Be6 Rad1 Rc8',
  'd4 d5 c4 e6 Nf3 Nf6 Nc3 c5 cxd5 Nxd5 e3 Nc6 Bd3 cxd4 exd4 Be7 O-O O-O Re1 Nf6 Bg5 b6 Rc1 Bb7',
  'd4 Nf6 c4 e6 Nc3 Bb4 Qc2 O-O a3 Bxc3+ Qxc3 b6 Bg5 Bb7 f3 h6 Bh4 d5 e3 Nbd7 cxd5 Nxd5 Bxd8 Nxc3',
  'e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 Be3 cxd4 Nxd4 Ne7 c4 Nbc6 Qa4 Be4 O-O Nc8 Nc3 Bg6 Rad1 a6',
  'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3 Qxd3 e6 Bd2 Ngf6 O-O-O Be7',
];
/** Where the first chapter's lines branch (Black's 9th move: …Be7 or …c6): the variation picker opens there. */
export const PICKER_LINE = 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5';

/** Strong players (made up): the first is the long name the request asked for, to stress layouts. */
const MASTERS = [
  'Abernathy-Castellanos-Whitlock, Maximilian-Alexander',
  'Okonkwo-Lindqvist, Theodora',
  'Brightwater, Elias',
  'Marchetti, Lucia',
  'Halvorsen, Ingrid',
  'Tanaka-Ferreira, Kenji',
  'Dubois-Achterberg, Amélie',
  'Kowalczyk, Bartholomew',
  'Szabó-Okafor, Erzsébet',
  'Whitfield, Aram',
  'Lindgren, Oskar',
  'Castellanos-Villanueva de la Fuente, Rafael Ignacio',
  'Oyelaran, Femi',
  'Novak, Petra',
  'Quill, Ada',
  'Ferro, Nico',
];
const EVENTS = [
  'The Imaginary International Grandmaster Invitational Chess Festival and Open Championship (Group A, Round 7)',
  'Riverbend Club Championship',
  'Northern Lights Open',
  'Fictional Masters',
  'Made-Up Team Cup, Board 1',
  'Harbor City Invitational',
  'Lakeside Spring Classic',
];
/** Your opponents' usernames (dots: no real account can have them). */
const OPPONENTS = ['rook.lift.fan', 'a.very.long.opponent.username.for.layouts', 'quiet.knight', 'pawn.storm.42', 'mister.zugzwang', 'endgame.enjoyer'];

/* ------------------------------------------------------------------ playing on */

const VALUE: Record<string, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 0 };
export const pieceCount = (pos: Position) => pos.board.occupied.size();

/**
 * Plays on from `start` with random legal moves: `quiet` plies first (no pawn moves, captures or checks: the
 * pawn structure holds), then `free` plies of anything that doesn't end the game, or `trade` plies of
 * captures first (the most valuable piece) until `until` pieces are left.
 */
function playOn(start: string, seed: number, o: { quiet: number; free?: number; trade?: number; until?: number }): string[] {
  const r = rng(seed);
  const sans: string[] = [];
  let pos: Position = startPos();
  for (const san of start.split(' ')) {
    const p = playSan(pos, san);
    if (!p) throw new Error(`fixture line doesn't play: ${san} in ${start}`);
    sans.push(p.san);
    pos = p.pos;
  }
  const ok = (m: PlayedMove) => !m.pos.isEnd();
  const step = (choose: (moves: PlayedMove[]) => PlayedMove | undefined) => {
    const moves = legalMoves(pos).filter(ok);
    if (!moves.length) return false;
    const m = choose(moves) ?? pick(r, moves);
    sans.push(m.san);
    pos = m.pos;
    return true;
  };
  const quiet = (m: PlayedMove) => pos.board.get(squareOf(m.uci))?.role !== 'pawn' && !m.san.includes('x') && !/[+#]/.test(m.san) && !m.san.startsWith('K');
  for (let i = 0; i < o.quiet; i++) {
    if (!step((ms) => {
      const q = ms.filter(quiet);
      return q.length ? pick(r, q) : undefined;
    })) break;
  }
  for (let i = 0; i < (o.free ?? 0); i++) if (!step(() => undefined)) break;
  for (let i = 0; i < (o.trade ?? 0) && pieceCount(pos) > (o.until ?? 2); i++) {
    if (!step((ms) => {
      const takes = ms.filter((m) => m.san.includes('x'));
      if (!takes.length) {
        const calm = ms.filter((m) => !/[+#]/.test(m.san));
        return pick(r, calm.length ? calm : ms);
      }
      const best = Math.max(...takes.map((m) => VALUE[pos.board.get(squareOf(m.uci.slice(2)))?.role ?? 'pawn'] ?? 1));
      return pick(r, takes.filter((m) => (VALUE[pos.board.get(squareOf(m.uci.slice(2)))?.role ?? 'pawn'] ?? 1) === best));
    })) break;
  }
  return sans;
}
const squareOf = (uci: string) => uci.charCodeAt(0) - 97 + (Number(uci[1]) - 1) * 8;

/** The positions of a game: positions[i] is the one before move i. */
export function positionsOf(sans: readonly string[]): Position[] {
  let pos: Position = startPos();
  const out = [pos];
  for (const san of sans) {
    const p = playSan(pos, san);
    if (!p) break;
    pos = p.pos;
    out.push(pos);
  }
  return out;
}

/* ------------------------------------------------------------------ the strong games */

export interface StrongGame {
  /** Made up (with a dash: no real Lichess game has one). */
  id: string;
  opening: OpeningId;
  white: string;
  black: string;
  whiteElo: number;
  blackElo: number;
  /** YYYYMMDD, 00 for an unknown day. */
  date: number;
  /** 1 White won, 2 Black won, 3 drawn. */
  result: 1 | 2 | 3;
  event: string;
  sans: string[];
  /** Filed under a near variant of its structure (a flank pawn less): Similar games' "near variant" rows. */
  near?: boolean;
}

let strong: StrongGame[] | undefined;
/** About ten strong games for each opening. */
export function strongGames(): StrongGame[] {
  if (strong) return strong;
  const out: StrongGame[] = [];
  let n = 0;
  for (const opening of Object.keys(OPENINGS) as OpeningId[]) {
    for (let i = 0; i < 10; i++) {
      const r = rng(1000 + n * 7);
      const white = MASTERS[(n * 3) % MASTERS.length];
      let black = MASTERS[(n * 5 + 1) % MASTERS.length];
      if (black === white) black = MASTERS[(n + 2) % MASTERS.length];
      const long = white === MASTERS[0] || black === MASTERS[0];
      out.push({
        id: `fx-m${String(n).padStart(3, '0')}`,
        opening,
        white,
        black,
        whiteElo: white === MASTERS[0] ? 2795 : 2200 + Math.floor(r() * 560),
        blackElo: black === MASTERS[0] ? 2795 : 2200 + Math.floor(r() * 560),
        date: (1998 + Math.floor(r() * 28)) * 10000 + (1 + Math.floor(r() * 12)) * 100 + (i % 3 === 0 ? 0 : 1 + Math.floor(r() * 28)),
        result: pick(r, [1, 1, 2, 3, 3] as const),
        event: long ? EVENTS[0] : EVENTS[1 + (n % (EVENTS.length - 1))],
        sans: playOn(OPENINGS[opening].line, 50 + n, { quiet: 8 + (i % 4), free: 40 }),
        ...(i >= 8 ? { near: true } : {}),
      });
      n++;
    }
  }
  return (strong = out);
}

/** A strong game as the structure index files it (lib/otbExplorer's StructureGame), at its main structure. */
export function structureEntry(g: StrongGame): StructureGame | undefined {
  const main = gameStructures(g.sans).main;
  if (!main) return undefined;
  return [g.near ? nearVariant(main.key) : main.key, g.white, g.black, g.whiteElo, g.blackElo, g.date, g.result, main.ply, g.event, encodeMoves(g.sans, MAX_PLIES)];
}

/**
 * A structure with one flank pawn more or less on White's side (an h-pawn): lib/structureKey's distance 1, and the
 * same family, so the same structure file. (Made up: the game's moves don't reach it.)
 */
function nearVariant(key: string): string {
  const [w, b] = key.split(' | ');
  const toks = w.split(' ');
  const h = toks.findIndex((t) => /^h+$/.test(t));
  if (h > 0) toks.splice(h, 1);
  else toks.push('h');
  return `${toks.join(' ')} | ${b}`;
}

/** A strong game as PGN (the masters database's game export). */
export function strongPgn(g: StrongGame): string {
  const y = Math.floor(g.date / 10000);
  const m = Math.floor(g.date / 100) % 100;
  const d = g.date % 100;
  const date = `${y}.${m ? String(m).padStart(2, '0') : '??'}.${d ? String(d).padStart(2, '0') : '??'}`;
  const result = g.result === 1 ? '1-0' : g.result === 2 ? '0-1' : '1/2-1/2';
  const tags = { Event: g.event, Site: 'Nowhere (made up)', Date: date, White: g.white, Black: g.black, Result: result, WhiteElo: String(g.whiteElo), BlackElo: String(g.blackElo) };
  return `${Object.entries(tags).map(([k, v]) => `[${k} "${v}"]`).join('\n')}\n\n${movetext(g.sans)} ${result}\n`;
}

export function movetext(sans: readonly string[]): string {
  return sans.map((s, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${s}` : s)).join(' ');
}

/* ------------------------------------------------------------------ your games */

export interface YourGame {
  game: StoredGame;
  /** Your moves the made-up review calls mistakes (indexes into sans). */
  mistakes: number[];
  /** Reviewed already (the ✓), or still to review. */
  reviewed: boolean;
  /**
   * What kind of slip each mistake is to be (lib/slipKinds), made so by the made-up review's lines (a thrown win: an
   * allowed tactic from a winning position); and your own tag at it: a reason in the review, or `card`, the puzzle
   * missed for not seeing the move.
   */
  kinds?: (Exclude<SlipKind, 'untold'> | undefined)[];
  /** A newer rule a mistake shows its kind by: `pawn`, a pawn-sized allowed tactic (their first reply takes a pawn). */
  rules?: ('pawn' | undefined)[];
  tags?: (WhyReason | 'card' | undefined)[];
}

const DAY = 86_400_000;

/** The endgame game: where it first has 8 pieces, then 7 or fewer with you to move (the endgame drill's start). */
export interface EndgamePlies {
  eight: number;
  seven: number;
  drill: number;
}

let yours: { games: YourGame[]; endgame: EndgamePlies } | undefined;
/**
 * Your games: four in the Queen's Gambit (White), three in the Caro-Kann (Black), two Italians, and one that
 * trades down to an endgame (with 8 pieces, then 7 or fewer). Played in the last two weeks.
 */
export function yourGames(now = Date.now()): { games: YourGame[]; endgame: EndgamePlies } {
  if (yours) return yours;
  type Plan = Pick<YourGame, 'mistakes' | 'reviewed' | 'kinds' | 'rules' | 'tags'> & { opening: OpeningId; source: StoredGame['source']; timeClass: string; result: StoredGame['result'] };
  // Each kind of slip at least once in the middlegame (an allowed one pawn-sized), and ten of them tagged by you (seven
  // the way the kinds tell them).
  const plan: Plan[] = [
    { opening: 'qgd', source: 'lichess', timeClass: 'blitz', result: '0-1', mistakes: [30, 38], reviewed: false, kinds: ['allowed', 'missed'], tags: ['defence', 'card'] },
    { opening: 'qgd', source: 'chesscom', timeClass: 'rapid', result: '1-0', mistakes: [32], reviewed: true, kinds: ['positional'], tags: ['eval'] },
    { opening: 'qgd', source: 'lichess', timeClass: 'rapid', result: '1/2-1/2', mistakes: [28, 36], reviewed: false, kinds: ['thrown', 'missed'], tags: ['defence', 'calc'] },
    { opening: 'qgd', source: 'otb', timeClass: 'classical', result: '0-1', mistakes: [50], reviewed: true, kinds: ['miscalc'], tags: ['short'] },
    { opening: 'caro', source: 'lichess', timeClass: 'blitz', result: '1-0', mistakes: [29, 37], reviewed: false, kinds: ['positional', 'allowed'], tags: [undefined, 'defence'] },
    { opening: 'caro', source: 'chesscom', timeClass: 'blitz', result: '0-1', mistakes: [31], reviewed: true, kinds: ['unclear'], tags: ['defence'] },
    // (And one from before the engine's lines were kept: no line to tell it from.)
    { opening: 'caro', source: 'lichess', timeClass: 'rapid', result: '1-0', mistakes: [33, 41], reviewed: false, kinds: ['missed', undefined], tags: ['card'] },
    { opening: 'italian', source: 'chesscom', timeClass: 'rapid', result: '0-1', mistakes: [26], reviewed: false, kinds: ['positional'] },
    { opening: 'italian', source: 'lichess', timeClass: 'blitz', result: '1-0', mistakes: [28, 34], reviewed: true, kinds: ['allowed', 'allowed'], rules: [undefined, 'pawn'], tags: ['defence', 'calc'] },
  ];
  const games: YourGame[] = plan.map((p, i) => {
    const color = OPENINGS[p.opening].color;
    const sans = playOn(OPENINGS[p.opening].line, 500 + i, { quiet: 22, free: 14 + (i % 3) * 4 });
    return { game: storedGame(i, p.source, color, OPPONENTS[i % OPPONENTS.length], p.result, p.timeClass, sans, now - (i * 1.3 + 0.2) * DAY), mistakes: p.mistakes, reviewed: p.reviewed, kinds: p.kinds, rules: p.rules, tags: p.tags };
  });
  // The endgame: trades down from the Italian until 5 pieces are left (a seed that gets there without the game ending).
  let endgame: EndgamePlies | undefined;
  for (let seed = 1; !endgame && seed < 200; seed++) {
    const sans = playOn(OPENINGS.italian.line, 9000 + seed, { quiet: 4, trade: 200, until: 5 });
    const pos = positionsOf(sans);
    if (pos.length !== sans.length + 1 || pieceCount(pos[pos.length - 1]) > 5) continue;
    // The last position with 8 pieces (its move is a capture into the tablebase), then your move (White) with 7
    // or fewer, in a position the made-up tablebase calls a win or a draw for you.
    const seven = pos.findIndex((p) => pieceCount(p) <= 7);
    const eight = seven - 1;
    const drill = pos.findIndex((p, i) => i >= seven && p.turn === 'white' && !p.isEnd() && fakeOutcome(p) !== 'loss');
    if (seven < 1 || pieceCount(pos[eight]) !== 8 || drill < 0) continue;
    endgame = { eight, seven, drill };
    const result = fakeOutcome(pos[drill]) === 'win' ? '1/2-1/2' : '0-1';
    games.push({ game: storedGame(games.length, 'lichess', 'white', OPPONENTS[5], result, 'rapid', sans, now - 0.1 * DAY), mistakes: [drill], reviewed: false });
  }
  if (!endgame) throw new Error('no endgame fixture game');
  return (yours = { games, endgame });
}

function storedGame(i: number, source: StoredGame['source'], you: Color, opp: string, result: StoredGame['result'], timeClass: string, sans: string[], playedAt: number): StoredGame {
  const id = source === 'lichess' ? `fx-${String(i).padStart(5, '0')}` : source === 'chesscom' ? `fixture-${String(i).padStart(4, '0')}` : `fixture${i}`;
  const me = source === 'otb' ? 'Me' : YOU;
  const other = source === 'otb' ? 'Okonkwo-Lindqvist, Theodora (a club rival with a long name)' : opp;
  const myElo = 1700 + i * 11;
  const theirElo = 1690 + ((i * 37) % 120);
  const score = result === '1/2-1/2' ? 0.5 : (result === '1-0') === (you === 'white') ? 1 : 0;
  // A clock that runs down (rapid 10+0, blitz 3+2), for the time charts.
  const base = timeClass === 'blitz' ? 180 : 600;
  const clocks = source === 'otb' ? undefined : sans.map((_, k) => Math.max(1, Math.round(base - (k >> 1) * (base / 60) + ((k * 7) % 5))));
  return {
    id: `${source}:${id}`,
    source,
    account: source === 'otb' ? 'otb' : YOU,
    url: source === 'lichess' ? `https://lichess.org/${id}` : source === 'chesscom' ? `https://www.chess.com/game/live/${id}` : '',
    white: you === 'white' ? me : other,
    black: you === 'white' ? other : me,
    whiteElo: source === 'otb' ? undefined : you === 'white' ? myElo : theirElo,
    blackElo: source === 'otb' ? undefined : you === 'white' ? theirElo : myElo,
    userColor: you,
    result,
    userScore: score,
    timeClass,
    ...(source === 'otb' ? { event: EVENTS[0] } : { timeControl: timeClass === 'blitz' ? '180+2' : '600+0' }),
    rated: true,
    playedAt,
    sans,
    ...(clocks ? { clocks } : {}),
  };
}

/**
 * A made-up computer review: about level, your mistakes each a big swing (the engine's move another legal move),
 * their next move a bigger one back (so your next mistake throws away a better position: a missed tactic, where
 * the first is a blunder to punish). Evaluations from White's side. A mistake given a kind (YourGame.kinds) gets the
 * engine's lines and second-best score that make it that kind of slip (lib/slipKinds), from the game's own moves.
 */
export function fakeReview(g: { game: Pick<StoredGame, 'sans' | 'userColor'>; mistakes: readonly number[]; kinds?: YourGame['kinds']; rules?: YourGame['rules'] }, now = Date.now()): GameReview {
  const { sans, userColor } = g.game;
  const positions = positionsOf(sans);
  const r = rng(sans.length * 31 + g.mistakes.length);
  const sign = userColor === 'white' ? 1 : -1;
  let level = 25 * sign;
  const evals: (Score | null)[] = [];
  const best: (string | null)[] = [];
  for (let i = 0; i < positions.length; i++) {
    evals.push({ cp: Math.round(level + (r() - 0.5) * 30) });
    if (i === positions.length - 1) {
      best.push(null);
      break;
    }
    const played = playSan(positions[i], sans[i])!;
    if (g.mistakes.includes(i)) {
      const other = legalMoves(positions[i]).find((m) => m.uci !== played.uci && m.san.includes('x')) ?? legalMoves(positions[i]).find((m) => m.uci !== played.uci);
      best.push(other?.uci ?? played.uci);
      level -= sign * (260 + r() * 140);
    } else {
      best.push(played.uci);
      // Their move after your mistake gives most of it back.
      if (g.mistakes.includes(i - 1)) level += sign * (520 + r() * 60);
    }
  }
  const review: GameReview = { depth: 18, analyzedAt: now - DAY, evals, best, complete: true };
  if (g.kinds?.some(Boolean)) withKinds(review, positions, sans, g.mistakes, g.kinds, g.rules ?? [], sign);
  return review;
}

/** A line of `n` plies from `pos` with no captures or checks (as far as there are such moves): nothing changes hands. */
function quietLine(pos: Position, n: number, first?: PlayedMove): string[] {
  const out: string[] = [];
  let p = first?.pos ?? pos;
  if (first) out.push(first.uci);
  while (out.length < n) {
    const m = legalMoves(p).find((x) => !x.san.includes('x') && !/[+#]/.test(x.san) && !x.pos.isEnd());
    if (!m) break;
    out.push(m.uci);
    p = m.pos;
  }
  return out;
}

/** The capture of their most valuable piece (a minor piece or more), if there is one. */
function bigCapture(pos: Position): PlayedMove | undefined {
  const takes = legalMoves(pos)
    .filter((m) => m.san.includes('x') && !m.pos.isEnd())
    .map((m) => ({ m, v: VALUE[pos.board.get(squareOf(m.uci.slice(2)))?.role ?? 'pawn'] ?? 1 }))
    .filter((x) => x.v >= 3)
    .sort((a, b) => b.v - a.v);
  return takes[0]?.m;
}

/** The capture of a pawn (nothing more), if there is one. */
function pawnCapture(pos: Position): PlayedMove | undefined {
  return legalMoves(pos).find((m) => m.san.includes('x') && !/[+#]/.test(m.san) && !m.pos.isEnd() && pos.board.get(squareOf(m.uci.slice(2)))?.role === 'pawn');
}

/**
 * The lines and second-best scores that make each mistake its kind: allowed (and a thrown win, from +6.5 to +1, the
 * win there before their move too), miscalculated: their line takes a piece; missed: the better move takes one and
 * stood out; positional: quiet lines, a quiet better move and a second-best about as good; unclear: the same, but it
 * cost too much for a positional slip (from +0.4 to −4.2: the cost shows past the lines). `pawn` (YourGame.rules):
 * their first reply takes a pawn, a pawn-sized allowed tactic.
 */
function withKinds(review: GameReview, positions: Position[], sans: readonly string[], mistakes: readonly number[], kinds: NonNullable<YourGame['kinds']>, rules: NonNullable<YourGame['rules']>, sign: number) {
  const n = positions.length;
  const second: (Score | null)[] = Array.from({ length: n }, () => null);
  const lines: (string[] | null)[] = Array.from({ length: n }, () => null);
  const yours = (cp: number): Score => ({ cp: cp * sign });
  mistakes.forEach((ply, i) => {
    const kind = kinds[i];
    const rule = rules[i];
    const before = positions[ply];
    const after = positions[ply + 1];
    if (!kind || !before || !after) return;
    const played = playSan(before, sans[ply])!;
    const cp = review.evals[ply]?.cp ?? 0;
    const quietBest = legalMoves(before).find((m) => m.uci !== played.uci && !m.san.includes('x') && !/[+#]/.test(m.san) && !isForcing(before, m.uci));
    if (kind === 'missed') {
      const take = bigCapture(before);
      if (!take) throw new Error(`fixture: no capture to miss at ply ${ply}`);
      review.best[ply] = take.uci;
      lines[ply] = quietLine(before, 12, take);
      second[ply] = { cp: cp - 300 * sign };
      lines[ply + 1] = quietLine(after, 12);
    } else if (rule === 'pawn') {
      const take = pawnCapture(after);
      if (!take || !quietBest) throw new Error(`fixture: no pawn to leave at ply ${ply}`);
      review.best[ply] = quietBest.uci;
      lines[ply] = quietLine(before, 12, quietBest);
      second[ply] = { cp: cp - 40 * sign };
      lines[ply + 1] = quietLine(after, 12, take);
    } else if (kind === 'allowed' || kind === 'miscalc' || kind === 'thrown') {
      const take = bigCapture(after);
      if (!take || !quietBest) throw new Error(`fixture: no piece to leave at ply ${ply}`);
      review.best[ply] = quietBest.uci;
      lines[ply] = quietLine(before, 12, quietBest);
      second[ply] = { cp: cp - 40 * sign };
      lines[ply + 1] = quietLine(after, 12, take);
      if (kind === 'thrown') {
        review.evals[ply - 1] = yours(600);
        review.evals[ply] = yours(650);
        review.evals[ply + 1] = yours(100);
      }
    } else {
      if (!quietBest) throw new Error(`fixture: no quiet move at ply ${ply}`);
      review.best[ply] = quietBest.uci;
      lines[ply] = quietLine(before, 12, quietBest);
      second[ply] = { cp: (40 - (kind === 'positional' ? 15 : 300)) * sign };
      lines[ply + 1] = quietLine(after, 12);
      review.evals[ply] = yours(40);
      review.evals[ply + 1] = yours(kind === 'unclear' ? -420 : -160);
    }
    review.best[ply + 1] = lines[ply + 1]![0] ?? review.best[ply + 1];
  });
  review.second = second;
  review.lines = lines;
}

/* ------------------------------------------------------------------ the tablebase */

type Outcome = 'win' | 'draw' | 'loss';
const RANK: Record<Outcome, number> = { loss: 0, draw: 1, win: 2 };
const flip = (o: Outcome): Outcome => (o === 'win' ? 'loss' : o === 'loss' ? 'win' : 'draw');

/** What the side to move gets by material alone (more than a minor piece up wins). */
function byMaterial(pos: Position): Outcome {
  if (pos.isCheckmate()) return 'loss';
  if (pos.isStalemate() || pos.isInsufficientMaterial()) return 'draw';
  let diff = 0;
  for (const [, p] of pos.board) diff += (p.color === pos.turn ? 1 : -1) * VALUE[p.role];
  return diff >= 3 ? 'win' : diff <= -3 ? 'loss' : 'draw';
}
/** The best of the side to move's moves, each judged by `judge` (from the other side's view). */
function bestOf(pos: Position, judge: (after: Position) => Outcome): Outcome {
  if (pos.isEnd()) return byMaterial(pos);
  let best: Outcome = 'loss';
  for (const m of legalMoves(pos)) if (RANK[flip(judge(m.pos))] > RANK[best]) best = flip(judge(m.pos));
  return best;
}
/** A move's verdict in the made-up tablebase: the position after it, one move deeper than material (a recapture counts). */
const afterMoveOutcome = (after: Position) => bestOf(after, byMaterial);

/**
 * The made-up tablebase's verdict for the side to move: the best of its moves' verdicts, as a real tablebase's
 * is (so no move ever does better than the position: the app's "let the win slip" reads that).
 */
export const fakeOutcome = (pos: Position): Outcome => bestOf(pos, afterMoveOutcome);

const CATEGORY = { win: 'win', draw: 'draw', loss: 'loss' } as const satisfies Record<Outcome, TbCategory>;
function distance(pos: Position, o: Outcome): { dtz: number | null; dtm: number | null } {
  if (pos.isCheckmate()) return { dtz: 0, dtm: 0 };
  if (o === 'draw') return { dtz: 0, dtm: pieceCount(pos) <= 5 ? 0 : null };
  // (A made-up distance: shorter with fewer pieces, the same for the same position.)
  let h = 0;
  for (const ch of makeFen(pos.toSetup()).split(' ')[0]) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const plies = 2 * pieceCount(pos) + (h % 17);
  const dtz = o === 'win' ? plies : -plies;
  return { dtz, dtm: pieceCount(pos) <= 5 ? dtz * 2 : null };
}

/**
 * A tablebase answer shaped like Lichess's (tablebase.lichess.ovh/standard), made up from material: each move's
 * verdict looks one move past it (a recapture counts), and the position's is the best of them. Consistent within
 * an answer, as the app needs; not chess.
 */
export function fakeTablebase(pos: Position): TbAnswer & Record<string, unknown> {
  const moves: (TbMove & Record<string, unknown>)[] = legalMoves(pos).map((m) => {
    const o = afterMoveOutcome(m.pos);
    const d = distance(m.pos, o);
    return {
      uci: m.uci,
      san: m.san,
      category: CATEGORY[o],
      dtz: d.dtz,
      precise_dtz: d.dtz,
      dtm: d.dtm,
      dtw: null,
      dtc: null,
      zeroing: m.san.includes('x') || /^[a-h]/.test(m.san),
      conversion: m.san.includes('x'),
      checkmate: m.pos.isCheckmate(),
      stalemate: m.pos.isStalemate(),
      variant_win: false,
      variant_loss: false,
      insufficient_material: m.pos.isInsufficientMaterial(),
    };
  });
  // Best first for the side to move: what leaves the other side lost (quickest first), then draws, then the rest.
  moves.sort((a, b) => RANK[a.category as Outcome] - RANK[b.category as Outcome] || Math.abs(a.dtz ?? 0) - Math.abs(b.dtz ?? 0));
  const o = pos.isEnd() ? byMaterial(pos) : moves.length ? flip(moves[0].category as Outcome) : 'draw';
  const here = distance(pos, o);
  return {
    category: CATEGORY[o],
    dtz: here.dtz,
    precise_dtz: here.dtz,
    dtm: here.dtm,
    dtw: null,
    dtc: null,
    checkmate: pos.isCheckmate(),
    stalemate: pos.isStalemate(),
    variant_win: false,
    variant_loss: false,
    insufficient_material: pos.isInsufficientMaterial(),
    moves,
  };
}

/* ------------------------------------------------------------------ puzzles */

/** Lichess puzzles, made up from short well-known traps (ids with a dash: no real puzzle has one). */
export const PUZZLES = [
  { id: 'fx-p1', moves: 'e4 e5 Bc4 Nc6 Qh5 Nf6', initialPly: 5, solution: ['h5f7'], rating: 900, themes: ['mateIn1', 'oneMove'] },
  { id: 'fx-p2', moves: 'f3 e5 g4', initialPly: 2, solution: ['d8h4'], rating: 950, themes: ['mateIn1', 'oneMove', 'opening'] },
  { id: 'fx-p3', moves: 'e4 e5 Nf3 d6 Bc4 Bg4 Nc3 g6 Nxe5 Bxd1', initialPly: 9, solution: ['c4f7', 'e8e7', 'c3d5'], rating: 1250, themes: ['mateIn2', 'sacrifice'] },
  { id: 'fx-p4', moves: 'e4 e5 Nf3 Nc6 Bc4 Nd4 Nxe5 Qg5 Nxf7', initialPly: 8, solution: ['g5g2', 'h1f1', 'g2e4'], rating: 1400, themes: ['advantage', 'fork', 'long'] },
  { id: 'fx-p5', moves: 'd4 e5 dxe5 Nc6 Nf3 Qe7 Bf4 Qb4+', initialPly: 7, solution: ['f4d2', 'b4b2'], rating: 1300, themes: ['advantage', 'short'] },
  // (Two more replies to see, for "Ask what Lichess leaves out": 6...Nxe5 7.Qxh5 and 6...Qg5 7.Ng4.)
  { id: 'fx-p6', moves: 'e4 e5 Nf3 Nc6 Bc4 d6 Nc3 Bg4 h3 Bh5', initialPly: 9, solution: ['f3e5', 'h5d1', 'c4f7', 'e8e7', 'c3d5'], rating: 1500, themes: ['mateIn3', 'sacrifice', 'long'] },
].map((p) => ({
  game: {
    id: `g${p.id}`,
    pgn: p.moves,
    players: [
      { name: MASTERS[0], color: 'white' as Color, rating: 2795 },
      { name: 'quiet.knight', color: 'black' as Color, rating: 1580 },
    ],
  },
  puzzle: { id: p.id, rating: p.rating, plays: 12345, solution: p.solution, themes: p.themes, initialPly: p.initialPly },
}));
