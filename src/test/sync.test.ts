import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, openDb, type ChessDB } from '../db/db';
import { addLine, createRepertoire, deleteMove, deleteRepertoire, gradeCard, setMoveComment } from '../db/repertoire';
import { updateSettings } from '../db/settings';
import { Rating } from '../lib/srs';
import { mergeSync, emptySnapshot, rowKey, SYNC_TABLES, type Row, type SyncDoc, type SyncTable } from '../lib/syncMerge';
import { syncOnce } from '../services/cloudSync';
import { GistTransport, GitHubError, RemoteChangedError, decode, docGroups, encode, MANIFEST, type Transport } from '../services/gist';
import { exportBackup, importBackup } from '../services/backup';
import { markQuiet } from '../db/changes';
import { mergeSettings, patchSettings } from '../lib/settingsMerge';
import type { PlayerGame } from '../lib/types';

/** The synced copy, kept in memory (stands in for the gist). */
class MemoryRemote implements Transport {
  json: string | null = null;
  version = 0;
  writes = 0;
  async read() {
    return { version: this.json ? String(this.version) : null, doc: this.json ? (JSON.parse(this.json) as SyncDoc) : null };
  }
  async latestVersion() {
    return this.json ? String(this.version) : null;
  }
  async write(doc: SyncDoc, expected: string | null) {
    if ((await this.latestVersion()) !== expected) throw new RemoteChangedError();
    this.json = JSON.stringify(doc);
    this.version++;
    this.writes++;
    return String(this.version);
  }
  get doc(): SyncDoc {
    return JSON.parse(this.json!);
  }
}

let clock = 1_700_000_000_000;
const tick = (ms = 1000) => (clock += ms);

let phone: ChessDB;
let remote: MemoryRemote;

beforeEach(async () => {
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  await Promise.all(db.tables.map((t) => t.clear()));
  phone = openDb(`phone-${Math.random()}`);
  remote = new MemoryRemote();
});

afterEach(async () => {
  vi.restoreAllMocks();
  phone.close();
  await phone.delete();
});

/** A device's data, comparable across devices (review-log ids are per device). */
async function contents(d: ChessDB) {
  const out: Record<string, Row[]> = {};
  for (const t of SYNC_TABLES) {
    const rows = ((await d.table(t).toArray()) as Row[]).map((r) => {
      const { id, ...rest } = r;
      return t === 'reviewLog' ? rest : { id, ...rest };
    });
    out[t] = rows.sort((a, b) => (rowKey(t, a) < rowKey(t, b) ? -1 : 1));
  }
  return out;
}

const sync = async (d: ChessDB) => {
  tick();
  return syncOnce(d, remote);
};

describe('change tracking', () => {
  it('stamps every write with modifiedAt, except writes applying synced data', async () => {
    const rep = await createRepertoire('W', 'white');
    expect((await db.repertoires.get(rep.id))!.modifiedAt).toBe(clock);
    await addLine(rep.id, ['e4']);
    const [move] = await db.moves.toArray();
    tick();
    await setMoveComment(move.id, 'King pawn');
    expect((await db.moves.get(move.id))!.modifiedAt).toBe(clock);
    const [card] = await db.cards.toArray();
    tick();
    await gradeCard(card.id, Rating.Good, 'learn');
    expect((await db.cards.get(card.id))!.modifiedAt).toBe(clock);

    await db.transaction('rw', db.moves, async (tx) => {
      markQuiet(tx);
      await db.moves.put({ ...move, comment: 'from the phone', modifiedAt: 5 });
    });
    expect((await db.moves.get(move.id))!.modifiedAt).toBe(5);
  });
});

