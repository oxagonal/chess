/**
 * What Lichess leaves out of a puzzle (lib/puzzleExtend), worked out while you solve it: on the review's own Stockfish,
 * with Maia for what players at your level miss. The puzzle on the board first, then the one after it.
 */
import { useEffect, useState } from 'react';
import { keyOf } from '../lib/chess';
import { yourMaiaRating } from '../lib/maia';
import { puzzleStart, type LichessPuzzle } from '../lib/puzzle';
import { addedLines } from '../lib/puzzleExtend';
import { getSettings } from '../db/settings';
import { analyseInBackground } from './engine';
import { humanMoves } from './maia';
import { askWith } from './tactics';

const known = new Map<string, string[][]>();
/** The puzzles still wanted, the one on the board first: another one's search stops at its next question. */
let wanted: LichessPuzzle[] = [];
let running = false;
const heard = new Set<() => void>();

async function linesFor(p: LichessPuzzle): Promise<string[][]> {
  const start = puzzleStart(p);
  if (!start) return [];
  const settings = await getSettings();
  const rating = settings.maiaRating || yourMaiaRating(settings);
  const ask = askWith(analyseInBackground);
  return addedLines(
    start.pos,
    p.puzzle.solution,
    (...asked) => {
      if (!wanted.includes(p)) throw new Error('not wanted any more');
      return ask(...asked);
    },
    // (No Maia, offline before its first use: the plain rule instead.)
    async (pos, uci) => (await humanMoves(keyOf(pos), rating).catch(() => [])).find((m) => m.uci === uci)?.share,
  );
}

async function run() {
  if (running) return;
  running = true;
  for (let p; (p = wanted.find((w) => !known.has(w.puzzle.id))); ) {
    const lines = await linesFor(p).catch(() => undefined);
    // (Stockfish couldn't say: nothing is added, this time.)
    if (lines) known.set(p.puzzle.id, lines);
    else wanted = wanted.filter((w) => w !== p);
    heard.forEach((f) => f());
  }
  running = false;
}

/** The lines to ask on top of this puzzle's own, once they're known (null until then). `next`: the puzzle after it, made ready too. */
export function usePuzzleExtra(puzzle: LichessPuzzle | undefined, next: LichessPuzzle | undefined): string[][] | null | undefined {
  const [, again] = useState(0);
  useEffect(() => {
    const f = () => again((n) => n + 1);
    heard.add(f);
    return () => void heard.delete(f);
  }, []);
  useEffect(() => {
    wanted = [puzzle, next].filter((p) => p !== undefined);
    void run();
    return () => {
      wanted = [];
    };
  }, [puzzle, next]);
  return puzzle && (known.get(puzzle.puzzle.id) ?? null);
}
