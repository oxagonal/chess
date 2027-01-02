/**
 * Position analysis for the builder's Engine box (and game review).
 *
 *  1. Lichess cloud eval — instant, deep analysis of common positions (several best lines).
 *  2. Stockfish 19 (lite NNUE, single-threaded WASM) running in a Web Worker — offline too, deepening
 *     until the depth set in Settings. On a computer with the helper connected (services/engineHere), full
 *     Stockfish there does the searching instead, and this one takes over whenever the helper isn't there.
 *
 * Scores are reported from White's point of view, like every chess site.
 */
import { BEST_DEFENSE, materialRisk, materialTaken, pickOpponentMove } from '../lib/endgame';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { legalMoves, playUci, posFromFen } from '../lib/chess';
import { LineSet } from '../lib/engineLines';
import { depthOf, fromKept, KEEP_FROM_DEPTH, meetsDepth, pickKept, toKept, type KeptSet } from '../lib/keptLines';
import { askHelper, helperKnown, helperReady } from './engineHere';
import { keepLines, keptFor, keptNow, whileSearching } from './keptLines';

export interface MoveEval {
  /** Centipawns, White's point of view. */
  cp?: number;
  /** Mate in N (positive = White mates). */
  mate?: number;
  depth: number;
  source: 'cloud' | 'local';
}

/** One of the engine's best lines: its evaluation and the moves (standard UCI) from the position. */
export interface EngineLine {
  eval: MoveEval;
  moves: string[];
}

