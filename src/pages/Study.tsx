/**
 * #/study, for when you land on the tab itself: Study's parts as cards (Openings, Positional, Endgames, Lessons), each with
 * what's due, one clear button for the next step and its other ways in, the rarer ones behind ⋯. The tab in the bar
 * stays a menu of the parts (components/StudyMenu).
 */
import type { ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useSettings } from '../db/settings';
import { COLORS, colorName, useChaptersAndSets } from '../db/scopes';
import { loadTrainCounts } from '../db/training';
import { useLearnedToday, useNow, useOpeningDose } from '../hooks';
import { REVIEW_CAP } from '../lib/dayParts';
import { endgameDue, nextEndgameHref } from '../services/exercises';
import { builderHref, href, scopeHref } from '../router';
import { MoreMenu, PageHeader } from '../components/ui';
import { PART_ICONS, STUDY_PARTS, type StudyPartId } from '../components/StudyMenu';
import { choosePhoneTab } from '../components/PhoneStudio';
import { useTodayLeft } from '../services/todayLeft';
import { useFixes } from '../services/fixToday';
import { fixItems } from '../lib/fixToday';
import { stillAsked, toTryAgain, watchedThrough } from '../lib/lessons';
import { formatTimestamp } from '../lib/videoText';
import { addedNow, moreNow, seriesNow } from '../services/lessons';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The lesson you're in the middle of, how many there are, and how many positions missed in them are back today. */
async function lessonsNow(now: number) {
  const [series, added, more, work, tries] = await Promise.all([seriesNow(), addedNow(), moreNow(), db.lessonWork.toArray(), db.endgameTries.where('drillId').startsWith('v:').toArray()]);
  const all = new Map([...more, ...added, ...series.flatMap((s) => s.videos)].map((v) => [v.id, { title: v.title, seconds: v.seconds }]));
  const last = work.filter((w) => w.watchedAt && all.has(w.id)).sort((a, b) => b.watchedAt! - a.watchedAt!)[0];
  const video = last && all.get(last.id);
  const by = new Map(work.map((w) => [w.id, w]));
  return {
    count: all.size,
    again: toTryAgain(tries, now, (id) => all.has(id.split(':')[1]) && stillAsked(id, by)).length,
    on: video && !watchedThrough(video.seconds, last) ? { id: last.id, title: video.title || 'Your video', at: last.at ?? 0, seconds: video.seconds } : undefined,
  };
}

