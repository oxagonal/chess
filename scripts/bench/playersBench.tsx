/**
 * The Players tab benchmark page (scripts/bench-players.cjs drives it): seeds synthetic games for a
 * player "bench", times each stage of answering "the moves from this position", and the real
 * ExplorerPanel from mounting to showing the moves (cold) and from one position to the next (warm).
 */
import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import '../../src/styles.css';
import { db } from '../../src/db/db';
import { getSettings } from '../../src/db/settings';
import { GameStatsIndex } from '../../src/lib/mygames';
import { START_KEY, playSan, startPos } from '../../src/lib/chess';
import { inWindow, onlineWindow, otbGamesVs, pgnGamesOf } from '../../src/lib/players';
import { ExplorerPanel } from '../../src/components/ExplorerPanel';
import { altsOf, filterBySource, scoutFilter } from '../../src/components/PlayersScout';
import { scoutGamesStore } from '../../src/services/scoutGames';
import { buildPart } from '../../src/lib/positionIndex';
import { clearPlayerIndexes, lookupPlayerPosition, playerIndexStore } from '../../src/services/playerIndex';
import type { Player, StoredGame } from '../../src/lib/types';
import { synthGames } from '../../src/test/fixtures/synthGames';

const ID = 'bench';
const PLAYER: Player = {
  id: ID,
  name: 'Bench Player',
  lichess: 'benchmain',
  alts: { lichess: ['benchalt'] },
  since: '',
  timeClasses: ['bullet', 'blitz', 'rapid', 'classical'],
  createdAt: 1,
};

interface Spot {
  name: string;
  key: string;
  total: number;
  alt: number;
  moves: number;
}
interface Meta {
  n: number;
  spots: Spot[];
}

const meta = (): Meta | undefined => {
  try {
    return JSON.parse(localStorage.getItem('bench:meta') ?? 'null') ?? undefined;
  } catch {
    return undefined;
  }
};

/** The positions a key reaches after `sans` (or undefined). */
function keysOf(sans: readonly string[], plies: number): string[] {
  let pos = startPos();
  const out = [START_KEY];
  for (let i = 0; i < Math.min(plies, sans.length); i++) {
    const p = playSan(pos, sans[i]);
    if (!p) break;
    out.push(p.key);
    pos = p.pos;
  }
  return out;
}

async function seed(n: number): Promise<Meta> {
  await db.playerGames.clear();
  await db.playerIndex.clear();
  await db.players.clear();
  localStorage.removeItem('bench:meta');
  const t0 = performance.now();
  const games = synthGames({ playerId: ID, n });
  const tGen = performance.now() - t0;
  for (let i = 0; i < games.length; i += 5000) await db.playerGames.bulkPut(games.slice(i, i + 5000));
  await db.players.put(PLAYER);
  // The positions measured, and what they must show (player as White, every game, other account apart).
  const white = games.filter((g) => g.userColor === 'white');
  const alts = altsOf(PLAYER)!;
  const index = new GameStatsIndex(white, { color: 'white', isAlt: alts.isAlt });
  const at8 = new Map<string, number>();
  for (const g of white) {
    const k = keysOf(g.sans, 8)[8];
    if (k) at8.set(k, (at8.get(k) ?? 0) + 1);
  }
  const deep8 = [...at8].sort((a, b) => b[1] - a[1])[0][0];
  let rare = '';
  for (let i = 777; i < white.length && !rare; i++) {
    const k = keysOf(white[i].sans, 12)[12];
    if (k && index.get(k)?.total === 1) rare = k;
  }
  const e4 = keysOf(['e4'], 1)[1];
  const spots = (
    [
      ['start', START_KEY],
      ['1.e4', e4],
      ['8 plies (commonest)', deep8],
      ['12 plies (1 game)', rare],
    ] as const
  ).map(([name, key]) => {
    const s = index.get(key)!;
    return { name, key, total: s.total, alt: s.alt ?? 0, moves: s.moves.length };
  });
  const m: Meta = { n, spots };
  localStorage.setItem('bench:meta', JSON.stringify(m));
  return { ...m, gen: Math.round(tGen), positions: index.positions } as Meta;
}

const now = () => performance.now();

/**
 * The old way's stages, cold (call on a fresh page): read all the player's games, filter them, and
 * count them into an in-memory index as lib/growingIndex did before the position index (250 games
 * at a time, a timer in between), then look the positions up in it.
 */