/** "+0.35", "−1.20", "#4", "#-2" */
export function formatEval(e: MoveEval): string {
  if (e.mate !== undefined) return `#${e.mate}`;
  const v = (e.cp ?? 0) / 100;
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}`;
}

/** Better for White = higher (mates beyond any centipawn score). */
export function evalScore(e: Pick<MoveEval, 'cp' | 'mate'>): number {
  if (e.mate !== undefined) return e.mate > 0 ? 100000 - e.mate : -100000 - e.mate;
  return e.cp ?? 0;
}

/* ------------------------------------------------------------- cloud eval */

const cloudCache = new Map<string, EngineLine[] | null>();
/** After Lichess says "too many requests", ask again only after a minute. */
let cloudPausedUntil = 0;

/** Lichess's cloud analysis of a position (its best lines), if it has one. */
/** Lichess's cloud said it doesn't have this position (asked this session). */
export function cloudHasNot(key: string): boolean {
  return cloudCache.has(key) && cloudCache.get(key) === null;
}

/** Asked and not answered yet (without a way to cancel): a second ask waits for the same answer. */
const cloudAsking = new Map<string, Promise<EngineLine[] | undefined>>();

export async function cloudLines(key: string, signal?: AbortSignal): Promise<EngineLine[] | undefined> {
  if (cloudCache.has(key)) return cloudCache.get(key) ?? undefined;
  if (Date.now() < cloudPausedUntil) return undefined;
  if (!signal) {
    let p = cloudAsking.get(key);
    if (!p) {
      p = askCloud(key).finally(() => cloudAsking.delete(key));
      cloudAsking.set(key, p);
    }
    return p;
  }
  return askCloud(key, signal);
}

/** Lichess's cloud gets this long to answer; slower (a busy moment, a bad connection), Stockfish here does without it. */
const CLOUD_TIMEOUT_MS = 2500;

async function askCloud(key: string, signal?: AbortSignal): Promise<EngineLine[] | undefined> {
  const fen = `${key} 0 1`;
  // (Its own signal, for the time limit; the caller's cancel still cancels it.)
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), CLOUD_TIMEOUT_MS);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    const res = await fetch(`https://lichess.org/api/cloud-eval?${new URLSearchParams({ fen, multiPv: '5' })}`, { signal: ctrl.signal });
    if (res.status === 404) {
      cloudCache.set(key, null);
      return undefined;
    }
    if (res.status === 429) cloudPausedUntil = Date.now() + 60_000;
    if (!res.ok) return undefined; // rate limited etc. — the local engine covers it
    const data = (await res.json()) as { depth: number; pvs: { moves: string; cp?: number; mate?: number }[] };
    const lines = data.pvs.map((pv) => ({ eval: { cp: pv.cp, mate: pv.mate, depth: data.depth, source: 'cloud' as const }, moves: normalise(key, pv.moves.split(' ')) }));
    cloudCache.set(key, lines);
    return lines;
  } catch (e) {
    // Canceled by the caller: as before. Out of time: no answer this time (not remembered as "not there").
    if ((e as Error).name === 'AbortError' && signal?.aborted) throw e;
    return undefined;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** Standard UCI for each move of a line (e.g. e1h1-style castling → e1g1); stops at an illegal move. */
function normalise(key: string, ucis: string[]): string[] {
  let pos = posFromFen(key);
  const out: string[] = [];
  for (const u of ucis) {
    const r = pos && playUci(pos, u);
    if (!r) break;
    out.push(r.uci);
    pos = r.pos;
  }
  return out;
}

/* ------------------------------------------------------------ local engine */

interface Job {
  fen: string;
  multiPv: number;
  depth: number;
  /** Each time every line has been said again (lib/engineLines). `whole`: and the search wasn't told to stop. */
  onUpdate: (lines: EngineLine[], depth: number, whole: boolean) => void;
  /** With the move it chose (`bestmove`: with a strength limit, not always its best line's first). */
  resolve: (lines: EngineLine[], bestmove?: string) => void;
  /** Search this long (ms) instead of to a depth; with a depth too, whichever comes first. */
  movetime?: number;
  /**
   * A one-off search whose answer something waits on (is this move good?): it runs to its depth —
   * the Stockfish box asking about a position doesn't cut it short; the box's search waits instead.
   */
  keep?: boolean;
  /** Only these root moves (standard UCI), each with its own line: to compare moves in one search. */
  searchMoves?: string[];
}

class Stockfish {
  private worker?: Worker;
  private ready?: Promise<void>;
  /** It has loaded. */
  private running = false;
  private current?: Job & {
    said: LineSet<EngineLine>;
    whiteToMove: boolean;
    stopped?: boolean;
    /** Searching with the helper on this computer: this stops it there. */
    there?: AbortController;
    /** What the helper had found when it was lost: it stands until the browser's search is past it. */
    had?: { lines: EngineLine[]; depth: number };
  };
  /** Waiting to run: one-off searches (kept, in order), then at most one of the box's. */
  private waiting: Job[] = [];
  private idleTimer?: ReturnType<typeof setTimeout>;
  /** The position of the last search (see run). */
  private lastFen?: string;

  private start(): Promise<void> {
    clearTimeout(this.idleTimer);
    if (this.ready) return this.ready;
    this.worker = new Worker(`${import.meta.env.BASE_URL}engine/stockfish-19-lite-single.js`);
    this.ready = new Promise((resolve, reject) => {
      const w = this.worker!;
      w.onerror = (e) => {
        reject(new Error(`Stockfish failed to load: ${e.message}`));
        this.gone(w);
      };
      w.onmessage = (ev: MessageEvent<string>) => {
        const line = String(ev.data);
        if (line === 'uciok') w.postMessage('isready');
        else if (line === 'readyok') {
          w.onmessage = (m: MessageEvent<string>) => this.onLine(String(m.data));
          this.running = true;
          resolve();
        }
      };
      w.postMessage('uci');
    });
    return this.ready;
  }

  /** It didn't load, or stopped working: let go, so the next question starts a new one (it stayed dead until a reload). */
  private gone(w: Worker) {
    if (this.worker !== w) return;
    w.terminate();
    // (What the helper is searching goes on.)
    const mine = this.current?.there ? undefined : this.current;
    const unanswered = [...(mine ? [mine] : []), ...this.waiting];
    this.worker = undefined;
    this.ready = undefined;
    this.running = false;
    this.lastFen = undefined;
    if (mine) this.current = undefined;
    this.waiting = [];
    for (const job of unanswered) job.resolve(job === mine ? (mine.had?.lines ?? []) : []);
  }

  private onLine(line: string) {
    const job = this.current;
    if (!job || job.there) return;
    if (line.startsWith('info ') && line.includes(' pv ')) {
      const depth = Number(/ depth (\d+)/.exec(line)?.[1] ?? 0);
      const score = / score (cp|mate) (-?\d+)/.exec(line);
      const slot = Number(/ multipv (\d+)/.exec(line)?.[1] ?? 1);
      const pv = / pv (.+)$/.exec(line)?.[1]?.trim().split(/\s+/);
      if (!score || !pv?.length || depth < 1) return;
      this.hear(job, slot, depth, score[1] as 'cp' | 'mate', Number(score[2]), pv, / (lower|upper)bound/.test(line));
    } else if (line.startsWith('bestmove')) {
      const best = /^bestmove (\S+)/.exec(line)?.[1];
      this.finish(best && best !== '(none)' ? best : undefined);
    }
  }

  private hear(job: NonNullable<typeof this.current>, slot: number, depth: number, kind: 'cp' | 'mate', score: number, moves: string[], bound: boolean) {
    const v = score * (job.whiteToMove ? 1 : -1); // engine reports side-to-move POV
    const ev: MoveEval = kind === 'cp' ? { cp: v, depth, source: 'local' } : { mate: v, depth, source: 'local' };
    // (Told to stop, Stockfish says its lines once more, a depth further than it got.)
    if (!job.said.hear(slot, bound ? undefined : { eval: ev, moves })) return;
    if (job.had && (depth <= job.had.depth || job.said.lines.length < job.had.lines.length)) return;
    job.had = undefined;
    job.onUpdate(job.said.lines, depth, !job.stopped);
  }

  /** The search is over: its answer, and on to the next. */
  private finish(best?: string) {
    const job = this.current!;
    this.current = undefined;
    job.resolve(job.had?.lines ?? job.said.lines, best);
    const next = this.waiting.shift();
    if (next) this.run(next);
  }

  /** The next search: with the helper on this computer when it's there, else with the browser's Stockfish. Never both. */
  private run(job: Job, had?: { lines: EngineLine[]; depth: number }) {
    this.current = { ...job, said: new LineSet(), whiteToMove: job.fen.split(' ')[1] !== 'b', there: undefined, had };
    const mine = this.current;
    if (!had && helperReady()) return void this.runThere(mine);
    if (this.running) return this.runHere(job);
    // (Not loaded yet: until now the helper did the searching.)
    this.start().then(
      () => {
        if (this.current !== mine) return;
        if (mine.stopped) this.finish();
        else this.runHere(job);
      },
      () => {
        if (this.current === mine) this.finish();
      },
    );
  }

  /** A search by the helper. Lost before it's done, the browser's Stockfish does it over. */
  private async runThere(job: NonNullable<typeof this.current>) {
    const ctrl = (job.there = new AbortController());
    const { fen, depth, multiPv, movetime, searchMoves, keep } = job;
    let deepest = 0;
    let best: string | null;
    try {
      const ask = { fen, depth: Math.min(depth, 99), lines: Math.max(1, multiPv), ...(movetime ? { ms: movetime } : {}), ...(searchMoves?.length ? { moves: searchMoves } : {}), ...(keep ? { first: true } : {}) };
      best = await askHelper(ask, (l) => {
        if (this.current !== job || job.stopped) return;
        this.hear(job, l.line, l.depth, l.mate === undefined ? 'cp' : 'mate', l.mate ?? l.cp ?? 0, l.moves, !!l.bound);
        deepest = job.said.lines[0]?.eval.depth ?? 0;
      }, ctrl.signal);
    } catch {
      if (this.current !== job) return; // (stopped: answered already)
      const lines = job.said.lines;
      return this.run(job, lines.length ? { lines, depth: deepest } : { lines: [], depth: 0 });
    }
    if (this.current === job) this.finish(best ?? undefined);
  }

  private runHere(job: Job) {
    const w = this.worker!;
    // A new position starts Stockfish afresh; the same one again (a search ahead, then the question about your
    // move there) keeps what it found, so the second search starts most of the way there.
    if (job.fen !== this.lastFen) w.postMessage('ucinewgame');
    this.lastFen = job.fen;
    w.postMessage(`setoption name MultiPV value ${Math.max(1, job.multiPv)}`);
    w.postMessage(`position fen ${job.fen}`);
    // depth 0 = unlimited: search until stopped (the position changes or the box closes).
    // (searchmoves takes every word after it, so it goes last.)
    const only = job.searchMoves?.length ? ` searchmoves ${job.searchMoves.join(' ')}` : '';
    const limits = [job.depth > 0 ? `depth ${job.depth}` : '', job.movetime ? `movetime ${job.movetime}` : ''].filter(Boolean).join(' ');
    w.postMessage(`go ${limits || 'infinite'}${only}`);
  }

  async analyse(job: Job) {
    await helperKnown();
    if (!helperReady()) await this.start();
    if (!this.current) return this.run(job);
    // The box's search: replaces the box's search that was waiting (a newer position wins).
    if (!job.keep) {
      for (const w of this.waiting.filter((x) => !x.keep)) w.resolve([]);
      this.waiting = this.waiting.filter((x) => x.keep);
    }
    // One-off searches go before the box's.
    if (job.keep) this.waiting.splice(this.waiting.filter((x) => x.keep).length, 0, job);
    else this.waiting.push(job);
    // Stop the running search unless it's a one-off something waits on; its bestmove starts the next.
    if (!this.current.keep) this.stopCurrent();
  }

  private stopCurrent() {
    const job = this.current;
    if (!job) return;
    job.stopped = true;
    if (job.there) {
      // (Closing the connection stops it there. What it had found is its answer, at once.)
      job.there.abort();
      this.finish();
    } else if (this.running) this.worker?.postMessage('stop');
  }

  /** Let the worker go (and its memory) once it has had nothing to do for `ms`; it starts again when asked. */
  releaseWhenIdle(ms: number) {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.current || this.waiting.length || !this.worker) return;
      this.worker.terminate();
      this.worker = undefined;
      this.ready = undefined;
      this.running = false;
      this.lastFen = undefined;
    }, ms);
  }

  /** Stop the box's search (one-off searches finish). */
  stop() {
    for (const w of this.waiting.filter((x) => !x.keep)) w.resolve([]);
    this.waiting = this.waiting.filter((x) => x.keep);
    if (this.current && !this.current.keep) this.stopCurrent();
  }
}