export function StudyPage() {
  const now = useNow(60_000);
  const settings = useSettings();
  const train = useLiveQuery(() => loadTrainCounts(now), [now]);
  const learnedToday = useLearnedToday();
  const dose = useOpeningDose(now);
  const endgames = useLiveQuery(() => db.endgames.filter((p) => endgameDue(p, now)).count(), [now]);
  const notes = useLiveQuery(() => db.structureNotes.where('due').belowOrEqual(now).count(), [now]);
  const lessons = useLiveQuery(() => lessonsNow(now), [now]);
  const { chapters } = useChaptersAndSets();
  // The orange numbers: what's left of today. What's due in all is said in words.
  const left = useTodayLeft();
  // The day's openings to fix (first in Today with openings as the focus; from here whatever the focus is).
  const fixes = fixItems(useFixes(true)?.items);
  const toFix = settings.fixesPerDay ? fixes.total - fixes.done : 0;
  if (!train || !chapters || !settings.loaded || !dose) return null;
  const t = String(now);
  const due = train.all.due;
  // New moves within today's limit (as Today and the overview count them).
  const fresh = Math.min(train.all.fresh, Math.max(0, settings.newPerDay - (learnedToday ?? 0)));
  const colors = COLORS.filter((c) => chapters.some((ch) => ch.color === c));
  const first = colors[0] ?? 'white';
  return (
    <div className="col study-page" style={{ gap: 16 }}>
      <PageHeader title="Study" sub="A third of your training, one topic at a time (tactics and your games are the other two thirds). Openings at most a third of your study." />
      <div className="study-cards">
        <StudyCard
          id="openings"
          count={left?.openings ?? 0}
          status={!chapters.length ? 'No chapters yet' : [!due ? 'Nothing due' : dose.left === due ? `${due} due` : dose.left ? `${dose.left} for today, ${due} due in all` : `Today’s reviews are done, ${due} more due`, fresh ? `${fresh} new to learn` : ''].filter(Boolean).join(' · ')}
          go={
            due ? (
              <a className="btn" href={href('train', { rep: 'all', mode: 'review', t, max: String(dose.left || REVIEW_CAP) })}>
                Review {dose.left || `${Math.min(due, REVIEW_CAP)} more`}
              </a>
            ) : fresh ? (
              <a className="btn primary" href={href('train', { rep: 'all', mode: 'learn', t })}>
                Learn {fresh}
              </a>
            ) : (
              <a className={`btn ${chapters.length ? '' : 'primary'}`} href={href('repertoire')}>
                {chapters.length ? 'Openings' : 'Add an opening'}
              </a>
            )
          }
          links={
            <>
              {colors.map((c) => (
                <a key={c} href={scopeHref(c)}>
                  {colorName(c)} · {train[c].due ? `${train[c].due} due` : plural(chapters.filter((ch) => ch.color === c).length, 'chapter')}
                </a>
              ))}
              {toFix > 0 && <a href={href('fix')}>Fix {plural(toFix, 'opening')}</a>}
              {chapters.length > 0 && (
                <a href={builderHref(first)} onClick={() => choosePhoneTab('builder', 'explorer')}>
                  Explorer
                </a>
              )}
            </>
          }
          more={
            <>
              <a href={href('repertoire', { new: '1' })}>New chapter</a>
              <a href={href('repertoire', { import: '1' })}>Import PGN or study</a>
              {chapters.length > 0 && <a href={href('outofbook')}>Out of book</a>}
              {chapters.length > 0 && <a href={href('linesmap')}>Map of your lines</a>}
            </>
          }
        />
        <StudyCard
          id="positional"
          count={left?.positional ?? 0}
          status={notes ? `${plural(notes, 'plan')} to recall` : 'Structures from your games'}
          go={
            <a className="btn" href={href('positional')}>
              {notes ? `Recall ${plural(notes, 'plan')}` : 'Practice'}
            </a>
          }
        />
        <StudyCard
          id="endgames"
          count={left?.endgames ?? 0}
          status={endgames ? `${endgames} due` : 'Nothing due'}
          go={
            endgames ? (
              <a className="btn" href={nextEndgameHref()}>
                Practice {endgames} due
              </a>
            ) : (
              <a className="btn" href={href('endgames')}>
                Endgames
              </a>
            )
          }
          links={<a href={href('endgames', { add: '1' })}>+ Add a position</a>}
        />
        <StudyCard
          id="lessons"
          count={0}
          status={
            lessons?.on
              ? `${lessons.on.title} · at ${formatTimestamp(lessons.on.at)}${lessons.on.seconds ? ` of ${formatTimestamp(lessons.on.seconds)}` : ''}`
              : lessons?.count
                ? plural(lessons.count, 'video')
                : 'No videos yet'
          }
          go={
            <a className="btn" href={lessons?.on ? href('watch', { v: lessons.on.id }) : href('watch')}>
              {lessons?.on ? 'Continue' : 'Lessons'}
            </a>
          }
          links={
            lessons?.again ? <a href={href('watch')}>{plural(lessons.again, 'position')} to try again</a> : lessons?.on ? <a href={href('watch')}>All lessons</a> : undefined
          }
        />
      </div>
    </div>
  );
}

/** A part of Study: its icon, name and line, what's due, one button for the next step, its other ways in, and ⋯. */
function StudyCard({ id, count, status, go, links, more }: { id: StudyPartId; count: number; status: string; go: ReactNode; links?: ReactNode; more?: ReactNode }) {
  const part = STUDY_PARTS.find((p) => p.id === id)!;
  return (
    <section className={`panel study-card k-${id}`}>
      <div className="study-card-head">
        <span className="study-part-icon">{PART_ICONS[id]}</span>
        <a className="study-card-title" href={part.start}>
          {part.label}
        </a>
        {count > 0 && <span className="badge due">{count}</span>}
        {more && (
          <span className="study-card-more">
            <MoreMenu label={`More in ${part.label}`}>{more}</MoreMenu>
          </span>
        )}
      </div>
      <p className="muted small study-card-text">{part.text}</p>
      <span className="small study-card-status">{status}</span>
      <div className="study-card-go">
        {go}
        {links && <span className="study-card-links small">{links}</span>}
      </div>
    </section>
  );
}
