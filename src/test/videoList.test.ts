import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playSan, posFromFen, startPos, START_KEY } from '../lib/chess';
import { endgameKind, endgameKindName } from '../lib/endgameKind';
import { structureKey } from '../lib/structureKey';
import { addVideos, countAt, hashKey, kindAt, kindsOf, movesNext, openPack, openThumbs, packThumbs, packVideos, PACK_VIDEOS, readVideo, staysOf, unpackVideos, videosAt, videosLike, type Pack, type PackedVideo, type ProgramVideo } from '../lib/videoList';
import { AccountTransport, accountSignIn } from '../services/account';
import { clearVideoList, deleteVideoList, keepLessons, LESSONS_KEPT, lessonKept, openVideoListDb, PROGRAM, readProgram, syncVideoList, thumbOf, type VideoListDB } from '../services/videoList';
import { fakeServer } from './fixtures/accountServer';

// Every video, title and channel here is made up.

/** The keys along some moves, and each move's label as the program writes it. */
function walk(moves: string) {
  let pos = startPos();
  const out: [key: string, label: string][] = [[START_KEY, 'start']];
  moves.split(' ').forEach((san, i) => {
    const r = playSan(pos, san)!;
    pos = r.pos;
    out.push([r.key, `${Math.floor(i / 2) + 1}${i % 2 ? '...' : '.'}${r.san}`]);
  });
  return out;
}
/** A video that plays the moves, one every `each` seconds from second `from`. */
const video = (id: string, moves: string, over: Partial<ProgramVideo> = {}, from = 10, each = 20): ProgramVideo => {
  const steps = walk(moves).map(([key, label], i): [number, string, string] => [from + i * each, key, label]);
  return { id, title: `Sample video ${id}`, channel: 'Sample Channel', seconds: from + steps.length * each, read: 1000, steps, ...over };
};
const keyAfter = (moves: string) => walk(moves).at(-1)![0];
const PIECE = `p0@${'A'.repeat(22)}.0`;
const packsOf = (videos: PackedVideo[], packs: Pack[] = []) => {
  for (const [n, list] of addVideos(packs, videos)) packs[n] = openPack(packVideos(list));
  return packs;
};

describe('a video’s positions', () => {
  it('each position once: the second it first shows, how long it’s there in all, and the move played after its longest time', () => {
    const [start, e4, e5] = walk('e4 e5');
    const c5 = walk('e4 c5')[2];
    const stays = staysOf({
      seconds: 300,
      // 1.e4 shows for 5 seconds before 1...e5, then (gone back to) for 60 before 1...c5.
      steps: [[10, start[0], 'start'], [15, e4[0], '1.e4'], [20, e5[0], '1...e5'], [30, e4[0], 'position'], [90, c5[0], '1...c5'], [100, '', ''], [200, start[0], 'position']],
    });
    expect(stays.find((s) => s.key === e4[0])).toEqual({ key: e4[0], first: 15, stay: 65, next: 'c5' });
    // (No board from 1:40 to 3:20; the last one stays to the end.)
    expect(stays.find((s) => s.key === c5[0])).toEqual({ key: c5[0], first: 90, stay: 10 });
    expect(stays.find((s) => s.key === start[0])).toEqual({ key: start[0], first: 10, stay: 105, next: 'e4' });
    expect(stays).toHaveLength(4);
  });

  it('names the next move from the board when the label doesn’t (another move order), and none for a jump to another position', () => {
    const [, e4] = walk('e4');
    const far = keyAfter('d4 d5 c4 e6 Nc3 Nf6');
    const stays = staysOf({ seconds: 50, steps: [[0, START_KEY, 'start'], [5, e4[0], 'position'], [15, far, 'position']] });
    expect(stays.map((s) => s.next)).toEqual(['e4', undefined, undefined]);
  });
});

