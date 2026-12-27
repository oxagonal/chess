/**
 * The stand-ins' answers (dev server only, see src/dev/fakeNetwork.ts): the requests the app makes to sites
 * local testing can't reach, answered from the made-up games in src/dev/fixtures.ts, in each site's own format:
 *
 *   - the strong-games sites: the over-the-board explorer and structure index (otbpositions…, gamesdb/POSITIONS.md)
 *     and the games database (otbdb…, gamesdb/SPEC.md);
 *   - Lichess's opening explorer (masters and Lichess, their games' PGN), tablebase, puzzles and cloud eval (always
 *     "not there", so Stockfish here answers);
 *   - the program on your computer that keeps your video list (src/dev/videos.ts);
 *   - game imports for the made-up account (Lichess's game export, Chess.com's archives) and its ratings.
 *
 * Anything else is left to the network: undefined.
 */
import { makeFen } from 'chessops/fen';
import { keyFromFen, keyOf, legalMoves, posFromFen, startPos, type PlayedMove } from '../lib/chess';
import { encodeMoves, nameTokens, shardKey, type GameBucket, type GameEntry, type GamesDbManifest, type NameEntry } from '../lib/gamesdb';
import { cellOf, MAX_PLY, positionHash, ratingBand, shardOf, structureFileOf, timeClassIndex, yearBand, type OtbExplorerManifest, type StoredMove, type StructureGame } from '../lib/otbExplorer';
import { GAMES_DB_HOST, OTB_HOST, VIDEOS_HOST } from './hosts';
import { fakeTablebase, movetext, pieceCount, positionsOf, PUZZLES, rng, strongGames, strongPgn, structureEntry, YOU, yourGames, type StrongGame } from './fixtures';
import type { StoredGame } from '../lib/types';

const RELEASE = 'fixture-1';
const BUILT = '2026-01-01T00:00:00Z';
const SOURCE = 'Made-up fixture games (src/dev/fixtures.ts)';


/* ------------------------------------------------------------------ responses */

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const text = (body: string, type: string, status = 200) => new Response(body, { status, headers: { 'content-type': type } });
const notFound = () => json({ error: 'Not found' }, 404);
/** The static sites' files: gzipped JSON, unpacked by the app itself (DecompressionStream). */
const gzipped = (data: unknown) =>
  new Response(new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream('gzip')), { headers: { 'content-type': 'application/octet-stream' } });

/* ------------------------------------------------------------------ the strong games, indexed */

interface Through {
  game: StrongGame;
  /** The move played from the position (standard UCI). */
  uci: string;
}
let indexed: { otbManifest: OtbExplorerManifest; positions: Map<number, Record<string, StoredMove[]>>; structures: Map<number, StructureGame[]>; through: Map<string, Through[]> } | undefined;
function strongIndex() {
  if (indexed) return indexed;
  const games = strongGames();
  const counts = new Map<string, Map<string, Map<number, [number, number, number]>>>();
  const through = new Map<string, Through[]>();
  const structures = new Map<number, StructureGame[]>();
  for (const g of games) {
    const year = Math.floor(g.date / 10000);
    const cell = cellOf(ratingBand(g.whiteElo, g.blackElo), yearBand(year), timeClassIndex('classical'));
    const pos = positionsOf(g.sans);
    for (let i = 0; i < g.sans.length && i < 40; i++) {
      const key = keyOf(pos[i]);
      const uci = legalMoves(pos[i]).find((m) => m.san === g.sans[i])!.uci;
      through.set(key, [...(through.get(key) ?? []), { game: g, uci }]);
      if (i >= MAX_PLY) continue;
      const byMove = counts.get(key) ?? counts.set(key, new Map()).get(key)!;
      const byCell = byMove.get(uci) ?? byMove.set(uci, new Map()).get(uci)!;
      const c = byCell.get(cell) ?? [0, 0, 0];
      c[g.result === 1 ? 0 : g.result === 3 ? 1 : 2]++;
      byCell.set(cell, c);
    }
    const entry = structureEntry(g);
    if (entry) {
      const file = structureFileOf(entry[0]);
      structures.set(file, [...(structures.get(file) ?? []), entry]);
    }
  }
  const positions = new Map<number, Record<string, StoredMove[]>>();
  for (const [key, byMove] of counts) {
    const hash = positionHash(key);
    const shard = shardOf(hash);
    const moves: StoredMove[] = [...byMove].map(([uci, byCell]) => [uci, [...byCell].flatMap(([cell, [w, d, b]]) => [cell, w, d, b])]);
    const total = (m: StoredMove) => m[1].reduce((t, x, i) => t + (i % 4 ? x : 0), 0);
    moves.sort((a, b) => total(b) - total(a));
    (positions.get(shard) ?? positions.set(shard, {}).get(shard)!)[hash] = moves;
  }
  for (const list of structures.values()) list.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : b[3] + b[4] - (a[3] + a[4])));
  const otbManifest: OtbExplorerManifest = {
    format: 1,
    source: SOURCE,
    sourceUrl: '',
    license: 'Made up for testing',
    release: RELEASE,
    games: games.length,
    positions: counts.size,
    shards: 8192,
    maxPly: MAX_PLY,
    minGames: 1,
    structureGames: [...structures.values()].reduce((t, l) => t + l.length, 0),
    structureFiles: 4096,
    structureMinElo: 2200,
    builtAt: BUILT,
  };
  return (indexed = { otbManifest, positions, structures, through });
}

