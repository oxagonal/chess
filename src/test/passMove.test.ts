import { describe, expect, it } from 'vitest';
import type { Position } from 'chessops/chess';
import { fenOf, PASS, playSan, playTried, posFromFen, startPos, uciSquares } from '../lib/chess';
import { gameNoteLines } from '../lib/gameNoteLines';
import { noteLines, noteSegments, writtenLines, type NoteContext } from '../lib/noteMoves';
import { soundBetween } from '../lib/moveSound';

const run = (sans: string[], from: Position = startPos()) => {
  const out: Position[] = [from];
  for (const s of sans) out.push(playTried(out[out.length - 1], s)!.pos);
  return out;
};

describe('a pass in a line tried', () => {
  it('gives the move to the other side, and nothing else', () => {
    const p = run(['e4', 'e5', 'Qh5'])[3];
    const r = playTried(p, PASS)!;
    expect([r.san, r.uci]).toEqual(['--', '0000']);
    expect(fenOf(r.pos)).toBe('rnbqkbnr/pppp1ppp/8/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 2 3');
    // The threat, on the board: the pawn goes with check.
    expect(playTried(r.pos, 'Qxe5+')?.san).toBe('Qxe5+');
  });

  it('forgets a pawn that could be taken en passant', () => {
    const p = run(['e4', 'a6', 'e5', 'd5'])[4];
    expect(playSan(p, 'exd6')).toBeTruthy();
    const back = run([PASS, PASS], p)[2];
    expect(playSan(back, 'exd6')).toBeUndefined();
  });

  it('isn’t possible in check, or once the game is over', () => {
    expect(playTried(run(['e4', 'e5', 'Qh5', 'Nc6', 'Qxf7'])[5], PASS)).toBeUndefined();
    expect(playTried(run(['f3', 'e5', 'g4', 'Qh4'])[4], PASS)).toBeUndefined();
    expect(playTried(posFromFen('7k/5Q2/6K1/8/8/8/8/8 b - -')!, PASS)).toBeUndefined();
  });

  it('isn’t a move anywhere else', () => {
    expect(playSan(startPos(), PASS)).toBeUndefined();
  });

  it('marks no squares and makes no sound', () => {
    expect(uciSquares('0000')).toBeUndefined();
    const p = startPos();
    expect(soundBetween({ pos: p }, { pos: playTried(p, PASS)!.pos, lastMove: '0000' })).toBeUndefined();
  });
});

// White to move after 1.Rb1 f5, and Black has a rook's check coming on g1.
const start = posFromFen('6k1/8/5p2/8/6r1/r7/5P1P/R6K w - -')!;
const game = ['Rb1', 'f5'];
const positions = run(game, start);
const ctx: NoteContext = { bases: [positions[2], positions[1]], basePlies: [2, 1], game: positions };
let n = 0;
const newId = () => `l${++n}`;
const turn = (text: string) => gameNoteLines({ positions, sans: game, ply: 1, lines: [], newId }, [{ text, ctx, words: true }]);

describe('a pass in a note', () => {
  it('turns a threat into a line with the pass in front', () => {
    const r = turn('The threat is ...Rg1+ Rxg1+ and it goes on.')!;
    expect(r.lines).toEqual([{ id: expect.any(String), from: 2, sans: ['--', 'Rg1+', 'Rxg1+'], notes: { '2': { comment: 'and it goes on.' } } }]);
    expect(r.lead).toBe('The threat is');
  });

  it('keeps one move for later as words', () => {
    expect(turn('The plan is ...Kg7 one day.')).toBeUndefined();
  });

  it('reads -- after a move number, and before the next one', () => {
    const sans = (text: string, c: NoteContext = ctx) => noteSegments(text, c).flatMap((s) => (s.move ? [s.move.san] : []));
    expect(turn('2.-- Rg1+ 3.Rxg1+ is the idea')?.lines[0].sans).toEqual(['--', 'Rg1+', 'Rxg1+']);
    expect(turn('2. -- Rg1+ 3.Rxg1+')?.lines[0].sans).toEqual(['--', 'Rg1+', 'Rxg1+']);
    const open = run(['e4', 'e5', 'Bc4', 'Nc6']);
    const at4: NoteContext = { bases: [open[4], open[3]], basePlies: [4, 3], game: open };
    expect(sans('3.Qh5 -- 4.Qxf7# would be mate', at4)).toEqual(['Qh5', '--', 'Qxf7#']);
  });

  it('leaves two hyphens alone when they’re a dash', () => {
    const open = run(['e4', 'e5', 'Bc4', 'Nc6']);
    const at4: NoteContext = { bases: [open[4], open[3]], basePlies: [4, 3], game: open };
    const segs = noteSegments('3.Qh5 -- too early -- and 3.Nf3 -- better', at4);
    expect(segs.flatMap((s) => (s.move ? [s.move.san] : []))).toEqual(['Qh5', 'Nf3']);
  });

  it('never goes into a chapter’s lines', () => {
    const open = run(['e4', 'e5', 'Bc4', 'Nc6']);
    const at4: NoteContext = { bases: [open[4], open[3]], basePlies: [4, 3], game: open };
    const segs = noteSegments('3.Qh5 -- 4.Qxf7# would be mate', at4);
    expect(noteLines(segs).edges.map((e) => e.san)).toEqual(['Qh5']);
    expect(writtenLines(segs).map((l) => l.sans)).toEqual([['Qh5']]);
  });
});
