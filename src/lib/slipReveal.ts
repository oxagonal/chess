/**
 * What kind of slip a game card's move was in your game, said once you've answered the card, never before: in a
 * game nobody tells you there's a tactic, or that something hangs, so the card doesn't either. The kinds are the
 * Games tab's ("Where your points went", lib/slipKinds), told the same way from the computer review's stored lines,
 * with a few words on what happened: "Allowed their tactic (17...Nxe4 won a piece)". Pure.
 */
import { kindOf, ratingIn, settle, tellGameSlips, type SlipKind } from './slipKinds';
import { replayOf, type Replay, type Slip } from './winback';
import { moveNumberPrefix, opposite, playUci } from './chess';
import { formatEvalShort, type Score } from './review';
import type { TacticCard } from './tacticCards';
import type { StoredGame } from './types';

/** Each kind's name, as the Games tab's panel has it. */
export const KIND_NAME: Record<SlipKind, string> = {
  allowed: 'Allowed their tactic',
  missed: 'Missed your tactic',
  miscalc: 'Miscalculated',
  thrown: 'Thrown win',
  positional: 'Positional',
  unclear: 'Unclear',
  untold: 'Not told',
};

export interface SlipReveal {
  kind: SlipKind;
  name: string;
  /** What happened, in a few words: "17...Nxe4 won a piece". */
  detail?: string;
  /**
   * Not told for want of the engine's line at your move or at their reply (a review from before lines were kept):
   * asking the engine for those lines tells it (services/tactics fillSlipLines).
   */
  wantsLines?: boolean;
}

/** Material in words: "a pawn", "two pawns", "a piece", "a rook", "the queen" (undefined: less than a pawn). */
export function materialWords(points: number): string | undefined {
  if (points >= 8) return 'the queen';
  if (points >= 5) return 'a rook';
  if (points >= 3) return 'a piece';
  if (points >= 2) return 'two pawns';
  if (points >= 1) return 'a pawn';
  return undefined;
}

/**
 * What kind of slip your move at `ply` was, and what happened, from the game's computer review (with what the
 * Stockfish box found and the lines worked out since). `evals`: the card's own evaluations, for a review that lacks
 * them there. Undefined when there's nothing to say: no evaluations on either side of the move, no engine line to be
 * had, or an unclear slip.
 */
export function revealSlip(game: StoredGame, ply: number, evals?: { before?: Score; after?: Score }, replay: Replay = replayOf(game)): SlipReveal | undefined {
  const r = replay.review;
  const before = r?.evals[ply] ?? evals?.before;
  const after = r?.evals[ply + 1] ?? evals?.after;
  const pos = replay.positions[ply];
  const played = replay.ucis[ply];
  if (!before || !after || !pos || !played) return undefined;
  const you = pos.turn;
  // (Told as the panel tells a middlegame slip, whatever the phase: what kind of slip it was doesn't depend on it.)
  const slip: Slip = { ply, value: 0, before, after, phase: 'middlegame', scramble: false, counts: true };
  const how = tellGameSlips(replay, [slip]).get(ply) ?? 'untold';
  const kind = kindOf(slip, how, you, ratingIn(game));
  const bestLine = r?.lines?.[ply] ?? undefined;
  const replyLine = r?.lines?.[ply + 1] ?? undefined;
  const wantsLines = how === 'untold' && !!r?.best[ply] && (!bestLine || !replyLine);
  const san = (at: typeof pos, uci: string | undefined, index: number) => {
    const m = uci ? playUci(at, uci) : undefined;
    return m ? `${moveNumberPrefix(index, true)}${m.san}` : undefined;
  };
  const yourMove = san(pos, played, ply)!;
  const afterPos = playUci(pos, played)!.pos;
  // Material along the two lines (where each settles), and the first moves that matter.
  const better = bestLine?.length ? settle(pos, bestLine, you) : undefined;
  const yours = replyLine?.length ? settle(pos, [played, ...replyLine], you) : undefined;
  const apart = better && yours ? better.material - yours.material : 0;
  const words = materialWords(apart);
  const evalWords = `${formatEvalShort(before)} → ${formatEvalShort(after)}`;
  let detail: string | undefined;
  switch (kind) {
    case 'allowed': {
      const reply = san(afterPos, replyLine?.[0], ply + 1);
      detail = reply && (yours?.mated === you ? `${reply} led to mate` : words ? `${reply} won ${words}` : `${reply} punished it`);
      break;
    }
    case 'missed': {
      const move = san(pos, bestLine?.[0], ply);
      detail = move && (better?.mated === opposite(you) ? `${move} would have mated` : words ? `${move} would have won ${words}` : `${move} was the move to find`);
      break;
    }
    case 'miscalc':
      detail = yours?.mated === you ? `${yourMove} ran into mate` : words ? `${yourMove} lost ${words}` : `${yourMove}'s line failed`;
      break;
    case 'thrown':
      detail = `you were winning, ${evalWords}`;
      break;
    case 'positional':
      detail = `no tactic, the position slipped: ${evalWords}`;
      break;
    case 'unclear':
      // (Nothing to say: no "Unclear", which only read as a puzzle of its own.)
      return undefined;
    case 'untold':
      if (!wantsLines) return undefined;
      detail = 'looking at the lines…';
      break;
  }
  return { kind, name: KIND_NAME[kind], ...(detail ? { detail } : {}), ...(wantsLines ? { wantsLines } : {}) };
}

/**
 * A card as the check against your own tags reads it (lib/slipKinds kindsOver): a reason tapped on a card where
 * many moves held (held, or an older "How could they punish…?" card) meant what it meant on the punishment card:
 * "Didn't see the move" was their reply not seen. Every other card is a move to find.
 */
export function tagCard(card: TacticCard | undefined): Pick<TacticCard, 'reason' | 'game'> | undefined {
  if (!card?.game?.held || card.game.kind === 'punish') return card;
  return { ...card, game: { ...card.game, kind: 'punish' } };
}
