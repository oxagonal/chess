/**
 * How the middlegame's slips are told (lib/slipKinds) over a set of games, and why the unclear ones are: the
 * instrumentation for tuning the rules. With no file, the made-up sample profile (src/dev/fixtures, what ?seed
 * puts in a browser). With a file, the games in it: a backup (Settings, Back up) or any JSON with a `games` list of
 * stored games; as the panel does, your last 200 analyzed games, or all of them with --all. Your tags (the review's
 * reasons, the puzzles' misses, from the backup's tacticCards) make the agreement line.
 *
 *   npx tsx scripts/slipReasons.ts [file.json] [--all] [--show <kind or reason> [n]]
 *
 * --show prints n (default 8) of that kind's or reason's slips: the position, your move, the better move's line,
 * their line after your move, the evaluations and the costs.
 */
import { readFileSync } from 'node:fs';
import { fenOf, moveNumberPrefix, playUci, type Color } from '../src/lib/chess';
import { analyzed } from '../src/lib/gamePicks';
import { winFor, type Score } from '../src/lib/review';
import { kindOf, kindsOver, ratingIn, tellGameSlips, toldHere, UNCLEAR_REASONS, type GameTold, type SlipKind, type UnclearReason } from '../src/lib/slipKinds';
import type { TacticCard } from '../src/lib/tacticCards';
import type { StoredGame } from '../src/lib/types';
import { gamePoints, replayOf, whereWent, type GamePoints, type Replay } from '../src/lib/winback';
import { fakeReview, yourGames } from '../src/dev/fixtures';
import type { Position } from 'chessops/chess';

const args = process.argv.slice(2);
const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--show' && !/^\d+$/.test(a));
const all = args.includes('--all');
const showAt = args.indexOf('--show');
const show = showAt >= 0 ? args[showAt + 1] : undefined;
const showN = showAt >= 0 && /^\d+$/.test(args[showAt + 2] ?? '') ? Number(args[showAt + 2]) : 8;

let games: StoredGame[];
let cards: Pick<TacticCard, 'id' | 'reason' | 'game'>[] = [];
if (file) {
  const data = JSON.parse(readFileSync(file, 'utf8')) as { games: StoredGame[]; tacticCards?: TacticCard[] };
  games = data.games.filter(analyzed).sort((a, b) => b.playedAt - a.playedAt);
  if (!all) games = games.slice(0, 200);
  cards = data.tacticCards ?? [];
} else {
  // The sample profile: your games with the made-up review (and your tags) the seed gives them.
  const fx = yourGames().games;
  games = fx.map((g) => ({
    ...g.game,
    review: fakeReview(g),
    thinking: Object.fromEntries(g.mistakes.flatMap((ply, k) => (g.tags?.[k] && g.tags[k] !== 'card' ? [[String(ply), { reason: g.tags[k] as never }]] : []))),
  }));
  cards = fx.flatMap((g) => g.mistakes.filter((_, k) => g.tags?.[k] === 'card').map((ply) => ({ id: `g:${g.game.id}:${ply}`, reason: 'unseen' as const, game: { kind: 'best' } as never })));
}
const cardOf = new Map(cards.map((c) => [c.id, c]));

const t0 = performance.now();
const rows: { game: StoredGame; points: GamePoints; told: GameTold; replay: Replay }[] = [];
for (const game of games) {
  const replay = replayOf(game);
  const points = gamePoints(game, replay);
  if (points) rows.push({ game, points, told: tellGameSlips(replay, points.slips), replay });
}
const k = kindsOver(rows, (id) => cardOf.get(id));
const ms = performance.now() - t0;

const where = whereWent(rows.map((r) => r.points));
const allPoints = where.reduce((t, b) => t + b.value, 0);
const middle = k.parts.reduce((t, p) => t + p.value, 0);
const pct = (x: number, of: number) => `${of ? ((x / of) * 100).toFixed(1) : '0.0'}%`.padStart(6);
console.log(`${rows.length} analyzed games${file ? '' : ' (the made-up sample profile)'}; ${allPoints.toFixed(1)} points lost in big slips, ${middle.toFixed(1)} of them in the middlegame (${pct(middle, allPoints).trim()}). Told in ${ms.toFixed(0)} ms.`);
console.log('kind          slips  of the middlegame  of all');
for (const p of k.parts) console.log(`${p.kind.padEnd(12)} ${String(p.count).padStart(6)}  ${pct(p.value, middle)}            ${pct(p.value, allPoints)}`);
const unclear = k.parts.find((p) => p.kind === 'unclear');
if (unclear?.why?.length) {
  console.log('\nunclear, by reason');
  for (const w of unclear.why) console.log(`  ${w.reason.padEnd(10)} ${String(w.count).padStart(6)}  ${pct(w.value, middle)} of the middlegame`);
}
console.log(`\nagreement with your tags: ${k.agreement.agree} of ${k.agreement.tagged}`);

/* ------------------------------------------------------------------ examples */

if (show) {
  const isReason = (UNCLEAR_REASONS as readonly string[]).includes(show);
  const san = (pos: Position, line: readonly string[], ply: number) => {
    const out: string[] = [];
    let p = pos;
    for (const [i, u] of line.entries()) {
      const r = playUci(p, u);
      if (!r) break;
      out.push(`${moveNumberPrefix(ply + i, i === 0)}${r.san}`);
      p = r.pos;
    }
    return out.join(' ');
  };
  const ev = (s: Score) => (s.mate !== undefined ? `#${s.mate}` : `${(s.cp ?? 0) >= 0 ? '+' : ''}${((s.cp ?? 0) / 100).toFixed(2)}`);
  let n = 0;
  console.log(`\n${show}:`);
  for (const { game, points, told, replay } of rows) {
    for (const s of points.slips) {
      if (!toldHere(s) || n >= showN) continue;
      const how = told.get(s.ply) ?? 'untold';
      const kind: SlipKind = kindOf(s, how, game.userColor, ratingIn(game), told.prev.get(s.ply));
      if (isReason ? !(kind === 'unclear' && told.why.get(s.ply) === (show as UnclearReason)) : kind !== show) continue;
      n++;
      const r = replay.review!;
      const before = replay.positions[s.ply];
      const you: Color = before.turn;
      const second = r.second?.[s.ply];
      const gap = second ? (winFor(s.before, you) - winFor(second, you)).toFixed(0) : '?';
      const after = replay.positions[s.ply + 1];
      console.log(`- ${game.id} ${moveNumberPrefix(s.ply, true)}${game.sans[s.ply]} (${kind}${told.why.get(s.ply) ? `: ${told.why.get(s.ply)}` : ''}), ${ev(s.before)} to ${ev(s.after)}, cost ${(s.value * 100).toFixed(0)}, second-best ${second ? ev(second) : '?'} (${gap} behind)`);
      console.log(`  ${fenOf(before)}`);
      console.log(`  better: ${san(before, r.lines?.[s.ply] ?? [], s.ply)}`);
      console.log(`  yours:  ${moveNumberPrefix(s.ply, true)}${game.sans[s.ply]} ${after ? san(after, r.lines?.[s.ply + 1] ?? [], s.ply + 1) : ''}`);
    }
  }
}
