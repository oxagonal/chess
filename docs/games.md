# Games and game review

Downloading your games, and reviewing them.

- **No games yet** — with no usernames in, the Games tab asks "Where do you play?": your Lichess and Chess.com
  usernames right there, and *Bring in my games* saves them (as in Settings → Accounts) and starts the download.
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
  move from your repertoire). **Pass** (the arrow over a dot under the board, or `p`) skips a move in a line you try, to
  show what the other side threatens without a random move in between: it's written `--`, as ChessBase does, so a mate
  threat reads *35.-- Rh3+ 36.Kg1 Rg2#*. Pressed again right after, it's taken back; not possible in check. Only a
  game's lines (and notes) can have one, never your repertoire. Annotations and the analysis are saved with the game (an interrupted analysis
  continues). What the Stockfish box finds as you go through the game is kept too: where it searched deeper
  than the computer review, its evaluation replaces the review's — the move list, the ?/?? marks, the
  graph then match it — and without a computer review, the positions you've looked
  at get evaluations all the same (its second line too). A game that gets down to 7 pieces gets
  Lichess's tablebase: a **Tablebase** tab (on a computer beside the explorer, which sits under the moves as in the
  builder; on a phone, the third tab once 7 pieces are left, and a tap away in it from 8, where it knows the captures
  and says the other moves are unknown) with who wins from the board's position with best play, what
  the last move did, and every legal move in a table like the explorer's, grouped into the ones that win, draw
  and lose (the game's move marked; tap one to try it), and notes in the moves — where the
  game got down to 7 pieces (and who wins from there), then every move that changed the result ("Kd3 let
  the win slip: it's a draw now"), asked one position at a time in the background. "Done reviewing" turns your mistakes — the crucial
  swings, the missed tactics, your blunders they let you off, and the moves you marked ? or ?? yourself —
  into puzzles that come back spaced (on the Games tab, *Win back*), by themselves: a reviewed game whose
  computer review came later gets its puzzles when you next open it (a line says if Stockfish couldn't set one up,
  with *Try again*). Every puzzle is your position before the move, as in the game, with nothing said about what kind
  of mistake it was; any move that holds counts, and what kind of slip it was comes once you've answered
  ([tactics](tactics.md)).
  **The only move**: once any puzzle is over and you play on, wherever the side that solved it has just one
  good move (Stockfish's best, every other move far worse: 19.gxf5 Nxf5 20.Qxb4!, +1.7 where the next best
  is −4.7), the board stops and asks you to find it before Stockfish's lines show. That's the move a tactic hangs
  on: try again if you miss, or *Show it*. Each position is asked once.
  **3×3** (after Noël Studer, part of the quick review): three moments of a game, your costliest mistakes (a
  cleaner game makes up three with its biggest inaccuracies), or a move you pick because something
  felt wrong (take one out with *Not this moment*, and the next costliest takes its place). A move you played with under 10
  seconds on your clock isn't one of the three, whatever it cost: the next costliest is, and it's with the others, with the time you had
  (*51...Kc7?? 0.4s left*). Only when nothing else went wrong is the costliest of those the one to go over. Any other mistake is
  listed under them, *2 more, if you want them*, and is never the next step: after the three comes *Done reviewing*. **It waits
  until everything needed is answered**: the three whys at each of the three moments, or *Skip it* there. Till then it's gray, with
  what's missing beside it (*2 moments left*, *1 question left*), and *Next: 20.Rc1 →* leads there. *Next time I will…*, the extra
  moments and the step on your prep are up to you, and a game with nothing to go over can be done at once. (On a phone
  each moment is a button 44 px high, and what's asked about the one you're at is right under them, in the Review tab; at the last question with
  an earlier one still empty, the green button goes back to it.) On a computer the top of the Review pane is one
  menu that says where you are (*20.Rc1?? 2 of 3*) and opens the list: where your prep ended, the three moments with a ✓ on those
  done, and the others. Under it the moment's questions are a list with one open at a time, the others a line each with your answer; tapping
  a ready answer goes on to the next question, and *Skip it* and *Not this moment* are in the ⋯ at its foot. When and where
  the game was played, and its link, are in the ⋯ at the top of the page. Three whys at
  each moment: why did I play it, why isn't it ideal, why is the better move better; then *Next time I will…*. *Why did I
  play it* starts with up to three guesses to tap (*Win the pawn on e5*, *Get my knight out of attack*, *Play Ba3 next*) and *It just looked
  natural*; a tap writes it in the box (on a phone *Other…* at their end is for your own words, and the two evaluations wait for the third question, where they help; the choices go over two or three rows, or in one that goes on sideways where the tab is low), and nothing is picked for you: only you know. They're read off the board (what the move takes,
  attacks, protects, frees or stops, by simple rules, `src/lib/whyPlayed.ts`) and off the game (the move you went on to play, when this one made it possible),
  never from Stockfish, on your device in under a millisecond. On 95 real mistakes by players of 1700–2250 on Lichess, judged by hand, about 5 in 6 had a believable reason
  among the three; what the players were really thinking isn't known. Why isn't
  it ideal is a tap first: didn't see it, missed their reply, miscalculated, stopped too soon, misjudged it, talked
  out of it (you saw the better move and didn't trust it), too fast, no time, with a few words under it optional (the reason alone answers it, and shows
  under the move in the scoresheet); the reason's tip is then one tap away
  as your *Next time I will…* (as a miss's reason is in puzzles, and a missed mistake's puzzle shows it). One
  line says how long you took over the move and what Stockfish preferred, and what the two moves are worth between
  players like you: *At your level White wins 52% after Nd2, 30% after Bc4* (a draw counts as half a win; always
  White's side, as evaluations are; the missed tactics say it too). It judges nothing: which moves are mistakes, and
  the 5-point rule, still go by Stockfish's evaluation alone, so old reviews and cards stay as they are. The curve
  (`src/lib/levelChance.ts`) is fitted for each rating on 68,229 rated blitz and rapid Lichess games, and read at the
  average of the game's two ratings (Chess.com's moved to Lichess's scale; yours in Settings for a game without any):
  tested on other games, it's off by 1.6 points on average at 1400–1600, where one curve for everybody is off by 3.3.
  Nothing is downloaded for it.
  **A mistake you keep making** says so there too, once you've answered: *You've hung a piece before: Dec 21 · Dec 14 ·
  Dec 9. Your next block of puzzles will include a few where you defend.* (`src/lib/slipPattern.ts`, `src/services/mistakes.ts`). Each date opens that game at that move, and the
  way back returns you to this one. It counts only what's plain on the board: a mate, a piece for nothing, a fork, or a
  check that wins something, walked into or missed, in the games you've reviewed over the 30 days up to this one, and it says nothing
  before the third time (how many times it was isn't said). Made twice in the same game, it says that instead, from the
  second time on: *You missed a mate earlier this game too: 19...Qb6*, the move going there. The puzzles do come
  ([tactics](tactics.md)): three of that kind, once per moment, while you're reviewing the game for the first time. About one mistake in six is one of these: the broad kinds below ("allowed their tactic") come up more than once a
  game, so saying so would tell you nothing. On a phone it takes the place of the line about your level;
  how long you took stays, also over an opened envelope (*Rxc3 took you 4.2s*).
  Can't see why the better move is
  better? Skip it: a wrong lesson is worse than none. Until you've answered something at a moment (a try
  for the better move, or a first answer), Stockfish's lines wait, your own thinking first; *Show Stockfish's lines*
  brings them now. Once you've answered, the better move is out anyway, so they show. Under *Why is a5 better?*, once
  you've answered it (or skipped it), *See what Stockfish sees in a5* tells the idea in lines (`src/lib/moveIdea.ts`):
  what happens if they take what it gives up (there, or by a sacrifice a move or two later that they leave alone), what
  it threatens to win if they do nothing, best play, and what they play after your move instead, each with how it comes
  out. The moves show on the board like any note's. If your own better move held, it's still Stockfish's move that's
  told, next to yours. What you write saves as you type and shows under the move
  in the scoresheet, and each *Next time I will…* shows in the game's **takeaways**, which the app fills in by itself: each
  mistake you've answered, with what it was ("15.Ba6 you walked into a fork") and the part of your training it
  belongs to, sorted as a lesson's positions are (`src/lib/takeaways.ts`). A miscalculation is calculation however early it
  comes, and once a side is clearly ahead (2.5 pawns) no mistake counts as an opening one. Where Stockfish's lines can't
  tell what a mistake was, your own answer does: *Missed their reply*, *Miscalculated* or *Stopped too soon* is tactics,
  *Misjudged it* positional. Nothing shows there before you've answered, since
  it would tell you what to look for. A note you wrote on a game before that stays there, to read or change. The better move a moment asks about stays the one you opened it with (and is kept with your
  answers), even when a deeper search prefers another. On a phone the questions come one at a time, in the Review tab,
  with 1 2 3 4 and *Next question* at its foot (the keyboard's return key goes on to the next). While you type, the screen above the keyboard holds just the
  question with its box, 1 2 3 4 on the question's line (to go from one question to another without closing the
  keyboard; Next question and the less used links wait for it to go), at the top where the keyboard can't cover what you type, and the whole
  board under it, as big as fits (when the phone doesn't say how tall its keyboard is, it counts on the usual
  share of the screen). The app's other text boxes beside a board do the same ([board and phone](board-and-phone.md)). A long answer doesn't shrink the board: it keeps almost half that space, and past that the
  answer scrolls in its box; Stockfish, the tabs, the move buttons and the tab bar come back when the keyboard goes. The quick review's first step is where the game left your prep, with what to do about it there (and, if the game
  came back into your prep later, a button to that move). On a phone all of it is in the Review tab too: nothing opens over
  the tabs, and the tab comes to what's asked by itself (`reveal`, PhoneStudio). *Done reviewing* is the
  review's last step (it's there once), and then there's one button on: opened from Today, what's next
  today; opened from your games, the **next game to review**: your newest picked game not reviewed yet (see Game picks; of the Games tab's period) or over-the-board game, which opens
  on the Review tab on a phone.
- **Games** — downloads your Lichess and Chess.com games (incrementally), and takes **over-the-board games** you
  enter (play the moves on a board, or paste PGN — a multi-game PGN is matched to your name; its date and time
  start at when you began entering it, and *Edit game* changes them, so a game entered later sits in its real place
  in the list, newest first) and checks each one against your
  repertoires: where *you* left your prep ("forgot prep"), where *they* did ("they left your prep": gaps), or
  where the line simply ended, against your lines as they were when you played it (a game from before you had
  lines for that opening is checked against your lines now): an answer you added after the game doesn't make it
  "forgot prep". Each game's review says so: *Drill this move now* where you forgot it; where they left your lines, or
  your line ended, it's worked out **right there**, whatever the position's rarity (Nate Solon's one-move rule: one move,
  and on with the review). The review opens at your move there and says how often you'll have the position ("1 of 4,700 of
  your games", from the same counts as your coverage). *Work it out* asks who has the better of five things (material, king
  safety, piece activity, the center, pawn structure); once all five are answered they fold into a line. Then your move:
  played on the board, or the game's own in one tap. Until then Stockfish's lines are hidden (*Show Stockfish's lines*
  brings them; not in a game you've reviewed). Your move is then put next to Stockfish's: *Good*, *Playable* or *A
  mistake*, as in *Out of book* (`judgeMove`, services/outOfBook), and *Add 14.e4 to your prep* puts it in your file with
  your read, and why if you say, as its note. For a mistake the button adds Stockfish's move. It goes in the chapter whose
  lines lead there; when two could take it, the review asks which. The builder is never opened for it. (When the
  game's move there was a mistake you haven't looked at yet, that comes first: the better move you find is the one to
  add.) Once added, the review says so ("You've added 8.Qxd2 since; in the game you played Nxd2"), with *Undo* and a button
  that drills it. (`src/components/PrepStep.tsx`) Tried another opening on purpose (a Vienna instead of your 2.Nf3)? *I played
  it on purpose* marks the game so: it counts as a different opening, not forgotten prep (no drill, not in the
  Forgot prep counts or the prep payoff), and *No, I forgot it* undoes it. If the move you strayed with has got into
  your lines since (a gambit tried once, then saved from that game), it would count as your prep from then on: the
  review says so and *Take e4 out* removes that move and what follows it, after asking. Your notes, arrows and the
  drill at that spot are always about the move you had prepared, not the stray one. On the board there, your prep is a
  green arrow beside the red one for what you played, as at a mistake. *Open this position in the
  builder* gets there by your own move order (1.d4 e6 2.e4 when that's how your file has it), with the game's moves
  after the last position your file knows. Opened from a game's review, the builder has *← The game* at its top left on a
  computer, back to the review where you left it (on a phone the way back is in the overview, ‹). One line at the top says when your games
  were last looked for (*Check now*); opening the tab looks by itself (at most every 10 minutes, or a minute
  after a try that failed, which it says), and the accounts are set in Settings. Chess.com hands out a copy
  of your month's games for 30 minutes before it makes a new one, so a game you've just played can be missing from it. Unless
  that copy is new, Tabiya also reads the month's PGN download, a second copy made at another time, and takes the games the
  first one lacks (`src/lib/chesscomPgn.ts`); after a check the line says that Chess.com can take 30 minutes to list a
  game (a browser isn't told how old the copy is). **Search** (`src/lib/gameSearch.ts`):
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
  box (its header staying on top, more coming in as you near the end), so what's under it is close. On a phone the
  list keeps Date, Opponent, Result and Review in view: a long opponent name ends in "…", and the Prep column folds
  away (it's in the game).

- **A review opened from Today** (its Your games row, its big button, the end of the part before) is one of the day's
  exercises, so its top bar is the one every exercise shares ([the board](board-and-phone.md)): ‹ back to Today, "Review
  · vs …" with the result, the speed and the date, and the day's three parts with Your games lit (on a computer the
  ⋯ described below sits in it too). Opened anywhere else it keeps its own header, ‹ back to your
  games; the rest of the review is the same either way. It's Today's only until you go on to another page: come back
  to it another way (the Games tab returns to the last place you were in it) and ‹ goes to your games.

- **In a video**: once you've answered at a moment of a review, one line links to the video on your list that shows the
  position, at its second; else to one about the same kind of endgame, else to one with the same pawns. The review's prep
  part has it for where you left your lines (on a phone a moment's comes with the third question), and Win back's cards at the end of a session have it for each miss and
  endgame. Never before you've answered, and nothing when no video fits (`src/components/VideoMoment.tsx`).
- **What's rarely needed is in ⋯** (a review's header on a computer, by the move strip or in the bottom bar on a phone):
  one line for where you are in the game, *Open this position in the builder* in the opening, *Pawn structures in your
  games* (Positional) in the middlegame and *Practice this endgame* in the endgame (the position added to your
  endgame positions, from *+ Add a position*); *Re-analyze the game*; and on a computer *Reset layout*. On the Games tab ⋯
  has *+ Over-the-board game*. The phases are Lichess's, worked out the way its game review
  does (scalachess's Divider: the middlegame when 10 or fewer pieces besides kings and pawns are left, a back rank
  empties or the armies mix; the endgame at 6 or fewer), with the middlegame never starting before your prep is over:
  a game that left your prep early, on a rare move, stays in the opening until the position says otherwise.
- **Two paths, one score** (the top of the Games tab, and Today's games part the same way): everything your games
  leave you to do is one of two things.
  **Win back · N due** is one queue for everything from your games that's due to redo: your game mistakes and the
  endgames from your games (`src/lib/solveAgain.ts`, `src/services/winbackSession.ts`). *Start* runs it as one session
  (#/solve): a block of the mistakes that are due, in the mistakes solver (your block size from the Tactics settings,
  at least 5: with 134 due it holds 10), then the endgames from your games that are due, played out one by one in the
  endgame drill (3 at most), then its end. Home's Time today fits it, as it fits each part: the block and the
  endgames are what Today fitted into your games' share. The row says what it holds and about how long ("5
  mistakes, then 2 endgames to play out · about 11 min"); under way, how far it is and *Continue*; done, what it won
  back and *Another block* while more mistakes are due; with nothing due, when the next one is back. In an endgame of
  the session, Next goes on with the session (an endgame passed over before it was played waits for another day), and
  its way back (*Win back*) does too once it's played; before that, it's the Games tab, where the row says *Continue*.
  The block goes straight on to the endgames, with no page between them. The end is [the one every session
  has](home-and-plan.md), with *Continue* to today's next part and *Another block* while more are due. Under its Details: what the
  session won back (a mistake's points count once it's solved cold twice in a row, on different days) and what's
  halfway (solved once today: "+2.40 halfway", counted when they come back and are solved again; the Games tab's row
  says both too), the mistakes solved of those tried and when the misses are back, the endgames played clean ("1 of 5
  solved · 2 of 3 endgames clean" on the Details line), the moves won back by name, each with its green !, and a card
  for each mistake missed and each endgame played (`src/components/EndgameCard.tsx`): your move in the game with its
  mark, what kept the win or the draw, how it went and when it's back. The session is kept on the device for the day it started.
  **Review a game** is the next picked game (see Game picks), with its points to win back, opened in the game review.
  Under the two paths, **the score**: "3.5 of 9.2 points won back this month", with a bar (the darker green: solved
  once, coming back) and one line on where the points went, in the middlegame by its biggest kind of slip ("Most went
  in the middlegame (61%), the biggest part by allowing their tactics (22%): a blunder check before each move is the
  fix"). *Where they went* opens, in place, where your points went (middlegame, endgames, under 10 seconds, opening;
  each share with its points), the middlegame's part split by kind of slip (below), each kind with what it means and
  a button to its fix, one line on what to work on when most went elsewhere (Endgames, Plan, Openings), and, once 30
  games have a computer review, **points slipped a game against your opponents**: your big slips' cost a
  game, averaged over 30 games at a time (oldest left, newest right, the values at the edge), against your opponents'
  under the same rule in the same games (par, dashed), with a sentence saying where you stand (under par, over, level,
  and whether it's going down) and *How to read it*. Each game in the list has its points to win back as a small
  pill until it's reviewed; from then on, its mistakes as marks (below).
  **?? becomes !**: a mistake's mark is a small tile, ?? or ?, and once it's won back a green ! takes its place
  (`src/components/SlipMark.tsx`). It turns over in front of you when you solve the mistake the second time in a row
  (after the first, a line says once more on another day does it), and from then on it's the ! wherever the move is
  marked: the games list (up to four marks a game, "+2" for the rest, the points when you point at them), and in the
  game's review the move list, its list of moments and the head of its questions. A symbol of your own on the move
  stays, unless it's ??, ? or ?! too. **Endgames from your games** do the same (`src/components/WonMarks.tsx`): the drill
  says "in the game you played h4 ??", and the ?? turns over as you play it out clean for the second time in a row (after
  the first, the line about once more). A move with both a card to solve and its endgame to play out is won back
  either way: whichever is further along counts.
  The points are measured the way soccer uses expected goals, from the computer reviews' win chances and counted
  after the opening (Lichess's division of the game; `src/lib/winback.ts`). Each game gets three numbers: **points
  dropped** (the best result you had in reach, a win at 70%+ to win or a draw at 40%+ for two of your moves in a row
  with 15 seconds or more on your clock, minus the result), **expected points dropped** (every bit of win chance your
  moves gave away), and **to win back**, the realistic part: only big slips (0.10 of a point or more), not in a
  position already lost, not with under 10 seconds left, at most a point a game. A slip is won back its own way: its
  mistake solved again, cold, twice in a row on different days; at a slip in the endgame, the game's endgame played
  out clean twice in a row (or its card solved twice, if it has one; that drill asks what the result is with best play before each replay, so a separate
  result question isn't needed); and where it has no card to solve (a third mistake, or nothing clear to find), by answering
  its four questions in the review (a reason tapped answers why it isn't ideal, the words under it optional). The app keeps those rules: what you see is when something comes back.
  **A game's numbers are at the top of its review**, in one line: what's left to win back and the one thing that's
  next for it, with a button to do it: "0.42 to win back · 21...f5 comes back tomorrow to solve again (0 of 2)", or
  "13.Qxh7+ is due to solve again now" (*Solve it*), "the endgame from 31.Kd3 is due to play out" (*Play it out*),
  "answer the questions at 24.Rd1 to win it back" (*Go there*); before the review, which slips come back once you're
  done ("8.c3 and 12.Nbd2, the costliest of 4, come back to solve again once you're done reviewing"); and "0.49 won
  back" once it all is. Two mistakes a game come back, the ones that cost most (one in time trouble only when there's no other), and any you marked ? or ?? yourself
  ([tactics.md](tactics.md), "Keeping the pile small").
  Old addresses still work: #/winback opens the Games tab, #/winback/<game> that game's review, and
  #/winback/session Win back (or the Games tab with nothing to solve).
- **The middlegame by kind of slip** (`src/lib/slipKinds.ts`) — "tactics are the fix" for every point lost in the
  middlegame was too coarse, so the middlegame's part of *Where your points went* is split by what kind of slip each
  was, each with its own fix. It's told only from what the computer review stored (its evaluations, best moves,
  second-best scores and lines), never by running Stockfish, over the same last 200 analyzed games.
  **How it's told**: material along two stored lines, the better move's from the position before your move, and your
  move followed by their best line (the review's line at the next position). Each is played out to where it settles,
  the last point within 11 plies (the length the review already reads a tactic in) whose next move isn't a capture,
  and its material (pawn 1, knight and bishop 3, rook 5, queen 9) is compared with yours before the exchange in
  progress: when their last move took something, the material before that run of captures on the square, so taking
  back isn't "winning" a piece. A mate within six moves, in the line or by the evaluation, counts as a line that mates.
  Two points (or a mate) is the line, the same one the review uses to call a missed tactic real; a pawn is enough
  when it goes at once (below). The rules were checked against real games judged by hand (**Checked on real
  games**, below).
  - *Allowed their tactic*: the two lines end 2 points or more apart, yours loses 2 or more, and your move didn't
    start a line of its own (below). Fix: a blunder check before each move (their checks, captures and threats), with
    *Win back*, your game mistakes, each your position before the move with nothing said.
  - *Missed your tactic*: the lines 2 or more apart, the better line wins 2 or more (or mates) while yours loses
    less than 2, and the better move was forcing (a check, a capture, a promotion, or a threat: a piece of theirs
    newly attacked that's undefended or worth more than its attacker, or mate in one threatened) and stood out, 10
    points of win chance above the second-best move (when that isn't stored, it isn't asked, as in the review's missed
    tactics). Two ways to win count too: the second-best about as good, but your move a big slip (10 points or more)
    below that one as well, so you missed both. Fix: *Tactics*.
  - *Miscalculated*: your line loses 2 or more and your move started a line: a capture (not taking back what they
    just took, the expected move), a check or a promotion. A quiet threat whose line fails is *allowed*: what went
    wrong was their reply, not a line you chose. Fix: *Tactics*, writing the line out first (Write the line first, on
    by default; the row says so if it's off).
  - A quiet move that both missed a win and lost material is told by the bigger side: *missed* if the better line won
    more than yours lost, else *allowed*.
  - **A pawn-sized tactic**: when the lines are only a pawn apart, it's a tactic if the pawn goes at once: their first
    reply takes it (*allowed*, or *miscalculated* when your move started a line), or your better move takes it
    (*missed*). A pawn that falls later is left to the slow-squeeze rule.
  - *Positional*: no material between the lines (within a pawn of each other), the slip under 30 points of win
    chance (twice Lichess's blunder of 15; near level about 3.7 pawns), the better move quiet and others about as good
    (the second-best within 10 points): the evaluation sank without a tactic. Quiet here takes in a pawn break that
    attacks a piece (no capture, check or mate threat) and taking back another way (your move and the better one both
    retake on the square they just took on: which recapture is a positional choice). A single pawn lost to a slow
    squeeze is positional too: the lines a pawn apart, your line a pawn down only from its fifth ply on (your move the
    first), the better move quiet and winning nothing. Not when it's a perpetual check: level after your move, with
    their line all checks. Fix: *Positional*.
  - *Thrown win*: you were clearly winning for your rating, before their last move as well, and the move took at
    least half your edge over a level game, whatever the mechanism. A position that became winning only because they
    had just blundered isn't a won position thrown away: it's their mistake left unpunished, told by its mechanism
    (usually *missed*). Fix: *Play it out*, the newest one played out from your game's position (below).
  - **Where the lines don't say** (what would be unclear by all of the above: a win or a loss past the lines, or in
    the king's trouble rather than in material), the side that had one move to find tells it: their reply 10 points or
    more of win chance above their second-best is *allowed* (*miscalculated* when your move started a line), and your
    better move, a forcing one, that far above your second-best is *missed*; with both, the one that stood out more.
  - *Unclear*: everything else, unlabeled rather than forced, each with its reason, shown on the Unclear row (its
    share of the points, biggest first; hover it for what each means): *a forcing move, nothing won* (no material
    between the lines and the better move a check, a capture or a piece's threat: a tactic past the lines, or a
    forcing positional move); *a pawn's worth* (the lines a pawn apart, the pawn not going at once, and not a slow
    squeeze); *a quiet move that stood out* (no material between the lines, a quiet better move 10 points or more
    above the second-best: a positional miss or a tactic past the lines); *a cost that shows later* (no material
    between the lines, but 30 points of win chance or more); *a quiet win* (the better move won material, but
    quietly); *mixed signals* (the lines apart by a little of each); *not the only win* (the better move won material
    by force, another was about as good, and yours wasn't a big slip below that one); *a perpetual check*; *no
    second-best score*.
  - *No engine line*: slips with no line to tell from (a review from before lines were kept, a line that doesn't
    play from the position), striped gray. *Re-analyze the game*, in a review's ⋯, tells them.
  **Checked on real games**: 60 Lichess club games (1400–2100, blitz and rapid), reviewed the way the app's background
  review does (Stockfish 19 lite, depth 10, two lines, the best line's first 12 moves kept), gave 254 middlegame slips
  from both sides; 85 of them were judged by hand with Stockfish at depth 20. The first rules labeled 46 of the 85
  right (left unclear counts as not right), with unclear 48% of the slips; these label 67, with unclear 32%: allowed
  27 of 28 right, missed 15 of 19, miscalculated 6 of 7, thrown wins 3 of 3, positional 15 of 16. What moved it: a
  thrown win needing the win before their last move (in 9 of 15 judged ones, the "win" was their blunder just
  before, missed), miscalculated only for a capture, check or promotion (5 of the quiet-threat ones were really
  allowed), the pawn that goes at once (7 of 8 right), the bigger side, the perpetual, two ways to win, pawn breaks,
  taking back another way and the slow squeeze. Of the 169 slips outside the judged ones, 8 are labeled differently
  from the rules that test recommended (all but the last four of those): checked at depth 20, five of the eight were
  slips and are labeled right, three weren't slips at all.
  **The one-move rule** came later (December 2026): of the 82 left unclear, the 70 not judged yet were judged too
  (quicker calls, from the depth-20 lines, before the rule was tried on them). It labels 40 of the 82, 30 of them right
  (75%, and 70–75% with the cutoff at 8 or 12 points instead of 10), so unclear goes from 32% to 17% of the slips and
  the labels as a whole are right on 96 of the 113 judged (85%; 66 of 73, 90%, before). A second look at the unclear
  ones at depth 16 (1.6 s each) would label 22 more, only 14 of them right, so the review doesn't take one.
  Tried and left out, as the judged games went against them: reading a pawn-sized slip as a tactic by its cost (15
  points or more: of three more labels, all wrong); carrying their line on along the game where the game played its
  moves, joining the line stored at a later move (4 judged slips worse, 1 better: the better move's line can't be
  carried on, so the two lines no longer compare like for like); a quiet move that stood out as positional (none of
  three judged was: two weren't slips at depth 20, one a lost endgame); taking back counted as quiet whatever your
  move (two of four wrong: not taking back at all is a tactical slip). On 400 more Lichess games (June 2024, both
  players 1500–2100, each from both sides) unclear went from 42% of the middlegame's points to 28%: forcing moves with
  nothing won 9%, a pawn's worth 7%, quiet moves that stood out 3%, costs that show later 3%, the rest under 3% each;
  thrown wins from 14% to 5%. To count them on your own games: `npx tsx scripts/slipReasons.ts backup.json` (a backup
  from Settings: your last 200 analyzed games, as the panel; `--all` for every game, `--show <kind or reason>` for
  examples with their positions and lines; with no file, the sample profile).
  **The thrown win overrides the others** in the bar, rather than sitting beside them: a slip from a won position
  costs a result, not an edge, and the job there is different (take away their counterplay, trade, don't hurry), so
  it's its own fix; overriding also keeps the parts adding up to the middlegame's points (beside, every thrown win
  would count twice). Its mechanism is kept all the same, and the check against your tags uses it.
  **Clearly winning depends on your rating**: the same advantage converts much less reliably at club level. The line
  is the advantage players of your rating score 75% from (three games in four), read off Chess Engine Lab's chart of
  White's score by evaluation in three months of Lichess 3+0 games, both players in the same band and at most 100
  points apart (["How the Evaluation and Clock impact Results of Blitz
  Games"](https://chessenginelab.substack.com/p/evaluation-time-score), also on Lichess as jk_182's blog): +5.0 for
  1400–1700, +4.6 for 1700–2000, +4.1 for 2000–2300, +3.8 for 2300–2600 and +3.2 for 2600+, in proportion between the
  bands' middles (1550, 1850, 2150, 2450, 2700) and the end's value past them. For comparison, Lichess's own
  win-chance curve, fitted on games of 2300-rated players ([its accuracy page](https://lichess.org/page/accuracy)),
  puts 75% at +3.0, and grandmasters in classical games score about 87% at +3 (Chess Engine Lab, ["Expected Score of
  Grandmasters based on Evaluation"](https://chessenginelab.substack.com/p/expected-score-of-grandmasters)). So +3
  isn't clearly winning at 2200 in blitz (68%), and +4.5 is at 2300 but not at 1200. It's in pawns, not win chance,
  because the data is: score per pawn of evaluation, by rating, while the app's win chance is one curve (Lichess's,
  for 2300 players). "At least half your edge" is measured on your rating's own curve (Lichess's made as flat as your
  band converts: half at level, 75% at the line), so from the line itself it's a drop to about half of it (+4.7 to
  about +2.2 at 1800), and from a mate, to under the line. Your rating is the one in that game: Chess.com's moved to
  Lichess's scale ([ChessGoals' rating comparison](https://chessgoals.com/rating-comparison/) of players on both: 1200
  there is about 1555 on Lichess, 1500 about 1755, 2000 about 2080), Lichess's and over-the-board ones as they are; a
  game without yours in it is judged at your usual rating (the median of the others), and with no ratings at all at
  Lichess's +3.0. The chart is of 3+0 games: rapid and classical games convert better (Lichess's 2300 curve, from
  rapid, has 75% at +3.0 where 2300–2600 blitz players need +3.8), so there the line is strict and calls fewer thrown
  wins; Lichess's rapid ratings run higher than its blitz ones for the same player, which makes up for part of it.
  **No smaller threshold**: the panel's slips are the big ones already (0.10 of a point or more), and each is told.
  Raising it for the split would mostly drop positional slips, which are small (a pawn of evaluation is 9 points of
  win chance near level), and tilt it toward tactics; and a 2-point material swing costs 11 to 18 points of win chance
  anywhere from −2.3 to +5, so at 0.10 the tactical signal can already show.
  **Against your own tags**: the reasons you tap that clearly say how it went are matched to the kinds, the rest left
  out: in the review's *Why isn't it ideal?*, Missed their reply is *allowed*, Miscalculated and Stopped too soon are
  *miscalculated* (Didn't see it could be your move or theirs, Misjudged it the end of a line or the position, Talked
  out of it says why, not how, and too fast and no time say when); on a game mistake's card missed when solving it again, Didn't see the move is
  *missed* where one move stood out and *allowed* where many moves held (their reply not seen, as on the old "How
  could they punish…?" cards, whose reasons keep that meaning), Missed their defense and the calculation ones
  *miscalculated* where one move stood out (where many held they say how you solved it, not how the game went). The review's reason comes first, else the puzzle's. Over the middlegame moments you tagged so, a
  thrown win by its mechanism, those with no line left out and unclear ones counted as not agreeing, the panel says
  quietly "Matches your own tags on 7 of 10 moments", once there are 10 (fewer, and one moment moves it by more than
  ten points). On the sample profile it's 7 of 10 (the made-up review makes its slips one of each kind, an allowed one
  pawn-sized, and one with no line; three of the tags disagree on purpose).
  **Timing** (`npx tsx scripts/bench/slipKinds.ts`: 200 made-up games with a line in every position, about four of
  your slips in each middlegame, 100 runs, nothing cached): the panel's work over 200 games went from 95 ms to 116 ms
  (the median), telling the slips 16 ms of it; replaying the games' moves is most of both (97 ms). The rules checked
  on real games add about 1 ms to telling the slips (24 to 25 ms, the old rules and the new run in turn in one process
  on a shared machine, where the panel's work came to 190 and 193 ms). The slips are told from the same replay as the
  game's points, and both are kept until its review changes, so that's the first showing only.

- **A better move first** — the review asks at each mistake you haven't looked at yet for a better move before its
  questions: one try on the board (Stockfish's lines are hidden meanwhile, on a phone its box is [one line](board-and-phone.md); *Show it* skips). Your move is **sealed**:
  it goes in a signed envelope and you can write your idea (on a computer the cursor is already there, and Enter opens
  it; on a phone the keyboard's Go does). Moves in your idea are read from after the move you sealed, not the one the
  game went on with, and so are the answers to *Why is it better?* from after the better move. *Take it back*, or another move on the board, changes it. *Open it* shows
  your move and Stockfish's side by side with what each is worth. The engine's move, or one that gives back less than
  5 points of win chance (as when the mistake is solved again), counts as found: the questions are then about your
  move, with your idea already the answer to *Why is it better?* A miss doesn't hold you up: one gray line names the
  stronger move, the questions go on as usual (your idea isn't kept, it was about a move that doesn't work). If Stockfish doesn't answer, the move stays sealed. One you leave
  sealed waits on that device, and Home says *Adjourned* under Your games. A move played with the review's pane closed
  is an ordinary side line, not a try. Settings → Training → *Find a better move before the questions* turns it off.
  (`src/services/sealedMoves.ts`, `src/components/SealedMove.tsx`)
- **Play it out** (`#/playout`, `src/pages/PlayOut.tsx`) — play any position on from where it is, against Maia (the
  moves people of a rating play) or Stockfish: a rare line you want a feel for, or a winning position you don't know
  how to win. It's in the review and in the opening builder: ▷ under the board on a computer, *Play it out* in ⋯ on a
  phone. A line you're trying counts: it starts from the position on the board. You play your own side (the chapter's
  color in the builder).
  - **Who you play**: Maia at your rating, 200 under or 200 over it (every rating is in ⚙; they're Lichess blitz ones), or
    Stockfish's best moves. The pick is kept, and syncs. Maia's first game on a device downloads it (5.3 MB).
  - **While you play** nothing says how it's going. Take a move back, start again, or *End it here*. It ends by itself at
    mate or a draw, or when it's decided: two of your turns running with a side 7 pawns up (from a start that was
    already over 4.5, 3 pawns more than that). *Play on* goes on from there.
  - **At the end** the board shows where it slipped: the move that cost you the most (10 points of win chance or more), yours in
    red and Stockfish's in green, with the evaluation before and after it (+1.4 → +0.2). *Again from move 23* starts
    there; your other mistakes are a tap away; *From the start*, and *Go over it* for all of it on the analysis board,
    where both sides' moves have Stockfish's ??, ? and ?!, as in a game's review (point at one for the numbers and the best
    move). Moves you try there have none.
    Nothing is saved but the time.
  - **How well Maia plays a whole game** (played on from 78 Lichess games of June 2024 between players rated 2000–2250):
    it gave away 4.2 points of win chance a move in middlegames and 3.0 in endings, where the people in those games
    gave away 4.4 and 2.9. It blunders big a little more often than they did (4.8 a hundred moves in middlegames, not 3.4;
    3.2 in endings, not 2.4). For that, moves that players there rarely choose are left out: under 5 in 100, or
    under 15% of the likeliest one's share. With a queen it mated a bare king 7 times in 8 (one stalemate), with a rook
    8 in 8. At 1500–1600 (12 games, a small sample) it was a bit stronger than the people were. (`src/lib/playOut.ts`)
- **Rematch** (`src/lib/rematch.ts`, `src/components/RematchCard.tsx`): a game you lost after being clearly better (70% win
  chance or more) offers one at the end of its review: *You were winning until move 16. Play on from there, against a computer
  at their rating.* It's Play it out from the last of your moves that let it go, against Maia at your opponent's rating (on
  Lichess's scale; another pick holds for that one game), with no taking back. Not won, the green button starts it again; the
  move that slipped is a tap away. Won from the start, the game keeps it: *Rematch* beside *Lost* in your list, and *Rematch
  won* in the review. Nothing is due and nothing counts it: a game lost on the clock while still ahead (whatever dips there were on the way), or never better, has none.
- In a long run of puzzles (more than 30, such as all your game mistakes due at once) the track over the board is one
  bar, a stretch per run of results, instead of a tick each.

[← Back to the README](../README.md)