/** The games database (Players tab): each strong player and their games, in 4 buckets. */
const BUCKETS = 4;
let players: { manifest: GamesDbManifest; names: Map<string, NameEntry[]>; buckets: Map<number, GameBucket> } | undefined;
function gamesDb() {
  if (players) return players;
  const games = strongGames();
  const ids = new Map<string, number>();
  for (const g of games) for (const n of [g.white, g.black]) if (!ids.has(n)) ids.set(n, 1_000_003 + ids.size * 7919);
  const buckets = new Map<number, GameBucket>();
  const years = new Map<string, number[]>();
  for (const g of games) {
    for (const [c, me, opp, myElo, oppElo] of [
      [0, g.white, g.black, g.whiteElo, g.blackElo],
      [1, g.black, g.white, g.blackElo, g.whiteElo],
    ] as const) {
      const id = ids.get(me)!;
      const b = buckets.get(id % BUCKETS) ?? buckets.set(id % BUCKETS, { events: [], tcs: ['5400+30'], players: {} }).get(id % BUCKETS)!;
      let ev = b.events.indexOf(g.event);
      if (ev < 0) ev = b.events.push(g.event) - 1;
      const entry: GameEntry = [c, opp, oppElo, myElo, g.date, g.result, ev, 0, encodeMoves(g.sans)];
      (b.players[String(id)] ??= []).push(entry);
      years.set(me, [...(years.get(me) ?? []), Math.floor(g.date / 10000)]);
    }
  }
  for (const b of buckets.values()) for (const list of Object.values(b.players)) list.sort((x, y) => y[4] - x[4]);
  const names = new Map<string, NameEntry[]>();
  for (const [name, id] of ids) {
    const ys = years.get(name)!;
    const entry: NameEntry = [name, id, ys.length, Math.min(...ys), Math.max(...ys), 0];
    for (const key of new Set(nameTokens(name).map(shardKey))) names.set(key, [...(names.get(key) ?? []), entry]);
  }
  const manifest: GamesDbManifest = { format: 1, source: SOURCE, license: 'Made up for testing', release: RELEASE, games: games.length, players: ids.size, buckets: BUCKETS, maxPlies: 60, builtAt: BUILT };
  return (players = { manifest, names, buckets });
}

/* ------------------------------------------------------------------ the explorers */

interface RawGame {
  id: string;
  white: { name: string; rating?: number };
  black: { name: string; rating?: number };
  winner: 'white' | 'black' | null;
  year: number;
  month: string;
  uci?: string;
  speed?: string;
}
const rawStrong = (t: Through): RawGame => {
  const y = Math.floor(t.game.date / 10000);
  const m = Math.floor(t.game.date / 100) % 100 || 1;
  return {
    id: t.game.id,
    white: { name: t.game.white, rating: t.game.whiteElo },
    black: { name: t.game.black, rating: t.game.blackElo },
    winner: t.game.result === 1 ? 'white' : t.game.result === 2 ? 'black' : null,
    year: y,
    month: `${y}-${String(m).padStart(2, '0')}`,
    uci: t.uci,
  };
};

