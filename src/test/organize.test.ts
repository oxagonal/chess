import { describe, expect, it } from 'vitest';
import openings from '../data/openings.json';
import { RepGraph } from '../lib/graph';
import { movesFromLines } from '../lib/lines';
import { buildOpeningIndex } from '../lib/openingNames';
import { organize, SEVERAL_OPENINGS } from '../lib/organize';
import type { Chapter } from '../lib/types';
import type { Color } from '../lib/chess';

const names = buildOpeningIndex(openings as [string, string, string][]);

const make = (list: { name: string; color: Color; lines: string[] }[]) => {
  const chapters: Chapter[] = list.map((c, i) => ({ id: `c${i}`, name: c.name, color: c.color, createdAt: 1, updatedAt: 1 }));
  const graphs = new Map(list.map((c, i) => [`c${i}`, new RepGraph(c.color, movesFromLines(`c${i}`, c.color, c.lines))]));
  return { chapters, graphs };
};

describe('organizing chapters', () => {
  it('groups White by first move, then by opening family in ECO order', () => {
    const { chapters, graphs } = make([
      { name: 'Catalan Opening: Open Defense', color: 'white', lines: ['d4 Nf6 c4 e6 g3 d5 Bg2 dxc4 Nf3'] },
      { name: 'Catalan Opening: Closed', color: 'white', lines: ['d4 Nf6 c4 e6 g3 d5 Bg2 Be7 Nf3'] },
      { name: 'Italian', color: 'white', lines: ['e4 e5 Nf3 Nc6 Bc4 Bc5 c3', 'e4 e5 Nf3 Nc6 Bc4 Nf6 d3'] },
      { name: 'Caro-Kann Exchange', color: 'white', lines: ['e4 c6 d4 d5 exd5 cxd5 Bd3'] },
    ]);
    const out = organize(chapters, graphs, names, 'white');
    expect(out.map((g) => g.firstMove)).toEqual(['1.e4', '1.d4']);
    // Caro-Kann (B1x) before Italian (C5x).
    expect(out[0].families.map((f) => f.family)).toEqual(['Caro-Kann Defense', 'Italian Game']);
    const catalan = out[1].families.find((f) => f.family === 'Catalan Opening')!;
    expect(catalan.chapters.map((c) => c.info.short).sort()).toEqual(['Closed', 'Open Defense']);
  });

  it("puts an opening's catch-all in its folder, last, however mixed its lines are", () => {
    const { chapters, graphs } = make([
      { name: 'Fried Liver', color: 'white', lines: ['e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Nxd5 Nxf7'] },
      { name: 'Giuoco Pianissimo', color: 'white', lines: ['e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 c3'] },
      // 3...Be7 is the Hungarian Defense, 3...h6 and 3...g6 other names: no one family has most of it.
      { name: 'Italian Game: Other Lines', color: 'white', lines: ['e4 e5 Nf3 Nc6 Bc4 Be7 d4', 'e4 e5 Nf3 Nc6 Bc4 h6 d4', 'e4 e5 Nf3 Nc6 Bc4 g6 d4', 'e4 e5 Nf3 Nc6 Bc4 Nd4 Nxd4'] },
    ]);
    const italian = organize(chapters, graphs, names, 'white')[0].families.find((f) => f.family === 'Italian Game')!;
    expect(italian.chapters.map((c) => c.info.short)).toEqual(['Giuoco Pianissimo', 'Fried Liver', 'Other Lines']);
  });

  it('groups Black by what you meet, and a mixed chapter as several openings', () => {
    const { chapters, graphs } = make([
      { name: 'Four Knights', color: 'black', lines: ['e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6 Nc3 Nf6'] },
      { name: 'Alapin', color: 'black', lines: ['e4 c5 c3 d5 exd5 Qxd5 d4 Nf6'] },
      { name: 'Semi-Slav', color: 'black', lines: ['d4 d5 c4 c6 Nf3 Nf6 Nc3 e6'] },
      { name: 'Everything', color: 'black', lines: ['e4 c5 Nf3 e6', 'd4 Nf6 c4 e6 Nc3 Bb4', 'c4 e5'] },
    ]);
    const out = organize(chapters, graphs, names, 'black');
    const e4 = out.find((g) => g.firstMove === 'vs 1.e4')!;
    expect(e4.families.map((f) => [f.family, f.chapters.length])).toEqual([['Sicilian Defense', 2]]);
    // Inside its family a chapter drops the family's name: "Sicilian Defense — other lines" → "Other lines".
    const { chapters: c2, graphs: g2 } = make([{ name: 'Sicilian Defense — other lines', color: 'black', lines: ['e4 c5 d4 cxd4 c3'] }]);
    expect(organize(c2, g2, names, 'black')[0].families[0].chapters[0].info.short).toBe('Other lines');
    expect(out.find((g) => g.firstMove === 'vs 1.d4')!.families[0].family).toBe('Semi-Slav Defense');
    const mixed = out.find((g) => g.families.some((f) => f.family === SEVERAL_OPENINGS));
    expect(mixed?.firstMove).toBe('Several first moves');
  });

  it("files Black's chapters under their opening's first move, however the lines get there", () => {
    const { chapters, graphs } = make([
      { name: 'Slav Defense', color: 'black', lines: ['c4 c6 d4 d5 Nf3 Nf6', 'c4 c6 d4 d5 Nc3 Nf6'] },
      { name: 'Semi-Slav Defense Accepted', color: 'black', lines: ['Nf3 d5 d4 Nf6 c4 c6 Nc3 e6 Bg5 dxc4'] },
      { name: 'Slav Defense: Quiet Variation', color: 'black', lines: ['d4 d5 c4 c6 Nf3 Nf6 e3'] },
      { name: 'Accelerated Panov', color: 'black', lines: ['c4 c6 e4 d5 exd5 cxd5'] },
      { name: 'Caro-Kann Exchange', color: 'black', lines: ['e4 c6 d4 d5 exd5 cxd5'] },
      { name: 'English Opening: Caro-Kann Defensive System', color: 'black', lines: ['c4 c6 g3 d5'] },
    ]);
    const out = organize(chapters, graphs, names, 'black');
    const group = (title: string) => out.find((g) => g.families.some((f) => f.chapters.some((c) => c.chapter.name === title)))!.firstMove;
    expect(group('Slav Defense')).toBe('vs 1.d4');
    expect(group('Semi-Slav Defense Accepted')).toBe('vs 1.d4');
    expect(group('Slav Defense: Quiet Variation')).toBe('vs 1.d4');
    // 1.c4 c6 2.e4 is a Caro-Kann (the Accelerated Panov): with the Caro-Kann.
    expect(group('Accelerated Panov')).toBe('vs 1.e4');
    expect(group('English Opening: Caro-Kann Defensive System')).toBe('vs 1.c4');
    const d4 = out.find((g) => g.firstMove === 'vs 1.d4')!;
    // (Lichess names the accepted Semi-Slav as a family of its own.)
    expect(d4.families.map((f) => [f.family, f.chapters.length])).toEqual([
      ['Slav Defense', 2],
      ['Semi-Slav Defense Accepted', 1],
    ]);
    // White: the move you play, as before.
    const w = make([{ name: 'Slav via Nf3', color: 'white', lines: ['Nf3 d5 d4 Nf6 c4 c6'] }]);
    expect(organize(w.chapters, w.graphs, names, 'white')[0].firstMove).toBe('1.Nf3');
  });
});

