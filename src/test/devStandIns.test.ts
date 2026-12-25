/**
 * The dev server's stand-ins (src/dev): they stay out of the app, their made-up data is what the phone check
 * needs (your structures among the strong games, a consistent tablebase), each site's answer reads back with the
 * app's own parsers, and the sample profile seeds once.
 */
import 'fake-indexeddb/auto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeFen } from 'chessops/fen';
import { answer } from '../dev/answers';
import { fakeOutcome, fakeReview, fakeTablebase, OPENINGS, pieceCount, positionsOf, PUZZLES, strongGames, structureEntry, YOU, yourGames } from '../dev/fixtures';
import { db } from '../db/db';
import { POSITIONAL_KV } from '../lib/positionalProject';
import { decodeMoves, type GameBucket, type NameEntry } from '../lib/gamesdb';
import { gameStructures, structureKey } from '../lib/structureKey';
import { matchStructure } from '../lib/structureSearch';
import { structureFileOf, type StructureFile } from '../lib/otbExplorer';
import { outcomeOf, type TbAnswer } from '../lib/endgame';
import { gamePoints, replayOf } from '../lib/winback';
import { kindsOver, settle, tellGameSlips } from '../lib/slipKinds';
import { parseLichessGame, type LichessGameJson } from '../lib/importers/lichess';
import { parseChessComGame, type ChessComGameJson } from '../lib/importers/chesscom';
import { puzzleStart } from '../lib/puzzle';
import { playUci } from '../lib/chess';

const gunzip = async <T,>(res: Response) => JSON.parse(await new Response(res.body!.pipeThrough(new DecompressionStream('gzip'))).text()) as T;
const get = async (url: string, init?: RequestInit) => (await answer(new URL(url), init))!;

describe('the stand-ins stay out of the app', () => {
  it('nothing outside src/dev (and the tests) imports it', () => {
    const src = join(__dirname, '..');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) {
          if (f !== 'dev' && f !== 'test') walk(p);
        } else if (/\.tsx?$/.test(f)) files.push(p);
      }
    };
    walk(src);
    expect(files.length).toBeGreaterThan(100);
    const importsDev = files.filter((f) => /(from|import)\s*\(?\s*['"](\.\.?\/)+dev\//.test(readFileSync(f, 'utf8')));
    expect(importsDev).toEqual([]);
  });
});

