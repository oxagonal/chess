/**
 * A review's first step, where the game left your lines (they played something you had no answer to, or your line
 * ended), worked out right here: who has the better of five things, then your move (played on the board, or the
 * game's own), Stockfish's view of it, and it goes in your file with your read as its note. The same whatever the
 * position's rarity: Nate Solon's one-move rule, one move and on with the review. The builder is never opened for it;
 * where two chapters could take the move, the question is asked here.
 */
import { useEffect, useState, type ReactNode } from 'react';
import type { Chess } from 'chessops/chess';
import { liveChapters, liveCollections, liveCoverage } from '../db/live';
import { addMoveAt, type ChapterChoice } from '../db/repertoire';
import { scopeOf } from '../db/scopes';
import { useSettings } from '../db/settings';
import { keyOf, moveNumberPrefix, playUci, type Color } from '../lib/chess';
import { oneInNumber } from '../lib/coverage';
import { friendlyError } from '../lib/friendlyError';
import type { RepGraph } from '../lib/graph';
import { FACTORS, readText, type Read, type Verdict } from '../lib/outOfBook';
import { formatEvalShort, type Score } from '../lib/review';
import { coverageMatchesSettings, reachOf, statsProvider } from '../services/coverage';
import { judgeMove, type Judged } from '../services/outOfBook';
import { FactorRead } from './WorkItOut';

/** Your answer so far: the read, the move you'd play, and why. (Kept by the page, so it's still there after a look at another tab or move.) */
export interface PrepDraft {
  read: Read;
  move?: { san: string; uci: string };
  why: string;
}
export const NO_DRAFT: PrepDraft = { read: {}, why: '' };

