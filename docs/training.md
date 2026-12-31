# Training

How your moves are learned and reviewed.

- **Spaced repetition** — every one of your moves is a card scheduled with [FSRS](https://github.com/open-spaced-repetition/ts-fsrs),
  trained from the Openings overview (everything, a color, a repertoire or a chapter's row: Review, Learn, Drill).
  In a chapter, **Train from here ▾** (above the moves) trains one branch: learn its new moves, review its
  due ones, or go over every move from the position on the board, each with its count. A branch you pick takes
  all its new moves, even ones rarer than your goal and past today's limit.
  *Learn* shows new lines and then has you replay them from memory; *Review* plays each due position out
  from the starting position to the end of the branch (opponent moves are played for you; your other moves you
  play, ungraded) and grades only the due moves; with *only learn new moves as common as your goal* on (the
  default), the line stops before a position rarer than your goal whose move you haven't learned (until Tabiya has
  looked up how common your lines are, every move is included, and *ⓘ About this session* says so, a tap away). A move on the way you haven't learned yet is taught right
  there — shown with an arrow, then replayed from memory once the line ends, like Learn. A wrong move snaps back and you retry **right there** — the line never restarts. A
  second miss shows the answer as an arrow. Another move you have there, or one that transposes into your
  repertoire (1.d4 g6 2.e4 when you have 1.e4 g6 2.d4), isn't a miss: it says so, and you play the move
  you've prepared here. An **answer timer** (⚙ in a session, or Settings → Training; 10 s by
  default, 0 turns it off) grades how quickly you find each move in reviews and drills: in time is Good, slower
  Hard — so ones you dig for come back sooner. Easy (which FSRS rewards with a much longer interval) is kept for
  moves you play at once — in the first quarter of the time, 2 s at most — that are already in regular reviews
  and that you didn't miss last time; never right after a miss or while a move is still being learned.
  **Your games count as reviews** (`src/lib/gameCredit.ts`, `src/services/gameCredit.ts`): a move you've learned and
  play right in a real game, after its last answer, is graded as if you'd reviewed it then: due by the time of the
  game, a right answer (Good); not due yet, its wait starts again from the game. Moves you're still learning, or
  learning again after a miss, keep their steps; daily and correspondence games don't count (you can look moves up),
  and only the first 20 moves of a game are looked at. It runs as the app opens and when games come in, once this
  device has what your others do; the Openings page says how many it counted this week. A move you forget in a
  game still comes due only when you say so (*Drill this move now*, or the Games tab's button). Settings →
  Training turns it off.
  **Rarer moves are spaced wider** (`src/lib/rareMoves.ts`, `src/db/spacing.ts`): a move whose position comes up in 1
  of 100 games or more (the color's coverage run) comes back when 9 in 10 would still know it, a rarer one when 8 in 10
  would, which is two to three times later. In a simulated month (1,700 moves learned, coming up as often as real
  replies do) reviews went from 82 a day to about 15 with nothing left waiting, and prep was right in games 97.9% of the
  time instead of 98.5%: about one more forgotten move in every 200. A move nobody has looked up yet (no run, or added
  since) keeps the usual spacing. How well you know a move goes by its memory, so a rare one isn't "Solid" just for
  coming up less. The rare moves you already knew when this came in got their later days at once, one time
  (`src/services/rareSpacing.ts`). Settings → Training → More (*Retention, rare moves*) changes the 80% or makes it the
  same for all.
  **The spacing is fitted to you** (`src/lib/fsrsFit.ts`, `src/services/fsrsFit.ts`): FSRS starts from how fast people
  forget on average. Once you have 400 reviews given a day or more after a move's last answer, its 21 numbers are fitted
  to yours, in a worker a while after the app opens, then about once a month or once you've answered half as much again.
  Yours are used only when they predict your later answers better than the standard ones (each stretch of your history
  predicted from what came before it), and by more than chance would. A day with far more misses than your other days
  (at least twice what's expected) is left out, so one bad evening doesn't make every review come sooner. Only training
  answers count, not games. Nothing's due date changes when the numbers do: each move gets its new wait at its next
  answer, and the memory chart reads earlier days with the numbers in use then. Settings → Training (*Space my opening
  reviews by how fast I forget*) says what the last fit found, the waits next to the standard ones and any day left out,
  has *Fit again*, and turns it off. In tests with made-up players it was as good as or better than FSRS's own optimizer
  in 7 of 8 cases.
  **A day has a share of what's due**: 40 moves at most, 20 with another study focus, or what fits the time you picked
  on Today. It takes the most useful first (`usefulFirst` in `src/lib/trainer.ts`): how often the position comes up (from
  Coverage) times the chance you've forgotten your move there, so a pile of rare moves waits and the ones your next
  games will ask for don't. The tab counts, Study and the Openings page's *Review* go by the share ("20 to review
  today, 62 due in all"); a color's or a chapter's own Review still takes everything due there. In a simulation (a made-up
  repertoire of 1,700 moves learned 40 a day, 6 games a day, memory as FSRS models it), reviewing everything due took 59 moves a day and
  prep was right in games 95.7% of the time; counting games as reviews and 20 a day, the most useful first, 97.5%; 20
  a day, the most overdue first, 81.7%.
  By default a session goes straight on to the next line and asks only your due moves (⚙ Auto-advance, Due only). After
  a miss the line stays for two seconds, and for as long as you like once you tap its note or the board (or press a key);
  it waits for *Continue* only when you'd missed that move before in the last 30 days (*You missed Nc3 on Dec 20 too*), or miss it again when it comes
  back at the end: that's when a note helps. Which of your moves a review asks is a three-way choice
  in ⚙: **All moves** (every one, from move 1 to the end of the branch), **Skip repeats** (moves you've played
  this session are played for you), or **Due only** (the default): only the due moves are asked, the rest of the
  line plays itself quickly up to them, so you still see the moves that lead there, and the line stops after the
  last due move in its branch (several due in one branch come in one line). A review has the choice on its
  screen too, as one switch beside *About this session*: **Play the whole line myself** (Skip repeats), from the
  next line on. Keys on a computer: ← → look back through the line and come back, Home and End go to its start
  and back to where you are, h shows the move, Enter is Continue at a line's end (from the empty note box a miss opens too, which has the
  cursor; once you've written a note, Ctrl/⌘+Enter saves it and goes on). Whichever you pick, a move you've never learned is shown first
  (then replayed from memory at the line's end), never asked cold: drilling a line you just added teaches its new
  moves. It keeps your place:
  leave it for another tab, press Back or reload, and its address picks it up where you were (on a computer End asks first
  in the middle of a line). On a phone the line is the same move strip as the builder's (turn it back to look
  at an earlier position, to the last move to carry on), with *Show move* (the light bulb) beside it, and at a line's end
  *Continue*, *Edit line* and *Chessable* / *Copy FEN*. *Skip line* (*Skip the rest* while your misses come back) and *End the session* are in ⋯ at the top, away
  from the thumb that turns the strip (Settings → Board's other two layouts keep them in their bar); the session is in
  the frame every exercise shares ([the board](board-and-phone.md)): its bar on top ("Review · 4 of 7", the ✓ and ✗
  counts, the day's three parts with Study lit, and ⚙, whose options hang over the board so nothing under it moves;
  on a phone the day's parts, Skip, End and the options are in ⋯; the session's progress is the bar's track), and what to do
  in the feedback sheet under the board (on a computer the board as big as the window allows, and beside it the
  line, the step buttons and the sheet right under them, with Show move, Skip line and End, or Continue and Edit
  line, in its row; in Compact on a phone *Continue* is full width at its foot at a line's end). At the end, in the same frame: [the end of
  every session](home-and-plan.md) ("52 moves · 1 missed" on its Details line, the lines with a miss inside; a miss on
  the way to a due move counts too). What it finds to fix is a move missed at least twice in 30 days, by its number
  ("Move 12", so the answer isn't given away) with *Drill it*. **Continue** goes on with today (Home once the day is
  done); when that leaves the openings, what's next here (Review what's due, 40 at a time, else Learn new moves) is beside it.

[← Back to the README](../README.md)
