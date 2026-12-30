import { useContext, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Position } from 'chessops/chess';
import { updateSettings, useSettings, type AppSettings } from '../db/settings';
import { ALSO_FROM_DEPTH, placeAlso } from '../lib/alsoLine';
import { moveNumberPrefix, playUci, posFromFen, turnOfKey, type Color } from '../lib/chess';
import { depthOf } from '../lib/keptLines';
import { boardInView, cameTo } from '../lib/boardPeek';
import { MiniBoard } from './MiniBoard';
import { useBoardPeek } from './useBoardPeek';
import { analysePosition, evalScore, formatEval, keptAnalysis, winChance, type AnalysisStatus, type EngineLine } from '../services/engine';
import { PHONE_QUERY, useMediaQuery } from '../hooks';
import { SideEvalBar } from './PhoneStudio';
import { PANE_ICONS } from './paneIcons';
import { useAlsoLine } from './useAlsoLine';
import { useHumanMoves } from './useHumanMoves';
import { MAIA_RATINGS, shareText, yourMaiaRating } from '../lib/maia';
import { MAIA_BYTES } from '../services/maia';

/** A move people play that Stockfish doesn't list gets a line from this share on. */
const ALSO_FROM = 0.05;

const MAIA_MB = `${(MAIA_BYTES / 1e6).toFixed(1)} MB`;
const MAIA_ABOUT = `How many of 100 players of a rating play each move here, by Maia, a neural network that learned from Lichess games: what people play, not what's best. ${MAIA_MB}, downloaded once.`;

const PLIES_SHOWN = 10;
/** The small board over a move in a line, where the page's own can't show it. */
const PREVIEW = 220;
/** Another position this soon after the last one: you're stepping through a line (the search waits a moment). */
const STEPPING_MS = 250;
/** Stepping, lines kept from before show once you've paused this long: drawing them at every step would slow the board. */
const KEPT_PAUSE_MS = 80;
/** 0 = unlimited (keeps searching until you move on). */
const DEPTHS = [12, 15, 18, 21, 24, 0];

/** Phones keep their own Stockfish settings: a couple of lines fit above a phone's board, not five. */
const KEYS = {
  computer: { enabled: 'engineEnabled', depth: 'engineDepth', lines: 'engineLines', maia: 'engineMaia' },
  phone: { enabled: 'phoneEngineEnabled', depth: 'phoneEngineDepth', lines: 'phoneEngineLines', maia: 'phoneEngineMaia' },
} as const satisfies Record<string, { enabled: keyof AppSettings; depth: keyof AppSettings; lines: keyof AppSettings; maia: keyof AppSettings }>;

type Step = { san: string; uci: string; pos: Position };
const played = new Map<string, Step[]>();

/**
 * A line's moves from a position as SAN, with the position after each. Remembered for the last lines shown: the same
 * ones are drawn again at every update of the page, and when you step back to a position.
 */
function stepsOf(fenKey: string, moves: string[]): Step[] {
  const ucis = moves.slice(0, PLIES_SHOWN);
  const id = `${fenKey}|${ucis.join(' ')}`;
  const known = played.get(id);
  if (known) return known;
  let pos = posFromFen(fenKey);
  const out: Step[] = [];
  for (const u of ucis) {
    const r = pos && playUci(pos, u);
    if (!r) break;
    out.push({ san: r.san, uci: r.uci, pos: r.pos });
    pos = r.pos;
  }
  if (played.size >= 200) played.delete(played.keys().next().value!);
  played.set(id, out);
  return out;
}

/**
 * The Stockfish box, like Lichess's or Chess.com's: the evaluation of the board's position and the
 * engine's best lines (click a line to play its first move, or a move in it to play the line up to
 * there). ⚙ sets depth, number of lines and on/off —
 * kept apart on phones and computers. `top`: the phone's strip above the board, like Chess.com's —
 * a switch, a bar with the evaluation, and the lines under it; while the board has the bar beside it,
 * just the lines, with the switch and ⚙ at the end of the first. Generic — the builder and game
 * review both use it.
 *
 * With `path` it can show what people play too (Maia, on its button or in ⚙): beside each line the share of players of
 * a rating who play its first move, and one more line for the move they play most that Stockfish doesn't list. Every
 * line and evaluation is Stockfish's.
 */