const engine = new Stockfish();
/**
 * The computer review's own Stockfish, so it can go through a game while the Stockfish box keeps
 * thinking about the position on the board (each takes the other's searches otherwise).
 */
const reviewEngine = new Stockfish();
const localCache = new Map<string, EngineLine[]>();

export interface AnalysisStatus {
  depth: number;
  done: boolean;
  source: 'cloud' | 'local';
  /** Kept from before, shown while Stockfish searches again (it's at depth `now`) until it has gone as deep. */
  kept?: { now: number };
}

/** How long the kept lines get to come from this device before the search's own show without them. */
const KEPT_WAIT_MS = 250;

/** As many lines as there can be: the ones asked for, or one per legal move where there are fewer. */
function linesIn(key: string, multiPv: number): number {
  const pos = posFromFen(key);
  if (!pos) return multiPv;
  let n = 0;
  for (const [, dests] of pos.allDests()) if ((n += dests.size()) >= multiPv) return multiPv;
  return Math.min(multiPv, legalMoves(pos).length); // (a promotion is four moves)
}

/**
 * The lines kept for a position (services/keptLines), as the box shows them, from memory: at once when you come
 * back, before a search starts (or without one, when they're as deep as `depth`).
 */
export function keptAnalysis(key: string, depth: number, multiPv: number): { lines: EngineLine[]; status: AnalysisStatus } | undefined {
  const { sets } = keptNow(key);
  const pick = sets.length ? pickKept(sets, linesIn(key, multiPv)) : undefined;
  return pick && shownKept(pick, depth, multiPv);
}