/**
 * A position in Lichess's explorer: the strong games' moves here first, then other legal moves, with made-up
 * counts (large for Lichess, smaller for masters; the same every time); masters' top games are the strong games
 * through it, Lichess's recent games your own.
 */
function explorer(fen: string, db: 'masters' | 'lichess'): unknown {
  const key = keyFromFen(fen);
  const pos = posFromFen(key);
  if (!pos) return { white: 0, draws: 0, black: 0, moves: [], topGames: [], opening: null };
  const games = strongIndex().through.get(key) ?? [];
  const legal = legalMoves(pos);
  let seed = 0;
  for (const ch of key) seed = (seed * 33 + ch.charCodeAt(0)) >>> 0;
  const r = rng(seed + (db === 'masters' ? 1 : 0));
  const chosen: PlayedMove[] = [];
  for (const g of games) {
    const m = legal.find((x) => x.uci === g.uci);
    if (m && !chosen.includes(m)) chosen.push(m);
  }
  for (const m of [...legal].sort(() => r() - 0.5)) if (chosen.length < 6 && !chosen.includes(m)) chosen.push(m);
  // (Fewer games once pieces are off, and far fewer away from the made-up games' openings.)
  const thinner = (1 + (32 - pieceCount(pos)) / 2) * (games.length ? 1 : 20);
  let total = Math.round((db === 'masters' ? 40_000 : 3_000_000) / thinner);
  const moves = chosen.map((m, i) => {
    const n = Math.max(1, Math.round(total * (i === chosen.length - 1 ? 1 : 0.55)));
    total = Math.max(1, total - n);
    const w = Math.round(n * (0.33 + r() * 0.12));
    const d = Math.round(n * (db === 'masters' ? 0.4 : 0.08));
    return { uci: m.uci, san: m.san, white: w, draws: d, black: Math.max(0, n - w - d), averageRating: (db === 'masters' ? 2380 : 1850) + Math.round(r() * 220) };
  });
  const sum = (k: 'white' | 'draws' | 'black') => moves.reduce((t, m) => t + m[k], 0);
  const top = [...games].sort((a, b) => b.game.whiteElo + b.game.blackElo - (a.game.whiteElo + a.game.blackElo));
  const mine = db === 'lichess' ? yourGames().games.filter((g) => g.game.source === 'lichess') : [];
  const recent = mine
    .map((g) => {
      const along = positionsOf(g.game.sans);
      const at = along.findIndex((p) => keyOf(p) === key);
      const m = at >= 0 && at < g.game.sans.length ? legalMoves(along[at]).find((x) => x.san === g.game.sans[at]) : undefined;
      if (!m) return undefined;
      const d = new Date(g.game.playedAt);
      return {
        id: g.game.id.slice('lichess:'.length),
        white: { name: g.game.white, rating: g.game.whiteElo },
        black: { name: g.game.black, rating: g.game.blackElo },
        winner: g.game.result === '1-0' ? 'white' : g.game.result === '0-1' ? 'black' : null,
        year: d.getFullYear(),
        month: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
        uci: m.uci,
        speed: g.game.timeClass,
      } satisfies RawGame;
    })
    .filter((g): g is NonNullable<typeof g> => !!g)
    .slice(0, 4);
  return {
    white: sum('white'),
    draws: sum('draws'),
    black: sum('black'),
    moves,
    topGames: top.slice(0, db === 'masters' ? 15 : 4).map(rawStrong),
    ...(db === 'lichess' ? { recentGames: recent } : {}),
    opening: null,
  };
}

/** One of the made-up games as PGN: a strong game (masters' export), or one of yours (Lichess's game export). */
function pgnOf(id: string): string | undefined {
  const strong = strongGames().find((g) => g.id === id);
  if (strong) return strongPgn(strong);
  const mine = yourGames().games.find((g) => g.game.id === `lichess:${id}`)?.game;
  if (!mine) return undefined;
  const tags = { Event: `Rated ${mine.timeClass} game`, Site: mine.url, White: mine.white, Black: mine.black, Result: mine.result, WhiteElo: String(mine.whiteElo ?? '?'), BlackElo: String(mine.blackElo ?? '?') };
  return `${Object.entries(tags).map(([k, v]) => `[${k} "${v}"]`).join('\n')}\n\n${movetext(mine.sans)} ${mine.result}\n`;
}

/* ------------------------------------------------------------------ your imports */