export function EnginePanel({
  fenKey,
  ply,
  onPlay,
  onJump,
  top: atTop = false,
  orientation = 'white',
  hidden,
  onHidden,
  asleep = false,
  path,
}: {
  fenKey: string;
  /** The positions on the way here, the nearest last (Maia guesses better with them); without it there's no Maia here. */
  path?: readonly string[];
  /** Plies played so far (for move numbers). */
  ply: number;
  onPlay?: (san: string) => void;
  /** A move further along a line was clicked: play the line's moves up to and including it. */
  onJump?: (sans: string[]) => void;
  top?: boolean;
  /** How the board is turned (the preview of a move in a line is turned the same way). */
  orientation?: Color;
  /**
   * The lines are kept out of sight, saying why (while you look for a move yourself). At the top of a phone the box
   * closes to that one line, and the board and all under it move up; elsewhere it keeps its size.
   */
  hidden?: string;
  /** That line pressed, at the top of a phone: where the move is asked for. */
  onHidden?: () => void;
  /** With `hidden`: nothing is searched meanwhile either (a puzzle, whose own checks need Stockfish). */
  asleep?: boolean;
}) {
  const settings = useSettings();
  const k = KEYS[useMediaQuery(PHONE_QUERY) ? 'phone' : 'computer'];
  const enabled = settings[k.enabled];
  const depth = settings[k.depth];
  const on = settings.loaded && enabled;
  const searching = on && !asleep;
  const lineCount = Math.min(5, Math.max(1, settings[k.lines]));
  // What Stockfish found, and in which position: after a move the box has the new position's lines, kept from before,
  // or is empty until they come — never, for a frame, the last position's lines against the new board.
  const [found, setFound] = useState<{ key: string; lines: EngineLine[]; status: AnalysisStatus }>();
  // When the position last changed: stepping quickly through a line waits a moment before each search.
  const changedAt = useRef(-Infinity);
  const before = useMemo(
    () => (searching && performance.now() - changedAt.current >= STEPPING_MS ? keptAnalysis(fenKey, depth, lineCount) : undefined),
    [fenKey, searching, depth, lineCount],
  );
  const shown = found?.key === fenKey ? found : before;
  const lines = shown?.lines ?? [];
  const maiaHere = path !== undefined;
  const maiaOn = on && maiaHere && settings[k.maia];
  const human = useHumanMoves(fenKey, path, maiaOn && !hidden);
  const status = shown?.status;
  const [showOptions, setShowOptions] = useState(false);
  // The bar is beside the board: no head row of our own.
  const slim = useContext(SideEvalBar) && atTop && on;
  // The move in a line under the mouse: a small board shows the position after it.
  const [preview, setPreview] = useState<{ key: string; pos: Position; uci: string; board?: Element; x: number; y: number }>();
  const seen = preview?.key === fenKey ? preview : undefined;
  useBoardPeek(useMemo(() => seen?.board && { board: seen.board, pos: seen.pos, lastMove: seen.uci, onClose: () => setPreview(undefined) }, [seen]));
  useEffect(() => setPreview(undefined), [fenKey]);

  useEffect(() => {
    const showKept = () => {
      const kept = keptAnalysis(fenKey, depth, lineCount);
      setFound(kept && { key: fenKey, ...kept });
    };
    if (!searching) {
      setFound(undefined);
      return;
    }
    const pos = posFromFen(fenKey);
    if (!pos || pos.isEnd()) return;
    let stop: (() => void) | undefined;
    // A small delay while you step quickly through a line, so it doesn't start (and abort) a search per move; a move
    // on its own (or the first of a run) starts it at once.
    const now = performance.now();
    const stepping = now - changedAt.current < STEPPING_MS;
    changedAt.current = now;
    // (Not only for a new position: with the settings changed, what was just found here is kept by now.)
    if (stepping) setFound(undefined);
    else showKept();
    const tKept = stepping ? setTimeout(showKept, KEPT_PAUSE_MS) : undefined;
    const t = setTimeout(() => {
      stop = analysePosition(fenKey, depth, lineCount, (l, s) => setFound({ key: fenKey, lines: l, status: s }));
    }, stepping ? 200 : 0);
    return () => {
      clearTimeout(tKept);
      clearTimeout(t);
      stop?.();
    };
  }, [fenKey, searching, depth, lineCount]);

  /** Mouse over a move: its position on the page's board, or a small one under it (above it, near the bottom of the window). */
  const hover = (e: ReactPointerEvent<HTMLElement>, step: { uci: string; pos: Position }) => {
    // (A move that came under a mouse at rest shows once the mouse moves on it.)
    if (e.pointerType !== 'mouse' || e.buttons || (e.type === 'pointerenter' ? !cameTo(e) : !(e.movementX || e.movementY))) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.min(Math.max(4, r.left + r.width / 2 - PREVIEW / 2), window.innerWidth - PREVIEW - 4);
    const y = r.bottom + 6 + PREVIEW > window.innerHeight ? r.top - PREVIEW - 6 : r.bottom + 6;
    setPreview({ key: fenKey, pos: step.pos, uci: step.uci, board: boardInView(), x, y });
  };
  const best = lines[0]?.eval;
  const over = posFromFen(fenKey)?.isEnd();
  // (Lines kept from before say so while Stockfish searches again: the depth is theirs, not how far it is now.)
  const catchingUp = status?.source === 'local' ? status.kept : undefined;
  const depthText =
    status &&
    `${status.source === 'cloud' ? (atTop ? 'cloud · ' : 'Lichess cloud · ') : catchingUp ? 'kept · ' : ''}depth ${status.depth}${
      !status.done && status.source === 'local' && !catchingUp ? (depth > 0 ? ` / ${depth}…` : ' / ∞') : ''
    }`;
  const depthTitle = catchingUp
    ? `Kept from when you were here before. Stockfish is searching again${catchingUp.now ? ` (depth ${catchingUp.now} so far)` : ''}, and its lines take over once they go deeper.`
    : undefined;

  // Under the switch and ⚙ in the slim strip, where there's room for only a few characters ("…" while
  // Stockfish is still going; the depth it's going to is in ⚙).
  const shortDepth = status && `depth ${status.depth}${!status.done && status.source === 'local' ? '…' : ''}`;

  const optionsRow = showOptions && (
    <div className="engine-options row" data-passing="">
      <label className="check small">
        <input type="checkbox" checked={enabled} onChange={(e) => updateSettings({ [k.enabled]: e.target.checked })} />
        On
      </label>
      <label className="small inline-field">
        Depth
        <select value={depth} onChange={(e) => updateSettings({ [k.depth]: Number(e.target.value) })}>
          {DEPTHS.map((d) => (
            <option key={d} value={d}>
              {d === 0 ? '∞ unlimited' : d}
              {d === 12 ? ' (fast)' : d === 18 ? ' (default)' : d === 24 ? ' (slow)' : ''}
            </option>
          ))}
        </select>
      </label>
      <label className="small inline-field">
        Lines
        <select value={lineCount} onChange={(e) => updateSettings({ [k.lines]: Number(e.target.value) })}>
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      {maiaHere && (
        <label className="check small" title={MAIA_ABOUT}>
          <input type="checkbox" checked={!!settings[k.maia]} onChange={(e) => updateSettings({ [k.maia]: e.target.checked })} />
          Maia: what people play
        </label>
      )}
      {maiaHere && settings[k.maia] && (
        <label className="small inline-field">
          Players rated
          <select value={settings.maiaRating} onChange={(e) => updateSettings({ maiaRating: Number(e.target.value) })} aria-label="Players rated (a Lichess rating)">
            {/* (Your own rating stays out of sight while ratings are hidden.) */}
            <option value={0}>{settings.hideRatings ? 'Like you' : `Like you (${yourMaiaRating(settings)})`}</option>
            {MAIA_RATINGS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
      )}
      <span
        className="muted small"
        title={`Settings for ${k === KEYS.phone ? 'phones' : 'computers'} (each keeps its own). Common positions come from Lichess's cloud analysis first; Stockfish 19 runs in your browser (offline too). Unlimited keeps searching until you move on — it uses more battery.`}
      >
        {k === KEYS.phone ? 'phone' : ''} ⓘ
      </span>
      {slim && lineCount === 1 && depthText && <span className="muted small">{depthText}</span>}
    </div>
  );
  // Always as many rows as lines were asked for — empty ones while Stockfish thinks, or when it finds
  // fewer (few legal moves, a short cloud answer) — so the box keeps its height as you step through
  // moves and nothing sized around it (on a phone, the board) jumps. (But for a phone's while they're hidden: `closed`.)
  // (At the top the head row already says so.)
  const note = hidden ?? (atTop && !slim ? '' : over ? 'Game over in this position.' : !lines.length ? 'Thinking…' : '');
  const shareOf = (san?: string) => {
    const m = human.moves?.find((h) => h.san === san);
    return m ? shareText(m.share) : '';
  };
  // The move people play most that Stockfish doesn't list, as one more line, searched on its own once Stockfish's are
  // in, as deep as they are. Its row is there whenever Maia's on, so the box keeps its height.
  const settled = !over && !hidden && !!lines.length && !!status && (status.done || status.depth >= ALSO_FROM_DEPTH);
  const top = lines.slice(0, lineCount);
  const listed = new Set(settled ? top.map((l) => stepsOf(fenKey, l.moves)[0]?.san) : []);
  const also = settled ? human.moves?.find((m) => m.share >= ALSO_FROM && !listed.has(m.san)) : undefined;
  const { line: alsoLine, over: alsoOver } = useAlsoLine(fenKey, also?.uci, depthOf(top));
  // Under the lines, or among them where its evaluation puts it (once it's been searched as deep as they have).
  const place = alsoLine && placeAlso(top.map((l) => ({ score: evalScore(l.eval), depth: l.eval.depth })), { score: evalScore(alsoLine.eval), depth: alsoLine.eval.depth }, turnOfKey(fenKey));
  const alsoRow = place && place.at < top.length ? place.at : lineCount;
  const alsoTitle = `The move people play most that Stockfish doesn't list (Maia, players rated ${human.rating}). ${
    !alsoLine || place?.sure
      ? `The line and its evaluation are Stockfish's${alsoLine ? `, at depth ${alsoLine.eval.depth}` : ''}.`
      : alsoOver
        ? `Stockfish's deeper lines put it below the ones listed; on its own it was only searched to depth ${alsoLine.eval.depth}.`
        : 'Its evaluation shows once Stockfish has searched it as deep as the lines.'
  }`;
  // Without one: getting Maia, or why there isn't one.
  const { state } = human;
  const maiaNote =
    over || hidden || !maiaOn ? null : human.moves ? (
      settled && !also ? 'The moves people play are above.' : null
    ) : state.status === 'failed' ? (
      state.why === 'browser' ? (
        'This browser is too old for Maia.'
      ) : (
        <>
          {state.why === 'network' ? "Maia couldn't be downloaded." : "Maia didn't start."}{' '}
          <button className="linklike" onClick={human.retry}>
            Try again
          </button>
        </>
      )
    ) : state.status === 'loading' && state.loaded > 0 ? (
      <span role="status">
        Getting Maia ({MAIA_MB}, once): {Math.min(100, Math.round((state.loaded / MAIA_BYTES) * 100))}%
      </span>
    ) : null;
  const rows = lineCount + (maiaOn ? 1 : 0);
  // (`data-closed`: how many lines it opens to, for the board's size: PhoneStudio's `closedBy`.)
  const closed = atTop && !!hidden;
  const linesList = on && (
    <div className="engine-lines" data-closed={closed ? rows : undefined}>
      {Array.from({ length: closed ? 1 : rows }, (_, i) => {
        const people = maiaOn && i === alsoRow;
        const l = over || hidden ? undefined : people ? alsoLine : lines[i > alsoRow ? i - 1 : i];
        if (people && !l)
          return also ? (
            <button key="people" className="engine-line people" title={alsoTitle} onClick={() => onPlay?.(also.san)} aria-label={onPlay ? `Play ${also.san}` : undefined}>
              <span className="engine-line-eval">…</span>
              <span className="engine-line-share">{shareText(also.share)}</span>
              <span className="engine-line-who">{PANE_ICONS.maia}</span>
              <span className="engine-line-moves">
                {moveNumberPrefix(ply, true)} {also.san}
              </span>
            </button>
          ) : (
            <div key="people" className="engine-line empty" aria-hidden={maiaNote ? undefined : true}>
              <span className="engine-line-eval engine-line-who">{maiaNote && PANE_ICONS.maia}</span>
              <span className="engine-line-moves">{maiaNote ?? '\u00a0'}</span>
            </div>
          );
        if (closed)
          return onHidden ? (
            <button key="hidden" className="engine-line empty engine-hidden" onClick={onHidden}>
              <span className="engine-line-moves">{hidden} ›</span>
            </button>
          ) : (
            <div key="hidden" className="engine-line empty">
              <span className="engine-line-moves">{hidden}</span>
            </div>
          );
        if (!l)
          return (
            <div key={i} className="engine-line empty" aria-hidden={i === 0 && note ? undefined : true}>
              <span className="engine-line-eval">{' '}</span>
              <span className="engine-line-moves">{(i === 0 && note) || '\u00a0'}</span>
            </div>
          );
        const line = stepsOf(fenKey, l.moves);
        const sans = line.map((s) => s.san);
        return (
          <button key={people ? 'people' : i > alsoRow ? i - 1 : i} className={`engine-line ${people ? 'people' : ''}`} title={people ? alsoTitle : undefined} onClick={() => sans[0] && onPlay?.(sans[0])} aria-label={onPlay && sans[0] ? `Play ${sans[0]}` : undefined}>
            {people && !place?.sure ? (
              <span className="engine-line-eval">{alsoOver ? '–' : '…'}</span>
            ) : (
              <span className={`engine-line-eval ${(l.eval.mate ?? l.eval.cp ?? 0) < 0 ? 'black' : 'white'}`}>{formatEval(l.eval)}</span>
            )}
            {maiaOn && (
              <span className="engine-line-share" title={people ? undefined : `How many of 100 players rated ${human.rating} play ${sans[0]} here (Maia)`}>
                {shareOf(sans[0])}
              </span>
            )}
            {people && <span className="engine-line-who">{PANE_ICONS.maia}</span>}
            <span className="engine-line-moves">
              {sans.length
                ? sans.map((san, j) => {
                    const prefix = moveNumberPrefix(ply + j, j === 0);
                    const go = j === 0 ? onPlay && (() => onPlay(san)) : onJump && (() => onJump(sans.slice(0, j + 1)));
                    return (
                      <span key={j}>
                        {j > 0 && ' '}
                        {prefix && `${prefix} `}
                        <span
                          className={go ? 'engine-move' : undefined}
                          onPointerEnter={(e) => hover(e, line[j])}
                          onPointerMove={(e) => !seen && hover(e, line[j])}
                          onPointerLeave={() => setPreview(undefined)}
                          onClick={
                            go &&
                            ((e) => {
                              e.stopPropagation();
                              go();
                            })
                          }
                        >
                          {san}
                        </span>
                      </span>
                    );
                  })
                : '\u00a0'}
            </span>
          </button>
        );
      })}
      {seen &&
        !seen.board &&
        createPortal(
          <div className="engine-preview" style={{ left: seen.x, top: seen.y }}>
            <MiniBoard pos={seen.pos} orientation={orientation} lastMove={seen.uci} size={PREVIEW} />
          </div>,
          document.body,
        )}
    </div>
  );

  const settingsBtn = (
    <button className={`small ghost ${showOptions ? 'blue' : ''}`} onClick={() => setShowOptions((v) => !v)} title="Engine settings (phone)" aria-expanded={showOptions}>
      ⚙
    </button>
  );
  const onOff = (
    <button
      role="switch"
      aria-checked={!!on}
      className={`engine-switch ${on ? 'on' : ''}`}
      onClick={() => updateSettings({ [k.enabled]: !enabled })}
      title={on ? 'Turn Stockfish off' : 'Turn Stockfish on'}
      aria-label="Stockfish"
    >
      <span />
    </button>
  );
  if (slim)
    return (
      <div className="engine engine-top slim">
        {linesList}
        <div className="engine-top-side">
          <div className="engine-top-buttons">
            {onOff}
            {settingsBtn}
          </div>
          {/* (With one line, or closed, there's no room under them: it's in ⚙.) */}
          {lineCount > 1 && !closed && shortDepth && (
            <span className="engine-top-depth muted" title={depthTitle ?? (depthText || undefined)}>
              {shortDepth}
            </span>
          )}
        </div>
        {optionsRow}
      </div>
    );
  if (atTop)
    return (
      <div className="engine engine-top">
        <div className="row engine-top-head">
          {onOff}
          {on ? (
            best ? (
              <div className="evalbar engine-top-bar" title={`White's winning chances: ${Math.round(winChance(best))}%`}>
                <div style={{ width: `${winChance(best)}%` }} />
                <b className={`engine-top-eval ${winChance(best) >= 50 ? 'on-white' : 'on-black'}`}>{formatEval(best)}</b>
              </div>
            ) : (
              <span className="muted small engine-top-note">{over ? 'Game over' : 'Stockfish is thinking…'}</span>
            )
          ) : (
            <span className="muted small engine-top-note">Stockfish off</span>
          )}
          {on && depthText && <span className="muted small nowrap" title={depthTitle}>{depthText}</span>}
          {settingsBtn}
        </div>
        {optionsRow}
        {linesList}
      </div>
    );

  return (
    <div className="panel engine" data-fit={on ? lineCount + (maiaOn ? 1 : 0) : 0}>
      <div className="row" style={{ alignItems: 'center' }}>
        <h3 style={{ margin: 0 }}>{maiaHere ? 'Engine' : 'Stockfish'}</h3>
        {on && best && (
          <b className={`engine-eval ${(best.mate ?? best.cp ?? 0) < 0 ? 'black' : 'white'}`} title="Evaluation from White's point of view">
            {formatEval(best)}
          </b>
        )}
        <span className="spacer" />
        {on && depthText && <span className="muted small" title={depthTitle}>{depthText}</span>}
        {!on && <span className="muted small">off</span>}
        {on && maiaHere && (
          <button className={`small ${maiaOn ? 'blue' : ''}`} aria-pressed={!!maiaOn} onClick={() => updateSettings({ [k.maia]: !maiaOn })} title={MAIA_ABOUT}>
            Maia
          </button>
        )}
        <button className={`small ${showOptions ? 'blue' : ''}`} onClick={() => setShowOptions((v) => !v)} title="Engine settings" aria-expanded={showOptions}>
          ⚙
        </button>
      </div>
      {optionsRow}
      {/* Kept (hidden) while Stockfish thinks, so the box doesn't change height. */}
      {on && (
        <div
          className="evalbar"
          style={best ? undefined : { visibility: 'hidden' }}
          title={best ? `White's winning chances: ${Math.round(winChance(best))}%` : undefined}
        >
          <div style={{ width: `${best ? winChance(best) : 50}%` }} />
        </div>
      )}
      {linesList}
    </div>
  );
}
