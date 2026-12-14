/**
 * The endgames every player should be able to win or hold, to practice against perfect defense (the
 * Endgames page, lib/endgame). Each was checked against Lichess's tablebase: the goal is what the side
 * to move gets with best play, and most leave only a move or two that keep it. You play the side to move.
 * After the first time a drill is set up differently (`vary`, lib/endgameVariants), so titles and hints
 * write the squares and files they name in braces — `{c4}`, the `{a}`-file — to move with the position.
 */
import type { Vary } from '../lib/endgameVariants';

export interface EndgameDrill {
  id: string;
  group: 'Mates' | 'King and pawn' | 'Queen against pawn' | 'Rook endings' | 'Trade or not' | 'Studies';
  title: string;
  /**
   * The method in a few words, asked before you play once you know it (pick it out of three): the
   * plan, not the moves.
   */
  method: string;
  /**
   * The core: the few positions you can't play without (de la Villa's "maximum" usefulness), to know
   * cold. The rest are worth knowing, but come after.
   */
  core?: boolean;
  fen: string;
  goal: 'win' | 'draw';
  /** Only a mate finishes it (no pawns to promote). */
  mate?: boolean;
  /** The idea, shown on request. */
  hint: string;
  hard?: boolean;
  /** How it may be set up after the first time (each candidate checked with the tablebase). */
  vary?: Vary;
}