function shownKept({ set, enough }: { set: KeptSet; enough: boolean }, depth: number, multiPv: number): { lines: EngineLine[]; status: AnalysisStatus } {
  const done = enough && meetsDepth(set.depth, depth);
  return { lines: fromKept(set, multiPv), status: { depth: set.depth, done, source: set.cloud ? 'cloud' : 'local', ...(done ? {} : { kept: { now: 0 } }) } };
}

/**
 * The best `multiPv` lines in position `key`, for the Stockfish box. Calls `report` as results arrive: the lines
 * kept from before first (services/keptLines), and if they're as deep as `depth` that's all. Else Stockfish searches,
 * deepening until `depth` (0 = unlimited, until canceled), with Lichess's cloud analysis asked alongside: the
 * deepest of the three is shown. Whatever it gets to is kept, finished or not. Returns a function that cancels
 * the search.
 */
export function analysePosition(key: string, depth: number, multiPv: number, report: (lines: EngineLine[], status: AnalysisStatus) => void): () => void {
  let cancelled = false;
  // Once the search has said it's done, a late cloud answer would change the box after that (and differ from
  // what coming back to the position shows): it's let go.
  let settled = false;
  // Everything found is shared with the explorer's Stockfish column.
  const show = (lines: EngineLine[], status: AnalysisStatus) => {
    publishLines(key, lines);
    report(lines, status);
  };
  const ctrl = new AbortController();
  const want = linesIn(key, multiPv);
  /**
   * On show and not from this search (kept, or the cloud's): its lines take over once they're deeper. With fewer
   * lines than asked for, they only fill the box until this search has them all at a depth worth reading.
   */
  let held: { lines: EngineLine[]; status: AnalysisStatus; enough: boolean } | undefined;
  /** This search's last whole set of lines, to keep. */
  let whole: EngineLine[] | undefined;
  /** This search's last update, waiting while the device is asked for kept lines. */
  let waiting: Parameters<Job['onUpdate']> | undefined;
  let asking = false;
  let asked: Promise<void> = Promise.resolve();
  let started = false;

  const keepWhole = () => {
    if (whole) keepLines(key, toKept(whole));
  };
  const forget = whileSearching(keepWhole);
  const finish = () => {
    settled = true;
    forget();
  };

  /** Lines from elsewhere, shown if they're deeper than what is. */
  const hold = (next: NonNullable<typeof held>) => {
    if (held?.enough && (!next.enough || next.status.depth <= held.status.depth)) return;
    if (!held && whole && (!next.enough || next.status.depth <= depthOf(whole))) return;
    held = next;
    show(next.lines, next.status);
  };

  /** As deep as the depth setting: shown, and there's nothing left to search. */
  const settleOn = (lines: EngineLine[], status: AnalysisStatus) => {
    finish();
    ctrl.abort();
    show(lines, { ...status, done: true });
    if (started) engine.stop();
  };

  /** Show what's kept; true if there's nothing left to search. */
  const showKept = (sets: readonly KeptSet[]): boolean => {
    const pick = pickKept(sets, want);
    if (!pick) return false;
    const kept = shownKept(pick, depth, multiPv);
    if (!kept.status.done) {
      hold({ ...kept, enough: pick.enough });
      return false;
    }
    settleOn(kept.lines, kept.status);
    return true;
  };

  const onUpdate: Job['onUpdate'] = (lines, d, isWhole) => {
    if (cancelled || settled) return;
    if (isWhole && toKept(lines)) whole = lines;
    if (asking) {
      waiting = [lines, d, isWhole];
      return;
    }
    if (held) {
      const at = depthOf(lines);
      const past = held.enough ? at > held.status.depth : lines.length >= want && at >= Math.min(held.status.depth, KEEP_FROM_DEPTH);
      if (!past || !isWhole) {
        // (Said once per depth: how far the search is.)
        if (held.status.kept && isWhole && at !== held.status.kept.now) {
          held.status = { ...held.status, kept: { now: at } };
          report(held.lines, held.status);
        }
        return;
      }
      held = undefined;
    }
    show(lines, { depth: d, done: false, source: 'local' });
  };

  const search = async () => {
    started = true;
    // Stockfish starts at once and Lichess's cloud is asked alongside (its answer used to come first, so the box
    // waited for it, every move, a quarter of a second or more).
    void cloudLines(key, ctrl.signal)
      .then(async (c) => {
        await asked; // (What's kept here may be deeper.)
        // (The cloud often keeps only one line for a position: with fewer than were asked for, Stockfish's lines
        // here, all of them, are shown instead, however deep the cloud's one goes.)
        if (cancelled || settled || !c?.length || c.length < want) return;
        const lines = c.slice(0, multiPv);
        keepLines(key, toKept(lines));
        const status: AnalysisStatus = { depth: depthOf(lines), done: false, source: 'cloud' };
        if (meetsDepth(status.depth, depth) && !(held?.enough && held.status.depth >= status.depth)) settleOn(lines, status);
        else hold({ lines, status, enough: true });
      })
      .catch(() => undefined);
    try {
      const final = await new Promise<EngineLine[]>((resolve) => engine.analyse({ fen: `${key} 0 1`, multiPv, depth, resolve, onUpdate }).catch((e) => (console.warn(e), resolve([]))));
      if (!cancelled) await asked; // (A quick search can be done before the device answers.)
      if (cancelled || settled) return;
      keepWhole();
      if (!final.length) return;
      finish();
      if (held?.enough) {
        const { kept: _kept, ...status } = held.status;
        show(held.lines, { ...status, done: true });
      } else {
        // (Cut short by another search: the last lines it stood by.)
        const lines = whole && depthOf(whole) < depthOf(final) ? whole : final;
        show(lines, { depth: depthOf(lines), done: true, source: 'local' });
      }
    } finally {
      forget();
    }
  };

  void (async () => {
    // From memory at once; else this device is asked, with the search already on its way.
    const known = keptNow(key);
    if (showKept(known.sets)) return;
    if (!known.read) {
      asking = true;
      asked = new Promise((resolve) => {
        const answered = () => {
          if (asking) {
            asking = false;
            if (waiting) onUpdate(...waiting);
          }
          resolve();
        };
        const timer = setTimeout(answered, KEPT_WAIT_MS);
        void keptFor(key).then((sets) => {
          clearTimeout(timer);
          if (!cancelled && !settled) showKept(sets);
          answered();
        });
      });
    }
    await search();
  })();

  return () => {
    cancelled = true;
    if (!settled) keepWhole();
    finish();
    ctrl.abort();
    engine.stop();
  };
}

