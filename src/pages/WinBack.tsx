/**
 * Win back your points (#/winback, under Games): the points that slipped after the opening in your
 * games of the last six months, each a position to win back against Stockfish, level by level (at about
 * your opponent's strength, then on the clock you had, then against its best defense), and a tally of
 * points won back, not a rating. A game not reviewed yet is offered for review first: the review is
 * where you find out why it slipped. ?play=<id>&level=<n> plays one.
 */
import { useEffect, useMemo, useState } from 'react';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import type { PageProps } from '../App';
import { useHideRatings, useSettings } from '../db/settings';
import { useActivityClock } from '../hooks';
import { href, navigate, replaceHash } from '../router';
import { PracticalDrill } from '../components/PracticalDrill';
import { MiniBoard } from '../components/MiniBoard';
import { Empty, fmtDate } from '../components/ui';
import { moveText, playHref, useWinBack, type WinBackItem } from '../components/WinBack';
import { halvesText, levelText, pointsOf, slipText, winLevels } from '../lib/winback';
import { onScan, scanCutShort, scanGames, scanState } from '../services/endgames';

const posOf = (fen: string) => {
  const s = parseFen(fen);
  const p = s.isOk ? Chess.fromSetup(s.value) : undefined;
  return p?.isOk ? p.value : undefined;
};

