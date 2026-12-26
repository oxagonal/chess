/**
 * What's behind the engine's move at a moment of your game, in lines rather than words: what happens if they take what
 * it gives up, what it threatens if they do nothing, how it goes on with best play, and what your move ran into
 * instead. Which searches to ask for, and how to read each answer. Pure: the engine is asked by components/MoveIdea.
 */
import type { Position } from 'chessops/chess';
import type { Square } from 'chessops/types';
import { keyOf, legalMoves, moveNumberPrefix, playUci, posFromFen, type Color, type PlayedMove } from './chess';
import { formatEvalShort, winFor, type Score } from './review';
import { settle } from './slipKinds';
import { materialWords } from './slipReveal';
import { pointsFor } from './lineGain';

export type IdeaKind = 'take' | 'threat' | 'best' | 'yours';

export interface IdeaAsk {
  kind: IdeaKind;
  /** The move of yours it's about, when that isn't the better move: your own ("Nd2"), or one further along the line ("25.a5"). */
  move?: string;
  /** The position to search (a key), and only these moves in it. */
  key: string;
  searchMoves?: string[];
  /** The position the told line starts from, and the plies before it. */
  from: Position;
  ply: number;
}

export interface IdeaLine {
  kind: IdeaKind;
  /** What the line answers: "If they take". */
  lead: string;
  /** The line, numbered: "23...Bxa5 24.b4 Bb6". */
  text: string;
  /** How it comes out: "wins a piece, +3.1". */
  result: string;
  from: Position;
  ply: number;
}

const VALUE = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 100 } as const;
/** A threat worth telling wins material, and this much more win chance than the move alone does. */
const THREAT_GAIN = 10;
/** How far a line is told: the plies until its point, at least `min`, at most `max`. */
const SHOWN: Record<IdeaKind, { min: number; max: number }> = { take: { min: 2, max: 8 }, threat: { min: 1, max: 5 }, best: { min: 3, max: 5 }, yours: { min: 1, max: 5 } };

/** The captures that take what `move` gives up on its square: worth more than what it took and what you take back. */
export function takesOffered(before: Position, move: PlayedMove): string[] {
  const after = move.pos;
  const to = squareOf(move.uci.slice(2, 4));
  const piece = after.board.getRole(to);
  if (!piece) return [];
  const you = before.turn;
  const won = pointsFor(after, you) - pointsFor(before, you);
  return legalMoves(after)
    .filter((r) => {
      if (!r.uci.startsWith(squareName(to), 2)) return false;
      const taker = after.board.getRole(squareOf(r.uci.slice(0, 2)))!;
      const back = legalMoves(r.pos).some((b) => b.uci.startsWith(squareName(to), 2));
      return VALUE[piece] - won - (back ? VALUE[taker] : 0) > 0;
    })
    .map((r) => r.uci);
}

const squareName = (s: Square) => `${'abcdefgh'[s & 7]}${(s >> 3) + 1}`;
const squareOf = (name: string): Square => (name.charCodeAt(0) - 97 + 8 * (Number(name[1]) - 1)) as Square;

/** The position with the move passed to the other side (what the last move threatens); undefined when that side is in check. */
function passed(pos: Position): Position | undefined {
  if (pos.isCheck()) return undefined;
  const [board, turn, castles] = keyOf(pos).split(' ');
  return posFromFen([board, turn === 'w' ? 'b' : 'w', castles, '-'].join(' '));
}

/**
 * What to ask the engine about `best` (UCI), played at `pos` (`ply` plies into the game) instead of `played`. The first
 * is its best play: the others are read against it.
 */
export function ideaAsks(pos: Position, best: string, played: string, ply: number): IdeaAsk[] {
  const b = playUci(pos, best);
  const p = playUci(pos, played);
  if (!b || b.uci === p?.uci) return [];
  const asks: IdeaAsk[] = [{ kind: 'best', key: b.key, from: b.pos, ply: ply + 1 }];
  const takes = takesOffered(pos, b);
  if (takes.length) asks.push({ kind: 'take', key: b.key, searchMoves: takes, from: b.pos, ply: ply + 1 });
  const free = passed(b.pos);
  if (free) asks.push({ kind: 'threat', key: keyOf(free), from: free, ply: ply + 2 });
  if (p) asks.push({ kind: 'yours', move: p.san, key: p.key, from: p.pos, ply: ply + 1 });
  return asks;
}

