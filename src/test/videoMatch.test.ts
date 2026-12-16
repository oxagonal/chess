import { describe, expect, it } from 'vitest';
import openings from '../data/openings.json';
import { buildBook, familiesIn, matchVideos, movesInText, phraseOf, phraseScore, prepareVideos, watchUrl, words, type VideoDoc } from '../lib/videoMatch';
import { episodeNumber, gameChapterNumber, gameIdFromUrl, parseChannelRef, parseChapters, parseGameLinks, parseIsoDuration, parsePlaylistRef, trimDescription } from '../lib/videoText';

const book = buildBook((openings as unknown as [string, string, string][]).map(([name]) => name));
const NOW = Date.UTC(2026, 11, 1);

let n = 0;
function video(title: string, more: Partial<VideoDoc> = {}): VideoDoc {
  return { id: `v${n++}`, channelId: 'UC1', channelTitle: 'A channel', title, description: '', publishedAt: NOW - 200 * 86_400_000, durationSec: 900, chapters: [], ...more };
}

const titles = (hits: { video: VideoDoc }[]) => hits.map((h) => h.video.title);

describe('reading a video’s description', () => {
  it('reads ISO 8601 durations', () => {
    expect(parseIsoDuration('PT1H2M3S')).toBe(3723);
    expect(parseIsoDuration('PT45S')).toBe(45);
    expect(parseIsoDuration('P1DT2H')).toBe(93_600);
    expect(parseIsoDuration('P0D')).toBe(0);
    expect(parseIsoDuration('nonsense')).toBe(0);
  });

  it('finds chapter timestamps before or after their words, several on a line too', () => {
    const d = [
      'In this video we go through the Sicilian.',
      '0:00 Intro',
      '2:15 - Game 1 vs foo_bar (1650)',
      '12:30 Sicilian Four Knights',
      '1:02:03 | Endgame',
      'Najdorf - 1:10:00',
      'Watch https://youtu.be/abc?t=1:30 for more',
      '0:00 Intro 2:30 Game 1 9:10 Game 2',
      '99:99 not a time',
    ].join('\n');
    expect(parseChapters(d, 5000)).toEqual([
      { start: 0, title: 'Intro' },
      { start: 135, title: 'Game 1 vs foo_bar (1650)' },
      { start: 150, title: 'Game 1' },
      { start: 550, title: 'Game 2' },
      { start: 750, title: 'Sicilian Four Knights' },
      { start: 3723, title: 'Endgame' },
      { start: 4200, title: 'Najdorf' },
    ]);
    // Past the end of the video: dropped.
    expect(parseChapters('0:00 Intro\n20:00 Later', 600)).toEqual([{ start: 0, title: 'Intro' }]);
  });

  it('finds game links, with the timestamp on their line', () => {
    const d = [
      '3:05 Game 1: https://lichess.org/abcd1234',
      'Game 2 https://lichess.org/AbCd1234wxyz/black',
      'Practice here: https://lichess.org/practice and https://lichess.org/training',
      '17:40 https://www.chess.com/game/live/123456789',
      'https://www.chess.com/live/game/987654321 and again https://lichess.org/abcd1234',
    ].join('\n');
    expect(parseGameLinks(d)).toEqual([
      { site: 'lichess', id: 'abcd1234', start: 185 },
      { site: 'lichess', id: 'AbCd1234' },
      { site: 'chesscom', id: '123456789', start: 1060 },
      { site: 'chesscom', id: '987654321' },
    ]);
    expect(gameIdFromUrl('https://lichess.org/AbCd1234/black')).toEqual({ site: 'lichess', id: 'AbCd1234' });
    expect(gameIdFromUrl('https://www.chess.com/game/live/111222333')).toEqual({ site: 'chesscom', id: '111222333' });
  });

  it('reads episode numbers, game chapters, channels and playlists', () => {
    expect(episodeNumber('Sensei Speedrun | Episode 12')).toBe(12);
    expect(episodeNumber('Speedrun Ep. 3: the Najdorf')).toBe(3);
    expect(episodeNumber('Speedrun #45')).toBe(45);
    expect(episodeNumber('Climbing to 2000 (7)')).toBe(7);
    expect(episodeNumber('The Najdorf explained')).toBeUndefined();
    expect(gameChapterNumber('Game #3 vs xyz')).toBe(3);
    expect(gameChapterNumber('Endgame')).toBeUndefined();
    expect(parseChannelRef('@danielnaroditskyGM')).toEqual({ handle: '@danielnaroditskyGM' });
    expect(parseChannelRef('https://www.youtube.com/@GothamChess/videos')).toEqual({ handle: '@GothamChess' });
    expect(parseChannelRef('UC1234567890123456789012')).toEqual({ id: 'UC1234567890123456789012' });
    expect(parseChannelRef('https://youtube.com/channel/UC1234567890123456789012')).toEqual({ id: 'UC1234567890123456789012' });
    expect(parseChannelRef('not a channel!')).toBeUndefined();
    expect(parsePlaylistRef('https://www.youtube.com/playlist?list=PLabcdefghijklmnop')).toBe('PLabcdefghijklmnop');
    expect(parsePlaylistRef('speedrun')).toBeUndefined();
  });

  it('keeps a short description: no links, sponsors or timestamped lines', () => {
    const d = 'The Najdorf, move by move.\n\nhttps://example.com\nUse code CHESS for 20% off!\n0:00 Intro\n#chess #najdorf\nJoin my Discord';
    expect(trimDescription(d)).toBe('The Najdorf, move by move.');
  });
});

