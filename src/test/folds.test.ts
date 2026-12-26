import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, openDb } from '../db/db';
import { setFold } from '../db/folds';
import { playSan, startPos } from '../lib/chess';
import { afterMove, foldHref, gameFoldId, lineOf, linesFoldId } from '../lib/folds';
import { exportBackup, importBackup } from '../services/backup';
import { syncOnce } from '../services/cloudSync';
import type { Transport } from '../services/syncFiles';
import type { SyncDoc } from '../lib/syncMerge';
import type { Fold } from '../lib/types';

const SANS = ['e4', 'c5', 'Nf3'];
const KEY = SANS.reduce<{ pos: ReturnType<typeof startPos>; key: string }>((at, san) => playSan(at.pos, san)!, { pos: startPos(), key: '' }).key;
const ID = linesFoldId('black', KEY);
const fold: Omit<Fold, 'id' | 'createdAt'> = { fen: KEY, orientation: 'black', lastMove: 'g1f3', after: afterMove(SANS), lines: { color: 'black', chapterId: 'ch1', sans: SANS } };

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe('a folded corner, to come back to a position', () => {
  it('says the move it comes after', () => {
    expect(afterMove(SANS)).toBe('2.Nf3');
    expect(afterMove(SANS.slice(0, 2))).toBe('1...c5');
    expect(afterMove([])).toBe('the start');
  });

  it('opens your lines in their chapter, or in all of the color once the chapter is gone', () => {
    const f = { ...fold, id: ID, createdAt: 1 };
    expect(foldHref(f, new Set(['ch1']))).toBe('#/repertoire/ch1?line=e4+c5+Nf3');
    expect(foldHref(f, new Set())).toBe('#/repertoire/black?line=e4+c5+Nf3');
    expect(foldHref({ ...f, lines: { color: 'white', sans: SANS } }, new Set(['ch1']))).toBe('#/repertoire/white?line=e4+c5+Nf3');
  });

  it('opens a game at the position, or in the line tried there', () => {
    const at = (game: Fold['game']) => new URLSearchParams(foldHref({ ...fold, lines: undefined, id: 'x', createdAt: 1, game }, new Set()).split('?')[1]);
    expect(at({ id: 'g/1', ply: 24 }).get('ply')).toBe('24');
    expect(lineOf(at({ id: 'g/1', ply: 24 }).get('line'))).toBeUndefined();
    expect(lineOf(at({ id: 'g/1', ply: 24, line: { id: 'a.b', at: 3 } }).get('line'))).toEqual({ id: 'a.b', at: 3 });
    expect(foldHref({ ...fold, id: 'x', createdAt: 1, game: { id: 'g/1', ply: 24 } }, new Set())).toMatch(/^#\/games\/g%2F1\?/);
  });

  it('is kept apart by game position, and by the line tried', () => {
    expect(new Set([gameFoldId('g', 3), gameFoldId('g', 4), gameFoldId('g', 3, { id: 'l', at: 1 }), gameFoldId('g', 3, { id: 'l', at: 2 }), gameFoldId('h', 3)]).size).toBe(5);
  });

  it('folds and unfolds', async () => {
    await setFold(ID, fold);
    expect(await db.folds.get(ID)).toMatchObject({ after: '2.Nf3', orientation: 'black' });
    await setFold(ID, undefined);
    expect(await db.folds.count()).toBe(0);
  });

  it('is in backups', async () => {
    await setFold(ID, fold);
    const file = await exportBackup();
    await setFold(ID, undefined);
    await importBackup(file);
    expect(await db.folds.get(ID)).toMatchObject({ fen: KEY });
  });

  it('syncs, folded and unfolded', async () => {
    let doc: SyncDoc | null = null;
    let version = 0;
    const remote: Transport = {
      read: async () => ({ version: doc ? String(version) : null, doc }),
      latestVersion: async () => (doc ? String(version) : null),
      write: async (d) => {
        doc = structuredClone(d);
        return String(++version);
      },
    };
    const phone = openDb(`phone-${Math.random()}`);
    await setFold(ID, fold);
    await syncOnce(db, remote);
    await syncOnce(phone, remote);
    expect(await phone.folds.get(ID)).toMatchObject({ after: '2.Nf3' });
    await phone.folds.delete(ID);
    await syncOnce(phone, remote);
    await syncOnce(db, remote);
    expect(await db.folds.count()).toBe(0);
    phone.close();
    await phone.delete();
  });
});