function lichessExport(g: StoredGame) {
  const id = g.id.slice('lichess:'.length);
  const player = (name: string, rating?: number) => ({ user: { name, id: name.toLowerCase() }, rating });
  return {
    id,
    rated: g.rated,
    variant: 'standard',
    speed: g.timeClass,
    perf: g.timeClass,
    createdAt: g.playedAt,
    lastMoveAt: g.playedAt + 600_000,
    status: g.result === '1/2-1/2' ? 'draw' : 'resign',
    players: { white: player(g.white, g.whiteElo), black: player(g.black, g.blackElo) },
    ...(g.result === '1-0' ? { winner: 'white' } : g.result === '0-1' ? { winner: 'black' } : {}),
    moves: g.sans.join(' '),
    ...(g.clocks ? { clocks: g.clocks.map((c) => c * 100) } : {}),
    clock: { initial: g.timeClass === 'blitz' ? 180 : 600, increment: g.timeClass === 'blitz' ? 2 : 0, totalTime: 600 },
  };
}

function chesscomGame(g: StoredGame) {
  const res = (c: 'white' | 'black') => (g.result === '1/2-1/2' ? 'agreed' : (g.result === '1-0') === (c === 'white') ? 'win' : 'resigned');
  const date = new Date(g.playedAt);
  const ymd = `${date.getUTCFullYear()}.${String(date.getUTCMonth() + 1).padStart(2, '0')}.${String(date.getUTCDate()).padStart(2, '0')}`;
  const pgn = `[Event "Live Chess"]\n[Site "Chess.com"]\n[Date "${ymd}"]\n[White "${g.white}"]\n[Black "${g.black}"]\n[Result "${g.result}"]\n\n${movetext(g.sans)} ${g.result}\n`;
  return {
    url: g.url,
    uuid: g.id.slice('chesscom:'.length),
    pgn,
    time_control: g.timeControl?.replace(/\+0$/, '') ?? '600',
    end_time: Math.floor(g.playedAt / 1000),
    rated: g.rated,
    time_class: g.timeClass,
    rules: 'chess',
    white: { username: g.white, rating: g.whiteElo, result: res('white') },
    black: { username: g.black, rating: g.blackElo, result: res('black') },
  };
}

const monthOf = (t: number) => `${new Date(t).getUTCFullYear()}/${String(new Date(t).getUTCMonth() + 1).padStart(2, '0')}`;

/* ------------------------------------------------------------------ the router */