describe('words and phrases', () => {
  it('reads names the same however they’re spelled', () => {
    expect(words("King's Indian Defence")).toEqual(words('Kings Indian Defense'));
    expect(words('Grünfeld')).toEqual(['grunfeld']);
    expect(words('Gruenfeld')).toEqual(['grunfeld']);
    expect(words('Caro-Kann')).toEqual(['caro', 'kann']);
    expect(words('Réti Opening')).toEqual(['reti', 'opening']);
    expect(words('4 Knights')).toEqual(words('Four Knights'));
    expect(words('Petroff')).toEqual(words('Petrov'));
  });

  it('tells the King’s Indian Defense from the King’s Indian Attack', () => {
    const kid = phraseOf("King's Indian Defense");
    const kia = phraseOf("King's Indian Attack");
    expect(phraseScore(kid, words('The Kings Indian explained'))).toBe(1);
    expect(phraseScore(kid, words("King's Indian Attack for White"))).toBe(0);
    expect(phraseScore(kia, words('King’s Indian Defense: Mar del Plata'))).toBe(0);
    expect(phraseScore(kia, words('The KIA'))).toBe(1);
    expect(familiesIn(words("King's Indian Defense"), book)).toEqual(['king indian']);
  });

  it('reads numbered moves in a text', () => {
    expect(movesInText('After 1.e4 c5 2.Nf3 d6 3. d4 cxd4 we look at 6.Be3 and 6...e5!')).toEqual([
      { ply: 0, san: 'e4' },
      { ply: 1, san: 'c5' },
      { ply: 2, san: 'Nf3' },
      { ply: 3, san: 'd6' },
      { ply: 4, san: 'd4' },
      { ply: 5, san: 'cxd4' },
      { ply: 10, san: 'Be3' },
      { ply: 11, san: 'e5' },
    ]);
    expect(movesInText('Top 10 tricks in 2024')).toEqual([]);
  });
});