describe('the made-up games', () => {
  it('your games reach the strong games’ structures', () => {
    const entries = strongGames().map(structureEntry).filter((e) => !!e);
    expect(entries.length).toBe(strongGames().length);
    const { games } = yourGames();
    for (const g of games.slice(0, -1)) {
      const pos = positionsOf(g.game.sans)[36];
      const matches = matchStructure(entries, structureKey(pos), pos);
      // (Some of the made-up games fianchetto where yours don't: near variants since a fianchetto counts.)
      expect(matches.filter((m) => !m.distance).length).toBeGreaterThanOrEqual(5);
      expect(matches.some((m) => m.distance > 0)).toBe(true);
      expect(gameStructures(g.game.sans).main!.key).toBe(structureKey(pos));
    }
  });

  it('the endgame game has 8 pieces with a capture into the tablebase, then 7 or fewer with you to move', () => {
    const { games, endgame } = yourGames();
    const pos = positionsOf(games[games.length - 1].game.sans);
    expect(pieceCount(pos[endgame.eight])).toBe(8);
    expect(pieceCount(pos[endgame.seven])).toBe(7);
    expect(pieceCount(pos[endgame.drill])).toBeLessThanOrEqual(7);
    expect(pos[endgame.drill].turn).toBe('white');
    expect(fakeOutcome(pos[endgame.drill])).not.toBe('loss');
  });

  it('the made-up tablebase never has a move better than the position', () => {
    const { games, endgame } = yourGames();
    const pos = positionsOf(games[games.length - 1].game.sans);
    for (const p of pos.slice(endgame.seven, endgame.seven + 12)) {
      if (p.isEnd()) continue;
      const tb = fakeTablebase(p);
      const mine = outcomeOf(tb.category)!;
      const rank = { loss: 0, draw: 1, win: 2 };
      for (const m of tb.moves) {
        const theirs = outcomeOf(m.category)!;
        const forMe = theirs === 'win' ? 'loss' : theirs === 'loss' ? 'win' : 'draw';
        expect(rank[forMe]).toBeLessThanOrEqual(rank[mine]);
      }
    }
  });

  it('your middlegame slips are one of each kind, as the made-up review makes them (one with no line), and ten of them tagged', () => {
    const rows = yourGames().games.map((g) => {
      const game = { ...g.game, review: fakeReview(g) };
      const replay = replayOf(game);
      const points = gamePoints(game, replay)!;
      const thinking = Object.fromEntries(g.mistakes.flatMap((ply, k) => (g.tags?.[k] && g.tags[k] !== 'card' ? [[String(ply), { reason: g.tags[k]! as never }]] : [])));
      return { game: { ...game, thinking }, points, told: tellGameSlips(replay, points.slips), g };
    });
    const missed = new Set(rows.flatMap((r) => r.g.mistakes.filter((_, k) => r.g.tags?.[k] === 'card').map((ply) => `g:${r.g.game.id}:${ply}`)));
    const k = kindsOver(rows, (id) => (missed.has(id) ? { reason: 'unseen', game: { kind: 'best' } as never } : undefined));
    expect(k.parts.map((p) => p.kind)).toEqual(['allowed', 'missed', 'miscalc', 'thrown', 'positional', 'unclear', 'untold']);
    for (const r of rows) r.g.mistakes.forEach((ply, i) => r.g.kinds?.[i] && r.g.kinds[i] !== 'thrown' && expect(r.told.get(ply), `${r.g.game.id} ${ply}`).toBe(r.g.kinds[i]));
    expect(k.agreement).toEqual({ agree: 7, tagged: 10 });
    expect(k.thrown?.gameId).toBe(yourGames().games[2].game.id);
    expect(k.parts.find((p) => p.kind === 'unclear')?.why).toEqual([expect.objectContaining({ reason: 'later', count: 1 })]);
    // The pawn-sized one: their first reply takes a pawn, and that's all its line loses.
    const r = rows.find((x) => x.g.rules?.includes('pawn'))!;
    const ply = r.g.mistakes[r.g.rules!.indexOf('pawn')];
    const replay = replayOf(r.game);
    const before = replay.positions[ply];
    const lost = settle(before, [replay.ucis[ply], ...replay.review!.lines![ply + 1]!], before.turn)!.material - settle(before, [], before.turn)!.material;
    expect([lost, r.told.get(ply)]).toEqual([-1, 'allowed']);
  });

  it('the puzzles play', () => {
    for (const p of PUZZLES) {
      const start = puzzleStart(p)!;
      expect(start).toBeTruthy();
      let at = start.pos;
      for (const uci of p.puzzle.solution) {
        const r = playUci(at, uci);
        expect(r, `${p.puzzle.id} ${uci}`).toBeTruthy();
        at = r!.pos;
      }
    }
  });
});

