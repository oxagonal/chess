/**
 * #/positional/test: a positional test (lib/positionTests). Six positions picked by the app with your project's
 * pawns (your quiet mistakes and strong games' moments that Stockfish checked in the background, one in five with a
 * threat to meet, missed ones coming back), a time limit a position from your main time control, a move and a
 * reason, then the reveal: Stockfish's lines, what the game played, how your move scores. The frame's bar and
 * feedback sheet, as every exercise. #/positional/add: a position from a book of yours.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Position } from 'chessops/chess';
import { db } from '../db/db';
import { usePositional, updatePositional } from '../db/positional';
import { useActivityClock, useMediaQuery, PHONE_QUERY, useRecentGames } from '../hooks';
import { useStructureGroups, positionAt } from '../components/structureGroups';
import { Board, type Arrow } from '../components/Board';
import { FeedbackSheet, FrameBar, useExerciseBoard } from '../components/ExerciseFrame';
import { Empty, PageHeader, ProgressBar } from '../components/ui';
import { href, navigate } from '../router';
import { compactLine, keyOf, playUci, posFromFen, type Color } from '../lib/chess';
import { formatEvalShort, type Score } from '../lib/review';
import { structureOf, STRUCTURES } from '../lib/structures';
import { describeStructure } from '../lib/structureKey';
import { fianchettosAround, matchStructure } from '../lib/structureSearch';
import { structureGames } from '../services/otbExplorer';
import {
  currentLevel,
  interleave,
  isDue,
  mainTimeClass,
  minuteOptions,
  minutesFor,
  pickSession,
  scoreMove,
  sessionScore,
  strongMoments,
  stsVerdict,
  type Moment,
  type TestCard,
  type TestVerdict,
} from '../lib/positionTests';
import { addOwnPosition, ensureChecked, loadSts, mistakeMoments, moveEval, newCard, revealLines, saveAnswer, stsCard } from '../services/positionTests';
import { pickSts, STS_LINKS, stsPoints, type StsPosition } from '../lib/sts';
import type { EngineLine } from '../services/engine';

const VERDICT_TEXT: Record<TestVerdict, string> = { good: 'Good', inaccuracy: 'An inaccuracy', mistake: 'A mistake', blunder: 'A blunder' };
const sideName = (c: Color) => (c === 'white' ? 'White' : 'Black');

/** The project (the one you started, else the costliest structure) and the moments to test it with. */
function useProjectMoments() {
  const games = useRecentGames();
  const { groups, ranked, read } = useStructureGroups(games);
  const state = usePositional();
  const group = useMemo(() => {
    const p = state?.project;
    return (p && groups.find((g) => g.you === p.color && g.key === p.key)) || (!p ? ranked[0]?.group : undefined);
  }, [state, groups, ranked]);
  const [strong, setStrong] = useState<Moment[]>();
  useEffect(() => {
    if (!group) return;
    let off = false;
    const first = group.games[0];
    structureGames(group.key)
      .then((g) => {
        if (off) return;
        const matches = matchStructure(g, group.key, positionAt(first.game.sans, first.s.ply), 80, fianchettosAround(first.game.sans, first.s.ply)).filter((m) => m.distance === 0);
        setStrong(strongMoments(matches, group.you));
      })
      .catch(() => !off && setStrong([]));
    return () => {
      off = true;
    };
  }, [group]);
  const mistakes = useMemo(() => (group ? mistakeMoments(group.games.map(({ game, s }) => ({ game, ply: s.ply }))) : []), [group]);
  // Your mistakes and the strong games' moments in turn.
  const moments = useMemo(() => (strong ? interleave(mistakes, strong) : undefined), [mistakes, strong]);
  const name = group ? (() => {
    const named = structureOf(positionAt(group.games[0].game.sans, group.games[0].s.ply));
    return named ? STRUCTURES[named.id].name : describeStructure(group.key);
  })() : undefined;
  return { group, moments, name, games, loading: read.done < read.total || !state, state };
}

