/**
 * The program that keeps your video list, made up (dev server only): it answers at the same address with 40 videos that
 * play the sample openings, a few games each, and a drawn picture of each one's board, and with an endgame series to solve
 * along with (src/dev/lessons.ts). Titles and channels are invented.
 */
import { makeBoardFen } from 'chessops/fen';
import type { Position } from 'chessops/chess';
import { keyOf, moveNumberPrefix, playSan, posFromFen } from '../lib/chess';
import type { ProgramVideo } from '../lib/videoList';
import { lessonOf, made as series, others } from './lessons';
import { OPENINGS, positionsOf, REPERTOIRE_LINES, rng } from './fixtures';

const CHANNELS = ['Sample Chess Channel', 'Example Chess Coach', 'A Made-up Club'];
const TITLES = [
  'The Exchange Queen’s Gambit: pushing the center with f3 and e4',
  'Minority attack, step by step',
  'Speedrun, episode 12: a clean win with 1.d4',
  'Rapid games with commentary',
  'Speedrun, episode 31: four quick games',
  'Queen’s Gambit Declined, Exchange: all the plans',
  'How to play against the Carlsbad structure',
  'The Caro-Kann Advance for Black, from move one to the endgame you want',
  'Caro-Kann: the short system explained',
  'Italian Game: the quiet lines are the dangerous ones',
];

let made: { videos: ProgramVideo[]; boards: Map<string, Position> } | undefined;
function videos() {
  if (made) return made;
  const now = Date.now() / 1000;
  const boards = new Map<string, Position>();
  const lines = [...REPERTOIRE_LINES, ...Object.values(OPENINGS).map((o) => o.line)];
  // (Past 10...c6 they go different ways, for the moves played next.)
  const main = lines[0].split(' f3 ')[0];
  const ways = [lines[0], lines[0], `${main} Rab1 a5 a3 g6`, lines[0], `${main} h3 Be6 Rab1 a5`];
  const list = Array.from({ length: 40 }, (_, i): ProgramVideo => {
    const r = rng(500 + i * 13);
    const id = `sample${String(i).padStart(5, '0')}`;
    const steps: ProgramVideo['steps'] = [];
    let sec = 8 + Math.floor(r() * 40);
    // (The first line of the repertoire is in most of them, up to somewhere past move 6.)
    const games = [i % 3 ? ways[i % ways.length] : lines[i % lines.length], lines[Math.floor(r() * lines.length)]];
    games.forEach((line, g) => {
      const sans = line.split(' ').slice(0, 12 + Math.floor(r() * 16));
      const at = positionsOf(sans);
      at.forEach((pos, ply) => {
        steps.push([sec, keyOf(pos), ply ? `${moveNumberPrefix(ply - 1, true)}${sans[ply - 1]}` : 'start']);
        sec += 2 + Math.floor(r() ** 3 * (ply > 8 ? 220 : 40));
      });
      if (!g) boards.set(id, at[at.length - 1]);
      steps.push([sec, '', '']);
      sec += 30;
    });
    // Six read today, the others over the days before.
    return { id, title: i < TITLES.length ? TITLES[i] : `${TITLES[i % TITLES.length]} (part ${1 + Math.floor(i / TITLES.length)})`, channel: CHANNELS[i % CHANNELS.length], seconds: sec, read: now - (39 - i < 6 ? 39 - i : (39 - i) * 7200 + 86_400), steps };
  });
  return (made = { videos: list, boards });
}

const GLYPH: Record<string, string> = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
async function picture(pos: Position): Promise<Blob> {
  const c = new OffscreenCanvas(320, 180);
  const g = c.getContext('2d')!;
  g.fillStyle = '#2a2a2e';
  g.fillRect(0, 0, 320, 180);
  const s = 21;
  g.font = '19px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  makeBoardFen(pos.board).split('/').forEach((row, y) => {
    let x = 0;
    for (const ch of row.replace(/\d/g, (d) => '.'.repeat(Number(d)))) {
      g.fillStyle = (x + y) % 2 ? '#b58863' : '#f0d9b5';
      g.fillRect(6 + x * s, 6 + y * s, s, s);
      if (ch !== '.') {
        g.fillStyle = ch === ch.toUpperCase() ? '#ffffff' : '#1b1b1b';
        g.fillText(GLYPH[ch.toLowerCase()], 6 + x * s + s / 2, 7 + y * s + s / 2);
      }
      x++;
    }
  });
  g.fillStyle = '#5a5a62';
  g.fillRect(190, 40, 110, 70);
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
}

/** A made-up lesson as the program sends it: each change of the board, and when they asked for a solution. */
function lessonAnswer(id: string) {
  const l = lessonOf(id);
  if (!l || l.state !== 'read') return undefined;
  const steps: [number, string, string][] = [];
  for (const { at, fen, asked, line, every = 9 } of l.parts) {
    const [board, turn] = fen.split(' ');
    steps.push([at, `${board} ${turn} - -`, 'position']);
    let pos = posFromFen(`${board} ${turn === '?' ? 'w' : turn} - -`)!;
    let sec = at + (asked ?? 0) + 45;
    line.split(' ').forEach((san, i) => {
      const r = playSan(pos, san)!;
      pos = r.pos;
      steps.push([sec, keyOf(pos), `${moveNumberPrefix(i + (turn === 'b' ? 1 : 0), true)}${r.san}`]);
      sec += every;
    });
    steps.push([sec + 5, '', '']);
  }
  return { id, title: l.title, channel: 'Example Chess Coach', seconds: l.seconds, read: LESSONS_READ, steps, cues: l.silent ? null : l.parts.flatMap((p) => (p.asked ? [p.at + p.asked] : [])) };
}
const LESSONS_READ = 1_790_000_000;

export async function videoProgram(url: URL): Promise<Response> {
  if (url.pathname === '/v1/series')
    return Response.json({ series: series.map((s) => ({ id: s.id, name: s.name, videos: s.videos.map(({ id, title, seconds, state }) => ({ id, title, seconds, state, read: state === 'read' ? LESSONS_READ : null })) })), more: others.map((v) => ({ id: v.id, title: v.title, channel: 'Example Chess Coach', seconds: v.seconds, read: LESSONS_READ, cues: v.parts.filter((p) => p.asked).length })) });
  if (url.pathname.startsWith('/v1/lesson/')) {
    const lesson = lessonAnswer(decodeURIComponent(url.pathname.split('/').pop()!));
    return lesson ? Response.json(lesson) : new Response('', { status: 404 });
  }
  const { videos: list, boards } = videos();
  if (url.pathname === '/v1/list') return Response.json({ format: 1, videos: list.length, last: list[list.length - 1].read });
  if (url.pathname === '/v1/videos') {
    const rest = list.filter((v) => v.read > Number(url.searchParams.get('after')));
    return Response.json({ videos: rest.slice(0, 50), more: rest.length > 50 });
  }
  const pos = boards.get(url.pathname.split('/').pop()!);
  return pos ? new Response(await picture(pos), { headers: { 'content-type': 'image/jpeg' } }) : new Response('', { status: 404 });
}