describe('matching videos to the line on the board', () => {
  const fourKnights = {
    openingNames: ['Sicilian Defense', 'Sicilian Defense: Old Sicilian', 'Sicilian Defense: Open', 'Sicilian Defense: Four Knights Variation'],
    sans: 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e6'.split(' '),
    now: NOW,
  };

  it('ranks the exact variation first, a chapter on it with its time, the whole opening below, other openings not at all', () => {
    const vids = [
      video('Sicilian Defense for beginners'),
      video('The Sicilian Four Knights: a complete guide'),
      video('Four Knights Game: Scotch Variation'),
      video('1.e4 c5 sidelines lecture', { durationSec: 5400, chapters: [{ start: 0, title: 'Intro' }, { start: 750, title: 'Sicilian Four Knights' }, { start: 2400, title: 'Alapin' }] }),
      video('Sicilian Dragon explained'),
      video('Speedrun #12', { description: 'Today: the Sicilian Defence, Four Knights Variation, and a London.' }),
      video('Rook endgames you must know'),
    ];
    const hits = matchVideos(prepareVideos(vids), fourKnights, book);
    const t = titles(hits);
    expect(t.slice(0, 2).sort()).toEqual(['1.e4 c5 sidelines lecture', 'The Sicilian Four Knights: a complete guide']);
    expect(t.indexOf('Speedrun #12')).toBeGreaterThan(-1);
    expect(t.indexOf('Sicilian Defense for beginners')).toBeGreaterThan(t.indexOf('The Sicilian Four Knights: a complete guide'));
    expect(t).not.toContain('Four Knights Game: Scotch Variation');
    expect(t).not.toContain('Rook endgames you must know');
    // Another Sicilian line counts for much less than the opening in general.
    const dragon = hits.find((h) => h.video.title === 'Sicilian Dragon explained');
    expect(dragon?.score ?? 0).toBeLessThan(hits.find((h) => h.video.title === 'Sicilian Defense for beginners')!.score);
    const lecture = hits.find((h) => h.video.title === '1.e4 c5 sidelines lecture')!;
    expect(lecture.start).toBe(750);
    expect(lecture.why).toMatch(/chapter at 12:30, “Sicilian Four Knights”, names Sicilian Defense: Four Knights Variation/);
    expect(watchUrl(lecture.video.id, lecture.start)).toBe(`https://www.youtube.com/watch?v=${lecture.video.id}&t=750s`);
  });

  it('prefers the more specific name: Najdorf English Attack, then the Najdorf, then the Sicilian', () => {
    const ctx = {
      openingNames: ['Sicilian Defense', 'Sicilian Defense: Open', 'Sicilian Defense: Najdorf Variation', 'Sicilian Defense: Najdorf Variation, English Attack'],
      sans: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3'.split(' '),
      now: NOW,
    };
    const vids = [video('The Sicilian, explained'), video('Najdorf for club players'), video('Najdorf English Attack: the main line'), video('Najdorf: 6.Bg5 is back')];
    const t = titles(matchVideos(prepareVideos(vids), ctx, book));
    expect(t.slice(0, 3)).toEqual(['Najdorf English Attack: the main line', 'Najdorf for club players', 'The Sicilian, explained']);
    // 6.Bg5 is another move than this line's 6.Be3.
    expect(t.indexOf('Najdorf: 6.Bg5 is back')).toBe(-1);
  });

  it('counts this line’s moves in a title or chapter, up to the position on the board', () => {
    const ctx = { openingNames: ['Sicilian Defense', 'Sicilian Defense: Najdorf Variation'], sans: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3'.split(' '), now: NOW };
    const vids = [video('Opening ideas', { chapters: [{ start: 0, title: 'Intro' }, { start: 300, title: '6.Be3 e5 7.Nb3' }] })];
    const [hit] = matchVideos(prepareVideos(vids), ctx, book);
    expect(hit.start).toBe(300);
    expect(hit.why).toMatch(/up to the position on the board \(move 6\)/);
  });

  it('matches across spellings and accents', () => {
    const ctx = { openingNames: ['Grünfeld Defense', 'Grünfeld Defense: Exchange Variation'], sans: 'd4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4'.split(' '), now: NOW };
    const t = titles(matchVideos(prepareVideos([video('Gruenfeld Defence: the Exchange'), video('Grunfeld basics')]), ctx, book));
    expect(t).toEqual(['Gruenfeld Defence: the Exchange', 'Grunfeld basics']);
  });

  it('leaves out a mere mention in a description, and lectures on many openings rank lower', () => {
    const ctx = { openingNames: ['French Defense', 'French Defense: Advance Variation'], sans: 'e4 e6 d4 d5 e5'.split(' '), now: NOW };
    const vids = [
      video('My best games', { description: 'Some French Defense games.' }),
      video('French, Caro-Kann, Sicilian, Pirc: which to play?'),
      video('The French Advance'),
    ];
    const t = titles(matchVideos(prepareVideos(vids), ctx, book));
    expect(t[0]).toBe('The French Advance');
    expect(t).not.toContain('My best games');
  });

  it('names the pawn structure when it matches', () => {
    const ctx = { openingNames: ["Queen's Gambit Declined", "Queen's Gambit Declined: Exchange Variation"], sans: 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5'.split(' '), structureLabel: 'Carlsbad', now: NOW };
    const [hit] = matchVideos(prepareVideos([video('The Carlsbad structure and the minority attack')]), ctx, book);
    expect(hit.why).toMatch(/pawn structure \(Carlsbad\)/);
  });
});
