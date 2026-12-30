/**
 * What kind of endgame a position is, by its pieces: "a knight against pawns", "rook endings". Whose they are doesn't matter
 * (a knight against pawns is the same subject from both sides). Up to two pieces beside the kings and pawns. Pure.
 */
import type { Position } from 'chessops/chess';
import { parseFen } from 'chessops/fen';

const MARK = 'E ';
const LETTER = { queen: 'Q', rook: 'R', bishop: 'B', knight: 'N' } as const;
const ORDER = 'QRBN';
const NAME: Record<string, string> = { Q: 'queen', R: 'rook', B: 'bishop', N: 'knight' };

/** "E N-" (a knight against pawns), "E R-R", "E -" (pawns only); undefined with more pieces, or with bare kings. */
export function endgameKind(pos: Pick<Position, 'board'>): string | undefined {
  const { board } = pos;
  if (board.occupied.size() - board.pawn.size() > 4 || board.occupied.size() <= 2) return undefined;
  const sides = (['white', 'black'] as const).map((color) => {
    let s = '';
    for (const [role, letter] of Object.entries(LETTER)) s += letter.repeat(board[role as keyof typeof LETTER].intersect(board[color]).size());
    return s;
  });
  const rank = (s: string) => [...s].reduce((n, c) => n * 5 + 5 - ORDER.indexOf(c), 0);
  sides.sort((a, b) => rank(b) - rank(a));
  return `${MARK}${sides[0]}-${sides[1]}`;
}

export const isEndgameKind = (kind: string) => kind.startsWith(MARK);

/** In words: "Pawn endings", "Rook endings", "A knight against pawns", "A bishop against a knight". */
export function endgameKindName(kind: string): string {
  const [a, b] = kind.slice(MARK.length).split('-');
  if (!a) return 'Pawn endings';
  if (a === b) return `${NAME[a][0].toUpperCase()}${NAME[a].slice(1)} endings`;
  const side = (s: string) => (s ? (s.length === 2 && s[0] === s[1] ? `two ${NAME[s[0]]}s` : [...s].map((c) => `a ${NAME[c]}`).join(' and ')) : 'pawns');
  const text = `${side(a)} against ${!b && a.length > 1 ? 'a king' : side(b)}`;
  return `${text[0].toUpperCase()}${text.slice(1)}`;
}

/** The parts the Endgames page is in: by what's on the board, wherever the position is from. */
export const ENDGAME_FAMILIES = ['Pawn endings', 'Rook endings', 'Bishops and knights', 'Queen endings', 'Mixed pieces', 'Basic mates'] as const;
export type EndgameFamily = (typeof ENDGAME_FAMILIES)[number];

export function endgameFamily(pos: Pick<Position, 'board'>): EndgameFamily {
  const { board } = pos;
  const has = (role: 'queen' | 'rook' | 'bishop' | 'knight') => board[role].size() > 0;
  const kinds = [has('queen'), has('rook'), has('bishop') || has('knight')].filter(Boolean).length;
  if (!kinds) return 'Pawn endings';
  if (!board.pawn.size() && (['white', 'black'] as const).some((c) => board[c].size() === 1)) return 'Basic mates';
  if (kinds > 1) return 'Mixed pieces';
  return has('queen') ? 'Queen endings' : has('rook') ? 'Rook endings' : 'Bishops and knights';
}

const families = new Map<string, EndgameFamily>();
/** The same from a FEN, worked out once for each. */
export function familyOf(fen: string): EndgameFamily {
  let f = families.get(fen);
  if (!f) {
    const setup = parseFen(fen);
    families.set(fen, (f = setup.isOk ? endgameFamily(setup.value) : 'Mixed pieces'));
  }
  return f;
}
