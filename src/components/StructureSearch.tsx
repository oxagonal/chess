/**
 * Positional's position search: strong over-the-board games (both players 2200+) with the same pawn
 * structure as yours, from any opening, the closest piece placement first; what the players did next;
 * and each game at the structure, with the moves after it. Any of them can be played through (Play it through:
 * guessing your side's moves from where the structure starts, as a model game), the closest one you haven't
 * played first.
 */
import { useEffect, useMemo, useState } from 'react';
import type { Position } from 'chessops/chess';
import { fenOf, type Color } from '../lib/chess';
import { matchStructure, nextIdeas, NEXT_PLIES, type Fianchettos, type NextIdea, type StructureMatch } from '../lib/structureSearch';
import { structureGames } from '../services/otbExplorer';
import { MiniBoard } from './MiniBoard';
import { Board, type Arrow } from './Board';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { keptGames, otherPawnSteps, pawnMoveOn, pieceOptions, practiceTally, structureChapterId, structureModelGame } from '../lib/structurePractice';
import { modelGameHref } from './ModelGames';
import type { ModelGame } from '../lib/modelGames';
import { friendlyError } from '../lib/friendlyError';

/** A strong game played through: kept as a model game (once), then opened to guess your moves. */
export async function playThrough(color: Color, structure: string, m: StructureMatch) {
  const g = structureModelGame(color, structure, m.game, m.sans);
  if (!(await db.modelGames.get(g.id))) await db.modelGames.put(g);
  window.location.hash = modelGameHref(g.id);
}

const RESULT = { 1: '1–0', 2: '0–1', 3: '½–½' } as const;

/**
 * Find the plan: on your position at the structure, which pawn break you'd aim for, then which your opponent
 * will (four choices: the moves strong players made in the moves after it, and others), then how often each
 * was played in those games and how they scored. A quick question before (or instead of) a whole game.
 */