describe('the stand-ins answer in each site’s format', () => {
  it('the structure index: your structure’s file has its strong games', async () => {
    const manifest = await (await get('https://otbpositions.oxagon.workers.dev/manifest.json')).json();
    expect(manifest.structureGames).toBe(strongGames().length);
    const key = gameStructures(yourGames().games[0].game.sans).main!.key;
    const file = await gunzip<StructureFile>(await get(`https://otbpositions.oxagon.workers.dev/s/${structureFileOf(key)}.bin?r=fixture-1`));
    expect(file.g.filter((g) => g[0] === key).length).toBeGreaterThanOrEqual(6);
    expect(decodeMoves(file.g[0][9]).length).toBeGreaterThan(40);
    expect((await get('https://otbpositions.oxagon.workers.dev/s/1.bin')).status).toBe(404);
  });

  it('the games database: a player’s name, then their games', async () => {
    const names = await gunzip<NameEntry[]>(await get('https://otbdb.oxagon.workers.dev/names/br.bin'));
    const entry = names.find((n) => n[0] === 'Brightwater, Elias')!;
    expect(entry[2]).toBeGreaterThan(0);
    const bucket = await gunzip<GameBucket>(await get(`https://otbdb.oxagon.workers.dev/games/${entry[1] % 4}.bin`));
    expect(bucket.players[String(entry[1])].length).toBe(entry[2]);
  });

  it('the explorer, the tablebase and cloud eval', async () => {
    const fen = makeFen(positionsOf(OPENINGS.qgd.line.split(' '))[6].toSetup());
    const masters = await (await get(`https://explorer.lichess.org/masters?fen=${encodeURIComponent(fen)}&topGames=15`)).json();
    expect(masters.moves.length).toBeGreaterThan(1);
    expect(masters.topGames.length).toBeGreaterThan(5);
    const pgn = await (await get(`https://explorer.lichess.org/masters/pgn/${masters.topGames[0].id}`)).text();
    expect(pgn).toContain('[White "');
    const { endgame, games } = yourGames();
    const at = positionsOf(games[games.length - 1].game.sans)[endgame.drill];
    const tb = (await (await get(`https://tablebase.lichess.ovh/standard?fen=${encodeURIComponent(makeFen(at.toSetup()))}`)).json()) as TbAnswer;
    expect(tb.moves.length).toBeGreaterThan(0);
    expect((await get('https://lichess.org/api/cloud-eval?fen=x')).status).toBe(404);
  });

  it('imports for the made-up account read back with the app’s parsers', async () => {
    const ndjson = await (await get(`https://lichess.org/api/games/user/${YOU}?since=0`)).text();
    const lichess = ndjson.trim().split('\n').map((l) => parseLichessGame(JSON.parse(l) as LichessGameJson, YOU));
    const mine = yourGames().games.filter((g) => g.game.source === 'lichess');
    expect(lichess.map((g) => g?.id).sort()).toEqual(mine.map((g) => g.game.id).sort());
    expect(lichess[0]!.sans.length).toBeGreaterThan(40);
    const { archives } = await (await get(`https://api.chess.com/pub/player/${YOU}/games/archives`)).json();
    const month = await (await get(archives[0])).json();
    const chesscom = (month.games as ChessComGameJson[]).map((g) => parseChessComGame(g, YOU));
    expect(chesscom.length).toBeGreaterThan(0);
    expect(chesscom.every((g) => g && g.sans.length > 40)).toBe(true);
    // (Anyone else's account goes to the network.)
    expect(await answer(new URL('https://lichess.org/api/games/user/someone'))).toBeUndefined();
  });
});

describe('the sample profile', () => {
  it('seeds once: games with reviews, cards due, the endgame, the project, model games', async () => {
    const { seedSample } = await import('../dev/seed');
    const first = await seedSample();
    const again = await seedSample();
    expect(again.counts).toEqual(first.counts);
    const now = Date.now();
    expect((await db.games.toArray()).every((g) => g.review?.complete)).toBe(true);
    expect((await db.tacticCards.toArray()).filter((c) => c.due <= now).length).toBeGreaterThan(5);
    const drill = await db.endgames.get(first.drill);
    expect(drill?.tries).toBe(1);
    expect(((await db.kv.get(POSITIONAL_KV))?.value as { project?: unknown }).project).toBeTruthy();
    expect(await db.modelGames.get(first.modelGames.played)).toBeTruthy();
    expect(await db.modelGames.get(first.modelGames.chapter)).toBeTruthy();
  });
});
