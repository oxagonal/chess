/**
 * Play it out: any position of the builder or a game's review, played on against Maia (the moves people of a rating
 * play, services/maia) or Stockfish's best moves. Nothing is recorded but the time. While you play nothing is said about how
 * it's going; Stockfish follows in the background, and at the end the board shows where it slipped, to start again
 * from there (lib/playOut).
 *
 * #/playout?game=<id>&ply=<n>[&line=<moves after it>]   a game's position, as you
 * …&rematch=1                                           a lost game from where it slipped (lib/rematch): their rating, no take
 *                                                       back, and won from the start it's kept with the game
 * #/playout?rep=<chapter or color>&line=<moves>         the builder's position, as its color
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { Board, type Arrow } from '../components/Board';
import { useBoardScale } from '../components/BoardGrip';
import { BoardBar, BoardRow, useBoardLayout, type BoardAction } from '../components/BoardButtons';
import { EndgameAnalysis } from '../components/EndgameAnalysis';
import { FeedbackSheet, FrameBar, FrameSettings, useExerciseBoard, type FrameBack, type SheetKind } from '../components/ExerciseFrame';
import { ACTION_ICONS } from '../components/icons';
import { Empty } from '../components/ui';
import { db } from '../db/db';
import { updateSettings, useSettings } from '../db/settings';
import { PHONE_QUERY, useActivityClock, useMediaQuery } from '../hooks';
import { formatLine, keyOf, moveNumberPrefix, playTried, playUci, startPos, type Color } from '../lib/chess';
import { MAIA_RATINGS, yourMaiaRating } from '../lib/maia';
import { decided, fromTo, opponentPicks, pickHuman, standing, whereItSlipped, type Costly, type Opponent, type YourMove } from '../lib/playOut';
import { judgeLine } from '../lib/judgeLine';
import { formatEvalShort, type Score } from '../lib/review';
import type { Third } from '../lib/types';
import { backTarget, href, pageName, pageOf } from '../router';
import type { PageProps } from '../App';
import { theirMaiaRating } from '../lib/rematch';
import { BEST_DEFENSE } from '../lib/endgame';
import { holdForReview } from '../services/backgroundReview';
import { evaluatePosition, opponentMove } from '../services/engine';
import { humanMoves, MAIA_BYTES, maiaState, onMaiaState } from '../services/maia';

interface Source {
  start: Chess;
  you: Color;
  /** The positions on the way here (Maia guesses better with them). */
  before: string[];
  startPly: number;
  /** Where it's from, in words. */
  from: ReactNode;
  back: FrameBack;
  third: Third;
  topic?: 'openings' | 'positional';
  /** A lost game's rematch: which game, and their rating as Maia's. */
  rematch?: { gameId: string; ply: number; rating?: number };
}

/** The position after `sans`, and the ones on the way. */
function along(sans: readonly string[]): { pos: Chess; before: string[] } {
  let pos = startPos();
  const before: string[] = [];
  for (const san of sans) {
    // (A line you tried may pass a move.)
    const r = playTried(pos, san);
    if (!r) break;
    before.push(keyOf(pos));
    pos = r.pos;
  }
  return { pos, before };
}
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

/** The page's position, from its address: undefined while it's read, null when it's gone. */
function useSource(query: URLSearchParams): Source | null | undefined {
  const [gameId, rep, line, ply] = [query.get('game'), query.get('rep'), query.get('line') ?? '', Number(query.get('ply') ?? 0)];
  const rematch = query.get('rematch') === '1';
  // (Read once: the way back is the page you came from.)
  const [came] = useState(() => backTarget(() => false));
  return useLiveQuery(async (): Promise<Source | null> => {
    const own = line.split(' ').filter(Boolean);
    if (gameId) {
      const game = await db.games.get(gameId);
      if (!game) return null;
      const sans = [...game.sans.slice(0, ply), ...own];
      const { pos, before } = along(sans);
      const opp = game.userColor === 'white' ? game.black : game.white;
      const page = came ? pageOf(came) : '';
      const [path, q] = [`games/${encodeURIComponent(game.id)}`, new URLSearchParams(came?.split('?')[1] ?? '')];
      const elsewhere = came && !page.startsWith('games/');
      if (!elsewhere) q.set('ply', String(ply));
      return {
        start: pos,
        you: game.userColor,
        before,
        startPly: before.length,
        from: `Your game against ${opp}.`,
        // (Back at this position, in the review as you left it: from Today or not.)
        back: elsewhere ? { href: came, label: capital(pageName(came)) } : { href: href(path, Object.fromEntries(q)), label: 'The game' },
        third: page === 'positional' ? 'study' : 'games',
        ...(page === 'positional' ? { topic: 'positional' as const } : {}),
        ...(rematch && !own.length ? { rematch: { gameId: game.id, ply, rating: theirMaiaRating(game) } } : {}),
      };
    }
    // (A color's whole tree, every chapter of it: its id is the color.)
    const chapter = rep === 'white' || rep === 'black' ? { id: rep, color: rep as Color, name: `your ${sideName(rep)} openings` } : rep ? await db.repertoires.get(rep) : undefined;
    if (!chapter) return null;
    const { pos, before } = along(own);
    const elsewhere = came && !pageOf(came).startsWith('repertoire/');
    return {
      start: pos,
      you: chapter.color,
      before,
      startPly: before.length,
      from: `From ${chapter.name}.`,
      back: elsewhere ? { href: came, label: capital(pageName(came)) } : { href: href(`repertoire/${encodeURIComponent(chapter.id)}`, { line: own.join(' ') }), label: 'The builder' },
      third: 'study',
      topic: 'openings',
    };
  }, [gameId, rep, line, ply, came, rematch]);
}

