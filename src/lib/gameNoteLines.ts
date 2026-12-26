/**
 * Turn into lines, in a game review: the moves written in a note on a move of the game (or of a line you
 * tried) become lines tried in the game, the way the builder's Turn into lines makes them side lines of a
 * chapter (src/db/noteLines.ts). Each move gets the words after it as its comment, the way the note wrote
 * them, and the note keeps the words before its first move. From your answers to a moment's questions the
 * moves come without the words: the answers stay as they are.
 *
 * A threat ("the threat is Rh3+ Kg1 Rg2#", with White to move) becomes a line with a pass in front, "35.-- Rh3+ 36.Kg1
 * Rg2#": two moves or more, or a mate. A single move for later ("an eventual c5") stays words.
 */
import type { Position } from 'chessops/chess';
import { keyOf, PASS, playTried } from './chess';
import { noteLines, noteSegments, type NoteContext, type NoteSegment } from './noteMoves';
import { withSharedLineNote, type SavedLine } from './annotations';

export interface NoteLinesSource {
  /** The note, and where its moves are read from (as the note's links are). */
  text: string;
  ctx: NoteContext;
  /** The words after each move as its comment (and the note keeps only the words before its first move). */
  words: boolean;
}

export interface GameNoteLinesInput {
  /** The game: its positions by ply (positions[p]: before the p-th move) and its moves. */
  positions: readonly Position[];
  sans: readonly string[];
  /** The move the note is on (a line through the position nearest it wins when one comes up twice). */
  ply: number;
  /** For a note on a move of a line you tried: that line (its positions count as places a line can start). */
  line?: SavedLine;
  lines: readonly SavedLine[];
  newId: () => string;
}

/** What Turn into lines would do: the lines with the new ones in, how many are new, and what the note keeps. */
export interface GameNoteLines {
  lines: SavedLine[];
  added: number;
  /**
   * What the note keeps: its words before its first move (and those after a move the game itself played).
   * Undefined when the note stays as it is: nothing came from it, or one of its lines couldn't be placed
   * (so its words aren't lost).
   */
  lead?: string;
}

/** The note's threats as moves to play: from where the side to move passed, the pass written in. */
const withThreats = (segs: readonly NoteSegment[]): NoteSegment[] =>
  segs.map((s): NoteSegment => {
    const m = s.move;
    if (!m?.later || !m.after || (m.full.length < 2 && !m.san.endsWith('#'))) return s;
    const lead = [...m.after.line, PASS];
    const { later: _later, after, ...rest } = m;
    return { text: s.text, move: { ...rest, from: after.from, line: [...lead, ...m.line], full: [...lead, ...m.full] } };
  });

const same = (a: readonly string[], b: readonly string[], n: number) => {
  for (let k = 0; k < n; k++) if (a[k] !== b[k]) return false;
  return true;
};

export function gameNoteLines(input: GameNoteLinesInput, sources: readonly NoteLinesSource[]): GameNoteLines | undefined {
  const { positions, sans: gameSans, ply, line } = input;
  const gameKeys = positions.map(keyOf);
  // Where a line in the note can start: a position of the game (nearest the note's move), or of the line it's on.
  const lineStart = line ? positions[line.from] : undefined;
  const lineKeys: string[] = [];
  if (line && lineStart) {
    let p: Position = lineStart;
    lineKeys.push(keyOf(p));
    for (const san of line.sans) {
      const r = playTried(p, san);
      if (!r) break;
      p = r.pos;
      lineKeys.push(keyOf(p));
    }
  }
  const anchor = (key: string): { from: number; prefix: string[] } | undefined => {
    const k = lineKeys.indexOf(key);
    if (line && k >= 0) return { from: line.from, prefix: line.sans.slice(0, k) };
    let best: number | undefined;
    gameKeys.forEach((g, p) => {
      if (g === key && (best === undefined || Math.abs(p - ply) < Math.abs(best - ply))) best = p;
    });
    return best === undefined ? undefined : { from: best, prefix: [] };
  };

  let lines = [...input.lines];
  let added = 0;
  let lead: string | undefined;
  let fromNote = 0;
  let unplaced = false;
  const extraLead: string[] = [];
  for (const src of sources) {
    if (!src.text.trim()) continue;
    const segs = withThreats(noteSegments(src.text, src.ctx));
    const found = noteLines(segs, true);
    if (src.words) lead = found.lead;
    const commentOf = new Map(found.edges.map((e) => [`${e.fromKey}|${e.san}`, e.comment]));
    // (A move as the note wrote it, "4...Nf6", for one the game itself played: it stays in the note's words.)
    const textOf = new Map(segs.flatMap((s) => (s.move ? [[`${keyOf(s.move.before)}|${s.move.san}`, s.move.text] as const] : [])));
    // Each line in the note once, as long as the note takes it; the note's own line before the variations in
    // brackets, so it's the main one where they share moves.
    const paths = segs.flatMap((s) => (s.move && !s.move.later ? [{ fromKey: keyOf(s.move.from), line: s.move.line, depth: s.move.depth }] : []));
    const longest = paths
      .filter(
        (p, i) =>
          !paths.some((q, j) => q.fromKey === p.fromKey && (q.line.length > p.line.length || (q.line.length === p.line.length && j < i)) && same(q.line, p.line, p.line.length)),
      )
      .sort((a, b) => a.depth - b.depth);
    for (const p of longest) {
      const at = anchor(p.fromKey);
      let from = at?.from ?? 0;
      let sans = at ? [...at.prefix, ...p.line] : [];
      // The moves of the line, each from where it's played (for its words in the note).
      const keys: string[] = [];
      let pos: Position | undefined = positions[from];
      for (const san of sans) {
        if (!pos) break;
        keys.push(keyOf(pos));
        pos = playTried(pos, san)?.pos;
      }
      if (!at || keys.length < sans.length) {
        unplaced ||= src.words;
        continue;
      }
      // Moves the game itself played aren't a line tried: the line starts where it leaves the game.
      let skip = 0;
      if (!at.prefix.length) while (skip < sans.length && gameSans[from + skip] === sans[skip]) skip++;
      for (let k = 0; k < skip; k++) {
        const words = src.words && commentOf.get(`${keys[k]}|${sans[k]}`);
        if (words) extraLead.push(`${textOf.get(`${keys[k]}|${sans[k]}`) ?? sans[k]} ${words}`);
      }
      from += skip;
      sans = sans.slice(skip);
      const keysLeft = keys.slice(skip);
      if (!sans.length) continue;
      // Already tried (or part of a line tried): no new line, but the note's words still go on its moves.
      if (!lines.some((l) => l.from === from && l.sans.length >= sans.length && same(l.sans, sans, sans.length))) {
        lines.push({ id: input.newId(), from, sans });
        added++;
      }
      if (!src.words) continue;
      fromNote++;
      sans.forEach((san, i) => {
        const words = commentOf.get(`${keysLeft[i]}|${san}`);
        if (!words) return;
        // A move several lines share reads the first one's note: the words go there, after any already.
        const first = lines.find((l) => l.from === from && l.sans.length > i && same(l.sans, sans, i + 1))!;
        const had = first.notes?.[String(i)];
        if (had?.comment?.includes(words)) return;
        lines = withSharedLineNote(lines, first, i, { ...had, comment: had?.comment ? `${had.comment} ${words}` : words });
      });
    }
  }
  if (!added && !fromNote) return undefined;
  const keeps = fromNote && !unplaced ? [lead ?? '', ...extraLead].filter(Boolean).join(' ') : undefined;
  return { lines, added, ...(keeps !== undefined ? { lead: keeps } : {}) };
}