/**
 * Stockfish's best `multiPv` lines at `depth`, once (no cloud): for background work like the coverage
 * run's sharpness checks. Resolves with [] if another search takes the engine over first, or Stockfish
 * won't start. `movetime` (ms): stop there if `depth` isn't reached by then (the lines say the depth they got to).
 */
export function analyseOnce(key: string, depth: number, multiPv: number, searchMoves?: string[], movetime?: number): Promise<EngineLine[]> {
  return searchOnce(engine, key, depth, multiPv, searchMoves, undefined, movetime);
}

/**
 * A search ahead of a question about this position (does the move you're about to play hold?), while you think:
 * to `depth`, `multiPv` lines, on analyseOnce's Stockfish. Anything else takes the engine over from it (the
 * Stockfish box, or the question itself, which then starts from what this one found). `onUpdate` gets the lines
 * as they deepen; it resolves with the last ones, done or cut short. Done, they're kept for analyseOnce too.
 */
export function searchAhead(key: string, depth: number, multiPv: number, onUpdate: (lines: EngineLine[]) => void): Promise<EngineLine[]> {
  const cacheKey = `${key}|${depth}|${multiPv}|`;
  const cached = localCache.get(cacheKey);
  if (cached) {
    onUpdate(cached);
    return Promise.resolve(cached);
  }
  return new Promise<EngineLine[]>((resolve) =>
    void engine
      .analyse({
        fen: `${key} 0 1`,
        multiPv,
        depth,
        onUpdate,
        resolve: (lines) => {
          if (lines.length > 0 && lines.every((l) => (l.eval.depth ?? 0) >= depth)) localCache.set(cacheKey, lines);
          resolve(lines);
        },
      })
      .catch(() => resolve([])),
  );
}