describe('kinds: the same pawns, the same endgame', () => {
  const kind = (fen: string) => endgameKind(posFromFen(fen)!);
  it('an endgame is named by its pieces, whichever side has them; none with more pieces or bare kings', () => {
    expect(kind('8/1k6/8/1p6/3N4/2K5/8/8 w - -')).toBe('E N-');
    expect(kind('8/8/2k5/3n4/1P6/1K6/8/8 b - -')).toBe('E N-');
    expect(kind('8/5p2/2k5/8/8/2K5/5P2/8 w - -')).toBe('E -');
    expect(kind('8/5p2/2k5/3n4/8/1K2B3/5P2/8 w - -')).toBe('E B-N');
    expect(kind('8/8/2k5/8/8/2K5/8/8 w - -')).toBeUndefined();
    expect(kind(START_KEY)).toBeUndefined();
    expect(['E N-', 'E -', 'E R-R', 'E B-N', 'E BN-', 'E RR-Q'].map(endgameKindName)).toEqual([
      'A knight against pawns', 'Pawn endings', 'Rook endings', 'A bishop against a knight', 'A bishop and a knight against a king', 'Two rooks against a queen',
    ]);
  });

  const CARLSBAD = 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3 c6';
  it('finds the videos with the same pawns by another way there, the closest first, and not a structure only passed through', () => {
    const packs = packsOf([
      readVideo(video('aaaaaaaaaaa', `${CARLSBAD} Bd3 O-O`, {}, 0, 30)),
      readVideo(video('bbbbbbbbbbb', 'd4 Nf6 c4 e6 Nf3 d5 cxd5 exd5 Nc3 c6 Bf4 Bf5 e3 Be7 h3 h6', {}, 0, 30)),
      readVideo(video('ccccccccccc', `${CARLSBAD} Bd3 O-O`, {}, 0, 2)),
      readVideo(video('ddddddddddd', 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6', {}, 0, 30)),
    ]);
    const at = kindAt(keyAfter(CARLSBAD), 12)!;
    expect(at).toBe(structureKey(posFromFen(keyAfter(CARLSBAD))!));
    expect(videosLike(packs, at).map((h) => h.video.id).sort()).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
    expect(videosLike(packs, at)[0].distance).toBe(0);
    // (The opening's first moves share their pawns with everything.)
    expect(kindAt(keyAfter('d4 d5'), 2)).toBeUndefined();
  });

  it('a list from before kinds still opens, and the same reading brings them', () => {
    const v = readVideo(video('aaaaaaaaaaa', CARLSBAD, {}, 0, 30));
    const { kinds, ...old } = v;
    const packs = packsOf([old]);
    expect(packs[0].kinds).toEqual([undefined]);
    expect(unpackVideos(packs[0])[0].kinds).toBeUndefined();
    packsOf([v], packs);
    expect(packs[0].kinds[0]).toEqual(kinds);
    expect(kindsOf(video('aaaaaaaaaaa', CARLSBAD, {}, 0, 30))).toEqual(kinds);
    // (And one without them doesn't take them away.)
    expect(addVideos(packs, [old]).size).toBe(0);
  });
});

describe('packs', () => {
  it('come back as they went in, always with the same bytes', () => {
    const videos = [video('aaaaaaaaaaa', 'e4 e5 Nf3 Nc6 Bb5'), video('bbbbbbbbbbb', 'd4 d5', { title: 'Ünïcode & “quotes”', seconds: null })].map(readVideo);
    const bytes = packVideos(videos);
    expect(packVideos(videos.map((v) => ({ ...v, stays: [...v.stays].reverse() })))).toEqual(bytes);
    const back = unpackVideos(openPack(bytes));
    expect(back.map((v) => v.title)).toEqual(['Sample video aaaaaaaaaaa', 'Ünïcode & “quotes”']);
    const sorted = (v: PackedVideo) => [...v.stays].sort((a, b) => a.hi - b.hi);
    // (A stay is at least a second: the last board of the video without a length has none after it.)
    expect(back.map(sorted)).toEqual(videos.map((v) => sorted(v).map((s) => ({ ...s, stay: Math.max(1, s.stay) }))));
    expect(packVideos(back)).toEqual(bytes);
  });

  it('find a position whatever order it was reached in, the longest stay first, with the moves played next', () => {
    const packs = packsOf([
      readVideo(video('aaaaaaaaaaa', 'Nf3 d5 d4 Nf6 c4', {}, 0, 5)),
      readVideo(video('bbbbbbbbbbb', 'd4 Nf6 Nf3 d5 c4', {}, 100, 60)),
      readVideo(video('ccccccccccc', 'd4 d5 Nf3 Nf6 Bf4')),
      readVideo(video('ddddddddddd', 'e4 e5')),
    ]);
    const hits = videosAt(packs, keyAfter('d4 d5 Nf3 Nf6'));
    expect(hits.map((h) => [h.video.id, h.first, h.stay, h.next])).toEqual([['bbbbbbbbbbb', 340, 60, 'c4'], ['ccccccccccc', 90, 20, 'Bf4'], ['aaaaaaaaaaa', 20, 5, 'c4']]);
    expect(movesNext(hits)).toEqual([['c4', 2], ['Bf4', 1]]);
    expect(countAt(packs, START_KEY)).toBe(4);
    expect(videosAt(packs, keyAfter('c4'))).toEqual([]);
    expect(videosAt([], START_KEY)).toEqual([]);
  });

  it('fill up one after the other; a new video changes the last pack only, and one read again takes its old place', () => {
    const id = (i: number) => `v${String(i).padStart(10, '0')}`;
    const packs = packsOf(Array.from({ length: PACK_VIDEOS + 3 }, (_, i) => readVideo(video(id(i), 'e4'))));
    expect(packs.map((p) => p.videos.length)).toEqual([PACK_VIDEOS, 3]);
    expect([...addVideos(packs, [readVideo(video('newnewnewne', 'd4'))]).keys()]).toEqual([1]);
    const again = addVideos(packs, [readVideo(video(id(7), 'c4', { read: 2000, title: 'Read again' }))]);
    expect([...again.keys()]).toEqual([0]);
    expect(again.get(0)![7].title).toBe('Read again');
    expect(again.get(0)).toHaveLength(PACK_VIDEOS);
    // (An older reading, from another device, changes nothing.)
    expect(addVideos(packs, [readVideo(video(id(7), 'c4', { read: 900 }))]).size).toBe(0);
  });

  it('hashes: the same for the same key, spread over both halves', () => {
    const keys = new Set<string>();
    let pos = startPos();
    for (const san of 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7 Qd2 O-O O-O-O Nbd7 g4 b5'.split(' ')) {
      const r = playSan(pos, san)!;
      pos = r.pos;
      keys.add(r.key);
    }
    expect(new Set([...keys].map((k) => hashKey(k)[0])).size).toBe(keys.size);
    expect(new Set([...keys].map((k) => hashKey(k)[1])).size).toBe(keys.size);
    expect(hashKey(START_KEY)).toEqual(hashKey(START_KEY));
  });

  it('keep thumbnails together, each as it was', () => {
    const a = new Uint8Array([1, 2, 3]);
    const b = new Uint8Array([4]);
    expect(openThumbs(packThumbs([['aaaaaaaaaaa', a], ['bbbbbbbbbbb', b]]))).toEqual([['aaaaaaaaaaa', a], ['bbbbbbbbbbb', b]]);
    expect(openThumbs(packThumbs([]))).toEqual([]);
  });
});

// ───────────── the program, the account and two devices ─────────────

const picture = (id: string) => new TextEncoder().encode(`picture of ${id}`);
/** The program on this computer: `videos` is its list, oldest reading first. */
function program(videos: ProgramVideo[], without: string[] = []) {
  const asked: string[] = [];
  const answer = async (url: string): Promise<Response> => {
    if (!url.startsWith(PROGRAM)) return new Response('not found', { status: 404 });
    const u = new URL(url);
    asked.push(u.pathname + u.search);
    if (u.pathname === '/v1/list') return Response.json({ format: 1, videos: videos.length, last: videos.at(-1)?.read ?? 0 });
    if (u.pathname === '/v1/videos') {
      const rest = videos.filter((v) => v.read > Number(u.searchParams.get('after')));
      return Response.json({ videos: rest.slice(0, 50), more: rest.length > 50 });
    }
    const id = u.pathname.split('/').at(-1)!;
    return without.includes(id) ? new Response('', { status: 404 }) : new Response(picture(id));
  };
  return { answer, asked, videos };
}

describe('the list on this device and in your account', () => {
  let desk: VideoListDB;
  let phone: VideoListDB;
  beforeEach(() => {
    desk = openVideoListDb(`desk-${Math.random()}`);
    phone = openVideoListDb(`phone-${Math.random()}`);
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    for (const d of [desk, phone]) await d.delete();
  });
  const titles = async (d: VideoListDB) => {
    const out: string[] = [];
    for (const r of await d.packs.toArray()) out.push(...openPack(new Uint8Array(await new Response(new Blob([r.data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())).videos.map((v) => v.title));
    return out.sort();
  };
  const v = (i: number, over: Partial<ProgramVideo> = {}) => video(`v${String(i).padStart(10, '0')}`, 'e4 e5 Nf3', { read: 1000 + i, title: `Video ${String(i).padStart(3, '0')}`, ...over });

  it('reads what the program has, a page at a time, and after that only what’s new', async () => {
    const p = program(Array.from({ length: 120 }, (_, i) => v(i)), ['v0000000003']);
    vi.stubGlobal('fetch', p.answer);
    expect(await readProgram(desk)).toBe(120);
    expect(await titles(desk)).toHaveLength(120);
    expect(p.asked.filter((a) => a.startsWith('/v1/videos'))).toEqual(['/v1/videos?after=0', '/v1/videos?after=1049', '/v1/videos?after=1099']);
    expect(await desk.thumbs.count()).toBe(120);
    expect((await desk.thumbs.get('v0000000003'))!.data).toHaveLength(0);
    p.asked.length = 0;
    expect(await readProgram(desk)).toBe(0);
    expect(p.asked).toEqual(['/v1/list']);
    p.videos.push(v(5, { read: 2000, title: 'Video 005 again' }), v(200, { read: 2001 }));
    expect(await readProgram(desk)).toBe(2);
    expect(p.asked).toContain('/v1/videos?after=1119');
    const now = await titles(desk);
    expect(now).toHaveLength(121);
    expect(now).toContain('Video 005 again');
  });

  it('says so when nothing answers, or something else does, and keeps the list', async () => {
    vi.stubGlobal('fetch', program([v(1)]).answer);
    await readProgram(desk);
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(readProgram(desk)).rejects.toThrow('Nothing on this computer answered');
    vi.stubGlobal('fetch', async () => new Response('<html>'));
    await expect(readProgram(desk)).rejects.toThrow('not with a video list');
    vi.stubGlobal('fetch', async () => new Response('', { status: 403 }));
    await expect(readProgram(desk)).rejects.toThrow('refused (403)');
    expect(await titles(desk)).toEqual(['Video 001']);
  });

  it('reaches the phone as a file of its own, only what changed each time, thumbnails when they’re shown', async () => {
    const p = program(Array.from({ length: PACK_VIDEOS + 5 }, (_, i) => v(i)));
    const server = fakeServer(p.answer);
    const { session } = await accountSignIn('lip_sampletokenone');
    await readProgram(desk);
    await syncVideoList(desk, session);
    server.calls.length = 0;
    await syncVideoList(phone, session);
    expect(server.calls).toEqual(['head', 'get']);
    expect(await titles(phone)).toEqual(await titles(desk));
    expect(await phone.thumbs.count()).toBe(0);
    // Nothing of it is in the synced training data.
    expect(await new AccountTransport(session).latestVersion()).toBeNull();

    // Nothing new: one small question.
    server.calls.length = 0;
    await syncVideoList(phone, session);
    expect(server.calls).toEqual(['head']);

    // One more video: the last pack and its thumbnails go up, and only that pack comes down.
    p.videos.push(v(300, { read: 5000 }));
    await readProgram(desk);
    const before = new Map((await phone.packs.toArray()).map((r) => [r.n, r.hash]));
    server.storage('sample_player').counts.written = 0;
    await syncVideoList(desk, session);
    expect(server.storage('sample_player').counts.written).toBeLessThan(14);
    await syncVideoList(phone, session);
    const after = new Map((await phone.packs.toArray()).map((r) => [r.n, r.hash]));
    expect(after.get(0)).toBe(before.get(0));
    expect(after.get(1)).not.toBe(before.get(1));
    expect(await titles(phone)).toContain('Video 300');
  });

  it('a lesson’s positions go along, and only the one that’s opened comes down', async () => {
    const p = program([v(1)]);
    const server = fakeServer(p.answer);
    const { session } = await accountSignIn('lip_sampletokenone');
    const lesson = (id: string, read: number) => ({ id, read, steps: [[1, START_KEY, 'start']] });
    const asked: string[] = [];
    const get = async (id: string) => (asked.push(id), id === 'none' ? undefined : lesson(id, id === 'a-_1' && asked.filter((x) => x === id).length > 1 ? 9 : 1));
    await readProgram(desk);
    await syncVideoList(desk, session);
    // Kept once each, and up with the list although no video is new.
    expect(await keepLessons(desk, [{ id: 'a-_1', read: 1 }, { id: 'b', read: 1 }, { id: 'none', read: 1 }], get)).toBe(2);
    expect(await keepLessons(desk, [{ id: 'a-_1', read: 1 }, { id: 'b', read: 1 }], get)).toBe(0);
    await syncVideoList(desk, session);

    await syncVideoList(phone, session);
    expect(await phone.lessons.count()).toBe(0);
    server.calls.length = 0;
    expect(await lessonKept('a-_1', phone, session)).toEqual(lesson('a-_1', 1));
    expect(server.calls).toEqual(['get']);
    expect(await lessonKept('nowhere', phone, session)).toBeUndefined();
    expect(await lessonKept('a-_1', phone, undefined)).toBeUndefined();

    // Read again on the computer: the phone, which has the old list, gets the new reading.
    await keepLessons(desk, [{ id: 'a-_1', read: 9 }, { id: 'b', read: 1 }], get);
    await syncVideoList(desk, session);
    expect(await lessonKept('a-_1', phone, session)).toEqual(lesson('a-_1', 9));

    // Another computer, with a video of its own and none of the lessons, leaves them where they are.
    const other = openVideoListDb(`other-${Math.random()}`);
    p.videos.push(v(2));
    await readProgram(other);
    await syncVideoList(other, session);
    expect(await lessonKept('b', phone, session)).toEqual(lesson('b', 1));
    await other.delete();
  });

  it('one lesson the program can’t give doesn’t keep the others, and it’s asked for again', async () => {
    let busy = true;
    const get = async (id: string) => {
      if (id === 'new' && busy) throw new Error('busy');
      return { id };
    };
    const names = [{ id: 'new', read: 3 }, { id: 'mid', read: 2 }, { id: 'old', read: 1 }];
    await expect(keepLessons(desk, names, get)).rejects.toThrow('busy');
    expect((await desk.lessons.toArray()).map((r) => r.id).sort()).toEqual(['mid', 'old']);
    busy = false;
    expect(await keepLessons(desk, names, get)).toBe(1);
  });

  it('a computer with an older reading of a lesson leaves the newer one in the account', async () => {
    const p = program([v(1)]);
    fakeServer((url) => p.answer(url));
    const { session } = await accountSignIn('lip_sampletokenone');
    const get = (read: number) => async (id: string) => ({ id, read });
    await readProgram(desk);
    await keepLessons(desk, [{ id: 'a', read: 9 }], get(9));
    await syncVideoList(desk, session);
    const other = openVideoListDb(`other-${Math.random()}`);
    await readProgram(other);
    await keepLessons(other, [{ id: 'a', read: 1 }, { id: 'b', read: 1 }], get(1));
    await syncVideoList(other, session);
    expect(await lessonKept('a', phone, session)).toEqual({ id: 'a', read: 9 });
    expect(await lessonKept('b', phone, session)).toEqual({ id: 'b', read: 1 });
    await other.delete();
  });

  it('a program that started over takes no lesson away, and only the last read are kept', async () => {
    const get = async (id: string) => ({ id });
    await keepLessons(desk, [{ id: 'a', read: 1 }], get);
    await keepLessons(desk, [], get);
    expect(await desk.lessons.count()).toBe(1);
    await keepLessons(desk, Array.from({ length: LESSONS_KEPT + 5 }, (_, i) => ({ id: `n${i}`, read: 10 + i })), get);
    expect(await desk.lessons.count()).toBe(LESSONS_KEPT);
    expect(await desk.lessons.bulkGet(['a', 'n4'])).toEqual([undefined, undefined]);
  });

  it('two computers that both added videos: the second save is refused, merged and nothing is lost, thumbnails included', async () => {
    const [a, b] = [program([v(1), v(2, { read: 1500, title: 'Video 002 newer' })]), program([v(2), v(3)])];
    let now = a;
    fakeServer((url) => now.answer(url));
    const { session } = await accountSignIn('lip_sampletokenone');
    await readProgram(desk);
    now = b;
    await readProgram(phone);
    await Promise.all([syncVideoList(desk, session), syncVideoList(phone, session)]);
    await syncVideoList(desk, session);
    await syncVideoList(phone, session);
    const all = ['Video 001', 'Video 002 newer', 'Video 003'];
    expect(await titles(desk)).toEqual(all);
    expect(await titles(phone)).toEqual(all);
    // A third device has every thumbnail there is.
    const tablet = openVideoListDb(`tablet-${Math.random()}`);
    await syncVideoList(tablet, session);
    expect(await titles(tablet)).toEqual(all);
    await tablet.delete();
  });

  it('deleted on one device: gone from the account and, at its next look, from the others', async () => {
    const p = program([v(1), v(2)]);
    fakeServer(p.answer);
    const { session } = await accountSignIn('lip_sampletokenone');
    await readProgram(desk);
    await syncVideoList(desk, session);
    await syncVideoList(phone, session);
    // (As "Delete the list" does on the phone, signed in there.)
    const { call } = await import('../services/account');
    const head = await call<{ version: string }>(session, 'head', { query: { file: 'videos', manifest: '0' } });
    await call(session, 'write', { body: { expected: head.version, manifest: { format: 1, savedAt: 1, groups: {} } }, query: { file: 'videos' } });
    await syncVideoList(desk, session);
    expect(await titles(desk)).toEqual([]);
    expect(await desk.thumbs.count()).toBe(0);
    await syncVideoList(desk, session);
    // Connect again: all of it, and up again.
    expect(await readProgram(desk)).toBe(2);
    await syncVideoList(desk, session);
    await syncVideoList(phone, session);
    expect(await titles(phone)).toEqual(['Video 001', 'Video 002']);
  });

  it('signed in to another account: a list that came from the first one isn’t put into the second', async () => {
    fakeServer(program([v(1)]).answer);
    const one = (await accountSignIn('lip_sampletokenone')).session;
    const two = (await accountSignIn('lip_sampletokentwo')).session;
    await readProgram(desk);
    await syncVideoList(desk, one);
    await syncVideoList(phone, one);
    await syncVideoList(phone, two);
    expect(await titles(phone)).toEqual([]);
    await syncVideoList(phone, one);
    expect(await titles(phone)).toEqual(['Video 001']);
  });

  it('the account keeps the list apart: other file names are refused, and its size limit is its own', async () => {
    const server = fakeServer();
    const { session } = await accountSignIn('lip_sampletokenone');
    const { call } = await import('../services/account');
    await expect(call(session, 'head', { query: { file: 'chunks' } })).rejects.toMatchObject({ status: 400 });
    await expect(call(undefined, 'head', { query: { file: 'videos' } })).rejects.toMatchObject({ status: 401 });
    await call(session, 'put', { body: { chunks: { [PIECE]: 'x'.repeat(100) } }, query: { file: 'videos' } });
    expect(server.storage('sample_player').dump()).toContain('"bytes:videos","v":"100"');
    // (Asked for among the training data, it isn't there.)
    expect(await call(session, 'get', { body: { keys: [PIECE] } })).toMatchObject({ missing: [PIECE] });
  });

  it('thumbnails: from this device, and cleared with the list', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:sample', revokeObjectURL: () => {} }));
    vi.stubGlobal('fetch', program([v(1), v(2)], ['v0000000002']).answer);
    await readProgram(desk);
    expect(await thumbOf('v0000000001', desk)).toBe('blob:sample');
    expect(await thumbOf('v0000000002', desk)).toBeNull();
    expect(await thumbOf('notonthelist', desk)).toBeNull();
    await clearVideoList(desk);
    expect(await desk.packs.count()).toBe(0);
    expect(await thumbOf('v0000000001', desk)).toBeNull();
    await deleteVideoList(desk);
  });
});
