import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useSettings } from '../db/settings';
import { compactLine, playSan, playUci, posFromFen, START_KEY, turnOfKey, type Color } from '../lib/chess';
import { fillFromGames, type FillResult, type GamesIndex, type ReachGoal } from '../lib/fillFromGames';
import { edgesForLine } from '../lib/lines';
import { GameStatsIndex } from '../lib/mygames';
import type { ImportedEdge } from '../lib/pgn';
import { moveGames, type PositionStats } from '../lib/types';
import { useRecentGames } from '../hooks';
import { fetchExplorer, onExplorerStatus, paramsLabel, type ExplorerParams } from '../services/explorer';
import { lichessParams } from '../services/coverage';
import { ConnectLichessButton } from './LichessConnect';
import { MiniBoard } from './MiniBoard';
import { useGrowingIndex, useHeldGames, usePlayerGames } from './PlayersScout';

/** What the chapter gives the dialog. */
export interface ChapterFill {
  chapter: { id: string; name: string; color: Color };
  /** The coverage goal the chapter is checked against (1 in N of your games with its color: the color's, as Next gap uses). */
  oneInN: number;
  /** Where the chapter's opening is (for its goal), when it isn't the start of the game. */
  openingKey?: string;
  /** Where the lines can start: the board's position, and the chapter's opening when that's elsewhere. */
  here: FillStart;
  whole?: FillStart;
  /** The gaps Coverage lists for the chapter (the ones Next gap goes through), as lines from the start of the game. */
  gaps?: readonly string[][];
  /** Your moves in a position (this chapter's and your other chapters'), with how often you play each there. */
  mineAt: (key: string) => readonly { san: string; uci: string; toKey: string; share?: number }[];
  /** Whether the chapter has a move. */
  has: (fromKey: string, san: string) => boolean;
  /** The chapter whose lines from a position are there and not in this one (see FillOptions.elsewhere). */
  elsewhere?: (key: string) => string | undefined;
  /** Changes whenever the chapter's moves do. */
  version: unknown;
  /** Adds the moves, with the line up to their start. */
  add: (prefix: FillStart['prefix'], edges: ImportedEdge[]) => Promise<{ added: number; mineAdded: number }>;
  /** Goes to the end of a line (from the start of the game) on the chapter's board. */
  go: (sans: string[]) => void;
  /** Learn the new moves from a position on. */
  learn: (atKey: string) => void;
}

/** A position to fill from, and the moves to it from the start of the game. */
export interface FillStart {
  key: string;
  prefix: { san: string; uci: string; fromKey: string; key: string }[];
  /**
   * The whole chapter, when it parts on the opponent's move before its opening: the chapter's replies
   * there (what it's for), and which other replies would leave it (see FillOptions.leaves).
   */
  only?: readonly string[];
  leaves?: (fromKey: string, toKey: string) => boolean;
}

const MOVE_BARS = [3, 5, 10, 20, 50];
const REPLY_BARS = [1, 2, 3, 5, 10, 20];
const ONE_IN_BARS = [10, 20, 50, 100, 200, 500];
const NO_STATS: ReadonlyMap<string, PositionStats> = new Map();

type Source = 'yours' | 'theirs' | 'lichess';
const SHOWN = 30;

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const side = (c: Color) => (c === 'white' ? 'White' : 'Black');

/**
 * Fill a chapter from a player's games (Esserman's Morra, say), in three boxes: whose moves you copy,
 * which replies you prepare for, and what that adds — then learn them.
 */
