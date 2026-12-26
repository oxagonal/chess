/**
 * Learns which piece a move written without its letter was (src/lib/bareMoves.ts), from games: PGN on standard input
 * (Lichess's public games, https://database.lichess.org, any month), weights out to src/lib/bareMoveWeights.json.
 *   zstdcat lichess_db_standard_rated_2013-01.pgn.zst | node_modules/.bin/tsx scripts/notation/letters.ts
 * Each time a move without its letter could be more than one piece's, the weights of the one that was played go up
 * against the others'. The last games are kept back to count how often it's right.
 */
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { makeSan, parseSan } from 'chessops/san';
import type { NormalMove, Role, Square } from 'chessops/types';
import { parseSquare } from 'chessops/util';
import { moveClues, readings, type Written } from '../../src/lib/bareMoves';
import { startPos } from '../../src/lib/chess';

const ROLES: Record<string, Role> = { N: 'knight', B: 'bishop', R: 'rook', Q: 'queen' };
const GAMES = Number(process.env.GAMES ?? 24000);
const TEST = 1500;
const PLIES = 50;
const RATED = 1500;

/** A SAN as a copy without letters has it. */
function written(san: string): Written | undefined {
  const m = /^([KQRBN])?([a-h])?([1-8])?(x)?([a-h][1-8])(?:=([QRBN]))?([+#])?$/.exec(san);
  if (!m) return undefined;
  return { file: m[2] ? m[2].charCodeAt(0) - 97 : undefined, rank: m[3] ? Number(m[3]) - 1 : undefined, takes: !!m[4], to: parseSquare(m[5])!, promotion: m[6] ? ROLES[m[6]] : undefined, check: !!m[7] };
}

interface Choice {
  clues: string[][];
  right: number;
}

const games: Choice[][] = [];
let white = 0;
let black = 0;
let skip = false;
for await (const row of createInterface({ input: process.stdin })) {
  if (row.startsWith('[WhiteElo')) white = Number(/\d+/.exec(row)?.[0] ?? 0);
  else if (row.startsWith('[BlackElo')) black = Number(/\d+/.exec(row)?.[0] ?? 0);
  else if (row.startsWith('[Event ')) skip = /Bullet/i.test(row);
  if (!row.startsWith('1.') || skip || Math.min(white, black) < RATED) continue;
  const sans = row.replace(/\{[^}]*\}/g, '').split(/\s+/).filter((w) => /^[KQRBNa-hO]/.test(w)).slice(0, PLIES);
  const pos = startPos();
  const choices: Choice[] = [];
  let to: Square | undefined;
  let mine: Square | undefined;
  for (const s of sans) {
    const san = s.replace(/[!?]+$/, '');
    const move = parseSan(pos, san) as NormalMove | undefined;
    if (!move) break;
    const w = written(makeSan(pos, move));
    if (w) {
      const all = readings(pos, w);
      if (all.length > 1) {
        const right = all.findIndex((r) => r.move.from === move.from);
        if (right < 0) throw new Error(`${san} isn't among its own readings`);
        choices.push({ right, clues: all.map((r) => moveClues(pos, r.move, r.role, { to, mine })) });
      }
    }
    pos.play(move);
    mine = to;
    to = move.to;
  }
  games.push(choices);
  if (games.length >= GAMES) break;
}

const w = new Map<string, number>();
const seen = new Map<string, number>();
const sum = (clues: string[]) => clues.reduce((s, c) => s + (w.get(c) ?? 0), 0);
function odds(c: Choice): number[] {
  const s = c.clues.map(sum);
  const top = Math.max(...s);
  const e = s.map((x) => Math.exp(x - top));
  const all = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / all);
}
const train = games.slice(0, -TEST).flat();
const test = games.slice(-TEST).flat();
const check = (set: Choice[]) => {
  let right = 0;
  let loss = 0;
  for (const c of set) {
    const p = odds(c);
    right += Number(p[c.right] === Math.max(...p));
    loss -= Math.log(p[c.right]);
  }
  return `${((100 * right) / set.length).toFixed(2)}% right, loss ${(loss / set.length).toFixed(4)}`;
};
// (What's usual in one position: only where enough games had it.)
const often = new Map<string, number>();
for (const c of train) for (const k of c.clues.flat()) if (k[0] === '#') often.set(k, (often.get(k) ?? 0) + 1);
for (const c of [...train, ...test]) c.clues = c.clues.map((x) => x.filter((k) => k[0] !== '#' || (often.get(k) ?? 0) >= 40));
console.log(`${games.length} games, ${train.length + test.length} moves that could be more than one piece's`);
for (let pass = 0; pass < 4; pass++) {
  const rate = 0.25 / (1 + pass);
  for (const c of train) {
    const p = odds(c);
    c.clues.forEach((clues, i) => {
      const g = Number(i === c.right) - p[i];
      for (const k of clues) {
        const n = (seen.get(k) ?? 1) + g * g;
        seen.set(k, n);
        w.set(k, (w.get(k) ?? 0) * (1 - 1e-6) + (rate * g) / Math.sqrt(n));
      }
    });
  }
  console.log(`pass ${pass + 1}: ${check(train.slice(0, test.length))} on the games it learned from, ${check(test)} on the ${TEST} it didn't see`);
}
const out: Record<string, number> = {};
for (const [k, v] of [...w].sort(([a], [b]) => (a < b ? -1 : 1))) if (Math.abs(v) >= 0.1) out[k] = Math.round(v * 10) / 10;
w.clear();
for (const [k, v] of Object.entries(out)) w.set(k, v);
console.log(`${Object.keys(out).length} weights, rounded: ${check(test)}`);
writeFileSync(new URL('../../src/lib/bareMoveWeights.json', import.meta.url), `${JSON.stringify(out)}\n`);