export function PlayOutPage({ route }: PageProps) {
  const source = useSource(route.query);
  const loaded = useSettings().loaded;
  useActivityClock(source ? { third: source.third, topic: source.topic, what: 'play-out' } : undefined);
  if (source === undefined || !loaded) return null;
  if (!source || source.start.isEnd())
    return (
      <Empty>
        {source ? 'The game is over in this position: there’s nothing left to play.' : 'That position isn’t here any more.'} <a href={source?.back.href ?? href('')}>Go back</a>
      </Empty>
    );
  return <PlayOut key={`${keyOf(source.start)}|${source.you}`} source={source} />;
}

interface Ply {
  pos: Chess;
  uci?: string;
  san?: string;
}
type Result = { how: 'mate' | 'won' | 'lost' | 'draw' | 'stopped'; why?: string };

/** How deep Stockfish looks at each position of the play-out (while you think). */
const DEPTH = 16;
/** Maia answers in a moment: long enough to see your own move land. */
const REPLY_MS = 450;
const sideName = (c: Color) => (c === 'white' ? 'White' : 'Black');

/** The board's own end, if it's one. */
function boardEnd(line: readonly Ply[]): Result | undefined {
  const { pos } = line[line.length - 1];
  if (pos.isCheckmate()) return { how: 'mate' };
  if (pos.isStalemate()) return { how: 'draw', why: 'stalemate' };
  if (pos.isInsufficientMaterial()) return { how: 'draw', why: 'not enough left to mate' };
  if (line.filter((p) => keyOf(p.pos) === keyOf(pos)).length >= 3) return { how: 'draw', why: 'the same position a third time' };
  if (pos.halfmoves >= 100) return { how: 'draw', why: 'fifty moves without a capture or a pawn move' };
  return undefined;
}

/** What Stockfish makes of each position on the board, in the background: `at` says it of one, `left` how many it hasn't come to. */
function useJudge(line: readonly Ply[]) {
  const found = useRef(new Map<string, { eval: Score; best?: string } | null>());
  const latest = useRef(line);
  latest.current = line;
  const busy = useRef(false);
  const live = useRef(true);
  const [, tick] = useState(0);
  useEffect(() => {
    live.current = true;
    return () => void (live.current = false);
  }, []);
  const missing = () => latest.current.find((p) => !p.pos.isEnd() && !found.current.has(keyOf(p.pos)));
  useEffect(() => {
    if (busy.current) return;
    busy.current = true;
    void (async () => {
      for (let p = missing(); p && live.current; p = missing()) {
        const r = await evaluatePosition(makeFen(p.pos.toSetup()), DEPTH);
        found.current.set(keyOf(p.pos), r ? { eval: r.eval, best: r.best } : null);
        if (live.current) tick((n) => n + 1);
      }
      busy.current = false;
    })();
  });
  const at = (pos: Chess): { eval: Score; best?: string } | null | undefined =>
    pos.isCheckmate() ? { eval: { mate: pos.turn === 'white' ? -1 : 1 } } : pos.isEnd() ? { eval: { cp: 0 } } : found.current.get(keyOf(pos));
  return { at, left: line.filter((p) => at(p.pos) === undefined).length };
}