export function FillFromPlayer({ fill, playerId: initial, onClose }: { fill: ChapterFill; playerId?: string; onClose: () => void }) {
  const { chapter } = fill;
  const color = chapter.color;
  // The whole chapter (from its opening), or from the position on the board.
  const [scope, setScope] = useState<'whole' | 'here'>('whole');
  // (Once added, where they were added from: the chapter's lines part elsewhere now.)
  const [done, setDone] = useState<{ added: number; mineAdded: number; result: FillResult; start: FillStart }>();
  const start = done?.start ?? (scope === 'whole' && fill.whole ? fill.whole : fill.here);
  const { key: startKey, prefix } = start;
  const prefixKey = prefix.map((m) => m.uci).join(' ');
  // The chapter's gaps below the start, and the replies on the way to them (followed however rare).
  const [withGaps, setWithGaps] = useState(true);
  const gapsKey = (fill.gaps ?? []).map((g) => g.join(' ')).join('|');
  const { gapCount, along } = useMemo(() => {
    const at = new Map<string, { san: string; uci: string }[]>();
    let n = 0;
    for (const sans of fill.gaps ?? []) {
      if (sans.length <= prefix.length || !prefix.every((m, i) => sans[i] === m.san)) continue;
      n++;
      edgesForLine(sans)?.forEach((e, i) => {
        if (i < prefix.length || turnOfKey(e.fromKey) === color) return;
        const list = at.get(e.fromKey) ?? [];
        if (!list.some((x) => x.uci === e.uci)) at.set(e.fromKey, [...list, { san: e.san, uci: e.uci }]);
      });
    }
    return { gapCount: n, along: (k: string) => at.get(k) ?? [] };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gapsKey, prefixKey, color]);
  const toGaps = withGaps && gapCount ? along : undefined;
  const players = useLiveQuery(() => db.players.orderBy('name').toArray(), []);
  const [playerId, setPlayerId] = useState(initial);
  useEffect(() => {
    if (players?.length && !players.some((p) => p.id === playerId)) setPlayerId(players[0].id);
  }, [players, playerId]);
  // Their games with your side's color, counted once and shared with the explorer.
  const scout = usePlayerGames(playerId);
  const { loading } = useHeldGames(playerId);
  const { ready, counting } = useGrowingIndex(scout?.games, color, playerId && `${playerId}|all`, scout?.alts);
  // Your games with this color (the My games tab's period).
  const myGames = useRecentGames('opponentRange');
  const mine = useMemo(() => (myGames ? new GameStatsIndex(myGames, { color }) : undefined), [myGames, color]);

  const theirHere = ready?.index.get(startKey)?.total ?? 0;
  const yourHere = mine?.get(startKey)?.total ?? 0;
  const [moveMin, setMoveMin] = useState<number>();
  const minMoves = moveMin ?? (theirHere >= 10 ? 10 : ([...MOVE_BARS].reverse().find((b) => b <= theirHere) ?? MOVE_BARS[0]));
  const settings = useSettings();
  const [source, setSource] = useState<Source>();
  // Lichess at your rating once you're connected to it; else your games, if they get here.
  const from: Source = source ?? (settings.lichessToken ? 'lichess' : yourHere >= 3 ? 'yours' : 'theirs');
  const [replyMin, setReplyMin] = useState({ yours: 2, theirs: 3 });
  // Lichess at your rating: to your coverage goal, or to 1 in N of the games from here.
  const params = lichessParams(settings);
  const pKey = JSON.stringify(params);
  const [toGoal, setToGoal] = useState(true);
  const [oneIn, setOneIn] = useState(20);
  const repN = fill.oneInN;
  const chapterN = settings.chapterOneInN > 0 && fill.openingKey ? settings.chapterOneInN : 0;
  const lichess = useLichessStats(from === 'lichess' && settings.loaded, pKey);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const computed = useMemo(() => {
    if (!ready) return undefined;
    if (from !== 'lichess') {
      const replies = from === 'yours' ? mine : ready.index;
      if (!replies) return undefined;
      return {
        result: fillFromGames({ startKey, color, moves: { index: ready.index, min: minMoves }, replies: { index: replies, min: replyMin[from] }, along: toGaps, mineAt: fill.mineAt, has: fill.has, elsewhere: fill.elsewhere, leaves: start.leaves }),
        missing: [],
      };
    }
    // Positions not looked up yet are noted, looked up (lichess.need), and this runs again with them.
    const missing: string[] = [];
    const index: GamesIndex = {
      get: (k) => {
        const v = lichess.stats.get(k);
        if (!v) missing.push(k);
        return v;
      },
    };
    // How often the moves to here come up, from the start of the game and from the chapter's opening.
    let all = 1;
    let ofOpening = fill.openingKey === START_KEY ? 1 : undefined;
    let k: string | undefined = START_KEY;
    for (const m of prefix) {
      const pos: ReturnType<typeof posFromFen> = k ? posFromFen(k) : undefined;
      if (!pos || !k) break;
      if (k === fill.openingKey) ofOpening = 1;
      let f: number;
      if (turnOfKey(k) === color) {
        const mine = fill.mineAt(k);
        f = mine.find((x) => x.uci === m.uci)?.share ?? 1 / Math.max(1, mine.length);
      }
      else {
        const st = index.get(k);
        const n = st?.moves.find((x) => x.uci === m.uci);
        f = st && st.total > 0 && n ? moveGames(n) / st.total : 0;
      }
      all *= f;
      if (ofOpening !== undefined) ofOpening *= f;
      k = playUci(pos, m.uci)?.key;
    }
    if (fill.openingKey === startKey) ofOpening = 1;
    if (missing.length) return { missing };
    const goal: ReachGoal[] = [{ share: 1 / repN, startShare: all }];
    if (chapterN) goal.push(ofOpening !== undefined ? { share: 1 / chapterN, startShare: ofOpening } : { share: 1 / chapterN, from: fill.openingKey });
    // The goal as a share of the games from here (where it's known here already).
    const known = goal.filter((g) => g.startShare).map((g) => g.share / g.startShare!);
    const fromHere = known.length ? Math.min(...known) : undefined;
    const goals = toGoal ? goal : [{ share: 1 / oneIn }];
    const result = fillFromGames({ startKey, color, moves: { index: ready.index, min: minMoves }, replies: { index, goals }, along: toGaps, mineAt: fill.mineAt, has: fill.has, elsewhere: fill.elsewhere, leaves: start.leaves });
    return { result, missing, fromHere };
    // (`fill` is new on every render of the chapter; what it reads changes with its version.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, mine, from, startKey, prefixKey, !!start.leaves, color, minMoves, replyMin, fill.version, lichess.stats, toGoal, oneIn, repN, chapterN, toGaps]);
  const missingKey = computed?.missing.join(',') ?? '';
  useEffect(() => {
    if (computed?.missing.length) lichess.request(computed.missing);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missingKey, lichess.error, from]);
  const lookingUp = from === 'lichess' && !lichess.error && (!settings.loaded || !!computed?.missing.length);
  // (Not with positions still to look up: it would be missing lines.)
  const result = from === 'lichess' && (!settings.loaded || computed?.missing.length) ? undefined : computed?.result;

  const name = scout?.player.name ?? 'They';
  const picked = players?.find((p) => p.id === playerId)?.name;
  const whose = picked ? `${picked}’s` : 'their';
  // Once added, what was added (the chapter has it all now).
  const shownResult = done?.result ?? result;
  // The board shows the start, or the end of a line you tapped.
  const [peek, setPeek] = useState<string[]>();
  const shown = useMemo(() => {
    let p = posFromFen(startKey);
    let last = prefix.at(-1)?.uci;
    for (const san of peek ?? []) {
      const r = p && playSan(p, san);
      if (!r) break;
      p = r.pos;
      last = r.uci;
    }
    return p && { pos: p, last };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startKey, peek, prefixKey]);
  const add = async () => {
    if (!result) return;
    setBusy(true);
    try {
      const at = start;
      setDone({ ...(await fill.add(prefix, result.edges)), result, start: at });
    } finally {
      setBusy(false);
    }
  };
  const line = (sans: string[]) => compactLine(sans, prefix.length);

  return createPortal(
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel col fill-dialog" role="dialog" aria-label={`Fill “${chapter.name}” from a player’s games`}>
        <div className="fill-head">
          {shown && (
            <div className="fill-board">
              <MiniBoard pos={shown.pos} orientation={color} lastMove={shown.last} size="fill" />
            </div>
          )}
          <div className="col" style={{ gap: 2, minWidth: 0, flex: 1 }}>
            <div className="fill-title">Fill “{chapter.name}” from a player’s games</div>
            {fill.whole && (
              <div className="segmented fill-scope" role="radiogroup" aria-label="Where to fill from">
                {(
                  [
                    ['whole', 'Whole chapter', fill.whole.only ? 'From where the chapter’s lines part, against the replies it’s for' : 'From the chapter’s opening: all of its lines'],
                    ['here', 'From here', 'From the position on the chapter’s board'],
                  ] as const
                ).map(([v, label, title]) => (
                  <button
                    key={v}
                    role="radio"
                    aria-checked={scope === v}
                    className={`small ${scope === v ? 'active' : ''}`}
                    title={title}
                    disabled={!!done}
                    onClick={() => {
                      setScope(v);
                      setPeek(undefined);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <div className="muted small">
              From {prefix.length ? <span className="mono">{compactLine(prefix.map((m) => m.san))}</span> : 'the start'}
              {start.only?.length ? (
                <>
                  {' '}
                  against <span className="mono">{start.only.map((san) => compactLine([san], prefix.length)).join(' or ')}</span>
                </>
              ) : null}{' '}
              · you have {side(color)}
            </div>
            {peek && (
              <div className="small">
                Showing <span className="mono">{line(peek)}</span> ·{' '}
                <button className="linklike" onClick={() => setPeek(undefined)}>
                  back to the start
                </button>
              </div>
            )}
          </div>
          <button className="ghost small" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        {players && !players.length ? (
          <div className="fill-box">
            <div className="muted">
              No players yet. Add one in the explorer’s <b>Players</b> tab (+ Add a player) with their Lichess or Chess.com
              username, and come back once their games are in.
            </div>
          </div>
        ) : (
          <>
            <section className="fill-box">
              <div className="fill-box-head">
                <span className="fill-step">1</span> Your moves
              </div>
              <label className="field">
                <span>Copy the moves of</span>
                <select value={playerId ?? ''} onChange={(e) => setPlayerId(e.target.value)}>
                  {(players ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="muted small">
                {loading
                  ? `Loading ${whose} games: ${loading.done.toLocaleString()} of ${loading.total.toLocaleString()}…`
                  : counting
                  ? `Counting ${name}’s games: ${counting.done.toLocaleString()} of ${counting.total.toLocaleString()}…`
                  : ready
                    ? `${name} has ${plural(theirHere, 'game')} as ${side(color)} from here.`
                    : 'Loading their games…'}
              </div>
              <div className="fill-choice">
                <span>Their most played move, in positions they’ve had at least</span>
                <Bars values={MOVE_BARS} value={minMoves} onChange={setMoveMin} label="Games they need in a position" />
                <span>times</span>
              </div>
              <div className="muted small">A move they’ve played only once or twice can be a blitz whim; more games, more trust. Where your chapter already has a move, it keeps yours.</div>
            </section>

            <section className="fill-box">
              <div className="fill-box-head">
                <span className="fill-step">2</span> Replies to prepare for
              </div>
              <div className="fill-sources" role="radiogroup" aria-label="Which replies">
                <button
                  role="radio"
                  aria-checked={from === 'yours'}
                  className={`fill-source ${from === 'yours' ? 'active' : ''}`}
                  disabled={!yourHere}
                  onClick={() => setSource('yours')}
                >
                  <b>The ones you meet</b>
                  <span className="muted small">{yourHere ? `${plural(yourHere, 'of your games', 'of your games')} as ${side(color)} reach here` : `None of your games as ${side(color)} reach here`}</span>
                </button>
                <button role="radio" aria-checked={from === 'theirs'} className={`fill-source ${from === 'theirs' ? 'active' : ''}`} disabled={!theirHere} onClick={() => setSource('theirs')}>
                  <b>The ones {name} met</b>
                  <span className="muted small">{plural(theirHere, `of ${name}’s games`, `of ${name}’s games`)} reach here</span>
                </button>
                <button role="radio" aria-checked={from === 'lichess'} className={`fill-source ${from === 'lichess' ? 'active' : ''}`} onClick={() => setSource('lichess')}>
                  <b>The ones played at your rating</b>
                  <span className="muted small">{paramsLabel(params)}</span>
                </button>
              </div>
              {from === 'lichess' ? (
                <div className="fill-targets" role="radiogroup" aria-label="How common a reply needs to be">
                  <label className="fill-target">
                    <input type="radio" name="fill-target" checked={toGoal} onChange={() => setToGoal(true)} />
                    <span>
                      <b>To your goal</b>
                      <span className="muted small">
                        {' '}
                        1 in {repN} of your games as {side(color)}
                        {chapterN ? `, or 1 in ${chapterN} of the ones that reach this chapter’s opening` : ''}, as Coverage counts it.
                        {computed?.fromHere ? ` From here, that’s 1 in ${Math.round(1 / computed.fromHere).toLocaleString()}.` : ''}
                      </span>
                    </span>
                  </label>
                  <div className="fill-target">
                    <input type="radio" name="fill-target" checked={!toGoal} onChange={() => setToGoal(false)} aria-label="A share of the games from here" />
                    <div className="fill-choice">
                      <span>At least 1 in</span>
                      <Bars
                        values={ONE_IN_BARS}
                        value={toGoal ? -1 : oneIn}
                        onChange={(n) => {
                          setOneIn(n);
                          setToGoal(false);
                        }}
                        label="1 in how many games"
                      />
                      <span>of the games from here</span>
                    </div>
                  </div>
                  {lichess.error && (
                    <div className="error row" style={{ alignItems: 'center', gap: 10 }}>
                      <span style={{ flex: 1 }}>{lichess.error.message}</span>
                      {lichess.error.name === 'LichessLoginRequired' ? (
                        <ConnectLichessButton />
                      ) : (
                        <button className="small" onClick={lichess.retry}>
                          Try again
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="fill-choice">
                  <span>Each played at least</span>
                  <Bars values={REPLY_BARS} value={replyMin[from]} onChange={(n) => setReplyMin({ ...replyMin, [from]: n })} label="Times a reply was played" />
                  <span>times {from === 'yours' ? 'against you' : `against ${name}`}</span>
                </div>
              )}
              {gapCount > 0 && (
                <label className="fill-target">
                  <input type="checkbox" checked={withGaps} onChange={(e) => setWithGaps(e.target.checked)} />
                  <span>
                    <b>Also answer the chapter’s {plural(gapCount, 'gap')}</b>
                    <span className="muted small">
                      {' '}
                      (the ones Next gap goes through), even rare ones that count because a line is sharp or marked to go deeper.
                    </span>
                  </span>
                </label>
              )}
            </section>

            <section className="fill-box">
              <div className="fill-box-head">
                <span className="fill-step">3</span> {done ? 'What was added' : 'What gets added'}
              </div>
              {!done && lookingUp ? (
                <div className="muted small">
                  {lichess.waitUntil
                    ? 'Lichess asked us to slow down for a minute; carrying on after that…'
                    : `Looking up the replies on Lichess: ${plural(lichess.stats.size, 'position')} so far…`}
                </div>
              ) : !shownResult ? (
                <div className="muted small">{from === 'lichess' && lichess.error ? 'Waiting for Lichess (see above).' : '…'}</div>
              ) : shownResult.lines.length ? (
                <>
                  <div className="small">
                    <b>{plural(shownResult.fresh, 'new move')}</b>: {plural(shownResult.mine, 'of yours', 'of yours')} and {plural(shownResult.fresh - shownResult.mine, 'reply', 'replies')}, in{' '}
                    {plural(shownResult.lines.length, 'line')}. Tap a line to see where it ends.
                  </div>
                  <ol className="fill-lines small">
                    {shownResult.lines.slice(0, SHOWN).map((l) => (
                      <li key={l.sans.join(' ')} className={peek?.join(' ') === l.sans.join(' ') ? 'peeked' : ''}>
                        <button className="linklike mono" onClick={() => setPeek(l.sans)}>
                          {line(l.sans)}
                        </button>
                        {l.games !== undefined && <span className="muted"> · {plural(l.games, `of ${name}’s games`, `of ${name}’s games`)}</span>}
                        {l.into && <span className="muted"> · into your “{l.into}” chapter</span>}
                      </li>
                    ))}
                  </ol>
                  {shownResult.lines.length > SHOWN && <div className="muted small">…and {shownResult.lines.length - SHOWN} more.</div>}
                </>
              ) : (
                <div className="muted small">
                  {theirHere < minMoves && turnOfKey(startKey) === color
                    ? `${name} has been here ${plural(theirHere, 'time')}: fewer than ${minMoves}.`
                    : shownResult.gaps.length
                      ? 'Nothing to add: they haven’t answered these replies often enough.'
                      : `Nothing new: the chapter has these lines already, or no reply ${from === 'lichess' ? 'is that common' : 'was played that often'}.`}
                </div>
              )}
              {shownResult && shownResult.gaps.length > 0 && (
                <details className="fill-gaps">
                  <summary className="small">
                    Left for you: {plural(shownResult.gaps.length, 'reply', 'replies')} {name} hasn’t answered at least {minMoves} times
                  </summary>
                  <ol className="fill-lines small">
                    {shownResult.gaps.slice(0, SHOWN).map((g) => (
                      <li key={g.sans.join(' ')} className={peek?.join(' ') === g.sans.join(' ') ? 'peeked' : ''}>
                        <button className="linklike mono" onClick={() => setPeek(g.sans)}>
                          {line(g.sans)}
                        </button>
                        <span className="muted">
                          {' '}
                          · {g.share !== undefined ? `1 in ${Math.round(1 / g.share).toLocaleString()} games from here` : `played ${plural(g.games, 'time')}`} · {name}{' '}
                          {g.theirs ? `was there ${plural(g.theirs, 'time')}` : 'never was'} ·{' '}
                        </span>
                        <button className="linklike" onClick={() => fill.go([...prefix.map((m) => m.san), ...g.sans])} title="Close this and go there in the chapter, to answer it yourself">
                          go there
                        </button>
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            </section>

            {done && (
              <section className="fill-box fill-done">
                <div className="fill-box-head">
                  <span className="fill-step">✓</span> Added {plural(done.added, 'move')}
                </div>
                <div className="small">
                  {done.mineAdded
                    ? `${plural(done.mineAdded, 'of them is yours', 'of them are yours')} to learn. Learn them now, or later from this position with Train from here.`
                    : 'Nothing of yours to learn: your moves were in the chapter already.'}
                </div>
              </section>
            )}
          </>
        )}

        <div className="row fill-foot">
          {done?.mineAdded ? (
            <button className="primary" onClick={() => fill.learn(startKey)}>
              Learn them now
            </button>
          ) : (
            <button className="primary" disabled={busy || !result?.fresh} onClick={add}>
              {lookingUp ? 'Looking up…' : result?.fresh ? `Add ${plural(result.fresh, 'move')}` : 'Add'}
            </button>
          )}
          <button className="ghost" onClick={onClose}>
            {done ? 'Close' : 'Cancel'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * The Lichess explorer's numbers (at your rating) for the positions the fill asks about, looked up as it
 * asks for them: answers are cached, and services/explorer spaces the requests out.
 */
function useLichessStats(active: boolean, pKey: string) {
  const [state, setState] = useState<{ key: string; stats: ReadonlyMap<string, PositionStats> }>({ key: pKey, stats: NO_STATS });
  const [error, setError] = useState<Error>();
  const [waitUntil, setWaitUntil] = useState<number>();
  const requested = useRef(new Set<string>());
  const arrived = useRef(new Map<string, PositionStats>());
  const timer = useRef<number | undefined>(undefined);
  const ctrl = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    const c = new AbortController();
    ctrl.current = c;
    const off = onExplorerStatus((st) => setWaitUntil(st.waitingUntil));
    const asked = requested.current;
    return () => {
      c.abort();
      off();
      asked.clear();
    };
  }, []);
  const stats = state.key === pKey ? state.stats : NO_STATS;
  const request = (keys: readonly string[]) => {
    const signal = ctrl.current?.signal;
    if (!active || !signal || signal.aborted || error) return;
    const params = JSON.parse(pKey) as ExplorerParams;
    for (const k of new Set(keys)) {
      const id = `${pKey}|${k}`;
      if (requested.current.has(id)) continue;
      requested.current.add(id);
      fetchExplorer(params, k, signal).then(
        (d) => {
          arrived.current.set(k, d);
          // Answers from the cache come all at once: take them in together.
          timer.current ??= window.setTimeout(() => {
            timer.current = undefined;
            const got = arrived.current;
            arrived.current = new Map();
            setState((st) => ({ key: pKey, stats: new Map([...(st.key === pKey ? st.stats : []), ...got]) }));
          }, 50);
        },
        (e: Error) => {
          requested.current.delete(id);
          if (e.name !== 'AbortError') setError(e);
        },
      );
    }
  };
  return { stats, error, waitUntil, request, retry: () => setError(undefined) };
}

function Bars({ values, value, onChange, label }: { values: number[]; value: number; onChange: (n: number) => void; label: string }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {values.map((b) => (
        <button key={b} className={`small ${b === value ? 'active' : ''}`} onClick={() => onChange(b)}>
          {b}
        </button>
      ))}
    </div>
  );
}
