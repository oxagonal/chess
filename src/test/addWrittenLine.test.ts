import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/db';
import { addWrittenLine } from '../db/noteLines';
import { addLine, createRepertoire, setMoveComment } from '../db/repertoire';
import { playSan, posFromFen, positionsOf, START_KEY } from '../lib/chess';
import { noteSegments, writtenLines } from '../lib/noteMoves';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

const MAIN = 'd4 d5 Bf4 Nf6 e3 c5 c3 Nc6'.split(' ');
const NOTE = 'Black would like ...Bf5 one day. Better first: 5.Nd2 cxd4 6.exd4 Bf5 with an easy game 7.Qb3 Qd7, and nothing is wrong.';

/** The moves of a line, as the chapter keeps them. */
function played(sans: readonly string[]) {
  let key = START_KEY;
  return sans.map((san) => {
    const r = playSan(posFromFen(key)!, san)!;
    const e = { fromKey: key, toKey: r.key, san: r.san, uci: r.uci };
    key = r.key;
    return e;
  });
}

/** The one line in the note on the main line's last move. */
function theLine() {
  const game = positionsOf(MAIN);
  const n = MAIN.length;
  const lines = writtenLines(noteSegments(NOTE, { bases: [game[n], game[n - 1]], basePlies: [n, n - 1], game }));
  expect(lines.map((l) => l.sans.join(' '))).toEqual(['Nd2 cxd4 exd4 Bf5 Qb3 Qd7']);
  return lines[0];
}

const movesOf = (repId: string) => db.moves.where('repId').equals(repId).toArray();

describe('a line in a note, added to the chapter', () => {
  it('adds the line with its words, trains your moves, and leaves the note and the plan alone', async () => {
    const rep = await createRepertoire('London', 'black');
    await addLine(rep.id, MAIN);
    const at = (await movesOf(rep.id)).find((m) => m.san === 'Nc6')!;
    await setMoveComment(at.id, NOTE);

    const { added } = await addWrittenLine(rep.id, theLine(), { train: true, way: [] });
    expect(added).toBe(6);
    const after = await movesOf(rep.id);
    const fresh = after.filter((m) => ['Nd2', 'cxd4', 'exd4', 'Bf5', 'Qb3', 'Qd7'].includes(m.san));
    expect(fresh).toHaveLength(6);
    expect(fresh.find((m) => m.san === 'Bf5')).toMatchObject({ comment: 'with an easy game', mine: true });
    expect(fresh.some((m) => m.noTrain)).toBe(false);
    expect((await db.moves.get(at.id))!.comment).toBe(NOTE);
  });

  it('keeps your moves out of training when asked, and undo takes back just what was added', async () => {
    const rep = await createRepertoire('London', 'black');
    await addLine(rep.id, MAIN);
    await addLine(rep.id, [...MAIN, 'Nd2', 'cxd4']);
    const before = await movesOf(rep.id);
    const cards = await db.cards.count();

    const { added, undo } = await addWrittenLine(rep.id, theLine(), { train: false, way: [] });
    expect(added).toBe(4);
    const fresh = (await movesOf(rep.id)).filter((m) => !before.some((b) => b.id === m.id));
    expect(fresh.filter((m) => m.mine).every((m) => m.noTrain)).toBe(true);
    expect((await movesOf(rep.id)).find((m) => m.san === 'cxd4')!.noTrain).toBeFalsy();

    await undo();
    const left = await movesOf(rep.id);
    expect(left.map((m) => `${m.san} ${m.comment ?? ''}`).sort()).toEqual(before.map((m) => `${m.san} ${m.comment ?? ''}`).sort());
    expect(await db.cards.count()).toBe(cards);
  });

  it("brings the way there to a chapter that doesn't have the position", async () => {
    const rep = await createRepertoire('Sidelines', 'black');
    await addLine(rep.id, ['d4', 'd5', 'Bf4']);
    const { added, undo } = await addWrittenLine(rep.id, theLine(), { train: true, way: played(MAIN) });
    expect(added).toBe(5 + 6);
    await undo();
    expect((await movesOf(rep.id)).map((m) => m.san).sort()).toEqual(['Bf4', 'd4', 'd5']);
  });
});
