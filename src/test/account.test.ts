import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { db, openDb, type ChessDB } from '../db/db';
import { addLine, createRepertoire, gradeCard, setMoveComment } from '../db/repertoire';
import { Rating } from '../lib/srs';
import { rowKey, SYNC_TABLES, type Row, type SyncDoc } from '../lib/syncMerge';
import { syncOnce } from '../services/cloudSync';
import { MANIFEST, RemoteChangedError } from '../services/gist';
import { AccountError, AccountTransport, accountSignIn, accountSignOut, accountDelete, saveAccountStopRule, splitJson } from '../services/account';
import { Account, accountStopRule, handleAccount, lichessVerifier, ACCOUNT_PATH, type AccountStorage, type Verifier } from '../worker/account';
import { handleStop } from '../worker/stop';
import { keyOf, playSan, startPos, START_KEY } from '../lib/chess';

// ───────────── an in-memory Tabiya server: the Worker's routing and one Account per name ─────────────

/** A Durable Object's SQLite storage, in memory; counts rows written (the free plan's limit). */
function sqliteStorage() {
  let sqlite = new DatabaseSync(':memory:');
  const counts = { written: 0 };
  const storage: AccountStorage & { counts: typeof counts; dump(): string } = {
    counts,
    sql: {
      exec(query: string, ...bindings: unknown[]) {
        const st = sqlite.prepare(query);
        const args = bindings as (string | number | null)[];
        if (/^\s*(INSERT|UPDATE|DELETE)/i.test(query)) {
          counts.written += Number(st.run(...args).changes);
          return { toArray: () => [] };
        }
        const rows = st.all(...args).map((r) => ({ ...r }));
        return { toArray: () => rows };
      },
    },
    transactionSync<T>(fn: () => T): T {
      sqlite.exec('BEGIN');
      try {
        const r = fn();
        sqlite.exec('COMMIT');
        return r;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
    async deleteAll() {
      sqlite.close();
      sqlite = new DatabaseSync(':memory:');
    },
    /** Everything stored, as text (to look for what must never be kept). */
    dump() {
      const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
      return tables.map(({ name }) => JSON.stringify(sqlite.prepare(`SELECT * FROM ${name}`).all())).join('\n');
    },
  };
  return storage;
}

/** Made-up Lichess accounts (the verifier stands in for lichess.org). */
const TOKENS: Record<string, { id: string; username: string }> = {
  'lip_sampletokenone': { id: 'sample_player', username: 'Sample_Player' },
  'lip_sampletokentwo': { id: 'other_sample', username: 'Other_Sample' },
};

function fakeServer() {
  const objects = new Map<string, { account: Account; storage: ReturnType<typeof sqliteStorage> }>();
  const calls: string[] = [];
  const verified: string[] = [];
  const verify: Verifier = async (token) => {
    verified.push(token);
    return TOKENS[token] ?? null;
  };
  const ns = {
    idFromName: (name: string) => name,
    get(id: unknown) {
      const name = id as string;
      let o = objects.get(name);
      if (!o) {
        const storage = sqliteStorage();
        o = { account: new Account({ storage }, undefined, () => Date.now()), storage };
        objects.set(name, o);
      }
      const account = o.account;
      return { fetch: (r: Request) => account.fetch(r) };
    },
  };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const req = new Request(new URL(url, 'https://tabiya.test'), init);
    const m = ACCOUNT_PATH.exec(new URL(req.url).pathname);
    if (!m) return new Response('not found', { status: 404 });
    calls.push(m[1]);
    return handleAccount(req, m[1], ns, verify);
  });
  return { objects, calls, verified, ns, storage: (name: string) => objects.get(name)!.storage };
}

// ───────────── devices ─────────────

let clock = 1_700_000_000_000;
const tick = (ms = 1000) => (clock += ms);
let phone: ChessDB;