export const ENDGAME_DRILLS: EndgameDrill[] = [
  {
    id: 'mate-q',
    group: 'Mates',
    title: 'Queen mate',
    method: 'Box the king in with your queen, then bring your king',
    core: true,
    fen: '8/8/8/3k4/8/8/8/Q3K3 w - - 0 1',
    goal: 'win',
    mate: true,
    hint: 'Box the king in with your queen a knight’s move away from it, shrink the box, then bring your king up and mate on the edge. Watch out for stalemate.',
    vary: { random: { minDtm: 11 } },
  },
  {
    id: 'mate-r',
    group: 'Mates',
    title: 'Rook mate',
    method: 'Cut the king off and check when the kings face each other',
    core: true,
    fen: '8/8/8/3k4/8/8/8/R3K3 w - - 0 1',
    goal: 'win',
    mate: true,
    hint: 'Cut the king off with the rook and bring your king up. When the kings face each other, check: the box gets a line smaller each time. Mate comes on the edge.',
    vary: { random: { minDtm: 19 } },
  },
  {
    id: 'mate-bb',
    group: 'Mates',
    title: 'Two bishops',
    method: 'Bishops side by side as a wall, into a corner',
    fen: '8/8/8/3k4/8/8/8/2B1KB2 w - - 0 1',
    goal: 'win',
    mate: true,
    hint: 'Side by side, the bishops make a wall the king can’t cross. Push it to the edge and into a corner with your king’s help, then mate.',
    vary: { random: { minDtm: 23 } },
  },
  {
    id: 'mate-bn',
    group: 'Mates',
    title: 'Bishop and knight',
    method: 'Into a corner of the bishop’s color (the W maneuver)',
    fen: '8/8/8/3k4/8/8/8/1N2KB2 w - - 0 1',
    goal: 'win',
    mate: true,
    hard: true,
    hint: 'Mate only comes in a corner of the bishop’s color. Drive the king to the edge, then walk it along to the right corner — the knight covers the squares the bishop can’t (the W maneuver). You have 50 moves.',
    vary: { random: { minDtm: 41 } },
  },
  {
    id: 'kp-sixth',
    group: 'King and pawn',
    title: 'King on the sixth',
    method: 'Step aside and take the square in front of the pawn',
    core: true,
    fen: '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1',
    goal: 'win',
    hint: 'With your king on the sixth, in front of the pawn, it wins whoever is to move. Don’t push yet: step aside and take the square in front of the pawn.',
    vary: { shift: [-3, 2], flip: true },
  },
  {
    id: 'kp-key',
    group: 'King and pawn',
    title: 'King first',
    method: 'King in front of the pawn before the pawn moves',
    core: true,
    fen: '8/8/3k4/8/8/3K4/3P4/8 w - - 0 1',
    goal: 'win',
    hint: 'Get your king in front of the pawn, as far up as you can (two squares ahead of it is the key), before the pawn moves. Pushing too soon draws.',
    vary: { shift: [-2, 3], flip: true, slide: { d3: ['c3', 'e3'], d6: ['c6', 'e6'] } },
  },
  {
    id: 'kp-opposition',
    group: 'King and pawn',
    title: 'Take the opposition',
    method: 'Take the opposition and back straight down',
    core: true,
    fen: '4k3/8/8/4K3/4P3/8/8/8 b - - 0 1',
    goal: 'draw',
    hint: 'Face their king with one square between you — the opposition — and keep it as they come forward. Back straight down, never to the side.',
    vary: { shift: [-3, 2], flip: true },
  },
  {
    id: 'kp-hold',
    group: 'King and pawn',
    title: 'Stay in front',
    method: 'Stay in front of the pawn and take the opposition',
    core: true,
    fen: '8/8/8/3k4/8/8/3PK3/8 b - - 0 1',
    goal: 'draw',
    hint: 'Keep your king in front of the pawn. When their king comes up, take the opposition.',
    vary: { shift: [-2, 2], mirror: true, flip: true },
  },
  {
    id: 'kp-blocked',
    group: 'King and pawn',
    title: 'Blocked pawns',
    method: 'Keep their king off the squares beside the pawns',
    fen: '8/8/8/1k1p4/3P4/1K6/8/8 w - - 0 1',
    goal: 'draw',
    hint: 'With the pawns blocked, it’s about the squares beside them. Their king wants {c4} or {e4} to win your pawn: keep it out.',
    vary: { shift: [-1, 3], mirror: true, flip: true },
  },
  {
    id: 'kp-outside',
    group: 'King and pawn',
    title: 'Outside passed pawn',
    method: 'Head for their passed pawn at once',
    core: true,
    fen: '8/5k2/8/p7/8/5K2/7P/8 w - - 0 1',
    goal: 'draw',
    hint: 'Their {a}-pawn is far from your king. Start toward it now: there’s no time to lose.',
    vary: { mirror: true, flip: true, slide: { f3: ['e3'], f7: ['e7', 'g7', 'f6'] } },
  },
  {
    id: 'reti',
    group: 'Studies',
    title: 'Réti’s study',
    method: 'One king move that chases their pawn and helps yours',
    fen: '7K/8/k1P5/7p/8/8/8/8 w - - 0 1',
    goal: 'draw',
    hint: 'It looks hopeless: your king is miles from their {h}-pawn and your {c}-pawn will fall. But one king move can chase their pawn and help your own at the same time (Réti, 1921).',
    vary: { mirror: true, flip: true },
  },
  {
    id: 'saavedra',
    group: 'Studies',
    title: 'Saavedra',
    method: 'Walk the king up to end the checks, then dodge the stalemate trick',
    fen: '8/8/1KP5/3r4/8/8/8/k7 w - - 0 1',
    goal: 'win',
    hard: true,
    hint: 'Push the pawn and walk your king toward their rook to end the checks. When it’s time to promote, look for their stalemate trick first.',
    vary: { mirror: true, flip: true },
  },
  {
    id: 'q-vs-d',
    group: 'Queen against pawn',
    title: 'Queen against a pawn on the seventh',
    method: 'Checks and pins to force their king in front of the pawn',
    core: true,
    fen: '8/8/8/8/4K3/8/3pk3/7Q w - - 0 1',
    goal: 'win',
    hint: 'Check (or pin) to get your queen in front of the pawn and force their king onto the queening square. Each time it blocks, bring your king a step closer.',
    vary: { shift: [-2, 0], mirror: true, flip: true },
  },
  {
    id: 'q-vs-c',
    group: 'Queen against pawn',
    title: 'Queen against a pawn on the {c}-file',
    method: 'Checks to gain time while your king comes in',
    fen: '8/8/8/8/K7/8/1kp5/7Q w - - 0 1',
    goal: 'win',
    hint: 'A pawn on the {c}-file (or the {a}-file) can draw by stalemate when your king is far away, but here it’s close enough. Use checks to gain time and bring your king in.',
    vary: { mirror: true, flip: true },
  },
  {
    id: 'q-vs-a-draw',
    group: 'Queen against pawn',
    title: 'Hold the draw with a pawn on the {a}-file',
    method: 'Stay in the corner by the pawn: stalemate saves you',
    fen: '7K/8/8/4Q3/8/8/pk6/8 b - - 0 1',
    goal: 'draw',
    hint: 'Stay in front of the pawn or right beside it ({b1}, {a1}, {b2}). Once your king is in the corner with the pawn on {a2}, their queen can’t come any closer without stalemating you, and their king is too far away to help. Step away from the pawn and it’s lost.',
    vary: { mirror: true, flip: true, slide: { h8: ['g8', 'h7', 'g7'] } },
  },
  {
    id: 'q-vs-c-draw',
    group: 'Queen against pawn',
    title: 'Hold the draw with a pawn on the {c}-file',
    method: 'Go to the corner and leave the pawn: taking it is stalemate',
    fen: '7K/8/8/4Q3/8/8/1kp5/8 b - - 0 1',
    goal: 'draw',
    hint: 'Keep your king next to the pawn. When a check would drive it in front of the pawn, to {c1}, you can go to the corner ({a1}) instead and leave the pawn: taking it on {c2} is stalemate. Their king is too far away to help. Walk away from the pawn and it’s lost.',
    vary: { mirror: true, flip: true, slide: { h8: ['g8', 'h7', 'g7'] } },
  },
  {
    id: 'lucena',
    group: 'Rook endings',
    title: 'Lucena: build a bridge',
    method: 'Build a bridge',
    core: true,
    fen: '1K6/1P1k4/8/8/8/8/r7/2R5 w - - 0 1',
    goal: 'win',
    hint: 'Your king can’t get out yet: their rook guards the {a}-file and their king guards {c7} and {c8}. First check on the {d}-file to push their king a file further away. Then put your rook on your fourth rank and walk your king out ({c7}, then {b6}…). Their rook checks from below; once your king is on the {b}-file, block the check with your rook on {b4}. That’s the bridge.',
    vary: { shift: [0, 2], mirror: true, flip: true, slide: { c1: ['c2', 'c3', 'c4'], a2: ['a1', 'a3', 'a4'] } },
  },
  {
    id: 'philidor',
    group: 'Rook endings',
    title: 'Philidor: third-rank defense',
    method: 'Rook on the third rank, then check from behind',
    core: true,
    fen: '4k3/8/8/3PK3/8/8/7r/R7 b - - 0 1',
    goal: 'draw',
    hint: 'Put your rook on your third rank and keep their king off it. Once the pawn steps forward, go behind it and check from far away.',
    vary: { mirror: true, flip: true, slide: { a1: ['a2', 'a3', 'b1'], h2: ['h1', 'g2'] } },
  },
  {
    id: 'r-vs-p-win',
    group: 'Rook endings',
    title: 'Rook against pawn: bring the king',
    method: 'Bring your king over at once',
    core: true,
    fen: '8/8/8/8/1k6/8/1p6/4K2R w - - 0 1',
    goal: 'win',
    hint: 'Your rook can stop the pawn, but only your king can win it. Bring it over now, the fastest way.',
    vary: { mirror: true, flip: true, slide: { e1: ['d1', 'f1', 'e2'] } },
  },
  {
    id: 'r-vs-p-draw',
    group: 'Rook endings',
    title: 'Rook against pawn: hold on',
    method: 'Keep your king next to the pawn',
    core: true,
    fen: '8/8/8/8/8/4k3/4p3/1K5R b - - 0 1',
    goal: 'draw',
    hint: 'Keep your king next to your pawn. Together they can hold the rook off; on its own the pawn falls.',
    vary: { mirror: true, flip: true, slide: { b1: ['a1', 'a2', 'b2'] } },
  },
  {
    id: 'vancura',
    group: 'Rook endings',
    title: 'Vancura: hold against the {a}-pawn',
    method: 'Rook on the sixth attacking the pawn from the side',
    core: true,
    fen: 'R7/6k1/P4r2/8/8/8/6K1/8 b - - 0 1',
    goal: 'draw',
    hint: 'Their rook is stuck in front of its pawn. Keep your rook on the sixth rank, attacking the pawn from the side, and your king on {g7} or {h7}. If their king comes to help, check it from behind. Don’t go after the pawn with your king, and don’t take it while their rook would get to the seventh.',
    vary: { flip: true },
  },
  {
    id: 'short-side',
    group: 'Rook endings',
    title: 'Short side, long side',
    method: 'King to the short side, rook to the long side to check',
    core: true,
    fen: '4k3/7R/4K3/4P3/8/8/8/r7 b - - 0 1',
    goal: 'draw',
    hint: 'Your king goes to the short side of the pawn ({f8}), your rook stays on the long side, far away, to check from the side ({a6}+). Toward the long side your king would be in your rook’s way.',
    vary: { mirror: true, flip: true },
  },
  {
    id: 'trade-kp',
    group: 'Trade or not',
    title: 'Trade or not: rooks face to face',
    method: 'Trade rooks: the pawn ending is won',
    fen: '8/8/3rk3/8/3RK3/4P3/8/8 w - - 0 1',
    goal: 'win',
    hint: 'Count the pawn ending: after the rooks come off, can your king reach a key square in front of the pawn ({d5}, {e5} or {f5}) before theirs stops it? With the rooks on, their king sits in front of the pawn and it’s a draw.',
    vary: { mirror: true, flip: true },
  },
  {
    id: 'keep-rooks',
    group: 'Trade or not',
    title: 'Trade or not: a rook’s pawn',
    method: 'Keep the rooks on and cut their king off further',
    fen: '2r5/3k4/1K6/P7/8/8/8/2R5 w - - 0 1',
    goal: 'win',
    hint: 'Trading rooks lets their king reach the corner in front of your {a}-pawn, and that’s a draw. Keep the rooks on and push their king further away: check on the {d}-file.',
    vary: { mirror: true, flip: true },
  },
];

export const ENDGAME_GROUPS: EndgameDrill['group'][] = ['Mates', 'King and pawn', 'Queen against pawn', 'Rook endings', 'Trade or not', 'Studies'];

/** The core drills (EndgameDrill.core). */
export const CORE_DRILLS = ENDGAME_DRILLS.filter((d) => d.core);

/**
 * Three methods to pick from before you play a drill you know: its own and two others, the same kind
 * of endgame first (so it's a real choice), shuffled. `rnd`: 0 ≤ x < 1.
 */
export function methodChoices(drill: EndgameDrill, rnd: () => number = Math.random): string[] {
  const others = (same: boolean) => ENDGAME_DRILLS.filter((d) => d.id !== drill.id && (d.group === drill.group) === same && d.method !== drill.method).map((d) => d.method);
  const pick = (from: string[], n: number) => {
    const pool = [...new Set(from)];
    const out: string[] = [];
    while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]);
    return out;
  };
  const near = pick(others(true), 2);
  const all = [drill.method, ...near, ...pick(others(false), 2 - near.length)];
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [all[i], all[j]] = [all[j], all[i]];
  }
  return all;
}