/**
 * analyseOnce on the review's own Stockfish, for work done ahead in the background (the next positions of
 * your game mistakes, made ready while you solve one): it never stops the Stockfish box's search, nor makes
 * a move of yours that's being judged wait behind it. Same answers, same cache.
 */
export async function analyseInBackground(key: string, depth: number, multiPv: number, searchMoves?: string[], onUpdate?: (lines: EngineLine[], depth: number) => void): Promise<EngineLine[]> {
  try {
    return await searchOnce(reviewEngine, key, depth, multiPv, searchMoves, onUpdate);
  } finally {
    reviewEngine.releaseWhenIdle(30_000);
  }
}

/** The Engine box's extra row (the move people play most) has a Stockfish of its own: it goes as deep as the lines do, beside them. */
const moveEngine = new Stockfish();

/** One move of a position, searched to `depth` or for `ms`, whichever comes first: what it comes to, or undefined if stopped. */
export async function searchMove(key: string, uci: string, depth: number, ms: number, onUpdate: (line: EngineLine) => void): Promise<EngineLine | undefined> {
  try {
    const lines = await new Promise<EngineLine[]>(
      (resolve) =>
        void moveEngine
          .analyse({ fen: `${key} 0 1`, multiPv: 1, depth, movetime: ms, searchMoves: [uci], onUpdate: (l) => l[0] && onUpdate(l[0]), resolve })
          .catch(() => resolve([])),
    );
    return lines[0];
  } finally {
    moveEngine.releaseWhenIdle(30_000);
  }
}