function PlayOut({ source }: { source: Source }) {
  const { start, you, before, startPly } = source;
  const settings = useSettings();
  const phone = useMediaQuery(PHONE_QUERY);
  const boardSize = useBoardScale('playout');
  const exerciseBoard = useExerciseBoard();
  const layout = useBoardLayout();
  // (The background review of your games waits: one Stockfish at a time is enough.)
  useEffect(() => holdForReview(), []);
  const yours = yourMaiaRating(settings);
  // A rematch is against their rating, and another pick there is for this one only.
  const { rematch } = source;
  const [rematchWith, setRematchWith] = useState<Opponent>();
  const theirs = rematch?.rating ?? yours;
  const opponent: Opponent = rematch ? (rematchWith ?? theirs) : settings.playOutWith || yours;
  const maia = opponent !== 'stockfish';
  const them = maia ? 'Maia' : 'Stockfish';

  const [line, setLine] = useState<Ply[]>([{ pos: start }]);
  // Where this try began: the start, or the move you went back to.
  const [from, setFrom] = useState(0);
  const [result, setResult] = useState<Result>();
  const [playedOn, setPlayedOn] = useState(false);
  const [error, setError] = useState(false);
  const [picked, setPicked] = useState<number>();
  const [analysis, setAnalysis] = useState(false);
  const judge = useJudge(line);

  const cur = line[line.length - 1];
  const yourTurn = cur.pos.turn === you;
  const playing = !result && !analysis;
  const mine = (i: number) => line[i].pos.turn === you;
  const yourMoves = line.slice(from, -1).filter((p) => p.pos.turn === you).length;
  const name = (i: number, san = line[i + 1].san) => `${moveNumberPrefix(startPly + i, true)}${san}`;
  const moveNo = (i: number) => Math.floor((startPly + i) / 2) + 1;

  /* ---------------------------------------- playing */

  // Their move.
  useEffect(() => {
    if (!playing || yourTurn || error) return;
    let off = false;
    const at = performance.now();
    void (async () => {
      const key = keyOf(cur.pos);
      const uci = maia
        ? await humanMoves(key, opponent, { before: [...before, ...line.slice(0, -1).map((p) => keyOf(p.pos))] }).then(
            (m) => pickHuman(m)?.uci,
            () => undefined,
          )
        : (await opponentMove(makeFen(cur.pos.toSetup()), BEST_DEFENSE))?.uci;
      await new Promise((r) => setTimeout(r, Math.max(0, REPLY_MS - (performance.now() - at))));
      if (off) return;
      const played = uci && playUci(cur.pos, uci);
      if (!played) return setError(true);
      add(played);
    })();
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur, playing, yourTurn, error, opponent]);
  // (Maia made ready while you look at the position: the first time on a device it's downloaded.)
  useEffect(() => {
    if (maia) void humanMoves(keyOf(start), opponent, { before }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maia]);

  const add = (played: { pos: Chess; uci: string; san: string }) => {
    const after = [...line, { pos: played.pos, uci: played.uci, san: played.san }];
    setLine(after);
    const end = boardEnd(after);
    if (end) setResult(end);
  };
  const onMove = (uci: string) => {
    const played = playing && yourTurn && playUci(cur.pos, uci);
    if (played) add(played);
  };

  // Won or lost before the board says so.
  const startEval = judge.at(line[from].pos)?.eval;
  const turns = line.flatMap((p, i) => (i >= from && mine(i) ? [judge.at(p.pos)?.eval] : []));
  const over = playing && yourTurn && !playedOn && turns.every((e) => !!e) ? decided(startEval, turns as Score[], you) : undefined;
  useEffect(() => {
    if (over) setResult({ how: over });
  }, [over]);

  const again = (at: number) => {
    setLine(line.slice(0, at + 1));
    setFrom(at);
    setResult(undefined);
    setPicked(undefined);
    setPlayedOn(false);
    setError(false);
  };
  const takeBack = () => {
    let i = line.length - 1;
    while (i > from && !mine(i - 1)) i--;
    if (i > from) setLine(line.slice(0, i));
  };
  const setOpponent = (o: Opponent) => {
    setError(false);
    if (rematch) setRematchWith(o);
    else void updateSettings({ playOutWith: o });
    // (Before your first move: theirs, if they began, is played again.)
    if (!yourMoves) setLine(line.slice(0, from + 1));
  };

  /* ---------------------------------------- how it went */

  const looking = !!result && judge.left > 0;
  const story = useMemo(() => {
    if (!result || looking) return undefined;
    const moves = line.slice(from, -1).flatMap((p, k): YourMove[] => {
      const i = from + k;
      const [b, a] = [judge.at(p.pos), judge.at(line[i + 1].pos)];
      return p.pos.turn === you && a && b ? [{ at: i, uci: line[i + 1].uci!, before: b.eval, after: a.eval, best: b.best }] : [];
    });
    return whereItSlipped(moves, you);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, looking, line, from, you]);
  const slips = story?.slip ? [story.slip, ...story.more].sort((a, b) => a.at - b.at) : [];
  const shown = slips.find((s) => s.at === picked) ?? story?.slip;
  const bestSan = (s: Costly) => (s.best ? playUci(line[s.at].pos, s.best)?.san : undefined);

  const now = judge.at(cur.pos)?.eval;
  const headline = ((): { kind: SheetKind; text: string } | undefined => {
    switch (result?.how) {
      case 'mate':
        return yourTurn ? { kind: 'bad', text: 'Checkmate: you’re mated.' } : { kind: 'good', text: 'Checkmate. You won it.' };
      case 'won':
        return { kind: 'good', text: `You’ve won it${now ? ` (${formatEvalShort(now)})` : ''}, in ${yourMoves} moves.` };
      case 'lost':
        return { kind: 'bad', text: `It’s lost now${now ? ` (${formatEvalShort(now)})` : ''}.` };
      case 'draw':
        return { kind: 'info', text: `A draw: ${result.why}.` };
      case 'stopped':
        return { kind: 'info', text: `Stopped at move ${moveNo(line.length - 1)}${now ? `, at ${formatEvalShort(now)}` : ''}.` };
    }
    return undefined;
  })();
  const wonIt = headline?.kind === 'good';
  // Won from its start: kept with the game (its row in your list says so).
  const rematchWon = !!rematch && wonIt && from === 0;
  const kept = useRef(false);
  useEffect(() => {
    if (!rematchWon) return void (kept.current = false);
    if (kept.current) return;
    kept.current = true;
    void db.games.update(rematch!.gameId, { rematch: { at: Date.now(), ply: rematch!.ply, against: opponent } });
  });

  // (After every hook above: the board to go over it on takes the page's place, and comes and goes.)
  if (analysis)
    return (
      <EndgameAnalysis
        title={`Play it out · move ${moveNo(0)}`}
        start={start}
        moves={line.slice(1).map((p) => ({ uci: p.uci!, tag: 'mine' as const }))}
        orientation={you}
        startPly={startPly}
        backLabel="Back"
        onClose={() => setAnalysis(false)}
        judged={judgeLine(
          line.map((p) => {
            const j = judge.at(p.pos);
            return j ? { ...j.eval, best: j.best } : undefined;
          }),
          line.slice(1).map((p) => p.uci!),
          start.turn === 'white',
        )}
      />
    );

  const costly = (s: Costly, first: string) => (
    <>
      {first} <b className="nowrap">{name(s.at)}</b> <span className="nowrap">({fromTo(s)})</span>
      {bestSan(s) && (
        <>
          : <b className="nowrap">{name(s.at, bestSan(s))}</b> was better
        </>
      )}
      .
    </>
  );
  const said = result ? (
    <>
      <b>{headline?.text}</b>{' '}
      {rematchWon && 'The rematch is yours. '}
      {rematch && wonIt && from > 0 && `The rematch starts at move ${moveNo(0)}. `}
      {looking
        ? `Looking for where it slipped… ${line.length - judge.left} of ${line.length}`
        : shown
          ? costly(shown, wonIt ? 'What nearly let it go:' : 'It slipped at')
          : story?.drift && !wonIt
            ? costly(story.drift, 'No move was a mistake. The costliest was')
            : yourMoves > 0 && 'None of your moves was a mistake.'}
    </>
  ) : error ? (
    `${them} didn’t answer${maia ? ': it couldn’t be downloaded, or it didn’t start' : ''}.`
  ) : from === 0 && !yourMoves ? (
    <>
      You’re {sideName(you)}
      {startEval ? `, ${standing(startEval, you)} (${formatEvalShort(startEval)})` : ''}. {maia ? `Maia plays the moves a ${opponent} would.` : 'Stockfish plays its best moves.'}
      {/* (They move first: what they played, with the choice of who they are still there to change.) */}
      {line.length > 1 && yourTurn && (
        <>
          {' '}
          <b className="nowrap">{name(line.length - 2)}</b>: your move.
        </>
      )}
      {!yourTurn && <MaiaWait them={them} maia={maia} />}
    </>
  ) : line.length - 1 > from ? (
    <>
      <span className="nowrap">{name(line.length - 2)}</span>
      {yourTurn ? '. Your move.' : <MaiaWait them={them} maia={maia} />}
    </>
  ) : (
    <>Again from move {moveNo(from)}. Your move.</>
  );
  const picks = playing && !yourMoves && (
    <div className="segmented po-picks" role="group" aria-label="Who plays the other side">
      {opponentPicks(theirs, MAIA_RATINGS).map((r) => (
        <button key={r} type="button" className={opponent === r ? 'active' : ''} aria-pressed={opponent === r} onClick={() => setOpponent(r)} title={`Maia, as players around ${r} on Lichess play`}>
          {r}
        </button>
      ))}
      <button type="button" className={maia ? '' : 'active'} aria-pressed={!maia} onClick={() => setOpponent('stockfish')}>
        Stockfish
      </button>
    </div>
  );
  // (More than one mistake: each is a tap away, on the board and to start from.)
  const others = !looking && slips.length > 1 && (
    <div className="row po-slips">
      {slips.map((s) => (
        <button key={s.at} type="button" className={`small ${s === shown ? 'active' : ''}`} aria-pressed={s === shown} onClick={() => setPicked(s.at)}>
          {name(s.at)}
        </button>
      ))}
    </div>
  );

  /* ---------------------------------------- the screen */

  const at = result && shown ? shown.at : line.length - 1;
  const arrows: Arrow[] | undefined = result && shown ? [{ uci: shown.uci, brush: 'red' }, ...(shown.best ? [{ uci: shown.best, brush: 'green' as const }] : [])] : undefined;
  const board = <Board pos={line[at].pos} orientation={you} interactive={playing && yourTurn} lastMove={line[at].uci} onMove={onMove} arrows={arrows} />;
  const sans = line.slice(1).map((p) => p.san!);
  // (A rematch is a game: no taking back.)
  const canTakeBack = playing && yourTurn && yourMoves > 0 && !rematch;
  const stop = () => setResult({ how: 'stopped' });
  const startAgain = () => again(0);
  const decidedOnly = result && (result.how === 'won' || result.how === 'lost' || result.how === 'stopped');
  const playOn = () => {
    setResult(undefined);
    setPicked(undefined);
    setPlayedOn(true);
  };
  const next = shown && !looking && !rematchWon ? { label: `Again from move ${moveNo(shown.at)}`, onClick: () => again(shown.at) } : undefined;
  const small = phone ? '' : 'small';
  // A rematch not won yet: the next step is the rematch again, from its start.
  const rematchNext = !!rematch && !rematchWon && !looking;
  const main = result ? (
    <>
      {rematchNext && (
        <button className={`${small} primary`} onClick={startAgain}>
          Rematch again
        </button>
      )}
      {next && (!rematch || shown!.at > 0) && (
        <button className={`${small} ${rematchNext ? '' : 'primary'}`} onClick={next.onClick}>
          {next.label}
        </button>
      )}
      {!rematchNext && (
        <button className={small} onClick={startAgain}>
          From the start
        </button>
      )}
      {!phone && moreAtEnd()}
      {next || rematchNext ? (
        <a className={`btn ghost ${small}`} href={source.back.href}>
          Done
        </a>
      ) : (
        !looking && (
          <a className={`btn primary ${small}`} href={source.back.href}>
            Done
          </a>
        )
      )}
    </>
  ) : error ? (
    <>
      <button className={small} onClick={() => setError(false)}>
        Try again
      </button>
      {maia && (
        <button className={small} onClick={() => setOpponent('stockfish')}>
          Play Stockfish
        </button>
      )}
    </>
  ) : (
    !phone &&
    yourMoves > 0 && (
      <>
        {!rematch && (
          <button className="small" onClick={takeBack} disabled={!canTakeBack}>
            Take back
          </button>
        )}
        <button className="small ghost" onClick={stop} title="Stop here, and see where it slipped">
          End it here
        </button>
        <button className="small ghost" onClick={startAgain}>
          Start again
        </button>
      </>
    )
  );
  function moreAtEnd() {
    return (
      <>
        {decidedOnly && (
          <button className="small ghost" onClick={playOn} title="Back to the last position, and play on">
            Play on
          </button>
        )}
        <button className="small ghost" onClick={() => setAnalysis(true)} title="All the moves on the analysis board">
          Go over it
        </button>
      </>
    );
  }
  const actions: (BoardAction | false | undefined)[] = [
    canTakeBack && { id: 'takeback', label: 'Take your last move back', short: 'Take back', icon: ACTION_ICONS.takeBack, onClick: takeBack },
    !!result &&
      (rematchNext
        ? { id: 'again', label: 'Rematch again', short: 'Again', icon: ACTION_ICONS.restart, primary: layout !== 'compact', onClick: startAgain }
        : next && { id: 'again', label: next.label, short: 'Again', icon: ACTION_ICONS.restart, primary: layout !== 'compact', onClick: next.onClick }),
    !!result && { id: 'analysis', label: 'Go over it', icon: ACTION_ICONS.analysis, onClick: () => setAnalysis(true) },
  ];
  const menu = result
    ? [<div key="end">{moreAtEnd()}</div>]
    : [
        yourMoves > 0 && (
          <button key="stop" onClick={stop}>
            End it here
          </button>
        ),
        line.length > 1 && (
          <button key="start" onClick={startAgain}>
            Start again
          </button>
        ),
      ].filter(Boolean);
  const bar = (
    <FrameBar
      part={source.third}
      back={source.back}
      title={`${rematch ? 'Rematch' : 'Play it out'} · move ${moveNo(0)}`}
      settings={
        <FrameSettings label="Play it out">
          <b className="fb-pop-head">Play it out</b>
          <label className="field small">
            <span>Who plays the other side</span>
            <select value={maia ? opponent : 'stockfish'} onChange={(e) => setOpponent(e.target.value === 'stockfish' ? 'stockfish' : Number(e.target.value))}>
              {MAIA_RATINGS.map((r) => (
                <option key={r} value={r}>
                  Maia, {r}
                  {rematch?.rating === r ? ' (about theirs)' : r === yours ? ' (about yours)' : ''}
                </option>
              ))}
              <option value="stockfish">Stockfish, its best moves</option>
            </select>
          </label>
          <span className="muted small">Ratings are Lichess blitz ones: the games Maia learned from.</span>
        </FrameSettings>
      }
    />
  );
  const sheet = (
    <FeedbackSheet kind={result ? (headline?.kind ?? 'info') : error ? 'bad' : 'info'} say={said} bodyClass="pp-info" main={phone && layout !== 'compact' && !error ? false : main}>
      {picks}
      {others}
      {!phone && sans.length > 0 && <div className="small po-moves">{formatLine(sans, startPly)}</div>}
    </FeedbackSheet>
  );
  if (phone)
    return (
      <div className="col puzzles phone endgame-drill">
        <div className="pz-live">
          {bar}
          <div className={`puzzle-phone endgame-phone bb-${layout}`}>
            <div className="pp-board" ref={boardSize.boardRef} style={{ '--board-scale': boardSize.scale } as CSSProperties}>
              {board}
            </div>
            {boardSize.grip}
            <BoardRow layout={layout} line={sans.length ? formatLine(sans, startPly) : <span className="muted">No moves yet</span>} actions={actions} menu={menu.length ? menu : undefined} />
            {sheet}
            {layout !== 'compact' && <BoardBar layout={layout} actions={actions} menu={menu.length ? menu : undefined} />}
          </div>
        </div>
      </div>
    );
  return (
    <div className="col endgame-frame">
      {bar}
      <div className="board-layout endgame-layout ex-layout" ref={exerciseBoard}>
        <div className="board-col col">{board}</div>
        <div className="col endgame-side frame-side">
          <div className="panel col" style={{ gap: 8 }}>
            <h2>{rematch ? 'Rematch' : `Play it out against ${them}`}</h2>
            <div className="muted small">
              {source.from} {maia ? 'Maia plays the moves people of that rating play, not the best ones.' : 'Stockfish plays its best moves.'} At the end the board shows where it slipped.
            </div>
          </div>
          {sheet}
        </div>
      </div>
    </div>
  );
}

/** While they think: the first time on a device, Maia's download. */
function MaiaWait({ them, maia }: { them: string; maia: boolean }) {
  const state = useSyncExternalStore(onMaiaState, maiaState);
  const mb = useCallback((n: number) => (n / 1e6).toFixed(1), []);
  if (maia && state.status === 'loading' && state.loaded > 0) return <> Getting Maia, once on this device: {mb(state.loaded)} of {mb(MAIA_BYTES)} MB…</>;
  return <> {them} is thinking…</>;
}