describe('merge', () => {
  const move = (id: string, extra: Row = {}) => ({ id, repId: 'r', fromKey: 'x', toKey: 'y', san: id, uci: '', mine: true, createdAt: 1, ...extra });

  it('keeps the newer copy of a row changed on both sides', () => {
    const rep = { id: 'r', name: 'R', color: 'white', createdAt: 1, updatedAt: 1 };
    const local = emptySnapshot();
    local.repertoires.set('r', rep);
    local.moves.set('a', move('a', { comment: 'mine', modifiedAt: 20 }));
    local.moves.set('b', move('b', { comment: 'old', modifiedAt: 10 }));
    const remoteDoc = mergeSync({ local: emptySnapshot(), remote: null, base: null, now: 0 }).doc;
    remoteDoc.tables.repertoires.rows = [rep];
    remoteDoc.tables.moves.rows = [move('a', { comment: 'theirs', modifiedAt: 10 }), move('b', { comment: 'new', modifiedAt: 30 }), move('c')];
    const r = mergeSync({ local, remote: remoteDoc, base: null, now: 100 });
    const byId = Object.fromEntries(r.doc.tables.moves.rows.map((m) => [m.id, m.comment]));
    expect(byId).toEqual({ a: 'mine', b: 'new', c: undefined });
    expect(r.puts.moves.map((m) => m.id).sort()).toEqual(['b', 'c']);
    expect(r.remoteChanged).toContain('moves');
  });

  it('merges a computer review from one device with "prep applied" from another', () => {
    const game = { id: 'g', playedAt: 1, sans: ['e4'] };
    const local = emptySnapshot();
    local.games.set('g', { ...game, review: { depth: 18, analyzedAt: 5, evals: [], best: [] }, modifiedAt: 5 });
    const doc = mergeSync({ local: emptySnapshot(), remote: null, base: null, now: 0 }).doc;
    doc.tables.games.rows = [{ ...game, prepApplied: true, modifiedAt: 9 }];
    const [merged] = mergeSync({ local, remote: doc, base: null, now: 10 }).doc.tables.games.rows;
    expect(merged.prepApplied).toBe(true);
    expect(merged.review.depth).toBe(18);
  });

  it("keeps a review done on the phone when the computer downloads the same game later", () => {
    const game = { id: 'g', playedAt: 1, sans: ['e4'] };
    // Reviewed on the phone at 5…
    const doc = mergeSync({ local: emptySnapshot(), remote: null, base: null, now: 0 }).doc;
    doc.tables.games.rows = [{ ...game, reviewedAt: 5, takeaways: 'Saw Bc3 too late', workOn: ['Tactics'], liveEvals: { '3': { cp: 20, depth: 20 } }, modifiedAt: 5 }];
    // …downloaded on the computer at 9, before it had synced: the newer copy, with none of it.
    const local = emptySnapshot();
    local.games.set('g', { ...game, liveEvals: { '7': { cp: -40, depth: 18 } }, modifiedAt: 9 });
    const [merged] = mergeSync({ local, remote: doc, base: null, now: 10 }).doc.tables.games.rows;
    expect(merged).toMatchObject({ reviewedAt: 5, takeaways: 'Saw Bc3 too late', workOn: ['Tactics'] });
    expect(Object.keys(merged.liveEvals).sort()).toEqual(['3', '7']);
    // Takeaways you cleared on the newer copy stay cleared.
    local.games.set('g', { ...game, takeaways: '', modifiedAt: 9 });
    expect(mergeSync({ local, remote: doc, base: null, now: 10 }).doc.tables.games.rows[0].takeaways).toBe('');
  });
});

describe('a sync gist GitHub won’t save to any more', () => {
  it('keeps what the gist had, and starts a fresh one as a first sync', async () => {
    const { GitHubError } = await import('../services/gist');
    const { GistRefusedError } = await import('../services/cloudSync');
    // The other device's card is in the gist; this device has a card of its own.
    await phone.players.put({ id: 'c-phone', name: 'From the phone', createdAt: clock });
    await sync(phone);
    await db.players.put({ id: 'c-here', name: 'From here', createdAt: clock });
    const full = Object.assign(Object.create(Object.getPrototypeOf(remote)), remote) as typeof remote;
    full.write = async () => {
      throw new GitHubError('GitHub refused (HTTP 403)', 403);
    };
    tick();
    await expect(syncOnce(db, full)).rejects.toBeInstanceOf(GistRefusedError);
    // The gist's card came down all the same.
    expect(await db.players.get('c-phone')).toBeDefined();
    // A fresh gist: everything here goes up, nothing counts as deleted.
    const fresh = new (Object.getPrototypeOf(remote).constructor as new () => typeof remote)();
    tick();
    await syncOnce(db, fresh);
    expect(fresh.doc.tables.players.rows.map((c) => c.id).sort()).toEqual(['c-here', 'c-phone']);
  });
});

