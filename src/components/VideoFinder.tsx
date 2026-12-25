import { useEffect, useMemo, useRef, useState, type MouseEvent, type Ref } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useSettings } from '../db/settings';
import { useNicknames } from '../db/nicknames';
import { keyFromFen, playSan, posFromFen, startPos, START_KEY } from '../lib/chess';
import { STRUCTURES, structureOf } from '../lib/structures';
import type { OpeningIndex } from '../lib/openingNames';
import { buildBook, matchVideos, prepareVideos, splitName, watchUrl, type OpeningBook, type VideoDoc, type VideoHit, type VideoIndex } from '../lib/videoMatch';
import { isTagged, TAG_LEAD, withTags } from '../lib/videoTags';
import { useTagIndex } from '../db/videoTags';
import { YouTubeLogo, YouTubePlayer, type PlayerHandle } from './VideoPlayer';
import { VideoTagger } from './VideoTagger';
import { formatTimestamp } from '../lib/videoText';
import { indexVersion, maybeUpdateIndex, searchYouTube, SHARED_USER_DAILY, videoDb, youtubeAccess, YouTubeError, type VideoRow } from '../services/youtube';
import { speedrunHits, type SpeedrunHit } from '../services/speedruns';
import { speedrunIndexGames } from '../services/speedrunIndex';
import { indexDocs, SPEEDRUN_INDEX_PAGE, type IndexGame } from '../lib/speedrunIndex';
import { useOpeningIndex } from './ChapterTree';
import { fmtDate } from './ui';
import { href } from '../router';
import './VideoFinder.css';
import { friendlyError } from '../lib/friendlyError';

export interface VideoFinderProps {
  /** The position on the board: its key (the FEN's first four fields) or its FEN. */
  fenKey: string;
  /** The line's moves from the start, up to the board's position. */
  sans: readonly string[];
  /** Opening names along the line, shallow to deep; worked out from the moves when left out. */
  openingNames?: readonly string[];
  /** The pawn structure's name; read from the position when left out. */
  structureLabel?: string;
  /** How many videos to list (20 by default). */
  limit?: number;
}

// ───────────────────────── what's matched against ─────────────────────────

let prepared: { version: number; index: Promise<VideoIndex> } | undefined;

/** The index's videos made ready to match, read again whenever they change. */
function useVideoIndex(): VideoIndex | undefined {
  const version = useLiveQuery(() => indexVersion(), []);
  const [index, setIndex] = useState<{ version: number; index: VideoIndex }>();
  useEffect(() => {
    if (version === undefined) return;
    if (!prepared || prepared.version !== version) prepared = { version, index: videoDb.videos.toArray().then((rows) => prepareVideos(rows)) };
    let off = false;
    const mine = prepared;
    void mine.index.then((i) => !off && setIndex({ version: mine.version, index: i }));
    return () => {
      off = true;
    };
  }, [version]);
  return index?.index;
}