export function PositionalTestPage() {
  useActivityClock({ third: 'study', topic: 'positional', what: 'test' });
  const { group, moments, name, games, loading, state } = useProjectMoments();
  const structure = group ? { color: group.you, key: group.key } : undefined;
  const tag = group ? `${group.you}|${group.key}` : '';
  // Stockfish looks at the moments in the background, once (kept on this device).
  useEffect(() => {
    if (moments?.length) void ensureChecked(moments, 24, tag);
  }, [moments, tag]);
  const checks = useLiveQuery(async () => (moments ? (await db.testChecks.bulkGet(moments.map((m) => m.key))).filter((r) => !!r) : undefined), [moments]);
  const cards = useLiveQuery(() => db.testCards.toArray(), []);
  const [session, setSession] = useState<TestCard[]>();
  const main = minutesFor(mainTimeClass(games ?? []));
  const minutes = state?.testMinutes && state.testMinutes <= main ? state.testMinutes : main;
  const answered = useMemo(() => new Set((cards ?? []).filter((c) => c.attempts.length).map((c) => c.id)), [cards]);
  const results = useMemo(
    () =>
      (cards ?? [])
        .flatMap((c) => c.attempts)
        .sort((a, b) => a.at - b.at)
        .map((a) => a.verdict === 'good'),
    [cards],
  );
  const level = currentLevel(results);
  const pool = useMemo(() => {
    if (!moments || !checks) return [];
    const byKey = new Map(checks.map((c) => [c!.key, c!]));
    return moments.flatMap((m) => {
      const c = byKey.get(m.key);
      return c?.kind ? [{ ...newCard(m, structure, c), key: c.key }] : [];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moments, checks, tag]);
  const due = useMemo(() => (cards ?? []).filter((c) => isDue(c)).map((c) => ({ ...c, key: c.id.replace(/^t:/, ''), level: c.level ?? 3 })), [cards]);
  const answeredKeys = useMemo(() => new Set([...answered].map((id) => id.replace(/^t:/, ''))), [answered]);
  const ready = useMemo(() => pickSession(due, pool.map((p) => ({ ...p, level: p.level ?? 3 })), level, answeredKeys), [due, pool, level, answeredKeys]);
  // Short of six: the Strategic Test Suite makes up the rest (fetched only then), after yours and your project's.
  const short = !loading && !!cards && ready.length < 6;
  const [sts, setSts] = useState<StsPosition[] | null>();
  useEffect(() => {
    if (short && sts === undefined) loadSts().then(setSts, () => setSts(null));
  }, [short, sts]);
  const fill = useMemo(
    () => (short && sts ? pickSts(sts, 6 - ready.length, { side: group?.you, structure: group?.key, level, answered: answeredKeys }).map((p) => ({ ...stsCard(p, p.key), key: p.key })) : []),
    [short, sts, ready.length, group, level, answeredKeys],
  );
  if (session) return <Session cards={session} minutes={minutes} name={name} onDone={() => setSession(undefined)} />;
  if (loading || !cards) return <div className="muted">Loading…</div>;
  const all = [...ready, ...fill];
  // (Of those: missed before and back, and your own positions not answered yet, which are due too.)
  const missedBack = ready.filter((c) => c.attempts.length > 0).length;
  const ownNew = ready.filter((c) => c.source === 'own' && !c.attempts.length).length;
  const checking = moments && checks ? moments.length - checks.length : undefined;
  return (
    <div className="col pt-intro" style={{ gap: 16 }}>
      <PageHeader
        title="Positional test"
        back={{ href: href('positional'), label: 'Positional' }}
        sub={`Six positions${name ? ` with your project's pawns (${name})` : ''}, no hint which kind: for each, play the move you'd play and say why in a line. Then Stockfish's lines, what the game played, and how your move scores.`}
      />
      {!group && <Empty>Once a pawn structure comes up in a few of your games, its tests are here.</Empty>}
      {group && (
        <div className="panel col" style={{ gap: 10 }}>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="small">Time a position:</span>
            {minuteOptions(main).map((m) => (
              <button key={m} className={`small ${m === minutes ? 'chosen' : ''}`} aria-pressed={m === minutes} onClick={() => void updatePositional({ testMinutes: m === main ? undefined : m })}>
                {m} min
              </button>
            ))}
          </div>
          <span className="muted small">
            {minutes === main ? `From your main time control (${main} min: Studer's about 15 in classical, 5 in rapid, 1 in blitz).` : `Shorter than your time control's ${main} min.`} Over time, you can still
            answer: it's noted.
          </span>
          <span className="small">
            {all.length >= 6
              ? `Ready: ${all.length} positions${missedBack ? `, ${missedBack} of them missed before and back` : ''}${ownNew ? `, ${ownNew} of yours` : ''}${fill.length ? `, ${fill.length} from the Strategic Test Suite to make up six` : ''}. Level ${level} of 5 (it moves to keep you at 60–80% good).`
              : moments && checking !== undefined && checking > 0
                ? `Stockfish is picking positions in the background: ${all.length} of 6 ready…`
                : `${all.length} position${all.length === 1 ? '' : 's'} ready.`}
          </span>
          {fill.length > 0 && moments && checking !== undefined && checking > 0 && (
            <span className="muted small">Stockfish is still looking for positions with your pawns ({ready.length} so far): they take the suite's places as they come.</span>
          )}
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <button className="primary" disabled={!all.length} onClick={() => setSession(all)}>
              {all.length >= 6 ? 'Start the test' : all.length ? `Start with ${all.length}` : 'Start the test'}
            </button>
            <a className="small" href={href('positional/add')}>
              Add a position from a book of yours
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

interface Answer {
  card: TestCard;
  san: string;
  verdict?: TestVerdict;
  /** A suite position's points. */
  points?: number;
}

/** The session: one position at a time, the reveal after each, the result at the end. */
function Session({ cards, minutes, name, onDone }: { cards: TestCard[]; minutes: number; name?: string; onDone: () => void }) {
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const phone = useMediaQuery(PHONE_QUERY);
  if (i >= cards.length) return <Result answers={answers} name={name} onDone={onDone} phone={phone} />;
  return (
    <TestPosition
      key={cards[i].id}
      card={cards[i]}
      index={i}
      count={cards.length}
      minutes={minutes}
      phone={phone}
      onAnswered={(a) => setAnswers((x) => [...x, a])}
      onNext={() => setI(i + 1)}
      onQuit={onDone}
    />
  );
}

function useCountdown(seconds: number, running: boolean) {
  const [left, setLeft] = useState(seconds);
  const started = useRef(Date.now());
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setLeft(Math.round(seconds - (Date.now() - started.current) / 1000)), 500);
    return () => clearInterval(t);
  }, [running, seconds]);
  return { left, spent: () => Math.round((Date.now() - started.current) / 1000) };
}

const clockText = (s: number) => `${s < 0 ? '−' : ''}${Math.floor(Math.abs(s) / 60)}:${String(Math.abs(s) % 60).padStart(2, '0')}`;

function TestPosition({
  card,
  index,
  count,
  minutes,
  phone,
  onAnswered,
  onNext,
  onQuit,
}: {
  card: TestCard;
  index: number;
  count: number;
  minutes: number;
  phone: boolean;
  onAnswered: (a: Answer) => void;
  onNext: () => void;
  onQuit: () => void;
}) {
  const start = useMemo(() => posFromFen(card.fen)!, [card.fen]);
  const key = useMemo(() => keyOf(start), [start]);
  const you: Color = start.turn;
  const [move, setMove] = useState<{ uci: string; san: string; pos: Position }>();
  const [reason, setReason] = useState('');
  const [phase, setPhase] = useState<'think' | 'checking' | 'reveal'>('think');
  /** Stockfish couldn't judge the move: said under it, and Check asks again. */
  const [checkFailed, setCheckFailed] = useState(false);
  const [lines, setLines] = useState<EngineLine[]>();
  const [mine, setMine] = useState<{ score?: Score; loss: number; verdict: TestVerdict; points?: number }>();
  const clock = useCountdown(minutes * 60, phase === 'think');
  // A computer: the board as big as the window allows, the side column right beside it.
  const exerciseBoard = useExerciseBoard();
  // Stockfish's lines for the reveal, found while you think (on the engine that answers at once).
  const linesP = useRef<Promise<EngineLine[]>>(undefined);
  useEffect(() => {
    linesP.current = revealLines(key);
    void linesP.current.then(setLines);
  }, [key]);
  const check = async () => {
    if (!move) return;
    const seconds = clock.spent();
    setPhase('checking');
    let ls = (await linesP.current) ?? [];
    // (Stockfish couldn't answer the first time: once more, a little shallower.)
    if (!ls.length) {
      ls = await revealLines(key, 12);
      setLines(ls);
    }
    const best = ls[0]?.eval;
    const inLines = ls.find((l) => l.moves[0] === move.uci)?.eval;
    const own = inLines ?? (await moveEval(key, move.uci))?.eval;
    // (Your own position, with your answer: that move counts as good too. A suite position: its points, partial credit.)
    const points = card.sts ? stsPoints(card.sts, move.uci) : undefined;
    const knownGood = card.source === 'own' && card.answer === move.san;
    // Stockfish couldn't judge it (it didn't answer, or not for your move): nothing is scored or saved, and you can
    // ask again. It used to count as good, and every such move went into the score and the project as a good one.
    if (!(best && own) && points === undefined && !knownGood) {
      setCheckFailed(true);
      setPhase('think');
      return;
    }
    setCheckFailed(false);
    const scored = best && own ? scoreMove(best, own, you) : { loss: 0, verdict: 'good' as TestVerdict };
    const verdict = points !== undefined ? stsVerdict(points) : knownGood ? 'good' : scored.verdict;
    setMine({ score: own, loss: scored.loss, verdict, ...(points !== undefined ? { points } : {}) });
    await saveAnswer(card, {
      at: Date.now(),
      san: move.san,
      ...(reason.trim() ? { reason: reason.trim() } : {}),
      verdict,
      loss: Math.round(scored.loss * 10) / 10,
      ...(points !== undefined ? { points } : {}),
      seconds,
      ...(seconds > minutes * 60 ? { overTime: true } : {}),
    });
    onAnswered({ card, san: move.san, verdict, ...(points !== undefined ? { points } : {}) });
    setPhase('reveal');
  };
  const played = card.from?.played;
  const playedUci = played ? playSanUci(start, played) : undefined;
  const answerUci = card.answer ? playSanUci(start, card.answer) : undefined;
  const arrows: Arrow[] =
    phase === 'reveal'
      ? [
          ...(lines?.[0]?.moves[0] ? [{ uci: lines[0].moves[0], brush: 'green' as const }] : []),
          ...(playedUci && playedUci !== lines?.[0]?.moves[0] ? [{ uci: playedUci, brush: 'blue' as const }] : []),
          ...(answerUci && answerUci !== lines?.[0]?.moves[0] ? [{ uci: answerUci, brush: 'blue' as const }] : []),
          ...(move && move.uci !== lines?.[0]?.moves[0] && move.uci !== playedUci ? [{ uci: move.uci, brush: mine?.verdict === 'good' ? ('paleGreen' as const) : ('red' as const) }] : []),
        ]
      : [];
  const board = (
    <Board
      pos={phase === 'think' && move ? move.pos : start}
      orientation={you}
      interactive={phase === 'think' && !move}
      lastMove={phase === 'think' && move ? move.uci : undefined}
      arrows={arrows}
      onMove={(uci) => {
        const r = playUci(start, uci);
        if (r) {
          setMove({ uci, san: r.san, pos: r.pos });
          setCheckFailed(false);
        }
      }}
    />
  );
  const lineText = (l: EngineLine) => {
    const sans: string[] = [];
    let p: Position = start;
    for (const u of l.moves.slice(0, 6)) {
      const r = playUci(p, u);
      if (!r) break;
      sans.push(r.san);
      p = r.pos;
    }
    return compactLine(sans, plyOf(start));
  };
  const say =
    phase === 'think'
      ? move
        ? <>Your move: <b>{compactLine([move.san], plyOf(start))}</b>. Why? A line, then Check.</>
        : <>{sideName(you)} to play: what would you play, and why?</>
      : phase === 'checking'
        ? 'Checking your move with Stockfish…'
        : (
            <>
              <b>{VERDICT_TEXT[mine!.verdict]}</b>: {compactLine([move!.san], plyOf(start))}
              {mine?.points !== undefined
                ? `, ${mine.points} of 100 points`
                : mine?.score && lines?.[0]
                  ? ` (${formatEvalShort(mine.score)}, against ${formatEvalShort(lines[0].eval)} for Stockfish's best)`
                  : ''}
              {mine!.verdict !== 'good' ? '. It comes back tomorrow.' : '.'}
            </>
          );
  const kind = phase === 'reveal' ? (mine!.verdict === 'good' ? 'good' : mine!.verdict === 'inaccuracy' ? 'hint' : 'bad') : 'info';
  const body =
    phase === 'think' ? (
      <div className="col" style={{ gap: 6 }}>
        <textarea className="pt-reason" rows={phone ? 2 : 3} value={reason} placeholder="Why this move: the plan, the weakness, their threat…" onChange={(e) => setReason(e.target.value)} />
        {move && (
          <button className="link-btn small" style={{ alignSelf: 'flex-start' }} onClick={() => setMove(undefined)}>
            Take the move back
          </button>
        )}
        {clock.left <= 0 && <span className="small warn-text">Time's up: play your move now (it's noted that it took longer).</span>}
        {checkFailed && <span className="small warn-text">Stockfish couldn't judge that move just now, so nothing is scored yet. Try again.</span>}
      </div>
    ) : phase === 'reveal' ? (
      <div className="col pt-reveal small" style={{ gap: 6 }}>
        {reason.trim() && (
          <div>
            <span className="muted">Your reason: </span>
            {reason.trim()}
          </div>
        )}
        {card.from?.played && (
          <div>
            <span className="muted">{card.source === 'mistake' ? 'You played in your game: ' : `${card.from.white} – ${card.from.black}${card.from.year ? ` (${card.from.year})` : ''} went: `}</span>
            <b>{compactLine([card.from.played], card.from.ply)}</b>
          </div>
        )}
        {card.answer && (
          <div>
            <span className="muted">Your book's answer: </span>
            <b>{compactLine([card.answer], plyOf(start))}</b>
            {card.notes ? <span className="muted"> · {card.notes}</span> : null}
          </div>
        )}
        {card.threat && <div className="muted">There was a threat to meet here.</div>}
        {card.sts && <StsReveal sts={card.sts} start={start} mine={move?.uci} />}
        <div className="muted">Stockfish:</div>
        {lines?.length ? (
          lines.map((l, k) => (
            <div key={k} className="pt-line">
              <b>{formatEvalShort(l.eval)}</b> {lineText(l)}
            </div>
          ))
        ) : (
          <span className="muted">thinking…</span>
        )}
      </div>
    ) : null;
  const mainBtn =
    phase === 'reveal' ? (
      <button className="primary" onClick={onNext}>
        {index + 1 < count ? 'Next position →' : 'See the result'}
      </button>
    ) : (
      <button className="primary" disabled={!move || phase === 'checking'} onClick={() => void check()}>
        Check
      </button>
    );
  const frameBar = (
    <FrameBar
      part="study"
      back={{ label: 'Positional', onClick: onQuit, title: 'End the test: back to Positional' }}
      title={`Test · ${index + 1} of ${count}`}
      detail={card.source === 'own' ? 'one of yours' : undefined}
      extras={<span className={`pt-clock ${clock.left <= 0 ? 'over' : clock.left <= 30 ? 'low' : ''}`}>{clockText(clock.left)}</span>}
      track={<ProgressBar value={(index + (phase === 'reveal' ? 1 : 0)) / count} />}
    />
  );
  if (phone)
    return (
      <div className="col puzzles phone pt-test" data-fen={card.fen}>
        <div className="pz-live">
          {frameBar}
          <div className="puzzle-phone bb-compact">
            <div className="pp-board" style={{ '--board-scale': 1 } as CSSProperties}>
              {board}
            </div>
            <FeedbackSheet kind={kind} say={say} bodyClass="pp-info" main={mainBtn}>
              {body}
            </FeedbackSheet>
          </div>
        </div>
      </div>
    );
  return (
    <div className="col endgame-frame pt-test" style={{ gap: 8 }} data-fen={card.fen}>
      {frameBar}
      <div className="board-layout ex-layout" ref={exerciseBoard}>
        <div className="board-col col">{board}</div>
        <div className="col frame-side" style={{ gap: 10 }}>
          <FeedbackSheet kind={kind} say={say} main={mainBtn}>
            {body}
          </FeedbackSheet>
        </div>
      </div>
    </div>
  );
}

const plyOf = (pos: Position) => (pos.fullmoves - 1) * 2 + (pos.turn === 'white' ? 0 : 1);
const playSanUci = (pos: Position, san: string) => {
  for (const [from, tos] of pos.allDests()) {
    for (const to of tos) {
      const uci = `${sq(from)}${sq(to)}`;
      const r = playUci(pos, uci) ?? playUci(pos, `${uci}q`);
      if (r && r.san.replace(/[+#]/g, '') === san.replace(/[+#!?]/g, '')) return r.uci;
    }
  }
  return undefined;
};
const sq = (n: number) => `${'abcdefgh'[n & 7]}${(n >> 3) + 1}`;

function Result({ answers, name, onDone, phone }: { answers: Answer[]; name?: string; onDone: () => void; phone: boolean }) {
  const good = answers.filter((a) => a.verdict === 'good').length;
  // (Partial credit: a suite position counts its points, out of 100.)
  const score = sessionScore(answers);
  const pct = answers.length ? Math.round((100 * score) / answers.length) : 0;
  return (
    <div className={`col pt-result ${phone ? 'phone' : ''}`} style={{ gap: 12 }}>
      <FrameBar part="study" back={{ label: 'Positional', href: href('positional') }} title="Test · done" />
      <div className="panel col" style={{ gap: 8 }}>
        <b style={{ fontSize: 18 }}>
          {good} of {answers.length} good · score {Math.round(score * 10) / 10} of {answers.length} ({pct}%)
        </b>
        <span className="muted small">
          {pct >= 70 ? 'Passed: 70% or better.' : 'Under 70% this time.'} {answers.length - good ? `The ${answers.length - good} missed come${answers.length - good === 1 ? 's' : ''} back tomorrow, then spaced out.` : ''}{' '}
          {name ? `The positions count toward your project (${name}).` : ''}
        </span>
        {answers.map((a, k) => (
          <div key={k} className="small">
            {k + 1}. <b>{a.san}</b> · <span className={a.verdict === 'good' ? 'good-text' : a.verdict === 'inaccuracy' ? 'warn-text' : 'bad-text'}>{VERDICT_TEXT[a.verdict ?? 'good']}</span>
            {a.points !== undefined ? <span className="muted"> · {a.points}/100</span> : null}
            {a.card.source === 'mistake' ? (
              <span className="muted"> · from your game</span>
            ) : a.card.source === 'own' ? (
              <span className="muted"> · one of yours</span>
            ) : a.card.sts ? (
              <span className="muted"> · {a.card.sts.theme} (Strategic Test Suite)</span>
            ) : null}
          </div>
        ))}
        <div className="row" style={{ gap: 10 }}>
          <button className="primary" onClick={() => (onDone(), navigate('positional'))}>
            Back to Positional
          </button>
          <button className="small" onClick={onDone}>
            Another test
          </button>
        </div>
      </div>
    </div>
  );
}

/** #/positional/add: a position from a book you own, kept in your browser (and your devices, with sync) only. */
export function AddPositionPage() {
  const [fen, setFen] = useState('');
  const [answer, setAnswer] = useState<{ uci: string; san: string }>();
  const [notes, setNotes] = useState('');
  const [saved, setSaved] = useState(0);
  const pos = useMemo(() => (fen.trim() ? posFromFen(fen.trim()) : undefined), [fen]);
  const own = useLiveQuery(async () => (await db.testCards.where('id').startsWith('own:').toArray()).sort((a, b) => b.createdAt - a.createdAt), []);
  const save = async () => {
    if (!pos) return;
    await addOwnPosition(fen.trim(), answer?.san, notes);
    setFen('');
    setAnswer(undefined);
    setNotes('');
    setSaved((n) => n + 1);
  };
  return (
    <div className="col pt-add" style={{ gap: 16 }}>
      <PageHeader title="Add a test position" back={{ href: href('positional/test'), label: 'the test' }} sub="A position from a book you own: its FEN, the move you'd play (or the book's answer) and notes. It's kept in your browser like your other data, and comes up in your next test." />
      <div className="panel col" style={{ gap: 10 }}>
        <label className="col small" style={{ gap: 4 }}>
          <span>FEN</span>
          <input type="text" value={fen} placeholder="r1bq1rk1/pp2bppp/2n1pn2/… w - - 0 12" onChange={(e) => (setFen(e.target.value), setAnswer(undefined))} spellCheck={false} />
        </label>
        {fen.trim() && !pos && <span className="small bad-text">That isn't a position the app can read: check the FEN.</span>}
        {pos && (
          <>
            <span className="small">
              {sideName(pos.turn)} to play. {answer ? <>Answer: <b>{answer.san}</b> <button className="link-btn small" onClick={() => setAnswer(undefined)}>change</button></> : 'Play the answer on the board (optional).'}
            </span>
            <div className="pt-add-board">
              <Board pos={answer ? playUci(pos, answer.uci)!.pos : pos} orientation={pos.turn} interactive={!answer} lastMove={answer?.uci} onMove={(uci) => {
                const r = playUci(pos, uci);
                if (r) setAnswer({ uci, san: r.san });
              }} />
            </div>
          </>
        )}
        <label className="col small" style={{ gap: 4 }}>
          <span>Notes</span>
          <textarea rows={3} value={notes} placeholder="Your own words: the idea, where it's from" onChange={(e) => setNotes(e.target.value)} />
        </label>
        <div className="row" style={{ gap: 10 }}>
          <button className="primary" disabled={!pos} onClick={() => void save()}>
            Save the position
          </button>
          {saved > 0 && <span className="small good-text">Saved ✓ It comes up in your next test.</span>}
        </div>
      </div>
      {!!own?.length && (
        <div className="col" style={{ gap: 4 }}>
          <div className="struct-label">Your positions ({own.length})</div>
          {own.map((c) => (
            <div key={c.id} className="lib-row">
              <span className="small mono" style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                {c.fen.split(' ').slice(0, 2).join(' ')}
              </span>
              <span className="muted small nowrap">{c.attempts.length ? `${c.attempts.filter((a) => a.verdict === 'good').length}/${c.attempts.length} good` : 'not tried'}</span>
              <button className="small" onClick={() => void db.testCards.delete(c.id)} title="Delete this position">
                Delete
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** A suite position at the reveal: its theme (kept back until now: it gives the kind of answer away), its scored moves, and the credit. */
function StsReveal({ sts, start, mine }: { sts: NonNullable<TestCard['sts']>; start: Position; mine?: string }) {
  const san = (u: string) => playUci(start, u)?.san ?? u;
  return (
    <div className="col pt-sts" style={{ gap: 3 }}>
      <div>
        <span className="muted">Theme: </span>
        <b>{sts.theme}</b> <span className="muted">(no. {sts.id.split('.').pop()} of its theme)</span>
      </div>
      <div className="pt-sts-moves">
        {sts.moves.slice(0, 6).map((u, i) => (
          <span key={u} className={u === mine ? 'mine' : undefined}>
            {san(u)} {sts.points[i]}
          </span>
        ))}
      </div>
      <div className="muted pt-credit">
        <a href={STS_LINKS.suite} target="_blank" rel="noreferrer">
          Strategic Test Suite
        </a>{' '}
        by Dann Corbit and Swaminathan Natarajan; scores by Ferdinand Mosca’s{' '}
        <a href={STS_LINKS.scores} target="_blank" rel="noreferrer">
          STS-Rating
        </a>
        .
      </div>
    </div>
  );
}