export function FindPlan({ pos, you, ideas, total, onClose }: { pos: Position; you: Color; ideas: ReturnType<typeof nextIdeas>; total: number; onClose: () => void }) {
  // Your pawn break, then which piece you'd improve and where, then their break.
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<string>();
  const side: Color = step === 2 ? (you === 'white' ? 'black' : 'white') : you;
  const options = useMemo(() => {
    // (One a pawn: the commonest move of each.)
    const pawns = new Set<string>();
    const top = ideas[side].pawns
      .map((i) => ({ idea: i, at: pawnMoveOn(pos, side, i.move) }))
      .filter((x): x is { idea: NextIdea; at: NonNullable<ReturnType<typeof pawnMoveOn>> } => !!x.at && !pawns.has(x.at.from) && !!pawns.add(x.at.from))
      .slice(0, 3);
    const taken = new Set(top.map((x) => x.at.from));
    const others = otherPawnSteps(pos, side, taken).slice(0, Math.max(1, 4 - top.length));
    const all = [...top.map((x) => ({ key: `${x.at.from}${x.at.to}`, label: x.at.label, from: x.at.from, to: x.at.to, idea: x.idea as NextIdea | undefined })), ...others.map((o) => ({ key: `${o.from}${o.to}`, ...o, idea: undefined as NextIdea | undefined }))];
    // (In square order, so the answer isn't always first.)
    return all.sort((a, b) => a.from.localeCompare(b.from));
  }, [ideas, side, pos]);
  const pieces = useMemo(() => pieceOptions(pos, you, ideas[you].pieces), [pos, you, ideas]);
  const pieceBest = pieces.filter((o) => o.idea).sort((a, b) => b.idea!.games - a.idea!.games)[0];
  const best = options.filter((o) => o.idea).sort((a, b) => b.idea!.games - a.idea!.games)[0];
  const next = () => {
    // (No piece question when strong players' pieces give no answer here.)
    setStep(step === 0 && !pieceBest ? 2 : step + 1);
    setPicked(undefined);
  };
  if (!best && step !== 1) {
    return (
      <div className="small muted">
        Not enough strong games with these pawns to ask about the plan.{' '}
        <button className="link-btn small" onClick={onClose}>
          Close
        </button>
      </div>
    );
  }
  const share = (i: { games: number }) => `${Math.round((100 * i.games) / Math.max(1, total))}% of the games`;
  if (step === 1 && pieceBest) {
    const chosen = pieces.find((o) => o.key === picked);
    const circles = chosen ? [...(chosen !== pieceBest ? [{ square: chosen.to, brush: (chosen.idea ? 'blue' : 'red') as Arrow['brush'] }] : []), { square: pieceBest.to, brush: 'green' as Arrow['brush'] }] : [];
    return (
      <div className="col find-plan" style={{ gap: 8 }}>
        <div className="small">
          <b>Your pieces:</b> which piece would you improve here, and to where?
        </div>
        <div className="find-plan-board">
          <Board pos={pos} orientation={you} circles={circles} coordinates={false} />
        </div>
        <div className="row find-plan-options">
          {pieces.map((o) => (
            <button key={o.key} className={`small ${picked ? (o === pieceBest ? 'good' : o.key === picked ? (o.idea ? 'okish' : 'bad') : '') : ''}`} disabled={!!picked} onClick={() => setPicked(o.key)}>
              {o.label}
            </button>
          ))}
        </div>
        {chosen && (
          <div className="small col" style={{ gap: 3 }}>
            <span>
              {chosen === pieceBest ? '✓ That’s it: in strong games with these pawns, a ' : chosen.idea ? 'Played too, but not the most: a ' : '✗ Strong players hardly did that. A '}
              <b>{pieceBest.label}</b> came up most ({share(pieceBest.idea!)}, scoring {Math.round(100 * pieceBest.idea!.score)}%).
            </span>
            {pieces
              .filter((o) => o.idea && o !== pieceBest)
              .map((o) => (
                <span key={o.key} className="muted">
                  {o.label}: {share(o.idea!)}, scoring {Math.round(100 * o.idea!.score)}%
                </span>
              ))}
            <div className="row" style={{ gap: 8, marginTop: 4 }}>
              <button className="small" onClick={next}>
                Their plan →
              </button>
              <button className="link-btn small" onClick={onClose}>
                Close
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }
  const chosen = options.find((o) => o.key === picked);
  // Your pick, and once answered the one strong players went for most (green).
  const arrows: Arrow[] = chosen ? [...(chosen !== best ? [{ uci: `${chosen.from}${chosen.to}`, brush: chosen.idea ? 'blue' : 'red' } as Arrow] : []), { uci: `${best.from}${best.to}`, brush: 'green' }] : [];
  const who = side === you ? 'you' : 'your opponent';
  return (
    <div className="col find-plan" style={{ gap: 8 }}>
      <div className="small">
        <b>{step === 0 ? 'Your plan:' : 'Their plan:'}</b> which pawn move would {who} aim for here, in the next few moves?
      </div>
      <div className="find-plan-board">
        <Board pos={pos} orientation={you} arrows={arrows} coordinates={false} />
      </div>
      <div className="row find-plan-options">
        {options.map((o) => (
          <button
            key={o.key}
            className={`small ${picked ? (o === best ? 'good' : o.key === picked ? (o.idea ? 'okish' : 'bad') : '') : ''}`}
            disabled={!!picked}
            onClick={() => setPicked(o.key)}
          >
            {o.label}
          </button>
        ))}
      </div>
      {chosen && (
        <div className="small col" style={{ gap: 3 }}>
          <span>
            {chosen === best ? '✓ That’s it: strong players with these pawns went for ' : chosen.idea ? 'Played too, but not the most: they went for ' : '✗ Strong players hardly went for that. They went for '}
            <b>{best.label}</b> most ({share(best.idea!)}, scoring {Math.round(100 * best.idea!.score)}%).
          </span>
          {options
            .filter((o) => o.idea && o !== best)
            .map((o) => (
              <span key={o.key} className="muted">
                {o.label}: {share(o.idea!)}, scoring {Math.round(100 * o.idea!.score)}%
              </span>
            ))}
          <div className="row" style={{ gap: 8, marginTop: 4 }}>
            {step === 0 ? (
              <button className="small" onClick={next}>
                {pieceBest ? 'Your pieces →' : 'Their plan →'}
              </button>
            ) : (
              <span className="muted">Now watch it happen: play a strong game with these pawns through.</span>
            )}
            <button className="link-btn small" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Ideas({ title, list, side }: { title: string; list: NextIdea[]; side: Color }) {
  if (!list.length) return null;
  return (
    <div className="ss-ideas">
      <div className="muted small">{title}</div>
      <div className="ss-chips">
        {list.map((i) => (
          <span key={i.move} className="ss-chip small" title={`${side === 'white' ? 'White' : 'Black'} played ${i.move} in ${i.games} of these games, scoring ${Math.round(100 * i.score)}%`}>
            <b>{side === 'black' ? '…' : ''}{i.move}</b> <span className="muted">{i.games}× · {Math.round(100 * i.score)}%</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function GameRow({ m, you, open, onToggle, played, onPlay }: { m: StructureMatch; you: Color; open: boolean; onToggle: () => void; played?: ModelGame; onPlay: () => void }) {
  const [, white, black, we, be, date, result, ply, event] = m.game;
  const year = Math.floor(date / 10000);
  const next = m.sans.slice(ply, ply + NEXT_PLIES);
  return (
    <div className={`ss-game ${open ? 'open' : ''}`}>
      <button className="ss-game-head small" data-count="A game" onClick={onToggle} aria-expanded={open}>
        <span className="ss-names">
          {white} {we ? `(${we})` : ''} – {black} {be ? `(${be})` : ''}
        </span>
        <span className="muted">
          {RESULT[result]} · {[event, year || ''].filter(Boolean).join(' ')} · from move {Math.ceil(ply / 2)}
          {m.fianchetto ? ` · ${m.fianchetto}` : m.distance ? ' · near variant' : ''}
          {m.placement >= 0.5 ? ` · ${Math.round(100 * m.placement)}% of pieces on your squares` : ''}
          {played?.studiedAt ? ` · played through${played.guesses?.total ? `: ${played.guesses.right} of ${played.guesses.total} guessed` : ''}` : ''}
        </span>
      </button>
      {open && (
        <div className="ss-game-body">
          <MiniBoard pos={m.pos} orientation={you} size={180} />
          <div className="small ss-next">
            <div className="muted">Then</div>
            {next.map((san, i) => {
              const at = ply + i;
              return (
                <span key={i}>
                  {at % 2 === 0 ? `${at / 2 + 1}. ` : i === 0 ? `${Math.ceil(at / 2)}… ` : ''}
                  {san}{' '}
                </span>
              );
            })}
            <div style={{ marginTop: 8 }}>
              <button className="small" onClick={onPlay} title="Guess your side's moves from here on, as in a model game">
                ▶ {played?.studiedAt ? 'Play it through again' : 'Play it through'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** What's worked out from a structure's strong games, for one position with it. */
interface Strong {
  matches: StructureMatch[];
  exact: StructureMatch[];
  /** What was played next: in the games with exactly these pawns, or the near ones too when there are few. */
  ideas: ReturnType<typeof nextIdeas>;
}
/** Kept for the session (the last dozen): the page asks for the same ones in three places, and each opening of a structure again. */
const strongKept = new Map<string, Strong>();
const strongKey = (structure: string, pos: Position, fianchettos?: Fianchettos) => `${structure}|${fenOf(pos)}|${fianchettos ? JSON.stringify(fianchettos) : ''}`;

async function findStrong(structure: string, pos: Position, fianchettos?: Fianchettos): Promise<void> {
  const k = strongKey(structure, pos, fianchettos);
  const games = await structureGames(structure);
  if (strongKept.has(k)) return;
  const matches = matchStructure(games, structure, pos, 200, fianchettos);
  const exact = matches.filter((m) => !m.distance);
  strongKept.set(k, { matches, exact, ideas: nextIdeas(exact.length >= 8 ? exact : matches) });
  for (const old of strongKept.keys()) if (strongKept.size > 12) strongKept.delete(old);
}

/** Worked out before it's asked for (a structure about to be opened): it's there when it opens. */
export const strongGamesAhead = (structure: string, pos: Position, fianchettos?: Fianchettos) => void findStrong(structure, pos, fianchettos).catch(() => undefined);

/**
 * The strong games with a structure (the structure index), matched to your position, the ones you've played
 * through, and the next to play: the closest of these pawns exactly (else a near variant) not played through yet.
 */
export function useStrongGames(structure: string, pos: Position, you: Color, fianchettos?: Fianchettos) {
  // (Your fianchettos: as given, from your game's moves after the structure began, else the position's own.)
  const k = strongKey(structure, pos, fianchettos);
  const [, found] = useState('');
  const [failed, setFailed] = useState<{ k: string; error: string }>();
  useEffect(() => {
    if (strongKept.has(k)) return;
    let off = false;
    setFailed(undefined);
    findStrong(structure, pos, fianchettos).then(
      () => !off && found(k),
      (e: Error) => !off && setFailed({ k, error: friendlyError(e, 'the games database') }),
    );
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k]);
  const strong = strongKept.get(k);
  const { matches, ideas } = strong ?? {};
  const exact = strong?.exact ?? [];
  // The games of this structure you've played through (model games under the structure's "chapter"), by their games' own ids.
  const playedRows = useLiveQuery(() => db.modelGames.where('chapterId').equals(structureChapterId(you, structure)).toArray(), [you, structure]);
  const keptOf = useMemo(() => keptGames(playedRows ?? []), [playedRows]);
  const playedOf = (m: StructureMatch) => keptOf(m.game, m.sans);
  const next = matches && [...exact, ...matches].find((m) => !playedOf(m)?.studiedAt);
  const tally = practiceTally(playedRows ?? []);
  const ideaGames = exact.length >= 8 ? exact.length : (matches?.length ?? 0);
  return { matches, exact, ideas, ideaGames, error: failed?.k === k ? failed.error : undefined, next, tally, playedOf, playedRows };
}

export function StructureSearch({
  structure,
  pos,
  fianchettos,
  you,
  only,
  planFirst,
}: {
  structure: string;
  pos: Position;
  /** Your fianchettos with these pawns, when known past `pos` (structureSearch's fianchettosAround). */
  fianchettos?: Fianchettos;
  you: Color;
  /** Just the button to play the next one through, or just what they did and the games. */
  only?: 'practice' | 'games';
  /** Find the plan open from the start. */
  planFirst?: boolean;
}) {
  const [open, setOpen] = useState<number>();
  const [more, setMore] = useState(false);
  const [planOpen, setPlanOpen] = useState(!!planFirst);
  const { matches, exact, ideas, ideaGames, error, next, tally, playedOf } = useStrongGames(structure, pos, you, fianchettos);
  if (error) return <div className="muted small">{only === 'practice' ? 'The strong games with these pawns aren’t reachable right now (offline?), so there’s nothing to play through yet.' : error}</div>;
  if (!matches) return <div className="muted small">Looking for strong games with these pawns…</div>;
  if (!matches.length)
    return <div className="muted small">{only === 'practice' ? 'No strong games with these pawns to practice on: your mistakes in them are below.' : 'No games between 2200+ players with this structure in the database.'}</div>;
  const me = you === 'white' ? 'White' : 'Black';
  const them = you === 'white' ? 'Black' : 'White';
  const shown = more ? matches.slice(0, 30) : matches.slice(0, 6);
  const findPlan = only === 'practice' && ideas && (
    planOpen ? (
      <FindPlan pos={pos} you={you} ideas={ideas} total={ideaGames} onClose={() => setPlanOpen(false)} />
    ) : (
      <div className="ss-practice">
        <button className="small" onClick={() => setPlanOpen(true)}>
          Find the plan
        </button>
        <span className="muted small">A quick one: the pawn break you'd aim for here, where a piece of yours goes, then their break, against what strong players chose.</span>
      </div>
    )
  );
  if (only === 'practice' && !next)
    return (
      <div className="col" style={{ gap: 8 }}>
        <div className="muted small">You've played through every game with these pawns here{tally.total ? `, ${Math.round((100 * tally.right) / tally.total)}% of your moves guessed` : ''}: play one again from the list below.</div>
        {findPlan}
      </div>
    );
  return (
    <div className="col ss" style={{ gap: 8 }}>
      {next && only !== 'games' && (
        <div className="ss-practice">
          <button className={only === 'practice' ? undefined : 'primary'} onClick={() => void playThrough(you, structure, next)}>
            ▶ Play a strong game through
          </button>
          <span className="muted small">
            {next.game[1]} – {next.game[2]}, from move {Math.ceil(next.game[7] / 2)}: you guess {me}'s moves, then sum up what it teaches in two or three ideas.
            {tally.played ? ` Played through so far: ${tally.played} game${tally.played === 1 ? '' : 's'}${tally.total ? `, ${Math.round((100 * tally.right) / tally.total)}% of your moves guessed` : ''}.` : ''}
          </span>
        </div>
      )}
      {findPlan}
      {only !== 'practice' && (
        <>
      <div className="muted small">
        {exact.length ? `${exact.length.toLocaleString()} game${exact.length === 1 ? '' : 's'}` : 'No games'} between 2200+ players with these exact pawns
        {matches.length > exact.length
          ? `${exact.length ? ', and' : '; '} ${(matches.length - exact.length).toLocaleString()} with a near variant (a flank pawn more or less, a c- or f-pawn on another square, or a fianchetto on one side only)`
          : ''}
        , from any opening. In the next {NEXT_PLIES / 2} moves:
      </div>
      {ideas && (
        <div className="ss-ideas-grid">
          <Ideas title={`${me} (you): pawn moves`} list={ideas[you].pawns} side={you} />
          <Ideas title={`${me} (you): pieces went to`} list={ideas[you].pieces} side={you} />
          <Ideas title={`${them}: pawn moves`} list={ideas[you === 'white' ? 'black' : 'white'].pawns} side={you === 'white' ? 'black' : 'white'} />
          <Ideas title={`${them}: pieces went to`} list={ideas[you === 'white' ? 'black' : 'white'].pieces} side={you === 'white' ? 'black' : 'white'} />
        </div>
      )}
      <div className="muted small">The games, closest to your piece placement first:</div>
      <div className="col" style={{ gap: 2 }}>
        {shown.map((m, i) => (
          <GameRow key={i} m={m} you={you} open={open === i} onToggle={() => setOpen(open === i ? undefined : i)} played={playedOf(m)} onPlay={() => void playThrough(you, structure, m)} />
        ))}
      </div>
      {matches.length > 6 && (
        <button className="link-btn small" style={{ alignSelf: 'flex-start' }} onClick={() => setMore(!more)}>
          {more ? 'Fewer' : `More games (${Math.min(30, matches.length)})`}
        </button>
      )}
        </>
      )}
    </div>
  );
}