/** The stand-in's answer to a request, or undefined to send it to the network. */
export async function answer(url: URL, init: RequestInit = {}): Promise<Response | undefined> {
  const host = url.hostname;
  const path = url.pathname;
  const q = url.searchParams;
  let m: RegExpMatchArray | null;

  if (host === OTB_HOST) {
    const ix = strongIndex();
    if (path === '/manifest.json') return json(ix.otbManifest);
    if ((m = path.match(/^\/p\/(\d+)\.bin$/))) return ix.positions.has(Number(m[1])) ? gzipped({ v: 1, p: ix.positions.get(Number(m[1])) }) : notFound();
    if ((m = path.match(/^\/s\/(\d+)\.bin$/))) return ix.structures.has(Number(m[1])) ? gzipped({ v: 1, g: ix.structures.get(Number(m[1])) }) : notFound();
    return notFound();
  }
  if (host === GAMES_DB_HOST) {
    const d = gamesDb();
    if (path === '/manifest.json') return json(d.manifest);
    if ((m = path.match(/^\/names\/([a-z0-9_]{2})\.bin$/))) return d.names.has(m[1]) ? gzipped(d.names.get(m[1])) : notFound();
    if ((m = path.match(/^\/games\/(\d+)\.bin$/))) return d.buckets.has(Number(m[1])) ? gzipped(d.buckets.get(Number(m[1]))) : notFound();
    return notFound();
  }
  if (host === VIDEOS_HOST) return url.pathname.startsWith('/v1/') ? (await import('./videos')).videoProgram(url) : undefined;
  if (host === 'tablebase.lichess.ovh') {
    const pos = posFromFen(q.get('fen') ?? '');
    if (!pos) return json({ error: 'Invalid fen' }, 400);
    if (pieceCount(pos) > 7) return json({ error: 'Too many pieces' }, 400);
    return json(fakeTablebase(pos));
  }
  if (host === 'explorer.lichess.org') {
    const fen = q.get('fen') ?? makeFen(startPos().toSetup());
    if (path === '/masters' || path === '/lichess') return json(explorer(fen, path === '/masters' ? 'masters' : 'lichess'));
    if ((m = path.match(/^\/masters\/pgn\/(.+)$/))) {
      const pgn = pgnOf(decodeURIComponent(m[1]));
      return pgn ? text(pgn, 'application/x-chess-pgn') : notFound();
    }
    return notFound();
  }
  if (host === 'lichess.org') {
    // Cloud eval: never there (Stockfish in the page answers instead, as for an uncommon position).
    if (path === '/api/cloud-eval') return json({ error: 'No cloud evaluation available for that position' }, 404);
    if ((m = path.match(/^\/game\/export\/(.+)$/))) {
      const pgn = pgnOf(decodeURIComponent(m[1]));
      return pgn ? text(pgn, 'application/x-chess-pgn') : notFound();
    }
    const glicko = { rating: 1612, deviation: 74, provisional: false };
    if (path.startsWith('/api/puzzle/batch/')) {
      if ((init.method ?? 'GET').toUpperCase() === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as { solutions?: { id: string; win: boolean }[] };
        return json({ rounds: (body.solutions ?? []).map((s) => ({ id: s.id, win: s.win, ratingDiff: s.win ? 7 : -9 })), glicko, puzzles: [] });
      }
      const nb = Math.max(1, Math.min(50, Number(q.get('nb') ?? 10)));
      // (A theme has puzzles of its own, not the mix's again: the same positions under other ids.)
      const theme = decodeURIComponent(path.slice('/api/puzzle/batch/'.length));
      const of = theme === 'mix' ? PUZZLES : PUZZLES.map((p) => ({ ...p, puzzle: { ...p.puzzle, id: `${p.puzzle.id}-${theme}`, themes: [theme, ...p.puzzle.themes] } }));
      return json({ puzzles: Array.from({ length: nb }, (_, i) => of[i % of.length]), glicko });
    }
    if (path === '/api/streak') return json({ ...PUZZLES[0], streak: PUZZLES.map((p) => p.puzzle.id).join(' ') });
    if ((m = path.match(/^\/api\/puzzle\/([^/]+)$/))) {
      const p = PUZZLES.find((x) => x.puzzle.id === decodeURIComponent(m![1]));
      return p ? json(p) : notFound();
    }
    // Your account (only the made-up one: anyone else's goes to Lichess).
    if (path === `/api/games/user/${YOU}`) {
      const since = Number(q.get('since') ?? 0);
      const until = Number(q.get('until') ?? Infinity);
      const games = yourGames()
        .games.map((g) => g.game)
        .filter((g) => g.source === 'lichess' && g.playedAt >= since && g.playedAt <= until)
        .sort((a, b) => (q.get('sort') === 'dateAsc' ? a.playedAt - b.playedAt : b.playedAt - a.playedAt));
      return text(games.map((g) => JSON.stringify(lichessExport(g))).join('\n') + (games.length ? '\n' : ''), 'application/x-ndjson');
    }
    if (path === `/api/user/${YOU}`)
      return json({ id: YOU, username: YOU, perfs: { blitz: { rating: 1716, games: 412 }, rapid: { rating: 1788, games: 133 }, classical: { rating: 1802, games: 0 }, puzzle: { rating: 1612, games: 950 } } });
    return undefined;
  }
  if (host === 'api.chess.com') {
    const base = `/pub/player/${YOU}`;
    const mine = yourGames().games.map((g) => g.game).filter((g) => g.source === 'chesscom');
    if (path === `${base}/games/archives`) return json({ archives: [...new Set(mine.map((g) => monthOf(g.playedAt)))].sort().map((mo) => `https://api.chess.com${base}/games/${mo}`) });
    if ((m = path.match(new RegExp(`^${base.replace('.', '\\.')}/games/(\\d{4}/\\d{2})$`)))) return json({ games: mine.filter((g) => monthOf(g.playedAt) === m![1]).map(chesscomGame) });
    if (path === `${base}/stats`) return json({ chess_rapid: { last: { rating: 1745, date: 0, rd: 50 } }, chess_blitz: { last: { rating: 1690, date: 0, rd: 50 } } });
    return undefined;
  }
  return undefined;
}