/** The speedrun opening index as video documents (videos in the index keep their titles and thumbnails). */
function useSpeedrunIndex(version: number | undefined): { index: VideoIndex; games: IndexGame[] } | undefined {
  const [out, setOut] = useState<{ index: VideoIndex; games: IndexGame[] }>();
  useEffect(() => {
    let off = false;
    void speedrunIndexGames()
      .then(async (games) => {
        const ids = [...new Set(games.map((g) => g.videoId))];
        const rows = (await videoDb.videos.bulkGet(ids)).filter((r): r is VideoRow => !!r);
        const docs = indexDocs(games, new Map(rows.map((r) => [r.id, r])));
        if (!off) setOut({ index: prepareVideos(docs), games });
      })
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, [version]);
  return out;
}

function IndexItem({ hit, game, onPlay }: { hit: VideoHit; game?: IndexGame; onPlay: Play }) {
  const v = hit.video;
  const start = hit.start ?? 0;
  return (
    <li className={`vf-item vf-run ${v.thumb ? '' : 'no-thumb'}`}>
      {/* (A video not in your index yet has no picture: no empty box for it.) */}
      {v.thumb && <Thumb video={v} start={start} onPlay={onPlay} />}
      <div className="vf-body">
        <a className="vf-title" href={watchUrl(v.id, start)} target="_blank" rel="noreferrer" onClick={(e) => playHere(e, () => onPlay(v, start))}>
          {v.title}
        </a>
        <div className="vf-meta">
          {game ? `${game.series} #${game.episode} · game ${game.game}${game.color ? ` · Danya as ${game.color === 'white' ? 'White' : 'Black'}` : ''}` : ''}
          {game?.rating ? ` · rated ${game.rating}` : ''} · from {formatTimestamp(start)}
        </div>
        <div className="vf-why">{game ? `${game.opening}, ` : ''}from the speedrun opening index.</div>
      </div>
    </li>
  );
}

const books = new WeakMap<OpeningIndex, OpeningBook>();
/** How telling each opening name is, from the whole book of names (worked out once). */
function bookOf(index: OpeningIndex): OpeningBook {
  let b = books.get(index);
  if (!b) {
    b = buildBook(new Set(index.values()));
    books.set(index, b);
  }
  return b;
}

/** Every name along the line, shallow to deep: the book's (Lichess's) and your own. */
export function namesAlong(sans: readonly string[], index: OpeningIndex | undefined, nicknames?: ReadonlyMap<string, string>): string[] {
  const out: string[] = [];
  const add = (n: string | undefined) => n && !out.includes(n) && out.push(n);
  let pos = startPos();
  const keys = [START_KEY];
  for (const san of sans) {
    const next = playSan(pos, san);
    if (!next) break;
    pos = next.pos;
    keys.push(next.key);
  }
  for (const k of keys) {
    add(index?.get(k));
    add(nicknames?.get(k));
  }
  return out;
}

function useSpeedrunHits(fenKey: string): SpeedrunHit[] | undefined {
  const { youtubeSeries, loaded } = useSettings();
  const version = useLiveQuery(() => indexVersion(), []);
  const [hits, setHits] = useState<{ key: string; hits: SpeedrunHit[] }>();
  const key = `${fenKey}|${version}|${JSON.stringify(youtubeSeries)}`;
  useEffect(() => {
    if (!loaded || version === undefined) return;
    if (!youtubeSeries.length) {
      setHits({ key, hits: [] });
      return;
    }
    let off = false;
    speedrunHits(fenKey, youtubeSeries, 40)
      .then((h) => !off && setHits({ key, hits: h }))
      .catch(() => !off && setHits({ key, hits: [] }));
    return () => {
      off = true;
    };
  }, [key, loaded, version, fenKey, youtubeSeries]);
  return hits?.key === key ? hits.hits : undefined;
}

// ───────────────────────── the list ─────────────────────────

const LEVEL_WORDS = { high: 'Very likely', medium: 'Likely', low: 'Maybe' } as const;
/** Start a little before the estimated time, so you land before the game begins. */
const LEAD = 15;

/** Play a video in the finder's embedded player, from a second. */
type Play = (video: Pick<VideoDoc, 'id' | 'title'>, start?: number) => void;

/** A plain click plays the video here; with a modifier key (or the middle button) the link opens YouTube as usual. */
function playHere(e: MouseEvent, play: () => void) {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  play();
}

function Thumb({ video, start, onPlay }: { video: VideoRow | VideoHit['video']; start?: number; onPlay: Play }) {
  return (
    <a className="vf-thumb-link" href={watchUrl(video.id, start)} target="_blank" rel="noreferrer" tabIndex={-1} aria-hidden="true" onClick={(e) => playHere(e, () => onPlay(video, start))}>
      {video.thumb ? <img className="vf-thumb" src={video.thumb} alt="" loading="lazy" /> : <div className="vf-thumb vf-thumb-none">▶</div>}
      {video.durationSec > 0 && <span className="vf-length">{formatTimestamp(video.durationSec)}</span>}
    </a>
  );
}

function RunItem({ hit, more = [], onPlay }: { hit: SpeedrunHit; more?: SpeedrunHit[]; onPlay: Play }) {
  const { video, link, game, ply } = hit;
  const at = Math.max(0, link.offset - LEAD);
  const opponent = game.userColor === 'white' ? game.black : game.white;
  const oppElo = game.userColor === 'white' ? game.blackElo : game.whiteElo;
  const move = `${Math.floor((ply - 1) / 2) + 1}${ply % 2 ? '.' : '...'}`;
  const how =
    link.method === 'link'
      ? 'the description links this game'
      : link.method === 'chapter'
        ? 'a chapter of the video marks this game'
        : link.method === 'live'
          ? 'the game was played while the stream was live'
          : `lined up from the games’ times and the videos’ lengths; ${link.spread <= 60 ? 'the time is close' : `the time may be off by ${Math.max(1, Math.round(link.spread / 60))} min`}`;
  return (
    <li className="vf-item vf-run">
      <Thumb video={video} start={at} onPlay={onPlay} />
      <div className="vf-body">
        <a className="vf-title" href={watchUrl(video.id, at)} target="_blank" rel="noreferrer" onClick={(e) => playHere(e, () => onPlay(video, at))}>
          {video.title}
        </a>
        <div className="vf-meta">
          {video.channelTitle ? `${video.channelTitle} · ` : ''}
          {fmtDate(video.publishedAt)} · game {link.index + 1} of the video, from {link.method === 'alignment' ? 'about ' : ''}
          {formatTimestamp(link.offset)}
        </div>
        <div className="vf-why">
          {hit.series.name}: vs {opponent}
          {oppElo ? ` (${oppElo})` : ''}, {game.result}, reaches this position at move {move} ·{' '}
          <span className={`vf-level vf-${link.level}`}>{LEVEL_WORDS[link.level]}</span> ({Math.round(link.confidence * 100)}%): {how}.{' '}
          <a href={game.url} target="_blank" rel="noreferrer">
            The game
          </a>
        </div>
        {more.length > 0 && (
          <div className="vf-why">
            Also in this video:{' '}
            {more.map((h, k) => {
              const o = h.game.userColor === 'white' ? h.game.black : h.game.white;
              return (
                <span key={h.game.id}>
                  {k ? ', ' : ''}
                  <a href={watchUrl(video.id, Math.max(0, h.link.offset - LEAD))} target="_blank" rel="noreferrer" onClick={(e) => playHere(e, () => onPlay(video, Math.max(0, h.link.offset - LEAD)))}>
                    game {h.link.index + 1} vs {o} ({h.link.method === 'alignment' ? 'about ' : ''}
                    {formatTimestamp(h.link.offset)})
                  </a>
                </span>
              );
            })}
          </div>
        )}
      </div>
    </li>
  );
}

/** One entry per video: its surest game, and the others of the video that reach the position. */
function byVideo(hits: readonly SpeedrunHit[]): { hit: SpeedrunHit; more: SpeedrunHit[] }[] {
  const out = new Map<string, { hit: SpeedrunHit; more: SpeedrunHit[] }>();
  for (const h of hits) {
    const g = out.get(h.video.id);
    if (g) g.more.push(h);
    else out.set(h.video.id, { hit: h, more: [] });
  }
  for (const g of out.values()) g.more.sort((a, b) => a.link.index - b.link.index);
  return [...out.values()];
}

function VideoItem({ hit, onPlay }: { hit: VideoHit; onPlay: Play }) {
  const v = hit.video;
  const tag = isTagged(hit) ? hit.tagged : undefined;
  return (
    <li className={`vf-item ${tag ? 'vf-tagged' : ''}`}>
      <Thumb video={v} start={hit.start} onPlay={onPlay} />
      <div className="vf-body">
        <a className="vf-title" href={watchUrl(v.id, hit.start)} target="_blank" rel="noreferrer" onClick={(e) => playHere(e, () => onPlay(v, hit.start))}>
          {v.title || 'A video you tagged (its details aren’t in the index now)'}
        </a>
        <div className="vf-meta">
          {tag && <b className="vf-at">at {formatTimestamp(tag.sec)}</b>}
          {tag && (v.channelTitle || v.publishedAt) ? ' · ' : ''}
          {v.channelTitle ? `${v.channelTitle} · ` : ''}
          {v.publishedAt ? fmtDate(v.publishedAt) : ''}
          {!tag && hit.chapter ? ` · from ${formatTimestamp(hit.chapter.start)}` : ''}
        </div>
        <div className="vf-why">{hit.why}</div>
      </div>
    </li>
  );
}

/**
 * The video playing in the finder (YouTube's embedded player, above the lists): it keeps playing while
 * you step through the line on the board, and jumps to the position you're at when you tagged it there.
 */
function NowPlaying({
  video,
  tagHere,
  onTag,
  onClose,
  boxRef,
}: {
  video: { id: string; start: number; title?: string; n: number };
  tagHere?: number;
  onTag: (at: number) => void;
  onClose: () => void;
  boxRef: Ref<HTMLElement>;
}) {
  const [player, setPlayer] = useState<PlayerHandle>();
  return (
    <section className="vf-now" ref={boxRef}>
      <YouTubePlayer key={`${video.id}|${video.n}`} videoId={video.id} start={video.start} onHandle={setPlayer} title={video.title} />
      <div className="vf-now-bar">
        <button className="small primary" onClick={() => onTag(player?.time() ?? video.start)} title="Play the video’s moves on a board: each position gets the video’s time">
          Tag positions
        </button>
        {tagHere !== undefined && (
          <button className="small" disabled={!player} onClick={() => player?.seek(Math.max(0, tagHere - TAG_LEAD))} title="You tagged the position on the board in this video">
            This position: at {formatTimestamp(tagHere)}
          </button>
        )}
        <span className="spacer" />
        <button className="small ghost" onClick={onClose} aria-label="Close the video">
          Close
        </button>
      </div>
    </section>
  );
}

/**
 * YouTube videos about the position on the board, from the channels in Settings: first the videos you
 * tagged at this position (at your time), then the speedrun games that reach it (at the time in their
 * video), then videos whose chapters, titles or descriptions name its opening (the more specific, the
 * higher), each with why it matched. A video plays here, in YouTube's embedded player, where you can tag
 * the positions it reaches (VideoTagger).
 */
export function VideoFinder({ fenKey, sans: sansIn, openingNames: namesIn, structureLabel, limit = 20 }: VideoFinderProps) {
  const s = useSettings();
  const openings = useOpeningIndex();
  const nicknames = useNicknames();
  const videos = useVideoIndex();
  const key = fenKey.split(' ').length > 4 ? keyFromFen(fenKey) : fenKey;
  // By their contents: a new array with the same moves doesn't match everything again.
  const sansKey = sansIn.join(' ');
  const namesKey = namesIn?.join('\n');
  const sans = useMemo(() => (sansKey ? sansKey.split(' ') : []), [sansKey]);
  const openingNames = useMemo(() => namesKey?.split('\n').filter(Boolean), [namesKey]);
  const names = useMemo(() => openingNames ?? namesAlong(sans, openings, nicknames), [openingNames, sans, openings, nicknames]);
  const structure = useMemo(() => {
    if (structureLabel !== undefined) return structureLabel;
    const pos = posFromFen(key);
    const st = pos && structureOf(pos);
    return st ? STRUCTURES[st.id].name : undefined;
  }, [structureLabel, key]);
  const book = useMemo(() => (openings ? bookOf(openings) : undefined), [openings]);
  const hits = useMemo(
    () => (videos && (names.length || sans.length) ? matchVideos(videos, { openingNames: names, sans, structureLabel: structure }, book, { limit }) : []),
    [videos, names, sans, structure, book, limit],
  );
  const runs = useSpeedrunHits(key);
  const version = useLiveQuery(() => indexVersion(), []);
  const speedIndex = useSpeedrunIndex(version);
  const indexHits = useMemo(
    () => (speedIndex && names.length ? matchVideos(speedIndex.index, { openingNames: names, sans, structureLabel: structure }, book, { limit: 6 }) : []),
    [speedIndex, names, sans, structure, book],
  );
  const indexGameOf = (h: VideoHit) => speedIndex?.games.find((g) => g.videoId === h.video.id && g.start === h.start);

  // Your follow-along tags: a video you tagged at this position comes first, starting there.
  const tags = useTagIndex();
  const tagsHere = tags?.get(key);
  const docs = useMemo(() => new Map((videos?.videos ?? []).map((p) => [p.doc.id, p.doc])), [videos]);
  const listed = useMemo(() => withTags(hits, tagsHere, (id) => docs.get(id)), [hits, tagsHere, docs]);
  const tagged = listed.filter(isTagged);
  const matched = listed.filter((h) => !isTagged(h));

  // The video playing here (YouTube's embedded player), and tagging positions in it.
  const [playing, setPlaying] = useState<{ id: string; start: number; title?: string; n: number }>();
  const [tagging, setTagging] = useState<{ id: string; start: number; title?: string }>();
  const nowRef = useRef<HTMLElement>(null);
  const play: Play = (v, start) => setPlaying((p) => ({ id: v.id, start: Math.max(0, start ?? 0), title: v.title || docs.get(v.id)?.title || undefined, n: (p?.n ?? 0) + 1 }));
  useEffect(() => {
    if (playing) nowRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    // (Only when a video is opened, not as the position changes.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing?.n]);
  const player = (
    <>
      {playing && !tagging && (
        <NowPlaying
          video={playing}
          tagHere={tagsHere?.find((t) => t.videoId === playing.id)?.sec}
          onTag={(at) => setTagging({ id: playing.id, start: at, title: playing.title })}
          onClose={() => setPlaying(undefined)}
          boxRef={nowRef}
        />
      )}
      {tagging && (
        <VideoTagger
          videoId={tagging.id}
          title={tagging.title}
          start={tagging.start}
          from={{ key, sans }}
          onClose={(at) => {
            setTagging(undefined);
            // The finder's player carries on where the video got to.
            setPlaying((p) => p && { ...p, start: at, n: p.n + 1 });
          }}
        />
      )}
    </>
  );
  const taggedSection = tagged.length > 0 && (
    <section>
      <h3>You tagged this position</h3>
      <ul className="vf-list">
        {tagged.map((h) => (
          <VideoItem key={h.video.id} hit={h} onPlay={play} />
        ))}
      </ul>
    </section>
  );
  const indexSection = indexHits.length > 0 && (
    <section>
      <h3>In Danya’s speedruns</h3>
      <ul className="vf-list">
        {indexHits.map((h) => (
          <IndexItem key={`${h.video.id}|${h.start ?? 0}`} hit={h} game={indexGameOf(h)} onPlay={play} />
        ))}
      </ul>
      <div className="muted small">
        From the{' '}
        <a href={SPEEDRUN_INDEX_PAGE} target="_blank" rel="noreferrer">
          Naroditsky Speedrun Opening Index
        </a>
        , a fan’s table of the openings in five of his series, written down by hand (it may have a few errors).
      </div>
    </section>
  );
  const [search, setSearch] = useState<{ q: string; hits?: VideoHit[]; error?: string; busy?: boolean }>();
  useEffect(() => {
    void maybeUpdateIndex();
  }, []);
  useEffect(() => setSearch(undefined), [key]);

  if (!s.loaded) return null;
  const access = youtubeAccess(s);
  if (!access || !s.youtubeAgreedAt || !s.youtubeChannels.length)
    return (
      <div className="vf">
        {(indexSection || taggedSection || playing) && <YouTubeSource />}
        {player}
        {taggedSection}
        {indexSection}
        <div className="muted small">
          To find more YouTube videos about this position,{' '}
          {!access ? 'sign in with Lichess, then choose a few channels' : !s.youtubeChannels.length ? 'choose a few channels' : 'agree to YouTube’s terms and update the index'} in{' '}
          <a href={href('settings', { go: 'set-videos' })}>Settings → YouTube videos</a>.
        </div>
      </div>
    );

  const deepest = names.length ? names[names.length - 1] : undefined;
  const runSearch = async () => {
    if (!deepest) return;
    const { family, vars } = splitName(deepest);
    const q = `${[family, ...vars].join(' ')} chess`;
    setSearch({ q, busy: true });
    try {
      const found = await searchYouTube(q, access);
      const matched = matchVideos(prepareVideos(found), { openingNames: names, sans, structureLabel: structure }, book, { limit: 15 });
      const seen = new Set(matched.map((h) => h.video.id));
      const rest = found.filter((v) => !seen.has(v.id)).map((v): VideoHit => ({ video: v, score: 0, why: `From YouTube’s search for “${q}”.` }));
      setSearch({ q, hits: [...matched, ...rest] });
    } catch (e) {
      setSearch({ q, error: e instanceof YouTubeError ? e.message : friendlyError(e, 'YouTube') });
    }
  };

  return (
    <div className="vf">
      <YouTubeSource />
      {player}
      {taggedSection}
      {indexSection}
      {!!runs?.length && (
        <section>
          <h3>In speedrun games</h3>
          <ul className="vf-list">
            {byVideo(runs).slice(0, 10).map(({ hit, more }) => (
              <RunItem key={`${hit.series.id}|${hit.video.id}`} hit={hit} more={more} onPlay={play} />
            ))}
          </ul>
        </section>
      )}
      <section>
        <h3>Videos about this opening</h3>
        {!videos ? (
          <div className="muted small">Reading the video index…</div>
        ) : !videos.videos.length ? (
          <div className="muted small">
            The video index is empty: <a href={href('settings')}>update it in Settings</a>.
          </div>
        ) : matched.length ? (
          <ul className="vf-list">
            {matched.map((h) => (
              <VideoItem key={h.video.id} hit={h} onPlay={play} />
            ))}
          </ul>
        ) : (
          <div className="muted small">
            {tagged.length && hits.length ? 'Only the videos you tagged here.' : `None of the ${videos.videos.length} videos in the index${deepest ? ` names ${deepest}` : ' matches this line'}.`}
          </div>
        )}
      </section>
      {deepest && (
        <section>
          {!search ? (
            <button
              className="small ghost"
              onClick={() => void runSearch()}
              title={`YouTube's search costs 100 units of ${'key' in access ? 'your key’s 10,000' : `your ${SHARED_USER_DAILY.toLocaleString()} on Tabiya’s shared key`} a day`}
            >
              Search all of YouTube for it (100 units)
            </button>
          ) : search.busy && !search.hits && !search.error ? (
            <div className="muted small">Searching YouTube for “{search.q}”…</div>
          ) : search.error ? (
            <div className="note bad">{search.error}</div>
          ) : (
            <>
              <h3>From YouTube’s search</h3>
              <ul className="vf-list">
                {(search.hits ?? []).map((h) => (
                  <VideoItem key={h.video.id} hit={h} onPlay={play} />
                ))}
              </ul>
            </>
          )}
        </section>
      )}
    </div>
  );
}

/**
 * Where the videos come from, with YouTube's logo (YouTube's developer policies, III.F.2, ask for its
 * branding wherever what its API gives is shown): at the top of the finder, next to what it shows.
 */
function YouTubeSource() {
  return (
    <div className="vf-source">
      <YouTubeLogo />
      <span className="muted small">
        Videos and their details from YouTube (YouTube API Services) ·{' '}
        <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">
          YouTube Terms of Service
        </a>{' '}
        · <a href={href('settings', { go: 'yt-privacy' })}>Privacy</a>
      </span>
    </div>
  );
}

/** The finder for a line of moves (worked out to its position), e.g. for a page that has only the moves. */
export function VideoFinderForLine({ sans, limit }: { sans: readonly string[]; limit?: number }) {
  const { key, played } = useMemo(() => {
    let pos = startPos();
    let k = START_KEY;
    const ok: string[] = [];
    for (const san of sans) {
      const next = playSan(pos, san);
      if (!next) break;
      pos = next.pos;
      k = next.key;
      ok.push(next.san);
    }
    return { key: k, played: ok };
  }, [sans]);
  return <VideoFinder fenKey={key} sans={played} limit={limit} />;
}

/** Type a line ("1.e4 c5 2.Nf3 d6 3.d4") and see what the finder gives for it: for trying it out. */
export function VideoFinderDemo() {
  const [text, setText] = useState('1.e4 c5 2.Nf3 Nc6 3.d4 cxd4 4.Nxd4 Nf6 5.Nc3 e6');
  const sans = useMemo(
    () =>
      text
        .replace(/\d+\s*\.(\.\.)?/g, ' ')
        .split(/\s+/)
        .filter(Boolean),
    [text],
  );
  return (
    <div className="col" style={{ gap: 8 }}>
      <label className="field">
        <span>A line to find videos for</span>
        <input value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      </label>
      <VideoFinderForLine sans={sans} limit={10} />
    </div>
  );
}