async function stagesHeld() {
  const m = meta()!;
  const out: Record<string, number> = {};
  let t = now();
  const store = scoutGamesStore(ID);
  const cached = await new Promise<StoredGame[]>((resolve) => {
    const check = () => {
      const s = store.get();
      if (s.games) resolve(s.games as StoredGame[]);
    };
    store.subscribe(check);
    check();
  });
  out['read from IndexedDB (all games, kept lean)'] = now() - t;
  t = now();
  const player = (await db.players.get(ID))!;
  const settings = await getSettings();
  const myOtb = await db.games.where('source').equals('otb').toArray();
  out['player, settings, your OTB games'] = now() - t;
  t = now();
  const win = onlineWindow(player, settings.importTimeClasses);
  const online = cached.filter((g) => g.source !== 'otb' && inWindow(g, win));
  const fromDb = cached.filter((g) => g.source === 'otb');
  const all = [...online, ...fromDb, ...otbGamesVs(player, myOtb), ...pgnGamesOf(player).games];
  const alts = altsOf(player);
  const games = filterBySource(all, 'all');
  out['filter (window, source)'] = now() - t;
  t = now();
  const seen = new Set<string>();
  const queue = games.filter((g) => !seen.has(g.id) && !!seen.add(g.id));
  const index = new GameStatsIndex([], { color: 'white', isAlt: alts?.isAlt });
  while (queue.length) {
    index.add(queue.splice(0, 250));
    await new Promise((r) => setTimeout(r, 0));
  }
  out['count into the index (in slices, as the app did)'] = now() - t;
  for (const s of m.spots) {
    const reps = 200;
    t = now();
    let got;
    for (let i = 0; i < reps; i++) got = index.get(s.key);
    out[`lookup: ${s.name}`] = (now() - t) / reps;
    if (got?.total !== s.total) throw new Error(`${s.name}: ${got?.total} games, expected ${s.total}`);
  }
  t = now();
  void new GameStatsIndex(games, { color: 'white', isAlt: alts?.isAlt });
  out['(count into an index in one go, no slices)'] = now() - t;
  // (What the explorer held this way, for the memory it takes.)
  Object.assign(window, { benchKeep: [cached, index] });
  return out;
}

/** The position index's stages, cold (call on a fresh page, once the index is built). */
async function stagesIndex() {
  const m = meta()!;
  const out: Record<string, number> = {};
  let t = now();
  const store = playerIndexStore(ID);
  await new Promise<void>((resolve) => {
    const check = () => store.get().ready && resolve();
    store.subscribe(check);
    check();
  });
  out['read the index’s part list (per game: date, color, result…)'] = now() - t;
  t = now();
  const player = (await db.players.get(ID))!;
  const settings = await getSettings();
  const myOtb = await db.games.where('source').equals('otb').toArray();
  out['player, settings, your OTB games'] = now() - t;
  t = now();
  const win = onlineWindow(player, settings.importTimeClasses);
  const f = scoutFilter(player, win, 'white', 'all');
  const extra = buildPart([...otbGamesVs(player, myOtb), ...pgnGamesOf(player).games]);
  out['filter, games not downloaded'] = now() - t;
  for (const s of m.spots) {
    t = now();
    const got = await lookupPlayerPosition(ID, s.key, f, extra);
    out[`lookup, first: ${s.name}`] = now() - t;
    if (got?.total !== s.total || got.moves.length !== s.moves || (got.alt ?? 0) !== s.alt) throw new Error(`${s.name}: ${got?.total} games, expected ${s.total}`);
  }
  for (const s of m.spots) {
    const reps = 50;
    t = now();
    for (let i = 0; i < reps; i++) await lookupPlayerPosition(ID, s.key, f, extra);
    out[`lookup, again: ${s.name}`] = (now() - t) / reps;
  }
  Object.assign(window, { benchKeep: [extra] });
  return out;
}

const indexBuilt = async () => !!(await db.playerIndex.get(`${ID}|s`));

