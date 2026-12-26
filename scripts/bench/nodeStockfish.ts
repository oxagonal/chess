/**
 * The app's own Stockfish (node_modules/stockfish, the lite single-threaded build) in Node, asked as services/engine
 * asks it: a fresh start for each new position, `go depth N`, `multiPv` lines, evaluations from White's side. For the
 * bench scripts; every answer can be kept in a file (`cache`), so measuring the rules again costs no search.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { EngineLine } from '../../src/services/engine';

const BIN = fileURLToPath(new URL('../../node_modules/stockfish/bin/stockfish-19-lite-single.js', import.meta.url));

export interface Asked {
  key: string;
  depth: number;
  multiPv: number;
  ms: number;
  cached: boolean;
}

export class NodeStockfish {
  private proc?: ChildProcessWithoutNullStreams;
  private onLine: (l: string) => void = () => {};
  private queue: Promise<unknown> = Promise.resolve();
  private lastKey?: string;
  private readonly kept = new Map<string, { lines: EngineLine[]; ms: number }>();
  /** Every search asked for, with what it took (a kept answer: what it took when it was searched). */
  asked: Asked[] = [];

  constructor(private readonly cache?: string) {
    if (cache && existsSync(cache))
      for (const l of readFileSync(cache, 'utf8').split('\n')) {
        if (!l) continue;
        const [k, lines, ms] = JSON.parse(l) as [string, EngineLine[], number];
        this.kept.set(k, { lines, ms });
      }
  }

  private async start() {
    if (this.proc) return;
    this.proc = spawn(process.execPath, [BIN]);
    createInterface({ input: this.proc.stdout }).on('line', (l) => this.onLine(l));
    await new Promise<void>((resolve) => {
      this.onLine = (l) => {
        if (l.startsWith('uciok')) this.send('isready');
        else if (l.startsWith('readyok')) resolve();
      };
      this.send('uci');
    });
  }

  private send(s: string) {
    this.proc!.stdin.write(`${s}\n`);
  }

  /** As services/engine analyseOnce / analyseInBackground. */
  search = (key: string, depth: number, multiPv: number, searchMoves?: string[]): Promise<EngineLine[]> => {
    const run = this.queue.then(() => this.one(key, depth, multiPv, searchMoves));
    this.queue = run.catch(() => undefined);
    return run;
  };

  private async one(key: string, depth: number, multiPv: number, searchMoves?: string[]): Promise<EngineLine[]> {
    const k = `${key}|${depth}|${multiPv}|${searchMoves?.join(',') ?? ''}`;
    const had = this.kept.get(k);
    if (had) {
      this.asked.push({ key, depth, multiPv, ms: had.ms, cached: true });
      return had.lines;
    }
    await this.start();
    const t = performance.now();
    const white = key.split(' ')[1] !== 'b';
    const slots = new Map<number, EngineLine>();
    await new Promise<void>((resolve) => {
      this.onLine = (l) => {
        if (l.startsWith('bestmove')) return resolve();
        if (!l.startsWith('info ') || !l.includes(' pv ') || / (lower|upper)bound/.test(l)) return;
        const d = Number(/ depth (\d+)/.exec(l)?.[1] ?? 0);
        const s = / score (cp|mate) (-?\d+)/.exec(l);
        const pv = / pv (.+)$/.exec(l)?.[1]?.trim().split(/\s+/);
        if (!s || !pv?.length || d < 1) return;
        const v = Number(s[2]) * (white ? 1 : -1);
        slots.set(Number(/ multipv (\d+)/.exec(l)?.[1] ?? 1), { eval: { ...(s[1] === 'cp' ? { cp: v } : { mate: v }), depth: d, source: 'local' }, moves: pv });
      };
      if (key !== this.lastKey) this.send('ucinewgame');
      this.lastKey = key;
      this.send(`setoption name MultiPV value ${Math.max(1, multiPv)}`);
      this.send(`position fen ${key} 0 1`);
      this.send(`go depth ${depth}${searchMoves?.length ? ` searchmoves ${searchMoves.join(' ')}` : ''}`);
    });
    const lines = [...slots.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => l);
    const ms = Math.round(performance.now() - t);
    this.asked.push({ key, depth, multiPv, ms, cached: false });
    this.kept.set(k, { lines, ms });
    if (this.cache) appendFileSync(this.cache, `${JSON.stringify([k, lines, ms])}\n`);
    return lines;
  }

  stop() {
    this.proc?.kill();
    this.proc = undefined;
  }
}