beforeEach(async () => {
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  await Promise.all(db.tables.map((t) => t.clear()));
  phone = openDb(`phone-${Math.random()}`);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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

describe('accounts: the server', () => {
  it('signs in with a Lichess token it checks once and never keeps, and keeps only a hash of the session', async () => {
    const server = fakeServer();
    const { session, username } = await accountSignIn('lip_sampletokenone');
    expect(username).toBe('Sample_Player');
    expect(session).toMatch(/^sample_player\.[A-Za-z0-9_-]{43}$/);
    expect(server.verified).toEqual(['lip_sampletokenone']);
    const stored = server.storage('sample_player').dump();
    expect(stored).not.toContain('lip_sampletokenone');
    expect(stored).not.toContain(session.split('.')[1]);
    // Requests after that carry the session, not the Lichess token: lichess.org isn't asked again.
    expect(await new AccountTransport(session).latestVersion()).toBeNull();
    expect(server.verified).toHaveLength(1);
  });

  it('refuses a token Lichess refuses, a request without a session, and a session of another account', async () => {
    const server = fakeServer();
    await expect(accountSignIn('lip_notarealtoken')).rejects.toMatchObject({ status: 401 });
    await expect(new AccountTransport('sample_player.' + 'x'.repeat(43)).latestVersion()).rejects.toMatchObject({ status: 401 });
    const { session } = await accountSignIn('lip_sampletokenone');
    // The session's secret under another account's name: that account has no such session.
    await expect(new AccountTransport(`other_sample.${session.split('.')[1]}`).latestVersion()).rejects.toMatchObject({ status: 401 });
    expect(server.objects.has('other_sample')).toBe(true);
    expect(server.storage('other_sample').dump()).not.toContain('sample_player');
  });

  it('asks lichess.org whose a token is, and only that', async () => {
    const seen: [string, string | null][] = [];
    const verify = lichessVerifier(async (url, init) => {
      const auth = new Headers(init?.headers).get('authorization');
      seen.push([String(url), auth]);
      return auth === 'Bearer good' ? new Response(JSON.stringify({ id: 'sample_player', username: 'Sample_Player' })) : new Response('{}', { status: 401 });
    });
    expect(await verify('good')).toEqual({ id: 'sample_player', username: 'Sample_Player' });
    expect(await verify('bad')).toBeNull();
    expect(seen.map(([u]) => u)).toEqual(['https://lichess.org/api/account', 'https://lichess.org/api/account']);
  });

  it('signing out ends only this device’s session', async () => {
    fakeServer();
    const a = await accountSignIn('lip_sampletokenone');
    const b = await accountSignIn('lip_sampletokenone');
    await accountSignOut(a.session);
    await expect(new AccountTransport(a.session).latestVersion()).rejects.toBeInstanceOf(AccountError);
    expect(await new AccountTransport(b.session).latestVersion()).toBeNull();
  });

  it('deleting the account removes its data and every session; signing in again starts afresh', async () => {
    const server = fakeServer();
    const a = await accountSignIn('lip_sampletokenone');
    const b = await accountSignIn('lip_sampletokenone');
    await createRepertoire('Sicilian', 'black');
    await syncOnce(db, new AccountTransport(a.session));
    expect(await new AccountTransport(b.session).latestVersion()).toBe('1');
    await saveAccountStopRule(a.session, { games: 5 });
    await accountDelete(a.session);
    await expect(new AccountTransport(b.session).latestVersion()).rejects.toMatchObject({ status: 401 });
    await expect(new AccountTransport(a.session).latestVersion()).rejects.toMatchObject({ status: 401 });
    expect(server.storage('sample_player').dump()).not.toContain('Sicilian');
    const c = await accountSignIn('lip_sampletokenone');
    expect(await new AccountTransport(c.session).latestVersion()).toBeNull();
  });

  it('tidies up pieces uploaded for a save that never came, an hour on', async () => {
    const server = fakeServer();
    const { session } = await accountSignIn('lip_sampletokenone');
    const res = await fetch('/api/account/put', {
      method: 'POST',
      headers: { Authorization: `Bearer ${session}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ chunks: { 'kv@leftoverpiece0001.0': '"never saved"' } }),
    });
    expect(res.status).toBe(200);
    await createRepertoire('Dutch', 'black');
    await syncOnce(db, new AccountTransport(session));
    expect(server.storage('sample_player').dump()).toContain('never saved'); // (it might still come)
    tick(2 * 3600_000);
    await createRepertoire('Grünfeld', 'black');
    await syncOnce(db, new AccountTransport(session));
    expect(server.storage('sample_player').dump()).not.toContain('never saved');
  });

  it('keeps the stop rule for the phone check, readable only with its key', async () => {
    const server = fakeServer();
    const { session } = await accountSignIn('lip_sampletokenone');
    const { key } = await saveAccountStopRule(session, { games: 4, losses: 2, drop: 0, onTime: true, lichess: 'Sample_Player' });
    expect((await saveAccountStopRule(session, { games: 6, losses: 2, drop: 0, onTime: true })).key).toBe(key);
    expect(await accountStopRule(server.ns, `sample_player/${key}`)).toMatchObject({ games: 6 });
    expect(await accountStopRule(server.ns, `sample_player/${'x'.repeat(24)}`)).toBeUndefined();
    // The check itself, with no games to look at: it found the rule.
    const res = await handleStop(new URL(`https://tabiya.test/api/stop?acct=sample_player/${key}`), clock, fetch, undefined, (ref) => accountStopRule(server.ns, ref));
    expect(await res.text()).toMatch(/no Chess.com or Lichess username/);
    const bad = await handleStop(new URL(`https://tabiya.test/api/stop?acct=sample_player/${'y'.repeat(24)}`), clock, fetch, undefined, (ref) => accountStopRule(server.ns, ref));
    expect(bad.status).toBe(404);
  });
});

describe('accounts: syncing devices', () => {
  it('keeps two devices in step, downloading and uploading only what changed, with a few rows written per save', async () => {
    const server = fakeServer();
    const one = new AccountTransport((await accountSignIn('lip_sampletokenone')).session);
    const two = new AccountTransport((await accountSignIn('lip_sampletokenone')).session);
    const rep = await createRepertoire('Ruy Lopez', 'white');
    await addLine(rep.id, ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7']);
    await db.games.add({ id: 'lichess:1', source: 'lichess', account: 'me', url: '', white: 'me', black: 'you', userColor: 'white', result: '1-0', timeClass: 'blitz', rated: true, playedAt: Date.UTC(2025, 3, 1), sans: ['e4', 'e5'] });
    tick();
    await syncOnce(db, one);
    tick();
    await syncOnce(phone, two);
    expect(await contents(phone)).toEqual(await contents(db));

    // Grading a card: cards and the review log go up, not the moves or the games; a handful of rows.
    tick();
    const [card] = await db.cards.toArray();
    await gradeCard(card.id, Rating.Good, 'learn');
    const store = server.storage('sample_player');
    const before = store.counts.written;
    server.calls.length = 0;
    tick();
    await syncOnce(db, one);
    expect(server.calls).toEqual(['head', 'write']);
    expect(store.counts.written - before).toBeLessThan(12);
    const meta = JSON.parse(store.dump().split('\n')[0]) as { k: string; v: string }[];
    const head = JSON.parse(meta.find((r) => r.k === 'head')!.v);
    expect(head.version).toBe(2);
    expect(Object.keys(head.manifest.groups).some((g) => g.startsWith('cards'))).toBe(true);

    // The other device downloads only the groups that changed; nothing at all when nothing did.
    server.calls.length = 0;
    tick();
    await syncOnce(phone, two);
    expect(server.calls).toEqual(['head', 'get']);
    expect(await contents(phone)).toEqual(await contents(db));
    server.calls.length = 0;
    tick();
    await syncOnce(phone, two);
    expect(server.calls).toEqual(['head']);
    // The cheap check other devices make: the version only.
    expect(await one.latestVersion()).toBe('2');
  });

  it('two devices saving at once: the second is refused (compare-and-swap), merges, and nothing is lost', async () => {
    fakeServer();
    const one = new AccountTransport((await accountSignIn('lip_sampletokenone')).session);
    const two = new AccountTransport((await accountSignIn('lip_sampletokenone')).session);
    const rep = await createRepertoire('Caro-Kann', 'black');
    await addLine(rep.id, ['e4', 'c6', 'd4', 'd5']);
    tick();
    await syncOnce(db, one);
    tick();
    await syncOnce(phone, two);

    // Both read the same version…
    const a = await one.read();
    const b = await two.read();
    expect(a.version).toBe(b.version);
    // …and both save on it: the first goes in, the second is refused.
    await one.write(a.doc!, a.version);
    await expect(two.write(b.doc!, b.version)).rejects.toBeInstanceOf(RemoteChangedError);

    // In practice: a note on each device, synced; each sync merges what the other saved.
    const moves = await db.moves.toArray();
    tick();
    await setMoveComment(moves[0].id, 'from the computer');
    tick();
    await phone.moves.update(moves[1].id, { comment: 'phone note' });
    const real = two.write.bind(two);
    // The phone's save comes right after the computer's, on the version both read.
    let raced = false;
    two.write = async (doc: SyncDoc, expected: string | null, changed) => {
      if (!raced) {
        raced = true;
        tick();
        await syncOnce(db, one);
      }
      return real(doc, expected, changed);
    };
    tick();
    await syncOnce(phone, two);
    tick();
    await syncOnce(db, one);
    expect(await contents(phone)).toEqual(await contents(db));
    expect((await db.moves.get(moves[0].id))!.comment).toBe('from the computer');
    expect((await db.moves.get(moves[1].id))!.comment).toBe('phone note');
  });

  it('syncs your video tags: a video tagged on one device reaches the other in a group of its own, edits and deletions too', async () => {
    const server = fakeServer();
    const one = new AccountTransport((await accountSignIn('lip_sampletokenone')).session);
    const two = new AccountTransport((await accountSignIn('lip_sampletokenone')).session);
    const e4 = keyOf(playSan(startPos(), 'e4')!.pos);
    await db.videoTags.put({ id: 'abcdefghijk', marks: [[START_KEY, 12], [e4, 30, '1.e4']], createdAt: clock, updatedAt: clock });
    tick();
    await syncOnce(db, one);
    const head = () => {
      const meta = JSON.parse(server.storage('sample_player').dump().split('\n')[0]) as { k: string; v: string }[];
      return JSON.parse(meta.find((r) => r.k === 'head')!.v) as { manifest: { groups: Record<string, unknown> } };
    };
    expect(Object.keys(head().manifest.groups)).toContain('videoTags');
    tick();
    await syncOnce(phone, two);
    expect(await phone.videoTags.get('abcdefghijk')).toMatchObject({ marks: [[START_KEY, 12], [e4, 30, '1.e4']] });

    // Tagged further on the phone: only that group goes up, and the computer downloads only it.
    tick();
    await phone.videoTags.update('abcdefghijk', { marks: [[START_KEY, 12], [e4, 30, '1.e4'], [keyOf(playSan(playSan(startPos(), 'e4')!.pos, 'c5')!.pos), 41, '1...c5']], updatedAt: clock });
    tick();
    await syncOnce(phone, two);
    server.calls.length = 0;
    tick();
    await syncOnce(db, one);
    expect(server.calls).toEqual(['head', 'get']);
    expect((await db.videoTags.get('abcdefghijk'))!.marks).toHaveLength(3);
    expect(await contents(phone)).toEqual(await contents(db));

    // Deleted on the computer: gone on the phone too.
    tick();
    await db.videoTags.delete('abcdefghijk');
    tick();
    await syncOnce(db, one);
    tick();
    await syncOnce(phone, two);
    expect(await phone.videoTags.count()).toBe(0);
    expect(Object.keys(head().manifest.groups)).toContain('videoTags.tombs');
  });

  it('a big save goes up in pieces over several requests, and comes back whole (characters never split)', async () => {
    const server = fakeServer();
    const session = (await accountSignIn('lip_sampletokenone')).session;
    const one = new AccountTransport(session, 300, 1000);
    const rep = await createRepertoire('Najdorf 🐉', 'black');
    await addLine(rep.id, ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6']);
    const nf6 = (await db.moves.toArray()).find((m) => m.san === 'Nf6')!;
    await setMoveComment(nf6.id, '♞ '.repeat(40) + '🐉'.repeat(200));
    tick();
    await syncOnce(db, one);
    expect(server.calls.filter((c) => c === 'put').length).toBeGreaterThan(0);
    tick();
    await syncOnce(phone, new AccountTransport(session, 300, 1000));
    expect(await contents(phone)).toEqual(await contents(db));
    for (const part of splitJson('a🐉'.repeat(50), 4)) expect(/[\ud800-\udbff]$/.test(part)).toBe(false);
  });
});

describe('moving from a gist to an account', () => {
  /** Just enough of the GitHub gist API for one gist (`g1`), next to the account server. */
  function fakeGitHub() {
    const files: Record<string, string> = { [MANIFEST]: JSON.stringify({ app: 'chess-prep', format: 3, groups: {} }) };
    const history: string[] = ['v0'];
    const snapshots: Record<string, Record<string, string>> = { v0: { ...files } };
    const accountFetch = globalThis.fetch;
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'Content-Type': 'application/json' } });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      if (!/^https:\/\/(api\.github\.com|gist\.githubusercontent\.com)\//.test(url)) return accountFetch(url, init);
      const u = new URL(url);
      if (u.host === 'gist.githubusercontent.com') {
        const m = /^\/me\/g1\/raw\/([^/]+)\/(.+)$/.exec(u.pathname);
        const content = m && snapshots[m[1]]?.[decodeURIComponent(m[2])];
        return content == null ? new Response('404', { status: 404 }) : new Response(content);
      }
      const gist = () => ({ id: 'g1', files: Object.fromEntries(Object.entries(files).map(([n, content]) => [n, { content, truncated: false }])), history: history.map((v) => ({ version: v })) });
      if (u.pathname === '/user') return json({ login: 'me' });
      if (u.pathname === '/gists' && (init.method ?? 'GET') === 'GET') return json([{ ...gist(), created_at: '2026-01-01' }]);
      if (u.pathname === '/gists/g1/commits') return json(history.slice(0, Number(u.searchParams.get('per_page') ?? 30)).map((v) => ({ version: v, user: { login: 'me' } })));
      if (u.pathname === '/gists/g1' && (init.method ?? 'GET') === 'GET') return json(gist());
      if (u.pathname === '/gists/g1' && init.method === 'PATCH') {
        const body = JSON.parse(init.body as string) as { files: Record<string, { content: string } | null> };
        for (const [name, f] of Object.entries(body.files)) {
          if (f === null) delete files[name];
          else files[name] = f.content;
        }
        const v = `v${history.length}`;
        snapshots[v] = { ...files };
        history.unshift(v);
        return json(gist());
      }
      return new Response('{}', { status: 404 });
    });
  }

  /** Two devices syncing through the gist: this one (connected in Settings) and the phone. */
  async function twoGistDevices() {
    const cloud = await import('../services/cloudSync');
    const { GistTransport } = await import('../services/gist');
    const rep = await createRepertoire('Italian', 'white');
    await addLine(rep.id, ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']);
    await addLine(rep.id, ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6']);
    tick();
    await cloud.connect(await cloud.checkToken('ghp_sampletoken'), 'merge');
    const phoneGist = new GistTransport('ghp_sampletoken', 'g1');
    tick();
    await syncOnce(phone, phoneGist);
    expect(await phone.moves.count()).toBe(7);
    const move = async (san: string) => (await db.moves.toArray()).find((m) => m.san === san)!;
    return { cloud, phoneGist, move };
  }

  /** The phone signs in the way signIn does: a last gist sync, then a first sync with the account, the gist's deletions along. */
  async function phoneSignsIn(phoneGist: InstanceType<typeof import('../services/gist').GistTransport>) {
    tick();
    await syncOnce(phone, phoneGist);
    const seedTombs = Object.fromEntries(SYNC_TABLES.map((t) => [t, phoneGist.lastDoc?.tables[t].tombs ?? {}]));
    const t = new AccountTransport((await accountSignIn('lip_sampletokenone')).session);
    await phone.syncState.put({ key: 'book', value: { base: null, seedTombs } });
    tick();
    await syncOnce(phone, t);
    return t;
  }

  it('a last sync with the gist, then a first sync with the account: changes that never reached the gist, and another device’s that did, all arrive', async () => {
    const server = fakeServer();
    fakeGitHub();
    const { cloud, phoneGist, move } = await twoGistDevices();
    const bc5 = await move('Bc5');
    const e4 = await move('e4');
    // The phone writes a note and syncs it to the gist; this device never sees it before signing in.
    tick();
    await phone.moves.update(bc5.id, { comment: 'from the phone, through the gist' });
    tick();
    await syncOnce(phone, phoneGist);
    // This device has a note the gist never got.
    tick();
    await setMoveComment(e4.id, 'never reached the gist');
    tick();
    await cloud.signIn('lip_sampletokenone');
    expect(cloud.accountSession()?.username).toBe('Sample_Player');
    expect(cloud.currentToken()).toBeUndefined(); // the gist isn't used here any more…
    expect(await cloud.oldGist()).toMatchObject({ gistId: 'g1' }); // …and is left on GitHub
    expect((await db.moves.get(bc5.id))!.comment).toBe('from the phone, through the gist');
    expect((await db.moves.get(e4.id))!.comment).toBe('never reached the gist');

    // The phone signs in after: it gets this device's note from the account.
    const phoneAccount = await phoneSignsIn(phoneGist);
    expect((await phone.moves.get(e4.id))!.comment).toBe('never reached the gist');
    tick();
    await cloud.runSync();
    expect(await contents(phone)).toEqual(await contents(db));
    expect(server.verified.length).toBe(2);

    // Signing out: the session ends on the server, the data stays here; the phone keeps syncing.
    const session = cloud.accountSession()!.session;
    await cloud.signOut();
    await expect(new AccountTransport(session).latestVersion()).rejects.toMatchObject({ status: 401 });
    expect(await db.moves.get(e4.id)).toBeDefined();
    expect(await phoneAccount.latestVersion()).toBeTruthy();
  });

  it('a line deleted on a device that signs in later stays deleted (the gist’s deletions go along)', async () => {
    fakeServer();
    fakeGitHub();
    const { cloud, phoneGist, move } = await twoGistDevices();
    // The phone signs in first: the account has every line.
    const phoneAccount = await phoneSignsIn(phoneGist);
    // This device deletes a line before it signs in (its last gist sync records the deletion).
    const nf6 = await move('Nf6');
    tick();
    await db.moves.delete(nf6.id);
    tick();
    await cloud.signIn('lip_sampletokenone');
    // Without the gist's deletions, the account's copy would have brought it back here.
    expect(await db.moves.get(nf6.id)).toBeUndefined();
    tick();
    await syncOnce(phone, phoneAccount);
    expect(await phone.moves.get(nf6.id)).toBeUndefined();
    expect(await contents(phone)).toEqual(await contents(db));
    await cloud.signOut();
  });

  it('signing in to a different account than the one this device’s data came from asks first', async () => {
    fakeServer();
    const cloud = await import('../services/cloudSync');
    await createRepertoire('London', 'white');
    await cloud.signIn('lip_sampletokenone');
    await cloud.signOut();
    // Declined: not signed in, nothing goes to the other account.
    const asked: string[] = [];
    await cloud.signIn('lip_sampletokentwo', (from, to) => (asked.push(`${from}→${to}`), false));
    expect(asked).toEqual(['Sample_Player→Other_Sample']);
    expect(cloud.accountSession()).toBeUndefined();
    expect(await db.repertoires.count()).toBe(1);
    // The same account again: no question.
    await cloud.signIn('lip_sampletokenone', () => {
      throw new Error('asked');
    });
    expect(cloud.accountSession()?.username).toBe('Sample_Player');
    await cloud.signOut();
    // Agreed: signed in as the other account.
    await cloud.signIn('lip_sampletokentwo', () => true);
    expect(cloud.accountSession()?.username).toBe('Other_Sample');
    await cloud.signOut();
  });

  it('a device signed out elsewhere (or whose account was deleted) stops syncing and says so', async () => {
    fakeServer();
    const cloud = await import('../services/cloudSync');
    await createRepertoire('London', 'white');
    await cloud.signIn('lip_sampletokenone');
    const other = await accountSignIn('lip_sampletokenone');
    await accountDelete(other.session);
    tick();
    await cloud.runSync();
    expect(cloud.accountSession()).toBeUndefined();
    expect(await db.repertoires.count()).toBe(1);
  });
});