/** Counts the player's games into the position index from scratch (once per player), and its size. */
async function buildIndex() {
  await db.playerIndex.where('id').between(`${ID}|`, `${ID}|￿`).delete();
  clearPlayerIndexes();
  const t = now();
  const store = playerIndexStore(ID);
  const stop = await new Promise<() => void>((resolve) => {
    const stop = store.subscribe(() => store.get().ready && resolve(stop));
  });
  const ms = now() - t;
  stop();
  let bytes = 0;
  let rows = 0;
  await db.playerIndex.where('id').between(`${ID}|`, `${ID}|￿`).each((r) => {
    rows++;
    for (const v of [r.row?.keys, r.row?.ends, r.row?.games, r.row?.moves, r.meta?.playedAt, r.meta?.color, r.meta?.result, r.meta?.tc, r.meta?.seg, r.meta?.dead]) bytes += v?.byteLength ?? 0;
    for (const id of r.ids ?? []) bytes += id.length;
  });
  let gameBytes = 0;
  const sample = await db.playerGames.limit(1000).toArray();
  for (const g of sample) gameBytes += JSON.stringify(g).length;
  const n = await db.playerGames.count();
  return { ms, rows, indexMB: bytes / 1e6, gamesMB: ((gameBytes / sample.length) * n) / 1e6 };
}

// ---- The real ExplorerPanel ------------------------------------------------------------------------

let setKey: (k: string) => void = () => undefined;
function Harness({ first, remember = 'bench' }: { first: string; remember?: string }) {
  const [key, set] = useState(first);
  setKey = set;
  return <ExplorerPanel remember={remember} fenKey={key} color="black" onPlay={() => undefined} />;
}

/** Resolves once the Σ row says `total` games (its title), with the time it took from `t0`. */
function shown(total: number, t0: number, timeout = 600_000): Promise<number> {
  const want = `${total.toLocaleString()} games`;
  return new Promise((resolve, reject) => {
    const ok = () => {
      const td = document.querySelector('tr.ex-total td.num[title]');
      return !!td && (td.getAttribute('title') === want || td.getAttribute('title')!.startsWith(`${want}:`));
    };
    if (ok()) return resolve(now() - t0);
    const obs = new MutationObserver(() => {
      if (!ok()) return;
      obs.disconnect();
      clearTimeout(timer);
      resolve(now() - t0);
    });
    obs.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    const timer = setTimeout(() => {
      obs.disconnect();
      reject(new Error(`timed out waiting for ${want}`));
    }, timeout);
  });
}

/** Mounts the explorer on spot `i` (Players tab, the bench player as White); ms until its moves show. */
async function mount(i: number): Promise<number> {
  const m = meta()!;
  localStorage.setItem('chess-prep:explorerTab:bench', 'players');
  localStorage.setItem('chess-prep:explorerView:bench', 'moves');
  localStorage.setItem('chess-prep:scoutPlayer', ID);
  const t0 = now();
  createRoot(document.getElementById('root')!).render(<Harness first={m.spots[i].key} />);
  return shown(m.spots[i].total, t0);
}

/** Moves the mounted explorer to spot `i`; ms until its moves show. */
async function go(i: number): Promise<number> {
  const s = meta()!.spots[i];
  const t0 = now();
  setKey(s.key);
  return shown(s.total, t0);
}

/**
 * The floor: the same explorer on its My games tab, with 40 games of your own (nothing to read but
 * them): ms from mounting to its moves showing.
 */
async function mountMine(): Promise<number> {
  if ((await db.games.count()) !== 40) {
    await db.games.clear();
    await db.games.bulkPut(
      synthGames({ playerId: 'me', n: 40, seed: 5, otbShare: 0, altShare: 0, newest: Date.now() - 86_400_000, years: 0.1 }).map(
        ({ playerId: _p, gameId, ...g }) => ({ ...g, id: gameId, account: 'me', userColor: 'black' as const }),
      ),
    );
  }
  localStorage.setItem('chess-prep:explorerTab:mine-bench', 'mine');
  localStorage.setItem('chess-prep:explorerView:mine-bench', 'moves');
  const t0 = now();
  createRoot(document.getElementById('root')!).render(<Harness first={START_KEY} remember="mine-bench" />);
  return shown(40, t0);
}

const tableRows = () => document.querySelectorAll('.explorer table.data tbody tr').length;

Object.assign(window, { bench: { seed, meta, stagesHeld, stagesIndex, buildIndex, indexBuilt, mount, mountMine, go, tableRows } });
document.title = 'bench ready';