/** Stop searchMove's search. */
export const stopSearchMove = () => moveEngine.stop();

async function searchOnce(
  sf: Stockfish,
  key: string,
  depth: number,
  multiPv: number,
  searchMoves?: string[],
  onUpdate: (lines: EngineLine[], depth: number) => void = () => {},
  movetime?: number,
): Promise<EngineLine[]> {
  const cacheKey = `${key}|${depth}|${multiPv}|${searchMoves?.join(',') ?? ''}`;
  const cached = localCache.get(cacheKey);
  if (cached) return cached;
  const lines = await new Promise<EngineLine[]>((resolve) => void sf.analyse({ fen: `${key} 0 1`, multiPv, depth, resolve, onUpdate, keep: true, searchMoves, ...(movetime ? { movetime } : {}) }).catch(() => resolve([])));
  // (Cut short by its time: kept only if it got to its depth all the same.)
  if (lines.length && (!movetime || lines.every((l) => (l.eval.depth ?? 0) >= depth))) localCache.set(cacheKey, lines);
  return lines;
}

/* ------------------------------------------- the explorer's Stockfish column */

const latestLines = new Map<string, EngineLine[]>();
const lineListeners = new Set<(key: string, lines: EngineLine[]) => void>();

function publishLines(key: string, lines: EngineLine[]) {
  latestLines.delete(key);
  latestLines.set(key, lines);
  if (latestLines.size > 64) latestLines.delete(latestLines.keys().next().value!);
  for (const l of lineListeners) l(key, lines);
}

/** The latest best lines the Stockfish box found in a position (each gives its first move an eval). */
export function engineLinesFor(key: string): EngineLine[] | undefined {
  return latestLines.get(key);
}

/** Called whenever the Stockfish box finds better lines somewhere. Returns an unsubscribe function. */
export function onEngineLines(cb: (key: string, lines: EngineLine[]) => void): () => void {
  lineListeners.add(cb);
  return () => {
    lineListeners.delete(cb);
  };
}

/**
 * The evaluation after each of `ucis` in position `key` (White's point of view), from Lichess's cloud
 * analysis: the position's own best lines first, then the position after each remaining move, one
 * request at a time (cached, and shared with the Stockfish box). It never takes the local engine
 * from the Stockfish box. Calls `onUpdate` as results arrive; returns a function that cancels.
 */
export function cloudMoveEvals(key: string, ucis: string[], onUpdate: (evals: Map<string, MoveEval>) => void): () => void {
  const ctrl = new AbortController();
  const out = new Map<string, MoveEval>();
  (async () => {
    try {
      for (const l of (await cloudLines(key, ctrl.signal)) ?? []) {
        const u = l.moves[0];
        if (u && ucis.includes(u) && !out.has(u)) out.set(u, l.eval);
      }
      if (out.size) onUpdate(new Map(out));
      const pos = posFromFen(key);
      for (const u of ucis) {
        if (out.has(u) || !pos) continue;
        const after = playUci(pos, u);
        const best = after && (await cloudLines(after.key, ctrl.signal))?.[0];
        if (!best) continue;
        out.set(u, best.eval);
        onUpdate(new Map(out));
      }
    } catch {
      /* canceled */
    }
  })();
  return () => ctrl.abort();
}

/* ------------------------------------------------------- game review */

export interface PositionEval {
  /** White's point of view. */
  eval: MoveEval;
  /** Engine's best move (standard UCI), if any. */
  best?: string;
  /** With two lines: the second-best move's evaluation (an only move stands out from it). */
  second?: MoveEval;
  /** The best line's first moves (standard UCI). */
  line?: string[];
}

/** How much of the engine's line a review keeps (enough to tell a tactic from a positional move). */
export const LINE_KEPT = 12;

/**
 * Evaluate one position for the computer review (on its own engine). Resolves `undefined` if the
 * position is over (mate/stalemate) or the engine couldn't say. `movetime` (ms): stop there if `depth` isn't
 * reached by then.
 */