/** A sacrifice further along best play that they leave alone (`best`'s line): what happens if they do take it. */
export function laterTake(best: IdeaAsk, line: readonly string[]): IdeaAsk | undefined {
  let pos = best.from;
  for (let i = 0; i < Math.min(line.length, SHOWN.best.max); i++) {
    const r = playUci(pos, line[i]);
    if (!r) return undefined;
    if (i % 2 === 1) {
      const takes = takesOffered(pos, r);
      const ply = best.ply + i;
      if (takes.length && line[i + 1] && !takes.includes(line[i + 1])) return { kind: 'take', move: `${moveNumberPrefix(ply, true)}${r.san}`, key: r.key, searchMoves: takes, from: r.pos, ply: ply + 1 };
    }
    pos = r.pos;
  }
  return undefined;
}

/** The lines to show, in order: taking, the threat, best play (unless taking is best play), your move. */
export function ideaLines(start: Position, answers: readonly { ask: IdeaAsk; line?: { eval: Score; moves: readonly string[] } }[]): IdeaLine[] {
  const best = answers.find((a) => a.ask.kind === 'best');
  const taken = answers.some((a) => a.ask.kind === 'take' && !a.ask.move && !!best?.line && a.ask.searchMoves!.includes(best.line.moves[0]));
  const order: IdeaKind[] = ['take', 'threat', 'best', 'yours'];
  return answers
    .filter((a) => !(taken && a.ask.kind === 'best'))
    .sort((a, b) => order.indexOf(a.ask.kind) - order.indexOf(b.ask.kind) || Number(!!a.ask.move) - Number(!!b.ask.move))
    .flatMap((a) => tellIdea(a.ask, a.line, start, best?.line?.eval) ?? []);
}

/**
 * An answer as a line to read, or undefined when it says nothing (a threat that isn't one). `start`: the position the
 * better move was played in; `better`: the evaluation after it.
 */
export function tellIdea(ask: IdeaAsk, line: { eval: Score; moves: readonly string[] } | undefined, start: Position, better?: Score): IdeaLine | undefined {
  if (!line?.moves.length) return undefined;
  const you: Color = start.turn;
  const { min, max } = SHOWN[ask.kind];
  const end = settle(ask.from, line.moves, you);
  const mates = !!line.eval.mate && line.eval.mate > 0 === (you === 'white');
  const mated = !!line.eval.mate && !mates;
  let shown = Math.min(max, Math.max(min, end?.at ?? 0));
  // (Never stopping in the middle of a trade: the taking back is told too.)
  while (line.moves[shown] && line.moves[shown].slice(2, 4) === line.moves[shown - 1].slice(2, 4)) shown++;
  const sans: string[] = [];
  let pos: Position = ask.from;
  for (const uci of line.moves.slice(0, shown)) {
    const r = playUci(pos, uci);
    if (!r) break;
    sans.push(`${moveNumberPrefix(ask.ply + sans.length, !sans.length)}${r.san}`);
    pos = r.pos;
  }
  if (!sans.length) return undefined;
  // Your material where the line settles, against the position you had: what it wins, or what you're still down.
  const gain = end && end.at <= max ? end.material - pointsFor(start, you) : 0;
  const won = materialWords(gain);
  // (A threat wins something; only getting out of trouble with a free move isn't one.)
  if (ask.kind === 'threat' && !mates && !(won && better && winFor(line.eval, you) - winFor(better, you) >= THREAT_GAIN)) return undefined;
  const down = materialWords(-gain);
  const words = mates ? 'mates' : mated ? 'you get mated' : won ? `wins ${won}` : down ? (ask.kind === 'yours' ? `loses ${down}` : `${down} down`) : '';
  const lead = !ask.move ? LEAD[ask.kind] : ask.kind === 'yours' ? `After your ${ask.move}` : `If they take ${ask.move}`;
  return { kind: ask.kind, lead, text: sans.join(' '), result: [words, formatEvalShort(line.eval)].filter(Boolean).join(', '), from: ask.from, ply: ask.ply };
}
const LEAD: Record<IdeaKind, string> = { take: 'If they take', threat: 'It threatens', best: 'Best play', yours: 'After your move' };
