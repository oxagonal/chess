import { describe, expect, it } from 'vitest';
import { indexDocs, parseCsv, parseSpeedrunIndex, startSeconds, youtubeId } from '../lib/speedrunIndex';
import { matchVideos, prepareVideos } from '../lib/videoMatch';

// Made-up rows in the table's shape (only an episode's first game has the video's link).
const CSV = [
  'series_no,game_no,rating,color,opening,link,start,analysis,series,creator,move1,move2,move3,move4',
  '7,1,1200,W,Vienna Game,https://www.youtube.com/watch?v=AAAAAAAAAAA&list=PLx&index=7,0.00,,Test Run,Danya,,,,',
  '7,2,,B,"Sicilian Defense: Najdorf, English Attack",,12.05,,Test Run,Danya,,,,',
  '8,1,1300,B,Caro-Kann Advance,https://youtu.be/BBBBBBBBBBB?t=30,0.30,,Test Run,Danya,1. e4 c6,2. d4 d5,3. e5 Bf5,',
  '8,2,,W,,,9.10,,Test Run,Danya,,,,',
].join('\r\n');

describe('the speedrun opening index', () => {
  it('reads the table: quoted names, times as minutes.seconds, a video for the episode’s later games', () => {
    expect(parseCsv('a,"b, c",""""\n1,2,3')).toEqual([
      ['a', 'b, c', '"'],
      ['1', '2', '3'],
    ]);
    expect(startSeconds('12.05')).toBe(725);
    expect(startSeconds('1:02:03')).toBe(3723);
    expect(youtubeId('https://youtu.be/BBBBBBBBBBB?t=30')).toBe('BBBBBBBBBBB');
    const games = parseSpeedrunIndex(CSV);
    // The row without an opening is left out.
    expect(games).toHaveLength(3);
    expect(games[1]).toMatchObject({ episode: 7, game: 2, color: 'black', videoId: 'AAAAAAAAAAA', start: 725, opening: 'Sicilian Defense: Najdorf, English Attack' });
    expect(games[0].rating).toBe(1200);
  });

  it('finds the game by its opening, at its time in the video', () => {
    const docs = indexDocs(parseSpeedrunIndex(CSV), new Map());
    expect(docs.map((d) => d.chapters.length)).toEqual([2, 1]);
    const hits = matchVideos(prepareVideos(docs), { openingNames: ['Sicilian Defense', 'Sicilian Defense: Najdorf Variation', 'Sicilian Defense: Najdorf Variation, English Attack'], sans: [] });
    expect(hits[0]).toMatchObject({ start: 725 });
    expect(hits[0].video.id).toBe('AAAAAAAAAAA');
    const caro = matchVideos(prepareVideos(docs), { openingNames: ['Caro-Kann Defense', 'Caro-Kann Defense: Advance Variation'], sans: [] });
    expect(caro[0]?.video.id).toBe('BBBBBBBBBBB');
    expect(caro.some((h) => h.video.id === 'AAAAAAAAAAA')).toBe(false);
  });
});