describe('a chapter named for its opening', () => {
  it('goes with the opening its name points to, whatever else its lines meet', () => {
    const { chapters, graphs } = make([
      {
        name: 'Jobava London',
        color: 'white',
        lines: ['d4 d5 Nc3 Nf6 Bf4 e6 e3', 'd4 Nf6 Nc3 d5 Bf4 c5 e3', 'd4 Nf6 Nc3 g6 e4 d6 Be3', 'd4 Nf6 Nc3 e6 e4 d5 e5', 'd4 Nf6 Nc3 c5 d5 d6 e4', 'd4 e6 c4 Nf6 Nc3', 'd4 f5 Nc3 Nf6 Bg5'],
      },
    ]);
    const fam = organize(chapters, graphs, names, 'white')[0].families[0];
    expect(fam.family).toBe('Rapport-Jobava System');
    expect(fam.eco).toBe('D01');
  });
});

describe("a chapter's opening, named another way", () => {
  it('is where its name points when its lines go every way', async () => {
    const { chapterPosition } = await import('../lib/chapters');
    const g = new RepGraph('white', movesFromLines('j', 'white', ['d4 d5 Nc3 Nf6 Bf4 e6 e3', 'd4 Nf6 Nc3 d5 Bf4 c5 e3', 'd4 Nf6 Nc3 g6 e4 d6 Be3', 'd4 Nf6 Nc3 e6 e4 d5 e5', 'd4 Nf6 Nc3 c5 d5 d6 e4', 'd4 e6 c4 Nf6 Nc3', 'd4 f5 Nc3 Nf6 Bg5']));
    expect(chapterPosition(g, names, 'Jobava London').moves.map((m) => m.san).join(' ')).toBe('d4 d5 Nc3 Nf6 Bf4');
  });
});
