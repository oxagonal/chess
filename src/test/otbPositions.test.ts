import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { codeUci, moveCode, runPositions } from '../../gamesdb/positions';
import { START_KEY, playSan, startPos, keyOf } from '../lib/chess';
import { decodeMoves } from '../lib/gamesdb';
import { gameStructures } from '../lib/structureKey';
import { positionHash, ratingBand, shardOf, statsOf, structureFileOf, type PositionShard, type StructureFile } from '../lib/otbExplorer';

const NAJDORF = 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be2 e5 Nb3 Be7 O-O O-O Be3 Be6 Qd2 Nbd7 a4 Rc8 a5 Qc7 Rfd1 Rfd8 f3 h6 Kh1 Nf8';

function movetext(sans: string, result: string): string {
  return (
    sans
      .split(' ')
      .map((s, i) => (i % 2 ? s : `${i / 2 + 1}. ${s}`))
      .join(' ') + ` ${result}`
  );
}
const game = (tags: Record<string, string>, sans: string) =>
  Object.entries(tags)
    .map(([k, v]) => `[${k} "${v}"]`)
    .join('\n') + `\n\n${movetext(sans, tags.Result)}\n`;

const keyAfter = (sans: string) => {
  let pos = startPos();
  for (const s of sans.split(' ').filter(Boolean)) pos = playSan(pos, s)!.pos;
  return keyOf(pos);
};

describe('the over-the-board explorer exporter', () => {
  it('packs moves in 15 bits and back', () => {
    for (const uci of ['e2e4', 'e1g1', 'e8c8', 'a7a8q', 'h2h1n', 'b7c8r', 'g2g1b']) expect(codeUci(moveCode(uci))).toBe(uci);
  });

  it('counts each position’s moves by rating, years and time control, and files strong games by structure', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'otbpos-'));
    try {
      const strong = { Event: 'Open A', Date: '2018.06.01', WhiteElo: '2310', BlackElo: '2290' };
      const pgn = [
        game({ ...strong, White: 'Alpha, Ann', Black: 'Beta, Bo', Result: '1-0' }, NAJDORF),
        game({ ...strong, White: 'Gamma, Cy', Black: 'Delta, Di', Result: '1/2-1/2' }, NAJDORF),
        game({ ...strong, White: 'Eps, Ed', Black: 'Zeta, Zo', Result: '0-1' }, NAJDORF),
        // Unrated rapid from 2023: counted, not in the structure index.
        game({ Event: 'Club rapid', Date: '2023.03.04', White: 'Eta', Black: 'Theta', TimeControl: '900+10', Result: '1-0' }, 'd4 d5 c4 e6'),
        // Left out: no result, and a set-up position.
        game({ Event: 'X', Date: '2020.01.01', White: 'Iota', Black: 'Kappa', Result: '*' }, 'e4 e5'),
        game({ Event: 'X', Date: '2020.01.01', White: 'Lambda', Black: 'Mu', Result: '1-0', SetUp: '1', FEN: '8/8/8/8/8/8/8/K6k w - - 0 1' }, 'Kb1'),
      ].join('\n');
      writeFileSync(join(dir, 'in.pgn'), pgn);
      const out = join(dir, 'out');
      const logs: string[] = [];
      const m = await runPositions({ inputs: [join(dir, 'in.pgn')], out, release: '2026-11-11', log: (s) => logs.push(s) });
      expect(m).toMatchObject({ games: 4, structureGames: 3, maxPly: 30, minGames: 3, shards: 8192, structureFiles: 4096 });
      expect(logs.join('\n')).toMatch(/2 skipped/);

      const read = <T,>(p: string) => JSON.parse(gunzipSync(readFileSync(join(out, p))).toString('utf8')) as T;
      const movesAt = (key: string) => {
        const hash = positionHash(key);
        return read<PositionShard>(`p/${shardOf(hash)}.bin`).p[hash];
      };

      // The start: 1.e4 three times (won, drawn, lost), 1.d4 once.
      const start = statsOf(START_KEY, movesAt(START_KEY), { ratings: [], years: [], times: [] });
      expect(start.moves.map((mv) => [mv.san, mv.white, mv.draws, mv.black])).toEqual([
        ['e4', 1, 1, 1],
        ['d4', 1, 0, 0],
      ]);
      // Filtered: the 2200s, classical.
      const filtered = statsOf(START_KEY, movesAt(START_KEY), { ratings: [ratingBand(2310, 2290)], years: [], times: ['classical'] });
      expect(filtered.moves.map((mv) => mv.san)).toEqual(['e4']);
      expect(statsOf(START_KEY, movesAt(START_KEY), { ratings: [], years: [], times: ['rapid'] }).moves.map((mv) => mv.san)).toEqual(['d4']);
      // Castling is stored as the king's move; the 30th ply is the last one counted; rare positions are left out.
      expect(movesAt(keyAfter('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be2 e5 Nb3 Be7'))?.[0][0]).toBe('e1g1');
      expect(movesAt(keyAfter(NAJDORF.split(' ').slice(0, 29).join(' ')))?.[0][0]).toBe('d7f8');
      expect(movesAt(keyAfter('d4'))).toBeUndefined();

      // The structure index: the three strong games, at their main structure.
      const main = gameStructures(NAJDORF.split(' ')).main!;
      const file = read<StructureFile>(`s/${structureFileOf(main.key)}.bin`);
      const entries = file.g.filter((g) => g[0] === main.key);
      expect(entries.map((g) => [g[1], g[2], g[6], g[7]]).sort()).toEqual([
        ['Alpha, Ann', 'Beta, Bo', 1, main.ply],
        ['Eps, Ed', 'Zeta, Zo', 2, main.ply],
        ['Gamma, Cy', 'Delta, Di', 3, main.ply],
      ]);
      expect(decodeMoves(entries[0][9]).join(' ')).toBe(NAJDORF);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
