import { useEffect, useMemo, useState, type PointerEvent, type ReactNode } from 'react';
import type { Position } from 'chessops/chess';
import { useTagIndex } from '../db/videoTags';
import { useNicknames } from '../db/nicknames';
import { href } from '../router';
import { boardInView } from '../lib/boardPeek';
import { keyFromFen, moveNumberPrefix, playSan, posFromFen, startPos, START_KEY } from '../lib/chess';
import type { OpeningIndex } from '../lib/openingNames';
import { indexDocs, SPEEDRUN_INDEX_PAGE, type IndexGame } from '../lib/speedrunIndex';
import { STRUCTURES, structureOf } from '../lib/structures';
import { endgameKindName, isEndgameKind } from '../lib/endgameKind';
import { countAt, kindAt, movesNext, videosAt, videosLike, type ListedVideo, type Pack } from '../lib/videoList';
import { buildBook, matchVideos, prepareVideos, watchUrl, type OpeningBook, type VideoDoc, type VideoIndex } from '../lib/videoMatch';
import { TAG_LEAD } from '../lib/videoTags';
import { formatTimestamp } from '../lib/videoText';
import { speedrunIndexGames } from '../services/speedrunIndex';
import { thumbNow, thumbOf, updateVideoList, useVideoList } from '../services/videoList';
import { useOpeningIndex } from './ChapterTree';
import { SpeedrunGames } from './SpeedrunGames';
import { useBoardPeek } from './useBoardPeek';
import './PositionVideos.css';

export interface PositionVideosProps {
  /** The position on the board: its key (the FEN's first four fields) or its FEN. */
  fenKey: string;
  /** The line's moves from the start, up to the board's position. */
  sans: readonly string[];
  /** The pawn structure's name; read from the position when left out. */
  structureLabel?: string;
  /** How many videos a section shows before "Show more". */
  limit?: number;
  /** Go to a position of the line (how many of `sans` are played). Left out where the page's board isn't this line's. */
  onStep?: (ply: number) => void;
}

/** Moves offered to choose the videos by (the rest are one game each, or nearly). */
const NEXT_MOVES = 6;
const videosText = (n: number) => `${n.toLocaleString()} video${n === 1 ? '' : 's'}`;
const NONE: readonly Pack[] = [];

// ───────────────────────── videos by their titles ─────────────────────────

const books = new WeakMap<OpeningIndex, OpeningBook>();
/** How telling each opening name is, from the whole book of names (worked out once). */
function bookOf(index: OpeningIndex): OpeningBook {
  let b = books.get(index);
  if (!b) books.set(index, (b = buildBook(new Set(index.values()))));
  return b;
}

/** Every name along the line, shallow to deep: the book's (Lichess's) and your own. */
function namesAlong(keys: readonly string[], index: OpeningIndex | undefined, nicknames?: ReadonlyMap<string, string>): string[] {
  return [...new Set(keys.flatMap((k) => [index?.get(k), nicknames?.get(k)]).filter((n): n is string => !!n))];
}

/** The line's position keys, from the start (as far as its moves are legal). */
function keysAlong(sans: readonly string[]): string[] {
  let pos = startPos();
  const keys = [START_KEY];
  for (const san of sans) {
    const next = playSan(pos, san);
    if (!next) break;
    pos = next.pos;
    keys.push(next.key);
  }
  return keys;
}

const titles = new WeakMap<readonly Pack[], VideoIndex>();
/** The list's titles, ready to match (once per list). */
function titlesOf(packs: readonly Pack[]): VideoIndex {
  let t = titles.get(packs);
  if (!t) {
    const docs = packs.flatMap((p) => p.videos).map((v): VideoDoc => ({ id: v.id, channelTitle: v.channel, title: v.title, durationSec: v.seconds, chapters: [] }));
    titles.set(packs, (t = prepareVideos(docs)));
  }
  return t;
}