export function WinBackPage({ route }: PageProps) {
  const wb = useWinBack();
  const settings = useSettings();
  const hideRatings = useHideRatings();
  const playId = route.query.get('play') ?? undefined;
  const levelN = Number(route.query.get('level') ?? '1');
  const playing = playId ? wb?.items.find((i) => i.row.id === playId) : undefined;
  useActivityClock(playing ? { third: 'games', what: 'review', refId: playing.row.game!.id } : { third: 'games', what: 'review' });
  // Your new games are looked through when you come here (each once), as on the Endgames page.
  const [scan, setScan] = useState(scanState());
  useEffect(() => onScan(setScan), []);
  useEffect(() => {
    if (scanCutShort()) return;
    const t = setTimeout(() => void scanGames(), 800);
    return () => clearTimeout(t);
  }, []);
  // A tablebase position (7 pieces or fewer) is an endgame drill: played there.
  useEffect(() => {
    if (playing && playing.levels === 1) replaceHash(playHref(playing));
  }, [playing]);

  if (!wb || !settings.loaded) return null;
  if (playId && playing && playing.levels > 1) return <Play key={`${playId}:${levelN}`} item={playing} n={levelN} items={wb.items} hideRatings={hideRatings} fallbackElo={settings.endgameElo} />;

  const { items, tally: t, toReview } = wb;
  const open = items.filter((i) => i.won === 0);
  const won = items.filter((i) => i.won > 0);
  return (
    <div className="col winback" style={{ gap: 14 }}>
      <div className="row">
        <a className="btn small ghost" href={href('games')}>
          ‹ Games
        </a>
      </div>
      <h1 style={{ margin: 0 }}>Win back your points</h1>
      <div className="panel col" style={{ gap: 8 }}>
        <div className="wb-tally">
          Won back <b>{pointsOf(t.won)}</b> of <b>{pointsOf(t.thrown)}</b> {t.thrown === 1 || t.thrown === 2 ? 'point' : 'points'}
        </div>
        <div className="wb-bar" aria-hidden>
          <span style={{ width: `${t.thrown ? (100 * t.won) / t.thrown : 0}%` }} />
        </div>
        <div className="muted small">
          The points that slipped after the opening in your games of the last six months: a winning position you didn’t win, a level one you lost, a draw agreed or a
          resignation in a position you could still play. Win each back from where it went, against Stockfish: first at about your opponent’s strength, then on the clock you
          had then, then against its best defense.
          {toReview ? ` ${toReview} of these games ${toReview === 1 ? 'isn’t' : 'aren’t'} reviewed yet: the review is where you find out why it slipped.` : ''}
        </div>
        {scan.running && <div className="muted small">Looking through your recent games…</div>}
      </div>
      {!items.length ? (
        <Empty>
          Nothing to win back yet. Positions come from your games’ computer reviews (they run in the background): once a game you didn’t win has one, any point that slipped
          after the opening shows up here.
        </Empty>
      ) : (
        <>
          {open.length > 0 && (
            <div className="col" style={{ gap: 8 }}>
              <h2 style={{ margin: 0 }}>To win back ({open.length})</h2>
              {open.map((i) => (
                <Row key={i.row.id} item={i} />
              ))}
            </div>
          )}
          {won.length > 0 && (
            <div className="col" style={{ gap: 8 }}>
              <h2 style={{ margin: 0 }}>Won back ({won.length})</h2>
              {won.map((i) => (
                <Row key={i.row.id} item={i} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** What you did there: your move, a resignation, a draw agreed. */
function whatText(i: WinBackItem): string {
  const g = i.row.game!;
  if (g.kind === 'resigned') return 'You resigned.';
  if (g.kind === 'agreed') return 'A draw was agreed.';
  return `You played ${moveText(g.ply)}${g.played}${g.best[0] ? `; Stockfish preferred ${g.best[0]}` : ''}.`;
}

function Levels({ won, of }: { won: number; of: number }) {
  return (
    <span className="wb-levels" title={`${won} of ${of} level${of === 1 ? '' : 's'} won back`}>
      {Array.from({ length: of }, (_, k) => (
        <span key={k} className={k < won ? 'on' : ''} />
      ))}
    </span>
  );
}

function Row({ item: i }: { item: WinBackItem }) {
  const g = i.row.game!;
  const pos = useMemo(() => posOf(i.row.fen!), [i.row.fen]);
  const review = href(`games/${encodeURIComponent(g.id)}`, { ply: String(g.ply) });
  const firstReview = !i.reviewed && i.won === 0;
  return (
    <div className="panel row wb-row">
      {pos && (
        <div className="wb-board">
          <MiniBoard pos={pos} orientation={g.you} size="fill" />
        </div>
      )}
      <div className="col" style={{ gap: 4, minWidth: 0, flex: 1 }}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'baseline' }}>
          <b className="keep-case">{g.opponent}</b>
          <span className="muted small">
            {fmtDate(g.playedAt)} · {slipText(i.row.goal!, i.score)} · {halvesText(i.worth)}
          </span>
        </div>
        <span className="small">{whatText(i)}</span>
        <div className="row" style={{ gap: 8, alignItems: 'center' }}>
          <Levels won={i.won} of={i.levels} />
          <span className="muted small">{i.levels === 1 ? 'Against the tablebase’s defense' : i.won >= i.levels ? 'Every level won back' : `Level ${i.won + 1} of ${i.levels} next`}</span>
        </div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {firstReview && (
            <a className="btn small primary" href={review}>
              Review the game first
            </a>
          )}
          <a className={`btn small ${!firstReview && i.won < i.levels ? 'primary' : ''}`} href={playHref(i)}>
            {i.won === 0 ? 'Win it back' : i.won < i.levels ? `Level ${i.won + 1}` : 'Play again'} ▸
          </a>
          {!firstReview && (
            <a className="btn small ghost" href={review}>
              The game
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

function Play({ item, n, items, hideRatings, fallbackElo }: { item: WinBackItem; n: number; items: WinBackItem[]; hideRatings: boolean; fallbackElo: number }) {
  const g = item.row.game!;
  const levels = useMemo(() => winLevels(item.oppElo, g.clock, fallbackElo), [item.oppElo, g.clock, fallbackElo]);
  const lv = levels[Math.max(1, Math.min(levels.length, n)) - 1];
  const level = useMemo(() => ({ n: lv.n, elo: lv.elo, movetime: lv.movetime, clock: lv.clock, name: lv.name, opponent: levelText(lv, hideRatings, !!item.oppElo) }), [lv, hideRatings, item.oppElo]);
  // Next: the next level once this one's won back, else the next position still to win back.
  const nextLevel = item.won >= lv.n && lv.n < item.levels ? lv.n + 1 : undefined;
  const nextItem = items.find((i) => i.row.id !== item.row.id && i.won === 0);
  const next = nextLevel ? playHref(item, nextLevel) : nextItem ? playHref(nextItem) : undefined;
  return (
    <PracticalDrill
      drill={{ id: item.row.id, title: `Level ${lv.n}: ${lv.name}`, fen: item.row.fen!, goal: item.row.goal!, game: g, progress: item.row }}
      level={level}
      backLabel="‹ Win back"
      nextLabel={nextLevel ? `Level ${nextLevel} ▸` : 'Next ▸'}
      onBack={() => navigate('winback')}
      onNext={() => next && (window.location.hash = next)}
      hasNext={!!next}
      onFinish={(v, clean) => {
        if (v.result === 'done' && clean)
          return `Level ${lv.n} won back${item.won === 0 ? `: ${halvesText(item.worth)} back` : ''}.${lv.n < item.levels ? ` Next, level ${lv.n + 1}: ${levels[lv.n].name.toLowerCase()}.` : ' Every level won back.'}`;
        if (v.result === 'done') return 'Converted, but with help or out of time, so the level doesn’t count yet. Start again to win it back clean.';
        return 'Not this time. Start again, or go over it first.';
      }}
    />
  );
}
