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
  By default a session goes straight on to the next line (it still stops after a miss, for your note) and
  asks only your due moves (⚙ Auto-advance, Due only). Which of your moves a review asks is a three-way choice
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
  leave it for another tab, press Back or reload, and its address picks it up where you were (End asks first
  in the middle of a line). On a phone the line is the same move strip as the builder's (turn it back to look
  at an earlier position, to the last move to carry on), with slim icon buttons at its end or under it: *Show
  move*, *Skip line* and *End* (at a line's end *Continue*, *Edit line* and *Chessable* / *Copy FEN*); the session is in
  the frame every exercise shares ([the board](board-and-phone.md)): its bar on top ("Review · 4 of 7", the ✓ and ✗
  counts, the day's three parts with Study lit, and ⚙, whose options hang over the board so nothing under it moves;
  on a phone the day's parts and the options are in ⋯; the session's progress is the bar's track), and what to do
  in the feedback sheet under the board (on a computer the board as big as the window allows, and beside it the
  line, the step buttons and the sheet right under them, with Show move, Skip line and End, or Continue and Edit
  line, in its row; in Compact on a phone *Continue* is full width at its foot at a line's end). At the end, in the same frame: [the end of
  every session](home-and-plan.md) ("52 moves · 1 missed" on its Details line, the lines with a miss inside; a miss on
  the way to a due move counts too). What it finds to fix is a move missed at least twice in 30 days, by its number
  ("Move 12", so the answer isn't given away) with *Drill it*. **Continue** goes on with today (Home once the day is
  done); when that leaves the openings, what's next here (Review what's due, else Learn new moves) is beside it.

[← Back to the README](../README.md)
