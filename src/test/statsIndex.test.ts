import { describe, expect, it } from 'vitest';
import { makeSan } from 'chessops/san';
import { playSan, startPos, START_KEY, type Color } from '../lib/chess';
import { GameStatsIndex } from '../lib/mygames';
import type { PositionStats, StoredGame } from '../lib/types';

/** The index as it was first written (maps of objects, keyed by FEN): what the compact one must match. */
function reference(games: StoredGame[], color?: Color, maxPly = 40) {
  const stats = new Map<string, { total: number; white: number; draws: number; black: number; last: number; moves: Map<string, { san: string; uci: string; white: number; draws: number; black: number; lastPlayed?: number }> }>();
  for (const g of games) {
    if (color && g.userColor !== color) continue;
    const w = g.result === '1-0' ? 1 : 0;
    const b = g.result === '0-1' ? 1 : 0;
    const d = g.result === '1/2-1/2' ? 1 : 0;
    let pos = startPos();
    let key = START_KEY;
    for (let i = 0; i < Math.min(maxPly, g.sans.length); i++) {
      const played = playSan(pos, g.sans[i]);
      if (!played) break;
      let s = stats.get(key);
      if (!s) stats.set(key, (s = { total: 0, white: 0, draws: 0, black: 0, last: 0, moves: new Map() }));
      s.total++;
      s.white += w;
      s.black += b;
      s.draws += d;
      s.last = Math.max(s.last, g.playedAt || 0);
      let ms = s.moves.get(played.san);
      if (!ms) s.moves.set(played.san, (ms = { san: played.san, uci: played.uci, white: 0, draws: 0, black: 0 }));
      ms.white += w;
      ms.black += b;
      ms.draws += d;
      if (g.playedAt) ms.lastPlayed = Math.max(ms.lastPlayed ?? 0, g.playedAt);
      pos = played.pos;
      key = played.key;
    }
  }
  return {
    keys: [...stats.keys()],
    get(key: string): PositionStats | undefined {
      const s = stats.get(key);
      if (!s) return undefined;
      const moves = [...s.moves.values()].sort((a, b) => b.white + b.draws + b.black - (a.white + a.draws + a.black));
      return { total: s.total, white: s.white, draws: s.draws, black: s.black, moves, ...(s.last ? { lastPlayed: s.last } : {}) };
    },
  };
}

/** Random games that share openings (so positions repeat and transpose), with pawn pushes for en passant. */
function randomGames(n: number, seed = 7): StoredGame[] {
  let s = seed;
  const rnd = () => (s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
  const out: StoredGame[] = [];
  for (let gi = 0; gi < n; gi++) {
    const pos = startPos();
    const sans: string[] = [];
    for (let i = 0; i < 50; i++) {
      const moves: { from: number; to: number; pawn: boolean }[] = [];
      for (const [from, dests] of pos.allDests()) for (const to of dests) moves.push({ from, to, pawn: pos.board.pawn.has(from) });
      if (!moves.length) break;
      const pawns = moves.filter((m) => m.pawn);
      const pick = i < 6 ? moves[Math.floor(rnd() * Math.min(3, moves.length))] : pawns.length && rnd() < 0.5 ? pawns[Math.floor(rnd() * pawns.length)] : moves[Math.floor(rnd() * moves.length)];
      const m = { from: pick.from, to: pick.to, ...(pos.board.pawn.has(pick.from) && (pick.to >> 3 === 7 || pick.to >> 3 === 0) ? { promotion: 'queen' as const } : {}) };
      sans.push(makeSan(pos, m));
      pos.play(m);
    }
    const results = ['1-0', '0-1', '1/2-1/2', '*'] as const;
    out.push({
      id: String(gi),
      source: 'lichess',
      account: 'x',
      url: '',
      white: 'a',
      black: 'b',
      userColor: gi % 3 ? 'white' : 'black',
      result: results[gi % 4],
      timeClass: 'blitz',
      rated: true,
      playedAt: gi % 5 ? 1_700_000_000_000 + gi * 1000 : 0,
      sans,
    });
  }
  return out;
}

describe('GameStatsIndex', () => {
  const games = randomGames(400);

  it('counts every position and move as the plain version did', () => {
    for (const color of [undefined, 'white', 'black'] as const) {
      const ref = reference(games, color);
      const idx = new GameStatsIndex(games, { color });
      expect(idx.positions).toBe(ref.keys.length);
      for (const key of ref.keys) expect(idx.get(key)).toEqual(ref.get(key));
    }
  });

  it('meets transpositions and tells en passant apart only when the capture is legal', () => {
    const g = (line: string, i: number): StoredGame => ({ ...games[0], id: `t${i}`, userColor: 'white', result: '1-0', sans: line.split(' ') });
    const lines = ['Nf3 d5 d4 Nf6', 'd4 d5 Nf3 e6', 'e4 a6 e5 d5', 'e4 d5 e5 a6', 'e4 Nf6 e5 d5'];
    const ref = reference(lines.map(g));
    const idx = new GameStatsIndex(lines.map(g));
    expect(idx.positions).toBe(ref.keys.length);
    for (const key of ref.keys) expect(idx.get(key)).toEqual(ref.get(key));
    // After 1.Nf3 d5 2.d4 and 1.d4 d5 2.Nf3: one position, two games.
    expect(idx.get('rnbqkbnr/ppp1pppp/8/3p4/3P4/5N2/PPP1PPPP/RNBQKB1R b KQkq -')?.total).toBe(2);
  });

  it('adds games later, and in slices, to the same counts', async () => {
    const ref = reference(games, 'white');
    const later = new GameStatsIndex(games.slice(0, 150), { color: 'white' });
    later.add(games.slice(150));
    const sliced = await GameStatsIndex.build(games, { color: 'white' });
    for (const key of ref.keys) {
      expect(later.get(key)).toEqual(ref.get(key));
      expect(sliced.get(key)).toEqual(ref.get(key));
    }
  });

  it('knows nothing of a position no game reached', () => {
    const idx = new GameStatsIndex(games);
    expect(idx.get('8/8/8/8/8/8/8/K6k w - -')).toBeUndefined();
    expect(idx.get('not a fen')).toBeUndefined();
  });
});
