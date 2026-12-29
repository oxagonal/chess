# Lessons

Video lessons that stop at each position for you to solve before you see the answer: the fourth part of Study
(Study → Lessons, `#/watch`), beside Openings, Positional and Endgames, because a lesson can be about any of them.

- **The list** has the lesson to go on with at the top (its one green button), then the positions you missed that are back
  today, your series with each episode's positions as little marks (solved, missed, still to do), every other lesson, and
  the videos you added.
- **A lesson** is played in the app beside a board: YouTube's own player is on the left and a board on the right follows
  the video (move a piece on it to try something; *Follow the video* puts it back).
- **Skipping to a position**: *Next position · 12:40*, under the video, plays it from just before the next position you haven't
  tried, so you hear it set up, and it stops there for you to solve. Pressing a position in *Positions to solve* solves it at once;
  if you hadn't tried it, the video goes on from there afterwards, with the answer (going back without answering leaves the
  video where it was).
- **Where it stops**: where the speaker asks you to solve something, when their words were read (only the seconds
  come to the app, not the words); otherwise at every position they set up and leave standing for 15 seconds, ten
  seconds in. *Solve this position* stops at what's on the video's board now; *Set one up by hand* works with
  nothing read at all. In *Positions to solve* each has a ⋯: watch from there, your tries and answers, the other side
  to move, stop at this second instead, don't stop here (*Put back* undoes it). Positions that are set up without
  being asked about can be made stops with one tap. Your changes are kept when a video is read again. A position you
  have already tried doesn't stop the video again; solve it again from the list.
- **Solving** is Win back's: write your line to the end, their critical replies too, and only then is it checked, by
  Stockfish and (7 pieces or fewer) the tablebase, not by what the video says next. Any move that holds counts. The
  answer is worked out ahead while the video plays. A position set up on a board doesn't say whose move it is: where
  the video doesn't show it, or the side to move would be lost anyway, you're asked once (*Black to move instead* is in ⚙,
  or ⋯ on a phone, after that). A line half written is kept while you're away from it.
- **After a miss** you replay the solution, then answer the same four questions as at a drill's mistakes, on the
  analysis board's *Your tries*; then the video goes on. Every try is kept with its lines and answers, apart per side
  to move. A position you missed comes back at the top of the list the next day, and once more a week after you've
  solved it, at most five a day (`toTryAgain` in `src/lib/lessons.ts`); it isn't added to what's due anywhere else.
- **Each position's tag** is the part of your training it belongs to: **Openings, Tactics, Positional or Endgames**. The app
  picks it, by the rules it sorts your games' mistakes with: few pieces left is Endgames, the opening is Openings, and a
  middlegame position is Tactics when one move stands well above the rest or something is won by force, else Positional (a forced
  mate is Tactics anywhere, and so is material won by force in the opening). Tap the tag to change it, in *Positions to solve* or after your answer
  (*Counts as*); *Let the app pick* undoes that. A middlegame position says only *Middlegame* until you've answered it:
  "Tactics" beforehand would be a hint. On positions it hadn't seen, all of 100 Lichess puzzles from the opening and the middlegame
  came out as Tactics, and 50 of 63 positional test positions as Positional.
- **The time** counts once you've answered a position in the lesson, under that position's tag (Tactics counts to that third,
  the others to Study), with the video that led up to it. Watching alone isn't counted: what you watch after your last answer waits for the
  next one. *Show solution* isn't an answer. Changing a tag moves the time of this visit with it, not of earlier ones. A playing video keeps the clock going.
- **More lessons**: every other video on your list whose speaker asks you to solve something, those you've started first,
  then the last read, with a box to find one by its title or channel. Their names are on every device; a lesson's
  positions are fetched when you open it, from the program or, on another device, from your account.
- **Where the videos come from**: a program on your computer that reads them (Settings → Videos), given the series'
  playlist. Without it, add a video by its address and set its positions up by hand. On your other
  devices the lessons come through your account: the computer sends them whenever it looks for new videos (Lessons, a
  Videos pane or *Check now* in Settings opened with the program running), and a phone has them a minute or two later. *Look now*
  on an empty Lessons page looks at once.

[← Back to the README](../README.md)
