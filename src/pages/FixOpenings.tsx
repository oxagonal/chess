/**
 * Today's openings to fix (#/fix, from Today's Study row or Study's Openings card): the few positions your games reach
 * most that your openings have no answer for (services/fixToday picks them, once a day), one after another in the
 * builder, with the exercise's bar over it. Play your move there (or press + on it in the explorer) and go on; Skip
 * leaves one for another day. After the last, the end: what you added, how many more wait, and on with today.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { colorName } from '../db/scopes';
import { gapTarget } from '../db/repertoire';
import { FeedbackSheet, FrameBar, FrameMenu } from '../components/ExerciseFrame';
import { MiniBoard } from '../components/MiniBoard';
import { choosePhoneTab } from '../components/PhoneStudio';
import { TodayContinue } from '../components/TodayCard';
import { ProgressBar } from '../components/ui';
import { PHONE_QUERY, useActivityClock, useMediaQuery } from '../hooks';
import { compactLine, playSan, posFromFen } from '../lib/chess';
import { fixId, nextFix, type FixNow } from '../lib/fixToday';
import { href } from '../router';
import { isFixed, skipToday, useFixes } from '../services/fixToday';
import { Builder } from './Repertoire';

const TODAY = { href: href(''), label: 'Today', title: 'Back to Today' };

export function FixOpeningsPage() {
  // (Building your repertoire: the builder's own clock is off while it's opened from here.)
  useActivityClock({ third: 'study', topic: 'openings', what: 'builder' });
  const phone = useMediaQuery(PHONE_QUERY);
  const day = useFixes(true);
  const fixes = day?.items;
  // The one on the board: it stays there once it's answered, until you go on. 'end': gone through them.
  const [at, setAt] = useState<string>();
  const cur = fixes && at !== 'end' ? (fixes.find((f) => fixId(f) === at) ?? nextFix(fixes)) : undefined;
  const id = cur && fixId(cur);
  // Where it's answered: the chapter it belongs to, by that chapter's own moves.
  const [target, setTarget] = useState<{ id: string; repId: string; line: string }>();
  useEffect(() => {
    if (!cur || !id) return;
    setAt(id);
    choosePhoneTab('builder', 'explorer');
    let live = true;
    void gapTarget(cur.color, cur.path).then((t) => live && setTarget({ id, repId: t.id, line: t.line.join(' ') }));
    return () => {
      live = false;
    };
    // (Once per hole: its line doesn't move as you add to it.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  if (day === undefined) return null;
  if (day?.waiting)
    return (
      <div className={`col session-end ${phone ? 'frame-page' : ''}`} style={{ gap: 8 }}>
        <FrameBar part="study" back={TODAY} title="Openings to fix" />
        <FeedbackSheet className="se-sheet session-end-sheet">
          <p className="se-fact">Looking through your openings…</p>
          <p className="se-line muted">The first time on a device, finding the positions you have no answer for can take a while, and it needs the internet. They open here by themselves.</p>
        </FeedbackSheet>
      </div>
    );
  if (!fixes?.length || !cur) return <FixDone fixes={fixes ?? []} more={day?.more ?? 0} phone={phone} />;

  const n = fixes.indexOf(cur) + 1;
  const next = nextFix(fixes, id);
  const goOn = async () => {
    if (!(await isFixed(cur))) await skipToday(cur);
    setAt(next ? fixId(next) : 'end');
  };
  const bar = (own?: { menu: ReactNode; name: ReactNode; tools: ReactNode }) => (
    <FrameBar
      part="study"
      back={TODAY}
      title={`Openings to fix · ${n} of ${fixes.length}`}
      detail={own?.name}
      tools={phone ? undefined : own?.tools}
      settings={phone && own ? <FrameMenu>{own.menu}</FrameMenu> : undefined}
      track={<ProgressBar value={(n - (cur.done ? 0 : 1)) / fixes.length} />}
    />
  );
  // (The place is kept while the chapter is looked up.)
  if (!target || target.id !== id) return <div className="col">{bar()}</div>;
  return (
    <Builder
      key={target.id}
      repId={target.repId}
      initialLine={target.line}
      onDone={() => void goOn()}
      fix={{ bar, done: cur.done, next: next ? `Next: ${fixes.indexOf(next) + 1} of ${fixes.length}` : 'Done' }}
    />
  );
}

/** Your move in a position you've fixed (any chapter's). */
const yourMove = async (f: FixNow): Promise<string | undefined> => {
  const color = new Map((await db.repertoires.toArray()).map((r) => [r.id, r.color]));
  const m = (await db.moves.where('fromKey').equals(f.key).toArray()).find((x) => x.mine && color.get(x.repId) === f.color);
  return m?.san;
};

/** The end: the ones you fixed with your moves, the ones left for another day, and on with today's session. */
function FixDone({ fixes, more, phone }: { fixes: readonly FixNow[]; more: number; phone: boolean }) {
  const done = fixes.filter((f) => f.done);
  const moves = useLiveQuery(() => Promise.all(done.map(yourMove)), [done.map(fixId).join()]);
  const waiting = more + fixes.length - done.length;
  const often = (f: FixNow) => (f.prob >= 0.1 ? `${Math.round(100 * f.prob)}%` : `1 in ${Math.round(1 / f.prob).toLocaleString()}`);
  return (
    <div className={`col session-end ${phone ? 'frame-page' : ''}`} style={{ gap: 8 }}>
      <FrameBar part="study" back={TODAY} title="Openings to fix · done" track={<ProgressBar value={1} />} />
      <FeedbackSheet className="se-sheet session-end-sheet" bodyClass={moves ? '' : 'se-wait'} main={<TodayContinue after="study" />}>
        <p className="se-fact">{fixes.length ? `${done.length} of ${fixes.length} fixed` : 'No openings to fix today'}</p>
        {fixes.length > 0 && waiting > 0 && <p className="se-line muted">{waiting === 1 ? 'One more waits' : `${waiting} more wait`} for another day.</p>}
        {done.length > 0 && (
          <ul className="fix-list">
            {done.map((f, i) => {
              const last = f.path.length - 1;
              const san = moves?.[i];
              const pos = posFromFen(`${f.key} 0 1`);
              const played = pos && san ? playSan(pos, san) : undefined;
              return (
                <li key={fixId(f)}>
                  {pos && <MiniBoard pos={played?.pos ?? pos} orientation={f.color} lastMove={played?.uci} size={88} />}
                  <div>
                    <b>{san && (last >= 0 ? compactLine([f.path[last], san], last) : compactLine([san]))}</b>
                    <span className="muted small">
                      Comes up in {often(f)} of your games as {colorName(f.color)}
                    </span>
                  </div>
                  <a className="btn small" href={href(`repertoire/${f.color}`, { line: f.path.join(' ') })}>
                    Open
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </FeedbackSheet>
    </div>
  );
}