/** How often the position after `sans` comes up (0–1), from your color's coverage run: null when that can't be told. */
function useHowOften(color: Color, positions: readonly Chess[], sans: readonly string[], graph: RepGraph | undefined): number | null | undefined {
  const settings = useSettings();
  const runs = liveCoverage.use();
  const chapters = liveChapters.use();
  const collections = liveCollections.use();
  const [prob, setProb] = useState<number | null>();
  const scope = settings.loaded && chapters && collections ? scopeOf(color, chapters, collections, settings) : undefined;
  const ready = settings.loaded && !!runs && !!chapters && !!collections;
  const run = scope && runs?.find((r) => r.repId === color && coverageMatchesSettings(r, scope, settings));
  const line = sans.join(' ');
  useEffect(() => {
    if (!ready) return;
    if (!run) return setProb(null);
    const ctrl = new AbortController();
    void (async () => {
      const path = sans.map((san, i) => ({ fromKey: keyOf(positions[i]), san, key: keyOf(positions[i + 1]) }));
      const { prob } = await reachOf(path, color, await statsProvider(settings, color, ctrl.signal), graph, run);
      if (!ctrl.signal.aborted) setProb(prob);
    })().catch(() => {
      // (Offline, or Lichess can't say: the step works all the same.)
      if (!ctrl.signal.aborted) setProb(null);
    });
    return () => ctrl.abort();
    // The run says what it was made with, and the line where: nothing else changes the answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, run?.computedAt, line, color]);
  return prob;
}

/** "1 of 4,746 of your games", after `before`; nothing while it isn't known. */
export function HowOften({ color, positions, sans, graph, before = '' }: { color: Color; positions: readonly Chess[]; sans: readonly string[]; graph: RepGraph | undefined; before?: string }) {
  const prob = useHowOften(color, positions, sans, graph);
  if (prob === undefined || prob === null) return null;
  // ("1 of 2.5" says less than a share does.)
  return (
    <>
      {before}
      {prob <= 0 ? 'hardly anyone plays it' : `${prob >= 0.1 ? `${Math.round(prob * 100)}%` : `1 of ${oneInNumber(prob)}`} of your games`}
    </>
  );
}

const VERDICT: Record<Verdict, { text: string; tone: string }> = {
  good: { text: 'Good.', tone: 'good-text' },
  playable: { text: 'Playable.', tone: 'warn-text' },
  mistake: { text: 'A mistake.', tone: 'bad-text' },
};

/** What Stockfish said about a move at a position, for this visit. */
const judgments = new Map<string, Promise<Judged | undefined>>();

function useJudged(key: string, uci: string | undefined, you: Color, review: Parameters<typeof judgeMove>[3]): Judged | 'none' | undefined {
  const at = uci && `${key}|${uci}`;
  const [said, setSaid] = useState<{ at: string; judged: Judged | 'none' }>();
  useEffect(() => {
    if (!at || !uci) return;
    let on = true;
    let asked = judgments.get(at);
    if (!asked) judgments.set(at, (asked = judgeMove(key, uci, you, review).catch(() => undefined)));
    void asked.then((j) => {
      // (Nothing could say: asked again next time.)
      if (!j) judgments.delete(at);
      if (on) setSaid({ at, judged: j ?? 'none' });
    });
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at]);
  return said && said.at === at ? said.judged : undefined;
}

export function PrepStep({
  color,
  positions,
  sans,
  tried,
  played,
  review,
  toFind,
  found,
  draft,
  onDraft,
  onHere,
  onAdded,
  engine,
}: {
  color: Color;
  /** The game's positions, and its moves up to yours. */
  positions: readonly Chess[];
  sans: readonly string[];
  /** The move on the board now, played from there: the one you mean. */
  tried?: { san: string; uci: string };
  /** The game's own move there (not when it was a mistake: that isn't one to prepare). */
  played?: { san: string; uci: string };
  /** What the game's review has at the position: Stockfish's best move, and the game's with what came of it. */
  review: { best?: { uci: string; score: Score }; played?: { uci: string; score: Score } };
  /** The game's move was a mistake whose better move you haven't looked for yet: that step comes first, and it's the move here. */
  toFind: boolean;
  /** The better move, once that's done: nothing more to work out, only to add. */
  found?: { san: string; uci: string };
  draft: PrepDraft;
  onDraft: (d: PrepDraft) => void;
  /** Put the board at the position. */
  onHere: () => void;
  onAdded: (a: { san: string; undo: () => Promise<void> }) => void;
  /** The way to Stockfish's lines before you've answered. */
  engine?: ReactNode;
}) {
  const pos = positions[sans.length];
  const key = keyOf(pos);
  const no = moveNumberPrefix(sans.length, true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [choose, setChoose] = useState<{ san: string; chapters: ChapterChoice[] }>();
  // All five read: they fold into a line, and your move is what's left (Change opens them again).
  const [changing, setChanging] = useState(false);
  const allRead = FACTORS.every((f) => draft.read[f]);
  // A move played on the board there is your move.
  const triedUci = tried?.uci;
  useEffect(() => {
    if (tried && draft.move?.uci !== tried.uci) onDraft({ ...draft, move: tried });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [triedUci]);
  const mine = found ?? draft.move;
  const judged = useJudged(key, toFind ? undefined : mine?.uci, color, review);
  const add = async (san: string, into?: string) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setBusy(true);
    setError(undefined);
    try {
      const r = await addMoveAt(color, sans, san, { note: readText(draft.read, draft.why) || undefined, into });
      if ('choose' in r) setChoose({ san, chapters: r.choose });
      else onAdded({ san, undo: r.undo });
    } catch (e) {
      setError(friendlyError(e, 'your openings'));
    } finally {
      setBusy(false);
    }
  };
  const addButton = (san: string, lead: boolean, label = `Add ${no}${san}`) => (
    // (The box keeps the cursor until it's pressed: a phone's keyboard closing would move the button away.)
    <button className={`small ${lead ? 'primary next-step' : ''}`} disabled={busy} title={`Put ${no}${san} in your prep, with the moves to it`} onMouseDown={(e) => e.preventDefault()} onClick={() => void add(san)}>
      {label}
    </button>
  );
  if (choose)
    return (
      <div className="prep-step col">
        <div className="small">
          Which chapter does{' '}
          <b>
            {no}
            {choose.san}
          </b>{' '}
          go in?
        </div>
        <div className="row prep-chapters">
          {choose.chapters.map((c) => (
            <button key={c.id} className="small" disabled={busy} onClick={() => void add(choose.san, c.id)}>
              {c.name}
            </button>
          ))}
        </div>
        {error && <div className="warn-text small">{error}</div>}
      </div>
    );
  const best = judged && judged !== 'none' ? judged.best : undefined;
  const bestSan = best && playUci(pos, best.uci)?.san;
  if (mine && !toFind) {
    const j = judged && judged !== 'none' ? judged : undefined;
    const read = readText(draft.read, '');
    // (A mistake isn't one to prepare: Stockfish's move is, or another of yours.)
    const lead = j?.verdict === 'mistake' && bestSan ? bestSan : mine.san;
    return (
      <div className="prep-step col" data-typing-with>
        {read && (
          <div className="small muted" data-typing-hide>
            {read}
          </div>
        )}
        <div className="small prep-verdict">
          <b>
            {no}
            {mine.san}
          </b>{' '}
          {j ? (
            <>
              {formatEvalShort(j.mine)} <b className={VERDICT[j.verdict].tone}>{VERDICT[j.verdict].text}</b>
              {bestSan && bestSan !== mine.san && (
                <span className="muted">
                  {' '}
                  Stockfish: <b>{bestSan}</b> {formatEvalShort(j.best.score)}
                </span>
              )}
            </>
          ) : (
            <span className="muted">{judged === 'none' ? 'No evaluation here right now.' : 'Stockfish is looking at it…'}</span>
          )}
        </div>
        {!found && (
          <textarea className="prep-why" rows={1} value={draft.why} onChange={(e) => onDraft({ ...draft, why: e.target.value })} placeholder="Why this move? (optional)" aria-label="Why this move?" />
        )}
        <div className="row prep-go">
          {!found && (
            <button
              className="small ghost"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onDraft({ ...draft, move: undefined });
                onHere();
              }}
            >
              Another move
            </button>
          )}
          <span className="spacer" />
          {j?.verdict === 'playable' && bestSan && bestSan !== mine.san && addButton(bestSan, false)}
          {addButton(lead, !found, `Add ${no}${lead} to your prep`)}
        </div>
        {error && <div className="warn-text small">{error}</div>}
      </div>
    );
  }
  return (
    <div className="prep-step col">
      {allRead && !changing ? (
        <div className="small muted">
          {readText(draft.read, '')}{' '}
          <button className="linklike" onClick={() => setChanging(true)}>
            Change
          </button>
        </div>
      ) : (
        <>
          <div className="small prep-ask">
            <b>Work it out.</b> <span className="muted">Who has the better of each?</span>
          </div>
          <FactorRead
            read={draft.read}
            onChange={(read) => {
              onHere();
              setChanging(false);
              onDraft({ ...draft, read });
            }}
          />
        </>
      )}
      <div className="row small prep-move">
        {toFind ? (
          <span>
            <b>{allRead && !changing ? 'Now your move:' : 'Then your move:'}</b> <span className="muted">the game's was a mistake. Find a better one below, then add it here.</span>
          </span>
        ) : (
          <>
            <span>
              <b>{allRead && !changing ? 'Now your move:' : 'Then your move:'}</b> <span className="muted">play it on the board{played ? ', or' : '.'}</span>
            </span>
            {played && (
              <button className="small" title="The move you played in the game" onClick={() => onDraft({ ...draft, move: played })}>
                {no}
                {played.san} <span className="muted">(played)</span>
              </button>
            )}
          </>
        )}
      </div>
      {engine}
    </div>
  );
}