/** The fan-made table of the openings in Danya's speedruns, once it's read (kept on the device a week). */
function useSpeedruns(): { index: VideoIndex; games: IndexGame[] } | undefined {
  const [out, setOut] = useState<{ index: VideoIndex; games: IndexGame[] }>();
  useEffect(() => {
    let off = false;
    void speedrunIndexGames()
      .then((games) => !off && setOut({ index: prepareVideos(indexDocs(games)), games }))
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, []);
  return out;
}

// ───────────────────────── a video ─────────────────────────

function Thumb({ id }: { id: string }) {
  const [got, setGot] = useState<{ id: string; url: string | null }>();
  const url = got?.id === id ? got.url : thumbNow(id);
  useEffect(() => {
    if (thumbNow(id) !== undefined) return;
    let off = false;
    void thumbOf(id).then((u) => !off && setGot({ id, url: u }), () => undefined);
    return () => {
      off = true;
    };
  }, [id]);
  return url ? <img className="pv-thumb" src={url} alt="" /> : <span className="pv-thumb" />;
}

/** A video in a list; the whole row opens it on YouTube, at its second. */
interface Row {
  id: string;
  key: string;
  title: string;
  /** The second to open it at. */
  at?: number;
  lines: ReactNode[];
}

function VideoRows({ rows, listed, limit }: { rows: readonly Row[]; listed: ReadonlyMap<string, ListedVideo>; limit: number }) {
  const [all, setAll] = useState(false);
  // (Pictures come with the list: without one in this section there's no empty column for them.)
  const pictures = rows.some((r) => listed.has(r.id));
  const shown = all || rows.length <= limit + 1 ? rows : rows.slice(0, limit);
  return (
    <>
      <ul className="pv-list">
        {shown.map((r) => (
          <li key={r.key}>
            <a className={`pv-row ${pictures ? '' : 'pv-plain'}`} href={watchUrl(r.id, r.at)} target="_blank" rel="noreferrer" title={r.at ? `Opens YouTube at ${formatTimestamp(r.at)}` : 'Opens YouTube'}>
              {pictures && <Thumb id={r.id} />}
              <span className="pv-body">
                <span className="pv-title">{r.title}</span>
                {r.lines.map((l, i) => l && <span key={i} className="pv-meta">{l}</span>)}
              </span>
            </a>
          </li>
        ))}
      </ul>
      {shown.length < rows.length && (
        <button className="small ghost pv-more" onClick={() => setAll(true)}>
          Show {rows.length - shown.length} more
        </button>
      )}
    </>
  );
}

// ───────────────────────── the pane ─────────────────────────

/**
 * The videos about the position on the board: first those on your list that show exactly this position, each at its
 * second, with how long it stays and the move played next (the moves are chips: point to see one on the board, press to
 * keep its videos), and the ones you tagged here yourself; then those whose titles name the opening. Rows open YouTube.
 */
export function PositionVideos({ fenKey, sans: sansIn, structureLabel, limit = 12, onStep }: PositionVideosProps) {
  const list = useVideoList();
  const packs = list.packs ?? NONE;
  useEffect(() => void updateVideoList(), []);

  const key = fenKey.split(' ').length > 4 ? keyFromFen(fenKey) : fenKey;
  // By its contents: a new array with the same moves doesn't work everything out again.
  const sansKey = sansIn.join(' ');
  const sans = useMemo(() => (sansKey ? sansKey.split(' ') : []), [sansKey]);
  const keys = useMemo(() => keysAlong(sans), [sans]);
  const onLine = keys.length === sans.length + 1 && keys[sans.length] === key;

  // The videos that show it: your list's, and the ones you tagged here (unless the list has them here anyway).
  const hits = useMemo(() => videosAt(packs, key), [packs, key]);
  const listed = useMemo(() => new Map(packs.flatMap((p) => p.videos).map((v) => [v.id, v])), [packs]);
  const tags = useTagIndex()?.get(key);
  const tagged = useMemo(() => (tags ?? []).filter((t) => !hits.some((h) => h.video.id === t.videoId)), [tags, hits]);
  const here = hits.length + tagged.length;
  const next = useMemo(() => movesNext(hits), [hits]);
  const num = onLine ? moveNumberPrefix(sans.length, true) : '';

  const [picked, setPicked] = useState<{ key: string; san: string }>();
  const pick = picked?.key === key ? picked.san : undefined;
  const rows: Row[] = [
    ...hits
      .filter((h) => !pick || h.next === pick)
      .map((h) => ({
        id: h.video.id,
        key: h.video.id,
        title: h.video.title,
        at: Math.max(0, h.first - TAG_LEAD),
        lines: [
          <>
            <b className="pv-at">{formatTimestamp(h.first)}</b> · {formatTimestamp(h.stay)} here
            {h.next && <>, then <b>{num}{num && ' '}{h.next}</b></>}
          </>,
          h.video.channel,
        ],
      })),
    ...(pick ? [] : tagged).map((t) => ({
      id: t.videoId,
      key: `tag:${t.videoId}`,
      title: listed.get(t.videoId)?.title ?? 'A video you tagged',
      at: Math.max(0, t.sec - TAG_LEAD),
      lines: [
        <>
          <b className="pv-at">{formatTimestamp(t.sec)}</b> · you tagged this position
        </>,
        listed.get(t.videoId)?.channel,
      ],
    })),
  ];

  // The videos with the same pawns, or the same kind of endgame, that don't show this very position.
  const kind = useMemo(() => kindAt(key, sans.length), [key, sans.length]);
  const alike = useMemo(() => (kind ? videosLike(packs, kind).filter((h) => !hits.some((x) => x.video.id === h.video.id)) : []), [packs, kind, hits]);

  // A move's chip under the mouse: the position after it on the board.
  const [peek, setPeek] = useState<{ key: string; board: Element; pos: Position; uci: string }>();
  useBoardPeek(useMemo(() => (peek?.key === key ? { board: peek.board, pos: peek.pos, lastMove: peek.uci, onClose: () => setPeek(undefined) } : undefined), [peek, key]));
  const show = (e: PointerEvent, san: string) => {
    if (!onStep || e.pointerType !== 'mouse') return;
    const board = boardInView();
    const pos = posFromFen(key);
    const r = board && pos && playSan(pos, san);
    if (r) setPeek({ key, board, pos: r.pos, uci: r.uci });
  };

  // Nothing here: the last position before this one that a video shows.
  const earlier = useMemo(() => {
    if (here || !onStep) return undefined;
    for (let ply = keys.length - 2; ply > 0; ply--) {
      const n = countAt(packs, keys[ply]);
      if (n) return { ply, n };
    }
    return undefined;
  }, [here, onStep, keys, packs]);

  // Videos by name.
  const openings = useOpeningIndex();
  const nicknames = useNicknames();
  const names = useMemo(() => namesAlong(keys, openings, nicknames), [keys, openings, nicknames]);
  const structure = useMemo(() => {
    if (structureLabel !== undefined) return structureLabel;
    const pos = posFromFen(key);
    const st = pos && structureOf(pos);
    return st ? STRUCTURES[st.id].name : undefined;
  }, [structureLabel, key]);
  const speedruns = useSpeedruns();
  const named = useMemo(() => {
    if (!openings || !(names.length || sans.length)) return { titled: [], runs: [] };
    const ctx = { openingNames: names, sans, structureLabel: structure };
    const had = new Set([...hits, ...alike].map((h) => h.video.id));
    const runs = speedruns && names.length ? matchVideos(speedruns.index, ctx, bookOf(openings), { limit: 6 }).filter((h) => !had.has(h.video.id)) : [];
    for (const h of runs) had.add(h.video.id);
    // (Read past the limit: the ones that show the position itself are above already.)
    const titled = packs.length ? matchVideos(titlesOf(packs), ctx, bookOf(openings), { limit: 40 + had.size }).filter((h) => !had.has(h.video.id)) : [];
    return { titled: titled.slice(0, 40), runs };
  }, [openings, names, sans, structure, speedruns, packs, hits, alike]);
  const runGame = (id: string, start?: number) => speedruns?.games.find((g) => g.videoId === id && g.start === start);

  if (!list.packs) return <div className="pv" aria-busy="true" />;
  const total = listed.size;
  return (
    <div className="pv">
      <section>
        <h3>This position{here ? ` · ${videosText(here)}` : ''}</h3>
        {next.length > 1 && (
          <div className="ex-g-filter pv-next">
            <span className="muted small">Played next:</span>
            {next.slice(0, NEXT_MOVES).map(([san, n]) => (
              <button
                key={san}
                className={`chip ${pick === san ? 'active' : ''}`}
                aria-pressed={pick === san}
                onClick={() => setPicked(pick === san ? undefined : { key, san })}
                onPointerEnter={(e) => show(e, san)}
                onPointerLeave={() => setPeek(undefined)}
              >
                {num}{num && ' '}{san} <span className="muted">{n}</span>
              </button>
            ))}
          </div>
        )}
        {rows.length ? (
          <VideoRows key={`${key}|${pick ?? ''}`} rows={rows} listed={listed} limit={limit} />
        ) : total ? (
          <div className="pv-none">
            <span>No video on your list shows this position.</span>
            {earlier && (
              <button className="small" onClick={() => onStep?.(earlier.ply)}>
                {`Go back to ${moveNumberPrefix(earlier.ply - 1, true)} ${sans[earlier.ply - 1]}: ${videosText(earlier.n)}`}
              </button>
            )}
          </div>
        ) : (
          <div className="pv-none">
            <span>{list.busy ? `${list.busy}…` : 'You have no video list on this device yet. With one, the videos that show this position are here, each at its moment.'}</span>
            {!list.busy && (
              <a className="btn small" href={href('settings', { go: 'set-videos' })}>
                Set it up in Settings
              </a>
            )}
          </div>
        )}
      </section>
      {kind && alike.length > 0 && (
        <section>
          <h3>{isEndgameKind(kind) ? endgameKindName(kind) : 'The same pawns'} · {videosText(alike.length)}</h3>
          <VideoRows
            key={kind}
            rows={alike.map((h) => ({
              id: h.video.id,
              key: h.video.id,
              title: h.video.title,
              at: Math.max(0, h.first - TAG_LEAD),
              lines: [
                <>
                  <b className="pv-at">{formatTimestamp(h.first)}</b> · {formatTimestamp(h.stay)} with {isEndgameKind(kind) ? 'it' : h.distance ? 'nearly these pawns' : 'these pawns'}
                </>,
                h.video.channel,
              ],
            }))}
            listed={listed}
            limit={Math.min(limit, 5)}
          />
        </section>
      )}
      <SpeedrunGames positionKey={key} num={num} limit={Math.min(limit, 5)} />
      {named.titled.length > 0 && (
        <section>
          <h3>About this opening</h3>
          <VideoRows key={key} rows={named.titled.map((h) => ({ id: h.video.id, key: h.video.id, title: h.video.title, lines: [h.video.channelTitle] }))} listed={listed} limit={Math.min(limit, 6)} />
        </section>
      )}
      {named.runs.length > 0 && (
        <section>
          <h3>In Danya’s speedruns</h3>
          <VideoRows
            key={key}
            rows={named.runs.map((h) => {
              const g = runGame(h.video.id, h.start);
              return {
                id: h.video.id,
                key: `${h.video.id}|${h.start ?? 0}`,
                title: listed.get(h.video.id)?.title ?? h.video.title,
                at: h.start,
                lines: [
                  <>
                    <b className="pv-at">{formatTimestamp(h.start ?? 0)}</b>
                    {g && ` · game ${g.game}${g.color ? `, Danya as ${g.color === 'white' ? 'White' : 'Black'}` : ''}`}
                  </>,
                  g?.opening,
                ],
              };
            })}
            listed={listed}
            limit={6}
          />
          <div className="pv-foot">
            From the{' '}
            <a href={SPEEDRUN_INDEX_PAGE} target="_blank" rel="noreferrer">
              Naroditsky Speedrun Opening Index
            </a>
            , a fan’s table written down by hand (it may have a few errors).
          </div>
        </section>
      )}
      {total > 0 && <div className="pv-foot">{list.busy ? `${list.busy}…` : `Searched ${videosText(total)}${newToday(listed.values())}.`}</div>}
      {list.problem && <div className="note bad">{list.problem}</div>}
    </div>
  );
}

/** ", 6 of them new today" (nothing when none is). */
function newToday(videos: Iterable<ListedVideo>): string {
  const day = new Date().setHours(0, 0, 0, 0) / 1000;
  let n = 0;
  for (const v of videos) if (v.read >= day) n++;
  return n ? `, ${n} of them new today` : '';
}
