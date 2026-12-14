/**
 * Reading a position you add yourself (Endgames → Add a position): a FEN, a Lichess or Chess.com link
 * with one in it, or a PGN that starts from one ([FEN "…"]); and the moves shown with it (a video's
 * line), checked move by move from the position. Pure.
 */
import { Chess } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { makeSan, parseSan } from 'chessops/san';

/** A FEN with whatever it left out filled in (side to move White, no castling, no en passant, move 1). */
export function normalizeFen(text: string): string {
  const parts = text.trim().replace(/_/g, ' ').split(/\s+/);
  const [board, turn = 'w', castling = '-', ep = '-', half = '0', full = '1'] = parts;
  return [board, turn === 'b' ? 'b' : 'w', castling || '-', ep || '-', /^\d+$/.test(half) ? half : '0', /^\d+$/.test(full) ? full : '1'].join(' ');
}

/** The position, if the FEN is a legal one that isn't over (mate or stalemate). */
export function positionOf(fen: string): { pos?: Chess; error?: string } {
  const setup = parseFen(fen);
  if (!setup.isOk) return { error: 'That isn’t a position (FEN) I can read.' };
  const pos = Chess.fromSetup(setup.value);
  if (!pos.isOk) {
    const why = String(pos.error.message ?? '');
    return {
      error: /KINGS/i.test(why)
        ? 'Each side needs exactly one king.'
        : /PAWNS_ON_BACKRANK/i.test(why)
          ? 'A pawn can’t stand on the first or last rank.'
          : /OPPOSITE_CHECK/i.test(why)
            ? 'The side not to move is in check: change the side to move.'
            : 'That position isn’t legal.',
    };
  }
  if (pos.value.isCheckmate()) return { error: 'That position is already checkmate.' };
  if (pos.value.isStalemate()) return { error: 'That position is already stalemate.' };
  return { pos: pos.value };
}

/** A FEN inside a link: Lichess's analysis board or editor (lichess.org/analysis/<fen>), or `?fen=` (Chess.com and others). */
function fenFromUrl(text: string): string | undefined {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return undefined;
  }
  const q = url.searchParams.get('fen');
  if (q) return normalizeFen(q);
  const m = /\/(?:analysis|editor)\/(?:standard\/|fromPosition\/)?(.+)$/.exec(decodeURIComponent(url.pathname));
  if (m && m[1].includes('/')) return normalizeFen(m[1]);
  return undefined;
}

/** The moves written after a position (numbers, results, comments, variations and !? left out), as SAN checked from `fen`. */
export function parseLine(fen: string, text: string): { sans: string[]; error?: string } {
  const start = positionOf(fen).pos;
  if (!start) return { sans: [] };
  const cleaned = text
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/;[^\n]*/g, ' ')
    .replace(/\$\d+/g, ' ');
  // Variations (nested parentheses) left out.
  let flat = '';
  let depth = 0;
  for (const ch of cleaned) {
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (!depth) flat += ch;
  }
  const tokens = flat
    .split(/\s+/)
    .map((t) => t.replace(/^\d+\.(\.\.)?/, '').replace(/^\d+…/, '').replace(/[!?]+$/, ''))
    .filter((t) => t && !/^(1-0|0-1|1\/2-1\/2|\*|\.+|…)$/.test(t));
  const pos = start.clone();
  const sans: string[] = [];
  for (const t of tokens) {
    const move = parseSan(pos, t);
    if (!move) return { sans, error: `“${t}” isn’t a legal move there (after ${sans.length ? sans.join(' ') : 'the start'}).` };
    sans.push(makeSan(pos, move));
    pos.play(move);
  }
  return { sans };
}

/**
 * What you pasted: a FEN, a link with one, or a PGN from a position ([FEN "…"] and its moves). The
 * position (normalized FEN) and the moves that came with it, or why it can't be read.
 */
export function parsePositionInput(text: string): { fen?: string; line?: string[]; error?: string } {
  const t = text.trim();
  if (!t) return {};
  const header = /\[FEN\s+"([^"]+)"\]/i.exec(t);
  if (header) {
    const fen = normalizeFen(header[1]);
    const p = positionOf(fen);
    if (p.error) return { error: p.error };
    const moves = t.replace(/\[[^\]]*\]/g, ' ');
    const line = parseLine(fen, moves);
    return { fen: makeFen(p.pos!.toSetup()), line: line.sans.length ? line.sans : undefined, error: line.error };
  }
  const fromUrl = /^https?:\/\//i.test(t) ? fenFromUrl(t) : undefined;
  if (/^https?:\/\//i.test(t) && !fromUrl) return { error: 'That link has no position in it. Copy the FEN instead (on Lichess: the analysis board’s FEN box).' };
  const raw = fromUrl ?? t;
  if (raw.split('/').length !== 8) return { error: 'Paste a FEN (eight ranks split by /), a Lichess analysis link, or a PGN with a [FEN] tag.' };
  const fen = normalizeFen(raw);
  const p = positionOf(fen);
  if (p.error) return { error: p.error };
  return { fen: makeFen(p.pos!.toSetup()) };
}

/** A video link's time, read for the card ("12:34"), when it has one (?t=754, &t=12m34s, #t=754). */
export function videoTime(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const m = /[?&#]t=(?:(\d+)h)?(?:(\d+)m)?(\d+)s?\b/.exec(url);
  if (!m) return undefined;
  const secs = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  if (!secs) return undefined;
  const h = Math.floor(secs / 3600);
  const mm = Math.floor((secs % 3600) / 60);
  const ss = secs % 60;
  return h ? `${h}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${mm}:${String(ss).padStart(2, '0')}`;
}