describe('sync between two devices', () => {
  it('copies a repertoire to a new device and keeps both in step', async () => {
    const rep = await createRepertoire('Sicilian', 'black');
    await addLine(rep.id, ['e4', 'c5', 'Nf3', 'd6']);
    await sync(db);
    const first = await sync(phone);
    expect(first.received).toBeGreaterThan(0);
    expect(await contents(phone)).toEqual(await contents(db));

    // Train on the phone while adding a line on the computer.
    tick();
    const c5 = (await phone.cards.toArray()).find((c) => c.san === 'c5')!;
    await phone.cards.update(c5.id, { reps: 1, state: 2, lastReview: clock });
    await phone.reviewLog.add({ cardId: c5.id, color: 'black', rating: 3, state: 0, reviewedAt: clock, source: 'review' });
    tick();
    await addLine(rep.id, ['e4', 'c5', 'Nc3', 'Nc6']);

    await sync(phone);
    await sync(db);
    await sync(phone);
    expect(await contents(phone)).toEqual(await contents(db));
    expect((await db.cards.get(c5.id))!.reps).toBe(1);
    expect(await db.reviewLog.count()).toBe(1);
    expect(await phone.moves.count()).toBe(6);
  });

  it('deletes on every device, and a note edited elsewhere doesn’t bring a deleted move back', async () => {
    const rep = await createRepertoire('Sicilian', 'black');
    await addLine(rep.id, ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4']);
    await sync(db);
    await sync(phone);

    const nf3 = (await db.moves.toArray()).find((m) => m.san === 'Nf3')!;
    tick();
    await deleteMove(rep.id, nf3.id);
    // Meanwhile the phone edits a note on d6 (inside the deleted line) and adds a reply under it.
    tick();
    const d6 = (await phone.moves.toArray()).find((m) => m.san === 'd6')!;
    await phone.moves.update(d6.id, { comment: 'Najdorf next' });
    const d4 = (await phone.moves.toArray()).find((m) => m.san === 'd4')!;
    await phone.moves.add({ ...d4, id: `${rep.id}|${d4.fromKey}|c4`, san: 'c4', uci: 'c2c4', toKey: 'elsewhere', createdAt: clock });

    await sync(db);
    await sync(phone);
    await sync(db);
    const sans = (await phone.moves.toArray()).map((m) => m.san).sort();
    expect(sans).toEqual(['c5', 'e4']);
    expect((await phone.cards.toArray()).map((c) => c.san)).toEqual(['c5']);
    expect(await contents(phone)).toEqual(await contents(db));

    // Adding a deleted move again brings it back everywhere.
    tick();
    await addLine(rep.id, ['e4', 'c5', 'Nf3']);
    await sync(db);
    await sync(phone);
    expect((await phone.moves.toArray()).map((m) => m.san).sort()).toEqual(['Nf3', 'c5', 'e4']);
  });

  it('deleting a chapter removes its moves and cards on the other device, and keeps the review history', async () => {
    const rep = await createRepertoire('W', 'white');
    await addLine(rep.id, ['e4', 'e5', 'Nf3']);
    const [card] = await db.cards.toArray();
    await gradeCard(card.id, Rating.Good, 'learn');
    await sync(db);
    await sync(phone);
    expect(await phone.reviewLog.count()).toBe(1);

    tick();
    await deleteRepertoire(rep.id);
    // The phone trains the card before it hears about the deletion.
    tick();
    await phone.cards.update(card.id, { reps: 5 });
    await sync(db);
    await sync(phone);
    for (const t of ['repertoires', 'moves', 'cards'] as SyncTable[]) expect(await phone.table(t).count()).toBe(0);
    expect(await phone.reviewLog.count()).toBe(1);
  });

  it('keeps this device’s Lichess connection out of the synced copy', async () => {
    await updateSettings({ lichessToken: 'lip_secret', lichessAccount: 'desk_account', newPerDay: 7 });
    await phone.kv.put({ key: 'settings', value: { lichessToken: 'lip_phone', lichessAccount: 'phone_account' } });
    tick();
    await sync(db);
    expect(remote.json).not.toContain('lip_secret');
    expect(remote.json).not.toContain('desk_account');
    await sync(phone);
    const s = (await phone.kv.get('settings'))!.value as Record<string, unknown>;
    expect(s.newPerDay).toBe(7);
    expect(s.lichessToken).toBe('lip_phone');
    expect(s.lichessAccount).toBe('phone_account');
  });

  it('settings merge one by one: a toggle on one device doesn’t wipe a plan written on another', async () => {
    const slot = { id: 's1', day: 1, time: '09:00', minutes: 45, third: 'games', task: 'Play' };
    const phoneSettings = async (patch: Record<string, unknown>) => {
      const row = await phone.kv.get('settings');
      await phone.kv.put({ key: 'settings', value: patchSettings(row?.value as Record<string, unknown> | undefined, row?.modifiedAt, patch, clock) });
    };
    // Both devices start from the same settings.
    await updateSettings({ newPerDay: 5 });
    await sync(db);
    await sync(phone);
    // The plan is written on the computer; later the phone (not synced since) changes a toggle.
    tick();
    await updateSettings({ planSlots: [slot] as never });
    tick();
    await phoneSettings({ thumbRight: true });
    await sync(phone);
    await sync(db);
    await sync(phone);
    for (const d of [db, phone]) {
      const v = (await d.kv.get('settings'))!.value as Record<string, unknown>;
      expect([(v.planSlots as { id: string }[]).map((x) => x.id), v.thumbRight, v.newPerDay]).toEqual([['s1'], true, 5]);
    }
    // Deleting it later on the phone deletes it everywhere.
    tick();
    await phoneSettings({ planSlots: [] });
    await sync(phone);
    await sync(db);
    expect(((await db.kv.get('settings'))!.value as Record<string, unknown>).planSlots).toEqual([]);
  });

  it('settings written before this: a plan on either device survives the other’s newer settings', () => {
    const a = { planSlots: [{ id: 'a' }], newPerDay: 3 };
    const b = { planSlots: [{ id: 'b' }], newPerDay: 9, thumbRight: true };
    const m = mergeSettings(a, 10, b, 20);
    expect([(m.planSlots as { id: string }[]).map((x) => x.id).sort(), m.newPerDay, m.thumbRight]).toEqual([['a', 'b'], 9, true]);
    // Once a device has changed it since, its time decides.
    const a2 = patchSettings(a, 10, { newPerDay: 4 }, 30);
    expect(mergeSettings(a2, 30, b, 20).newPerDay).toBe(4);
    expect(mergeSettings(b, 20, a2, 30).newPerDay).toBe(4);
  });

  it('syncs scouted players, not their games: each device downloads its own', async () => {
    const game = (id: string, source: 'lichess' | 'chesscom', account = source === 'lichess' ? 'anna' : 'anna_c'): PlayerGame => ({
      id: `p1|${id}`,
      playerId: 'p1',
      gameId: id,
      source,
      account,
      url: '',
      white: 'anna',
      black: 'B',
      userColor: 'white',
      result: '1-0',
      timeClass: 'blitz',
      rated: true,
      playedAt: clock,
      sans: ['e4', 'c5'],
    });
    await db.players.add({ id: 'p1', name: 'Anna Smith', lichess: 'anna', chesscom: 'anna_c', covered: { lichess: { from: 0, tc: ['blitz'] }, chesscom: { from: 0, tc: ['blitz'] } }, createdAt: clock });
    await db.games.add({ id: 'otb:1', source: 'otb', account: 'otb', url: '', white: 'Me', black: 'Anna Smith', userColor: 'white', result: '1-0', timeClass: 'classical', rated: true, playedAt: clock, sans: ['e4'] });
    await db.playerGames.bulkAdd([game('lichess:x', 'lichess'), game('chesscom:y', 'chesscom')]);
    await sync(db);
    expect(remote.doc.tables.players.rows[0].covered).toBeUndefined();
    expect('playerGames' in remote.doc.tables).toBe(false);
    await sync(phone);
    // The player, but not her games, nor what the computer downloaded of them: the phone downloads its own.
    expect((await phone.players.get('p1'))?.lichess).toBe('anna');
    expect(await phone.playerGames.count()).toBe(0);
    expect((await phone.players.get('p1'))?.covered).toBeUndefined();
    expect((await phone.games.get('otb:1'))?.black).toBe('Anna Smith');
    // Another account added on the computer, then taken off on the phone: its games go on the computer.
    tick();
    await db.players.update('p1', { alts: { chesscom: ['anna_blitz'] }, covered: { lichess: { from: 0, tc: ['blitz'] }, chesscom: { from: 0, tc: ['blitz'] }, 'chesscom:anna_blitz': { from: 0, tc: ['blitz'] } } });
    await db.playerGames.add(game('chesscom:z', 'chesscom', 'anna_blitz'));
    await sync(db);
    await sync(phone);
    expect((await phone.players.get('p1'))?.alts).toEqual({ chesscom: ['anna_blitz'] });
    tick();
    await phone.players.update('p1', { alts: undefined });
    await sync(phone);
    await sync(db);
    expect((await db.playerGames.toArray()).map((g) => g.id).sort()).toEqual(['p1|chesscom:y', 'p1|lichess:x']);
    expect(Object.keys((await db.players.get('p1'))?.covered ?? {}).sort()).toEqual(['chesscom', 'lichess']);
    // Renamed on the phone: the computer keeps what it downloaded, but not the old Lichess account's games.
    tick();
    await phone.players.update('p1', { name: 'Anna S.', lichess: 'anna2' });
    await sync(phone);
    await sync(db);
    expect((await db.players.get('p1'))?.name).toBe('Anna S.');
    expect((await db.playerGames.toArray()).map((g) => g.id)).toEqual(['p1|chesscom:y']);
    expect((await db.players.get('p1'))?.covered).toEqual({ chesscom: { from: 0, tc: ['blitz'] } });
    // Deleted on the phone: gone on the computer too, with her games there.
    tick();
    await phone.players.delete('p1');
    await sync(phone);
    await sync(db);
    expect(await db.players.count()).toBe(0);
    expect(await db.playerGames.count()).toBe(0);
  });

  it('a restored backup replaces the data on every device', async () => {
    const rep = await createRepertoire('W', 'white');
    await addLine(rep.id, ['e4', 'e5']);
    await sync(db);
    const backup = await exportBackup();
    tick();
    await addLine(rep.id, ['d4', 'd5']);
    await sync(db);
    await sync(phone);
    expect(await phone.moves.count()).toBe(4);
    // The phone adds a repertoire of its own, synced before the restore.
    const other = { id: 'other', name: 'Other', color: 'black' as const, createdAt: clock, updatedAt: clock };
    await phone.repertoires.add(other);
    await sync(phone);

    tick();
    await importBackup(backup);
    await sync(db);
    await sync(phone);
    expect(await phone.moves.count()).toBe(2);
    expect(await phone.repertoires.count()).toBe(1);
    expect(await contents(phone)).toEqual(await contents(db));
  });

  it('can replace a device’s own data with the synced copy when connecting', async () => {
    const rep = await createRepertoire('W', 'white');
    await addLine(rep.id, ['e4']);
    await sync(db);
    await phone.repertoires.add({ id: 'mine', name: 'Phone only', color: 'black', createdAt: 1, updatedAt: 1 });
    tick();
    await syncOnce(phone, remote, { replaceLocal: true });
    expect(await contents(phone)).toEqual(await contents(db));
  });

  it('merges again when another device synced in between', async () => {
    const rep = await createRepertoire('W', 'white');
    await addLine(rep.id, ['e4']);
    await sync(db);
    await sync(phone);
    tick();
    await addLine(rep.id, ['d4']);
    await phone.repertoires.update(rep.id, { name: 'Renamed on phone' });
    // The phone's upload sneaks in between the computer's read and write.
    const realWrite = remote.write.bind(remote);
    let raced = false;
    remote.write = async (doc, expected) => {
      if (!raced) {
        raced = true;
        await syncOnce(phone, { read: () => remote.read(), latestVersion: () => remote.latestVersion(), write: realWrite });
      }
      return realWrite(doc, expected);
    };
    await sync(db);
    remote.write = realWrite;
    await sync(phone);
    expect((await db.repertoires.get(rep.id))!.name).toBe('Renamed on phone');
    expect(await phone.moves.count()).toBe(2);
    expect(await contents(phone)).toEqual(await contents(db));
  });

  it('doesn’t upload when nothing changed', async () => {
    const rep = await createRepertoire('W', 'white');
    await addLine(rep.id, ['e4']);
    await sync(db);
    await sync(phone);
    const writes = remote.writes;
    await sync(db);
    await sync(phone);
    expect(remote.writes).toBe(writes);
  });
});

describe('gist storage', () => {
  /** Just enough of the GitHub gist API (and its raw files, by version). */
  function fakeGitHub(initial?: Record<string, string>) {
    const files: Record<string, string> = {};
    let version = 0;
    const uploads: string[][] = [];
    /** Each version's files; the newest first in `history`. */
    const snapshots: Record<string, Record<string, string>> = {};
    const history: string[] = [];
    const downloads: string[] = [];
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const commit = () => {
      const v = `v${version}`;
      snapshots[v] = { ...files };
      history.unshift(v);
    };
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const u = new URL(url);
      const path = u.pathname;
      if (u.host === 'gist.githubusercontent.com') {
        const m = /^\/me\/g1\/raw\/([^/]+)\/(.+)$/.exec(path);
        const content = m && snapshots[m[1]]?.[decodeURIComponent(m[2])];
        if (content === undefined || content === null) return new Response('404', { status: 404 });
        downloads.push(decodeURIComponent(m![2]));
        return new Response(content);
      }
      const gist = () => ({
        id: 'g1',
        files: Object.fromEntries(Object.entries(files).map(([n, content]) => [n, { content, truncated: false }])),
        history: history.map((v) => ({ version: v })),
      });
      if (path === '/gists/g1/commits') return json(history.slice(0, Number(u.searchParams.get('per_page') ?? 30)).map((v) => ({ version: v, user: { login: 'me' } })));
      if (path === '/gists/g1' && (init.method ?? 'GET') === 'GET') return json(gist());
      if (path === '/gists/g1' && init.method === 'PATCH') {
        const body = JSON.parse(init.body as string) as { files: Record<string, { content: string } | null> };
        for (const [name, f] of Object.entries(body.files)) {
          if (f === null) delete files[name];
          else files[name] = f.content;
        }
        version++;
        commit();
        uploads.push(Object.keys(body.files).sort());
        return json(gist());
      }
      return new Response('{}', { status: 404 });
    });
    Object.assign(files, initial ?? { [MANIFEST]: JSON.stringify({ app: 'chess-prep', format: 1, groups: {} }) });
    commit();
    return { files, uploads, downloads };
  }

  afterEach(() => vi.unstubAllGlobals());

  it('takes scouted players’ games out of a gist saved before they stopped syncing, without downloading them', async () => {
    const player = { id: 'p1', name: 'Anna', lichess: 'anna', covered: { lichess: { from: 0, tc: ['blitz'] } }, createdAt: 1, modifiedAt: 1 };
    const pg = { id: 'p1|lichess:x', playerId: 'p1', gameId: 'lichess:x', source: 'lichess', sans: ['e4'], playedAt: 1, modifiedAt: 1 };
    const gh = fakeGitHub({
      [MANIFEST]: JSON.stringify({
        app: 'chess-prep',
        format: 2,
        groups: { players: { enc: 'json', files: ['players.0.txt'] }, 'playerGames.p1.2026': { enc: 'json', files: ['playerGames.p1.2026.0.txt'] } },
      }),
      'players.0.txt': JSON.stringify([player]),
      'playerGames.p1.2026.0.txt': JSON.stringify([pg]),
    });
    await syncOnce(db, new GistTransport('token', 'g1'));
    expect(gh.downloads).not.toContain('playerGames.p1.2026.0.txt');
    expect(await db.playerGames.count()).toBe(0);
    expect((await db.players.get('p1'))?.covered).toBeUndefined();
    // Saved again in today's form: no scouted games, no downloads on the player, and older versions of the app stop at it.
    expect(gh.files['playerGames.p1.2026.0.txt']).toBeUndefined();
    const manifest = JSON.parse(gh.files[MANIFEST]);
    expect(manifest.format).toBe(3);
    expect(Object.keys(manifest.groups).some((g) => g.startsWith('playerGames'))).toBe(false);
    const players = JSON.parse(await decode(manifest.groups.players.files.map((f: string) => gh.files[f]).join(''), manifest.groups.players.enc)) as Row[];
    expect(players.map((p) => [p.id, 'covered' in p])).toEqual([['p1', false]]);
  });

  it('compresses, splits into files, and re-uploads only what changed', async () => {
    const gh = fakeGitHub();
    const t = new GistTransport('token', 'g1', 200);
    expect((await t.read()).doc).toBeNull();

    const rep = await createRepertoire('W', 'white');
    await addLine(rep.id, ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7']);
    await db.games.add({ id: 'lichess:1', source: 'lichess', account: 'me', url: '', white: 'me', black: 'you', userColor: 'white', result: '1-0', timeClass: 'blitz', rated: true, playedAt: Date.UTC(2025, 3, 1), sans: ['e4', 'e5'] });
    await syncOnce(db, t);
    expect(gh.files['moves.0.txt']).toBeDefined();
    expect(gh.files['moves.1.txt']).toBeDefined(); // split at 200 characters
    expect(gh.files['games.2025-04.0.txt']).toBeDefined();

    // Another device reads it back.
    const phoneT = new GistTransport('token', 'g1', 200);
    await syncOnce(phone, phoneT);
    expect(await contents(phone)).toEqual(await contents(db));

    // Grading a card uploads cards + review log + manifest, not moves or games.
    tick();
    const [card] = await db.cards.toArray();
    await gradeCard(card.id, Rating.Good, 'learn');
    tick();
    await syncOnce(db, t);
    const last = gh.uploads.at(-1)!;
    expect(last).toContain(MANIFEST);
    expect(last.some((n) => n.startsWith('cards.'))).toBe(true);
    expect(last.some((n) => n.startsWith('reviewLog.'))).toBe(true);
    expect(last.some((n) => n.startsWith('moves.') || n.startsWith('games.'))).toBe(false);

    // The phone reads the change file by file, and only what changed: not the moves or the games again.
    gh.downloads.length = 0;
    await syncOnce(phone, phoneT);
    expect(gh.downloads).toContain(MANIFEST);
    expect(gh.downloads.some((n) => n.startsWith('cards.'))).toBe(true);
    expect(gh.downloads.some((n) => n.startsWith('moves.') || n.startsWith('games.'))).toBe(false);
    expect(await contents(phone)).toEqual(await contents(db));
    // Nothing new since: nothing downloaded at all.
    gh.downloads.length = 0;
    await syncOnce(phone, phoneT);
    expect(gh.downloads).toEqual([]);
  });

  it('points devices still reading an old gist to the fresh one', async () => {
    fakeGitHub();
    const { GistMovedError } = await import('../services/gist');
    await new GistTransport('token', 'g1').pointTo('g2');
    const e = await new GistTransport('token', 'g1').read().catch((x) => x);
    expect(e).toBeInstanceOf(GistMovedError);
    expect((e as InstanceType<typeof GistMovedError>).to).toBe('g2');
  });

  it('gives up on GitHub after a while instead of waiting forever', async () => {
    vi.useFakeTimers();
    try {
      // A request that never answers (a dropped connection) — until it's aborted.
      vi.stubGlobal('fetch', (_url: string, init: RequestInit = {}) => new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')))));
      const p = new GistTransport('token', 'g1').read();
      const caught = p.catch((e: Error) => e);
      await vi.advanceTimersByTimeAsync(61_000);
      const e = (await caught) as GitHubError;
      expect([e instanceof GitHubError, e.status, e.message]).toEqual([true, 0, 'GitHub didn’t answer in time. Trying again in a moment.']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('round-trips the encoding and groups the review log by month', async () => {
    const text = JSON.stringify({ hello: 'wörld', n: [1, 2, 3] });
    const { enc, data } = await encode(text);
    expect(enc).toBe('gzip-base64');
    expect(await decode(data, enc)).toBe(text);
    const doc = mergeSync({ local: emptySnapshot(), remote: null, base: null, now: 0 }).doc;
    doc.tables.reviewLog.rows = [
      { cardId: 'a', reviewedAt: Date.UTC(2026, 0, 5) },
      { cardId: 'a', reviewedAt: Date.UTC(2026, 1, 5) },
    ];
    expect([...docGroups(doc).keys()]).toEqual(['reviewLog.2026-01', 'reviewLog.2026-02']);
    // A busy month of games in pieces (a change re-uploads one), a quiet one whole; each coverage run its own.
    doc.tables.games.rows = [
      ...Array.from({ length: 100 }, (_, i) => ({ id: `g${i}`, playedAt: Date.UTC(2026, 10, 1 + (i % 28)) })),
      { id: 'old', playedAt: Date.UTC(2026, 9, 3) },
    ];
    doc.tables.coverage.rows = [{ repId: 'white' }, { repId: 'set:abc' }];
    const keys = [...docGroups(doc).keys()];
    expect(keys.filter((k) => k.startsWith('games.2026-11')).sort()).toEqual(['games.2026-11.0', 'games.2026-11.1', 'games.2026-11.2']);
    expect(keys).toContain('games.2026-10');
    expect(keys.filter((k) => k.startsWith('coverage')).sort()).toEqual(['coverage.set_abc', 'coverage.white']);
    // Every row is still there once, and the same on every device (the pieces come from the rows' keys).
    const back = [...docGroups(doc)].filter(([k]) => k.startsWith('games.')).flatMap(([, j]) => JSON.parse(j) as { id: string }[]);
    expect(back.length).toBe(101);
    expect([...docGroups(doc).keys()]).toEqual(keys);
  });
});

describe('the chapters’ own goal: 1 in 20', () => {
  it('settings at the old 1 in 100 move to 1 in 20 once; a goal set later stays', async () => {
    const { lowerChapterGoal } = await import('../services/chapterGoal');
    const { getSettings } = await import('../db/settings');
    await updateSettings({ chapterOneInN: 100 });
    await lowerChapterGoal();
    expect((await getSettings()).chapterOneInN).toBe(20);
    await updateSettings({ chapterOneInN: 100 });
    await lowerChapterGoal();
    expect((await getSettings()).chapterOneInN).toBe(100);
  });
});

describe('a sync the browser stops', () => {
  it('is tried again, not reported as failed — unless the abort has an error of its own', async () => {
    const { wasStopped } = await import('../services/cloudSync');
    const { default: Dexie } = await import('dexie');
    expect(wasStopped(new Dexie.AbortError())).toBe(true); // "Transaction aborted": switched away mid-sync
    expect(wasStopped(new Dexie.AbortError('aborted', new DOMException('The transaction was aborted', 'AbortError')))).toBe(true);
    expect(wasStopped(new Dexie.TransactionInactiveError())).toBe(true);
    expect(wasStopped(new Dexie.AbortError(new DOMException('Quota exceeded', 'QuotaExceededError')))).toBe(false);
    expect(wasStopped(new Error('Load failed'))).toBe(false);
  });
});
