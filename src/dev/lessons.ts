/**
 * An endgame series, made up (dev server only): two lists of videos to solve along with, as the program on your computer
 * would have them. The positions are the textbook ones, or invented; the titles, times and everything around them too.
 */
export interface MadeLesson {
  id: string;
  title: string;
  /** What the program has done with it. */
  state: 'read' | 'later' | 'new' | 'none';
  seconds: number;
  /** Each position set up, when, and the moves shown from it a while later. `asked`: how long after it's set up they say "try it". */
  parts: { at: number; fen: string; asked?: number; line: string; every?: number }[];
  /** Their words weren't read: no `asked` goes out. */
  silent?: boolean;
}

const LESSONS: { id: string; name: string; videos: MadeLesson[] }[] = [
  {
    id: 'made-up-endgames',
    name: 'Example Chess Coach · Endgames from zero',
    videos: [
      {
        id: 'lesson00001',
        title: 'Endgames from zero 1: the king leads the pawn',
        state: 'read',
        seconds: 640,
        parts: [
          { at: 20, fen: '4k3/8/4K3/4P3/8/8/8/8 w', asked: 14, line: 'Kd6 Kd8 e6 Ke8 e7 Kf7 Kd7' },
          { at: 130, fen: '8/8/8/3k4/8/3K4/3P4/8 ?', asked: 20, line: 'Kc3 Kc5 d4+ Kd5 Kd3' },
          { at: 260, fen: '7K/8/k1P5/7p/8/8/8/8 w', asked: 25, line: 'Kg7 h4 Kf6 Kb6 Ke5 h3 Kd6 h2 c7' },
          { at: 420, fen: '8/5pk1/6p1/4P2p/5P1P/6P1/5K2/8 w', line: 'Ke3 Kf8 Kd4 Ke7 Kd5' },
        ],
      },
      {
        id: 'lesson00002',
        title: 'Endgames from zero 2: rook endings you have to know',
        state: 'read',
        seconds: 900,
        parts: [
          { at: 30, fen: '1K1k4/1P6/8/8/8/8/r7/2R5 w', asked: 22, line: 'Rd1+ Ke7 Rd4 Ra1 Kc7 Rc1+ Kb6 Rb1+ Kc6 Rc1+ Kb5 Rb1+ Rb4' },
          { at: 300, fen: '4k3/7R/r7/3KP3/8/8/8/8 b', asked: 18, line: 'Rb6 e6 Rb1 Kd6 Rd1+' },
          { at: 520, fen: '8/5k2/R7/5p1p/5P1P/5KP1/1r6/8 w', asked: 30, line: 'Ra5 Kf6 Ra6+ Kf7' },
        ],
      },
      { id: 'lesson00003', title: 'Endgames from zero 3: when to trade the last rooks', state: 'read', seconds: 720, silent: true, parts: [
        { at: 25, fen: '8/pp3kpp/3r4/8/3R4/6P1/PP3K1P/8 w', line: 'Rxd6 Ke7' },
        { at: 240, fen: '8/8/1p2k1p1/p3p2p/P3K2P/1P4P1/8/8 w', line: 'b4 axb4 a5' },
      ] },
      { id: 'lesson00004', title: 'Endgames from zero 4: the wrong bishop', state: 'later', seconds: 1310, parts: [] },
      { id: 'lesson00005', title: 'Endgames from zero 5: queen against pawn', state: 'new', seconds: 980, parts: [] },
    ],
  },
];

/** Lessons that are on no list to solve along with, but have something to solve in them. */
export const others: MadeLesson[] = [
  { id: 'lesson00101', title: 'Speedrun, episode 12: a clean win with 1.d4', state: 'read', seconds: 2710, parts: [
    { at: 400, fen: 'r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N2N2/PP2BPPP/R1BQ1RK1 w', asked: 40, line: 'c5 b6 cxb6 axb6' },
    { at: 900, fen: '2r2rk1/pp1q1ppp/2n1pn2/3p4/3P4/P1N1PN2/1P1Q1PPP/2R2RK1 w', asked: 30, line: 'b4 a6 Na4 Qd6 Nc5' },
    { at: 1500, fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w', asked: 20, line: 'Rd8#' },
  ] },
  ...Array.from({ length: 24 }, (_, i): MadeLesson => ({
    id: `lesson002${String(i).padStart(2, '0')}`,
    title: `${['Minority attack, step by step', 'How to play against the Carlsbad structure', 'Caro-Kann: the short system explained'][i % 3]} (part ${1 + Math.floor(i / 3)})`,
    state: 'read',
    seconds: 1200 + i * 37,
    parts: [{ at: 60, fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w', asked: 20, line: 'Rd8#' }],
  })),
];

export const made = LESSONS;
const all = [...LESSONS.flatMap((s) => s.videos), ...others];
export const lessonOf = (id: string) => all.find((l) => l.id === id);
export const lessonSeconds = (id: string) => lessonOf(id)?.seconds ?? 600;
export const lessonTitle = (id: string) => lessonOf(id)?.title ?? 'A video of your own';
