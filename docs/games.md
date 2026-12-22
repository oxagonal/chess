# Games and game review

Downloading your games, and reviewing them.

- **No games yet** — with no usernames in, the Games tab asks "Where do you play?": your Lichess and Chess.com
  usernames right there, and *Bring in my games* saves them (as in Settings → Connections) and starts the download.
  Played over the board? *Add a game*.

- **Game review** — each game opens in the same dockable studio as the builder: board with both clocks,
  Stockfish, the game's moves as a scoresheet (always the game itself, with each move's clock), and one
  Review pane: the game, the quick review, the computer review and your takeaways. The computer review runs
  by itself when you open a game, on a Stockfish of its own (so the Stockfish box keeps thinking), and
  carries on next time if you leave first (eval graph and the missed tactics:
  a winning move that stood out above the second best — it looks at two lines per position — that you
  didn't play, and your blunders they let you off; only real tactics, whose line mates or wins material,
  not a strong positional move). Right-click a move — or
  hold it for most of a second on a phone or iPad (scrolling past doesn't count) — to annotate it like a Lichess study (!!, !, !?, ?!, ?, ??, □, ±, N…, a
  comment) — or, on a line you tried, to delete it and what follows (in the builder, the same menu deletes a
  move from your repertoire). Annotations and the analysis are saved with the game (an interrupted analysis
  continues). What the Stockfish box finds as you go through the game is kept too: where it searched deeper
  than the computer review, its evaluation replaces the review's — the move list, the ?/?? marks, the
  graph then match it — and without a computer review, the positions you've looked
  at get evaluations all the same (its second line too). A game that gets down to 7 pieces gets
  Lichess's tablebase: a **Tablebase** tab (on a computer beside the explorer, which sits under the moves as in the
  builder; on a phone, a tab under the board after Explorer) with who wins from the board's position with best play, what
  the last move did, and every legal move in a table like the explorer's, grouped into the ones that win, draw
  and lose (the game's move marked; tap one to try it), and notes in the moves — where the
  game got down to 7 pieces (and who wins from there), then every move that changed the result ("Kd3 let
  the win slip: it's a draw now"), asked one position at a time in the background. "Done reviewing" turns your mistakes — the crucial
  swings, the missed tactics, your blunders they let you off, and the moves you marked ? or ?? yourself —
  into puzzles that come back spaced (on the Games tab, *Your mistakes*).
  **The only move**: once any puzzle is over and you play on, wherever the side that solved it has just one
  good move (Stockfish's best, every other move far worse: 19.gxf5 Nxf5 20.Qxb4!, +1.7 where the next best
  is −4.7), the board stops and asks you to find it before Stockfish's lines show. That's the move a tactic hangs
  on: try again if you miss, or *Show it*. Each position is asked once.
  **3×3** (after Noël Studer, part of the quick review): the moments of a game — every mistake and blunder of
  yours (a cleaner game makes up three with its biggest inaccuracies), or a move you pick because something
  felt wrong (take one out with *Not this moment*) — and three whys at
  each: why did I play it, why isn't it ideal, why is the better move better; then *Next time I will…*. Why isn't
  it ideal is a tap first: didn't see it, missed their reply, miscalculated, stopped too soon, misjudged it, too
  fast, no time (two rows on a phone), with a few words under it optional (the reason alone answers it, and shows
  under the move in the scoresheet); the reason's tip is then one tap away
  as your *Next time I will…* (as a miss's reason is in puzzles, and a missed mistake's puzzle shows it). One
  line says how long you took over the move and what Stockfish preferred. Can't see why the better move is
  better? Skip it: a wrong lesson is worse than none. While you answer, Stockfish's lines wait (your own thinking
  first), until the moment's questions are done; *Show Stockfish's lines* brings them now. What you write saves as you type and shows under the move
  in the scoresheet, and each *Next time I will…* heads the game's takeaways, with a box under them for the
  overall lesson. The better move a moment asks about stays the one you opened it with (and is kept with your
  answers), even when a deeper search prefers another. On a phone the questions come one at a time (the
  keyboard's return key goes on to the next). While you type, the screen above the keyboard holds just the
  question with its box and Next, at the top where the keyboard can't cover what you type, and the whole
  board under it, as big as fits (when the phone doesn't say how tall its keyboard is, it counts on the usual
  share of the screen). A long answer doesn't shrink the board: it keeps almost half that space, and past that the
  answer scrolls in its box; Stockfish, the tabs, the move buttons and the tab bar come back when the keyboard goes. *Done reviewing* is the
  quick review's last step (and the last moment's), and then it offers the **next game to review**: your newest
  picked game not reviewed yet (see Game picks; of the Games tab's period) or over-the-board game, which opens
  on the Review tab on a phone.
- **Games** — downloads your Lichess and Chess.com games (incrementally), and takes **over-the-board games** you
  enter (play the moves on a board, or paste PGN — a multi-game PGN is matched to your name; its date and time
  start at when you began entering it, and *Edit game* changes them, so a game entered later sits in its real place
  in the list, newest first) and checks each one against your
  repertoires: where *you* left your prep ("forgot prep"), where *they* did ("they left your prep": gaps), or
  where the line simply ended, against your lines as they were when you played it (a game from before you had
  lines for that opening is checked against your lines now): an answer you added after the game doesn't make it
  "forgot prep". Each game's review says so with one button: *Drill this move now* where you forgot it, *Add your
  answer to* their move (the builder at that position, with the explorer open), or *Add the next move* where
  your line ended; once you've added it, the review says so ("You've added 8.Qxd2 since; in the game you played
  Nxd2") and the button drills it. Tried another opening on purpose (a Vienna instead of your 2.Nf3)? *I played
  it on purpose* marks the game so: it counts as a different opening, not forgotten prep (no drill, not in the
  Forgot prep counts or the prep payoff), and *No, I forgot it* undoes it. One line at the top says when your games
  were last looked for (*Check now*); opening the tab looks by itself (at most every 10 minutes, or a minute
  after a try that failed, which it says), and the accounts are set in Settings. **Search** (`src/lib/gameSearch.ts`):
  type anything in the box over the list and it's read as what it looks like, every part having to hold: a time
  control (*blitz*) or a clock (*3+0*, *180+2*, *10 min*; kept from each game since this, worked out from the first
  clock readings for older ones), your result (*won*, *lost*, *draw*), color (*white*, *as black*), site (*lichess*,
  *chess.com*, *otb*), how it ended (*checkmate*, *resigned*, *on time*, *stalemate*, *repetition*), *rated* or
  *unrated*, *reviewed* or *not reviewed*, a year, month or *today*, *this week*, *last month*, the opponent's
  rating (*>2000*, *<1800*, *1800-2000*, *2100+*), the length (*under 30 moves*), a move played by either side at
  any point (*Nxe5*, *O-O-O*; *Ne5* finds Nxe5 and Nfe5 too, what you type has to hold), a line in that order
  (*e4 e5 Nf3*; numbered, from that move of the game: *1.e4 c6 2.d4*; commas keep moves apart: *Bf5, gxf4*), a
  position (paste its FEN: the explorer's position search, any move order), and anything else as the opponent's
  name, the opening (the book's name, its ECO code, or your own name for it) or the event (*"caro kann"* in quotes
  stays together; *vs* before a word keeps it to the opponent). Under the box, chips say how it was read, each
  with ✕. **Filters** opens Chess.com's choices: time controls (any of them), result, your color, rated, site, how
  it ended, the opponent's rating, the days played, your prep, reviewed or not; beside it, the order (newest or
  oldest first, the strongest or weakest opponents, the longest or shortest games). A search or a filter looks
  through all your games (the period is for the plain list; *Played* narrows it), and the list's head says how
  many it found and your score in them. All of it is kept in the list's address, so coming back from a game finds
  it as you left it; a game still to review says *To review*. Recent games scroll inside their
  box (its header staying on top, more coming in as you near the end), so what's under it is close.

- **A review opened from Today** (its Your games row, its big button, the end of the part before) is one of the day's
  exercises, so its top bar is the one every exercise shares ([the board](board-and-phone.md)): ‹ back to Today, "Review
  · vs …" with the result, the speed and the date, and the day's three parts with Your games lit (on a computer the
  one button below and Reset layout sit in it too). Opened anywhere else it keeps its own header, ‹ back to your
  games; the rest of the review is the same either way.

- **One button for where you are in the game** (game review: by the move strip or in the bottom bar on a phone, in the
  header on a computer): **Builder** in the opening (the position in your repertoire), **Positional** in the
  middlegame (the pawn structures your games reach) and **Endgame** in the endgame (the position added to your
  endgame positions to practice, from *+ Add a position*). The phases are Lichess's, worked out the way its game review
  does (scalachess's Divider: the middlegame when 10 or fewer pieces besides kings and pawns are left, a back rank
  empties or the armies mix; the endgame at 6 or fewer), with the middlegame never starting before your prep is over:
  a game that left your prep early, on a rare move, stays in the opening until the position says otherwise.
- **Win back your points (beta)** — off unless you tick *Try the new Win back your points (beta)* in Settings →
  Data; then a card on the Games tab opens it (#/winback), with today's session's line and its button (*Start*,
  *Continue*, or *Open* once it's done), and Home's Today card leads there for your games (and offers it among the games' choices). One page for your own games,
  measured the way soccer uses expected goals, from the computer reviews' win chances and counted after the opening
  (Lichess's division of the game). Each game gets three numbers: **points dropped** (the best result you had in
  reach, a win at 70%+ to win or a draw at 40%+ for two of your moves in a row with 15 seconds or more on your
  clock, minus the result), **expected points dropped** (every bit of win chance your moves gave away: always more
  than you could save, since nobody plays like the engine), and **to win back**, the realistic part: only big slips
  (0.10 of a point or more), not in a position already lost, not with under 10 seconds left (those count apart, as
  time trouble), at most a point a game. The page starts with **today's session**: one *Start* button
  (#/winback/session) runs a short session. First a block of your game mistakes that are due, capped at your block
  size from the Tactics settings (at least 5: with 134 due it says "10 of your 134 to solve again"), in the mistakes
  solver; then one picked game to review, in the game review; then what the session won back. The card says what it
  holds and about how long it takes (a minute a mistake, eight for the game), with a line on the game (result, speed,
  opponent); under way, what's next (*Solving: 3 of 10 done*, or *Next: review vs …*, with *Skip the game today*),
  and *Continue*; done, what it won back, with *See it* and *Another block* while more are due; with nothing to do,
  when the next mistake comes back. Under it, the endgames from your games that are due (*Endgames*) and the other
  picked games (*Review* opens the game review itself, the row what slipped in it). The session's page only starts
  it and sends you on, in place (Back never lands on it to be sent on again); at its end it shows the points won back
  since it started (with nothing won back yet, it says plainly that a mistake's points count once it's solved cold
  twice in a row, and how much got solved once today), the mistakes solved of those tried (and when the misses come
  back), the game reviewed (its slips and when they come back, or that it was skipped), one of the game's "Next time
  I will" answers, *Done* (back to the Games tab), today's next part on Home's list with *Continue* (or the day's
  end), and, optionally, *Another block (N more due)* and *Another game
  (N more picked)*. The session is kept on the device for the day it started. Then **Winning back**, the games you've
  reviewed whose mistakes aren't all won back yet, most points left first; this month's points won back against the
  points to win back in the games you reviewed (a slip's points count once its card is solved cold twice in a row;
  a slip with no clear move to find has no card, and is won back by answering its four questions in the review);
  **where your points went** (middlegame, endgames, under 10 seconds, opening; each share with its points), with one
  line on what to work on and a button to it (Tactics, Endgames, Plan for time trouble, Openings); and, once 30 games
  have a computer review, **points slipped a game against your opponents**: your big slips' cost a game, averaged
  over 30 games at a time (oldest left, newest right, the values at the edge), against your opponents' under the same
  rule in the same games (par, dashed), with a sentence saying where you stand (under par, over, level, and whether
  it's going down) and *How to read it*. After *Done reviewing* in a game's review, a link goes back to its page
  here, and after a session of your game mistakes, *See what's won back now*.
  A game's page says what to do with it, as a checklist: review it (*Review* until you have); then win each slip
  back its own way, with a dot per slip (empty, half for solved once, green for won back): solve it again, cold,
  twice in a row a few days apart (*Solve these N now* runs a session of just this game's slips that are due, and
  comes back here; or it says when the next one comes back), play an endgame out against Stockfish, say the result
  with best play at an endgame slip, or, where there was nothing clear to find, answer its four questions in the
  review (*Answer them*). Each slip's card says its own next step too (*Solve it* for just that one when it's due,
  else when it's back, or *Play it out*). Then its
  win-chance graph (the game review's, drawn at the width it's shown at: White up, your slips amber with their moves beside them, gray where they don't count, your best find green, the opening dimmed; a tap on a dot goes to its card), what's left to win back (with the points dropped and the expected points, yours and your
  opponent's, in a line under it), what you did well (an only move you found), each slip with what came of it (and
  *See it in the review*, at that move), an
  endgame slip's result question (saved with the game), and your takeaways. Reviewing it is the game review's job:
  with the beta on, the review asks at each mistake you haven't looked at yet for **a better move first**, one try
  on the board (Stockfish's lines are hidden meanwhile; *Show it* skips). The engine's move, or one that holds up as
  well, counts as found. A miss doesn't hold you up: the better move is shown, the questions go on as usual, and that
  mistake's card is marked to come first when it's due. Once the game is reviewed, every counted slip is a card.
  In a long run of puzzles (more than 30, such as all your game mistakes due at once) the track over the board is one
  bar, a stretch per run of results, instead of a tick each.

[← Back to the README](../README.md)