export function evaluatePosition(fen: string, depth: number, multiPv = 1, movetime?: number): Promise<PositionEval | undefined> {
  if (!(depth > 0)) depth = 18; // a review needs a finite search
  return new Promise<PositionEval | undefined>((resolve) => {
    let best: EngineLine | undefined;
    reviewEngine
      .analyse({
        fen,
        multiPv,
        depth,
        movetime,
        keep: true,
        onUpdate: (lines) => {
          if (lines[0]) best = lines[0];
        },
        resolve: (lines) => {
          const top = lines[0] ?? best;
          resolve(top ? { eval: top.eval, best: top.moves[0], line: top.moves.slice(0, LINE_KEPT), ...(lines[1] ? { second: lines[1].eval } : {}) } : undefined);
        },
      })
      .catch(() => resolve(undefined));
  }).finally(() => reviewEngine.releaseWhenIdle(30_000));
}

/* ------------------------------------------------ an opponent to play */

/**
 * Stockfish as an opponent in a practical endgame (more than 7 pieces), on its own engine, always at
 * full strength: at the most testing setting it plays its best move; weaker, one of its top four no
 * more than a little worse (lib/endgame pickOpponentMove). Resolves its move and its evaluation of the
 * position (its best line's, White's view), or undefined if the position is over.
 */
const playEngine = new Stockfish();
function positionFromFen(fen: string): Chess | undefined {
  const s = parseFen(fen);
  const p = s.isOk ? Chess.fromSetup(s.value) : undefined;
  return p?.isOk ? p.value : undefined;
}
export function opponentMove(fen: string, elo: number, movetime = 800): Promise<{ uci: string; eval?: MoveEval } | undefined> {
  const mover = fen.split(' ')[1] === 'b' ? 'black' : 'white';
  return new Promise<{ uci: string; eval?: MoveEval } | undefined>((resolve) => {
    playEngine
      .analyse({
        fen,
        multiPv: elo >= BEST_DEFENSE ? 1 : 4,
        depth: 0,
        movetime,
        keep: true,
        onUpdate: () => {},
        resolve: (lines, best) => {
          const pos = positionFromFen(fen);
          const cands = lines
            .filter((l) => l.moves[0])
            .map((l) => ({ uci: l.moves[0], eval: l.eval, ...(pos ? { takes: materialTaken(pos, l.moves[0]), risk: materialRisk(pos, l.moves[0]) } : {}) }));
          const pick = pickOpponentMove(cands, mover, elo);
          const uci = pick?.uci ?? best;
          resolve(uci ? { uci, eval: lines[0]?.eval } : undefined);
        },
      })
      .catch(() => resolve(undefined));
  }).finally(() => playEngine.releaseWhenIdle(30_000));
}

/**
 * The side to move's best few moves in an endgame drill, with their evaluations (White's view): how the tablebase's
 * defender tells a stubborn defense from giving a piece away (lib/endgame testingReplies). Nothing if it can't say.
 */
export function defenseLines(fen: string, movetime = 600): Promise<{ uci: string; cp?: number; mate?: number }[]> {
  return new Promise<EngineLine[]>((resolve) => {
    playEngine.analyse({ fen, multiPv: 8, depth: 0, movetime, keep: true, onUpdate: () => {}, resolve: (lines) => resolve(lines) }).catch(() => resolve([]));
  })
    .then((lines) => lines.filter((l) => l.moves[0]).map((l) => ({ uci: l.moves[0], cp: l.eval.cp, mate: l.eval.mate })))
    .finally(() => playEngine.releaseWhenIdle(60_000));
}

/** Full strength, for a practical endgame's "Show a move" and its verdict: the best move and the evaluation (White's view). */
export function bestMoveFor(fen: string, movetime = 900): Promise<{ uci: string; eval?: MoveEval } | undefined> {
  return new Promise<{ uci: string; eval?: MoveEval } | undefined>((resolve) => {
    playEngine
      .analyse({ fen, multiPv: 1, depth: 0, movetime, keep: true, onUpdate: () => {}, resolve: (lines, best) => resolve(best ? { uci: best, eval: lines[0]?.eval } : undefined) })
      .catch(() => resolve(undefined));
  }).finally(() => playEngine.releaseWhenIdle(30_000));
}

/** Lichess's win-chance curve: 0–100 for White. Mates count as 0 or 100. */
export function winChance(e: MoveEval): number {
  if (e.mate !== undefined) return e.mate > 0 ? 100 : 0;
  const cp = Math.max(-1000, Math.min(1000, e.cp ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}
