# Tactics

Puzzles, and the mistakes from your games as puzzles.

- **Tactics** (puzzles) — the tactics third of the 1/3 rule (tactics · your games and their review · study). The
  Tactics tab opens on its home: today's puzzles and one **Start**. Under the title, a switch picks the kind
  of session (remembered): a **block** (*Block of 10*: the puzzles you missed that are due first, then new ones
  at your level) or a **run** (below). *Puzzles you missed* is a row of its own, for a block of only those; then
  this week's tactics time against its share of your week, your settings (connecting Lichess, for puzzles at
  your Lichess rating, is in them) and history. Your games' mistakes are on the Games tab (*Win back*: how many are due, *Start*, and the
  reviewed games whose mistakes aren't cards yet); a kind with nothing due today says when the next one comes
  back. A block keeps your place: leave it for another tab (or reload) and its address
  (`#/puzzles?go=…`) opens it on the same puzzle, with the line you'd written and the time on it. Puzzles
  already in your history aren't dealt again, and a block has each puzzle once, after a reload too (without Lichess connected, Lichess sends the same ones each
  time: further ones are asked for, and if you've done them all it says so).
  New puzzles come from Lichess: a healthy mix, from your own openings, or by theme. They come as a **run**,
  survival style rather than a set number, like Lichess's Puzzle Streak and Chess.com's Puzzle Rush: Lichess's own
  streak of puzzles, from beginner level (about 1000) up, harder with every one, a miss or not; your misses end it
  (three by default; Tactics settings: 1, as in Lichess's Puzzle Streak, to 5), and nothing else: it goes on as long
  as you keep solving, like Puzzle Rush's survival and Lichess's streak (past the end of Lichess's streak list, on
  with its hardest puzzles rather than starting easy again). Nothing else is mixed in,
  and it doesn't count toward your Lichess puzzle rating (as on Lichess). There's no clock to beat: Studer's objection
  to Puzzle Rush is the try-and-error its time pressure brings, so your time per puzzle (5 min by default; Nate Solon:
  5–10 minutes) stays a quiet clock, past it a nudge (never a penalty), and each puzzle gets solved properly. The bar
  names each puzzle's level (Beginner, Intermediate, Advanced, Expert, Master; with its rating when ratings show) and
  has a dot for each miss left. A **combo** counts clean solves in a row (the whole line right the first time, within
  your time per puzzle; a soft pass or a slow solve neither adds nor breaks it, a miss does), shown between puzzles, not
  while you solve; every 5 in a row give back a miss you've lost (up to the number the run began with), and a combo
  of 5 or more that breaks gets a calm line, nothing more. Until the run's first clean solve the combo line is
  empty (its room is kept, so the board doesn't move when it appears), and it's the same height whether it says
  "Combo" or "Combo 3". Only the best this run is kept: no record to chase. Leave
  in the middle of a run and it's kept on the device: Home's *Resume* (or Tactics) picks it up where you were the
  next time you open the app, the puzzle on the board included (a block is kept until the next day); picking the
  other kind on Tactics (a run while a block waits, or a block while a run does) starts that one fresh. With no
  connection, a new run or block says Lichess couldn't be reached and that nothing is lost, with *Try again* and
  *Puzzles you missed (work offline)*: those are kept on the device. Or pick **Block** on the switch instead: a set number at your level
  (Tactics settings: 3 to 30, or just one), then a short break, your misses and a step easier or harder if that's off.
  A run ends with the hardest
  puzzle you solved, how many you solved in time, and a card for each miss: the position, what you played there (your games) or the
  puzzle's rating and themes, the answer, your time and why you missed it, and a link to the game or the
  puzzle. By default you write your line to the end before anything is checked, without
  moving the pieces (Studer: "any solution not written down until the end is not correct"): the board stays
  on the puzzle while you tap or drag a move as things stand in your line (a move that isn't legal there says so, and
  when it's the king that stops it only the kind of mistake: "it would leave White's king in check", or "the king is
  in check there", never which piece pins or checks; finding that is the visualizing). A slip in the move you wrote
  last is put right without *Take back*: tap (or drag) that piece again, on the square it moved from, then where
  it goes instead. Your line shows as
  numbered arrows along a color gradient (yours amber, theirs blue, equally light at each step), all equally thick, the latest at the bright end and the least see-through; other replies are optional branches ("same answer to every king move / every other
  reply" in two clicks). If Lichess's line goes another way, it's played to that reply and you answer it on
  the board: find the rest and it's a soft pass (✓~), a wrong move a miss. Move-by-move solving instead is
  "Write the line first" turned off in Tactics' settings or ⚙ on the puzzle's bar (Write first is the default). Afterwards the puzzle is a small study: the game from move 1 with the players'
  names, titles and ratings, Stockfish (at the top, where every board has it: on a phone the row above
  the board; on a computer the top of the column beside it), any move you like. After a miss: one tap for why (didn't see the
  move · missed their defense · miscalculated · didn't calculate far enough · misjudged the end · rushed), then you replay the solution
  yourself — your moves, their replies played for you, a hint arrow when you go wrong — before the next
  puzzle; doing it sticks better than watching it. The missed puzzle then comes back the next day to solve again cold,
  mixed into your blocks and never rated; solved once within your time, it's done, and missed again it's back the day
  after. Your own games' mistakes come back too (Nate Solon's spaced review of the
  positions where you went wrong), the next day and then 3 days later, done once solved twice in a row: "Done reviewing"
  a game turns **the two that cost you most** into cards (`src/lib/comeBack.ts`), and any move you marked ? or ??
  yourself, which counts as one of the two. The rest stay marked in the game. Only real
  mistakes count: a move that cost at least a mistake's worth of win chance (two pawns given
  back at +9 changes nothing), wasn't the engine's own move and wasn't made in a position already lost (about
  −2.3 or worse with best play, where every move loses), or one you marked ? yourself. Your game
  mistakes come in blocks too, as the first part of the Games tab's *Win back* (your block size, at least 5;
  "Another block" at the end while more are due), the costliest first, without the breathers, and time there counts as reviewing your
  games. One game's slips, from the line at the top of its review, come all together.
  **New puzzles that lean toward your mistakes.** About a third of a block's new puzzles (3 of 8, never the first) are the
  kind your games ask for (`leanOf` in `src/lib/slipPattern.ts`): defensive ones when you allow more tactics than you miss, long ones when
  you miscalculate more. Tactics says how many and why before you start (*3 of the new ones are defensive: in your games you allow more tactics than
  you miss*), but not which: the puzzle itself says so only once it's solved. It goes by your last 60 days of
  reviewed games (at most 100), and needs 15 such mistakes before it says anything; when it's your own tactics you miss most, the usual mix is
  already the right one. It trains the kind of thinking that failed; whether that carries over to your games isn't known. Runs and themes you picked yourself aren't
  touched. Tactics → Settings → *Lean toward the mistakes in my games* turns it off.
  **A mistake you'd made before asks for a few of its kind** (`Wish` in `src/lib/slipPattern.ts`): a review that says *You've
  missed a mate before* sends three mates into your next blocks, before the lean above (forks after a missed fork, a piece to
  take for free after a missed one, defensive ones after walking into something). About every third puzzle, never the first, also while a block is only
  missed ones. Tactics says so before you start (*3 new ones are mates: in your games you missed a mate again*); any puzzle of that
  kind you do counts, and after a month it's dropped. A run stays Lichess's own streak, so with one picked Tactics says they wait
  for a block (*Your 14 to solve again and 3 mates wait for a block*). It's kept with your settings, so a review on the phone counts for a
  block on the computer.
  **Keeping the pile small.** Two of a game's mistakes, one solve for a puzzle and these three are there because
  the pile only grew: a month of missed puzzles and about three mistakes a game came in faster than anyone solves each
  of them twice. While more than 30 missed puzzles wait, the Tactics page opens on a block and the block is only those (new
  ones come back after; *Run* is still a tap away for that visit), and Home's Tactics part starts the same block. Their
  row says how many came in this week and how many left. And with more than 60 due, puzzles and game mistakes together,
  the row under it offers a **clean start** (`src/lib/cleanStart.ts`): it keeps the 40 that cost you most (your games'
  mistakes by the win chance they lost, two of a game at most, then the puzzles you missed last) and the rest stop
  coming back. It says what it would keep before you tap it. After it, the row says what's still to solve and where (your games' mistakes are
  on the Games tab, in *Win back*). Nothing is deleted: for a week it also has *Bring them back*,
  the mistakes stay marked in their games (won back by answering their questions there), and a puzzle missed again comes back as ever.
  Each position comes straight after the last: a card's solution (below) takes about five searches to
  work out, once per card, so the next few are worked out in the background on the review's own Stockfish while
  you solve (and the first ones already when the Games tab shows them due). Only a position solved
  quicker than the next could get ready waits, with *Getting the next position ready…*.
  **Every card is put the same way**, whatever the mistake was: your position before the move, "Your move, as in
  your game vs … (move 17)", and nothing said about what's there. In a game nobody tells you there's a tactic, or
  that something hangs; a card that asked for "the better move", or "How could they punish 17.Qa4?", said one or
  the other. **Any move that holds counts**: Stockfish's, or one it rates no worse than an inaccuracy next to its
  pick (the review's good-guess margin: 5 points of win chance, `GOOD_GUESS`), and the verdict shows both
  evaluations. **Quickly**: while you think, Stockfish already looks at the position (its four best moves, deepening
  to depth 20), and once that's at depth 14 a move is judged from it at once, whether it's among those moves or worse
  than all of them; else (Lichess's cloud when it has both moves) Stockfish compares just your move and its pick, as
  deep as it gets in 1.5 seconds (on a slow device, on to depth 14). Timed in the dev server (a computer's Chromium,
  the sample profile, 20 tries each, from *Check* to the verdict): a move a second after the card shows, 44 ms
  (median; at most 1.6 s, when it wasn't among those four nor worse than them), and 43 ms with a reasonable move
  (Stockfish's second to fourth); after 8 seconds of thought, 42 ms; your game's move again, 35 ms. It used to wait
  for depth 20 every time: 4.3 s right away (median of 15, at most 18 s), 2.9 s after 10 seconds of thought (median
  of 9, at most 5.7 s).
  **The replies you must have seen**: a game card's solution isn't one line but the main one and up to two more
  (`src/lib/solutionTree.ts`). After 20...Bxd3 both 21.Qxd3 Qxf6 and 21.gxf4 Bxe2 are part of it. A reply of theirs is
  in it when it's about as good as their best (5 points of win chance), or a forcing one however Stockfish rates it (a
  piece of yours taken for less than it's worth, a check you can't answer by taking the checker, a pawn queening); and
  you then have exactly one answer, every other move giving back a mistake's worth (10 points) of what the solution is
  worth, and none of them still clearly winning (about +3); and that answer isn't simply taking the piece that just
  moved there; and no other reply in it has the same answer (21.cxd3 is met by 21...Qxf6 as well, so it isn't asked).
  Each line goes on as long as your next move is the only good one, as on Lichess, so a check that only works with its
  follow-up (25...Qb1+ 26.Kh2 Qf5) asks for both. About three cards in four have nothing more to find after the first
  move, and stay one move long. Checked, every line you wrote against one of these is graded, and a wrong answer in
  any of them is a miss (with both evaluations). One you didn't write, or stopped at, is played on the board for you
  to answer on the spot, one after another (a soft pass). Nothing says before you answer how many there are, or that
  there are any. A move that isn't the solution's further on in your line is judged by Stockfish before it's called
  wrong: if it holds, it counts. The verdict names what was checked ("Right: 20...Bxd3, and your answers to 21.Qxd3
  and 21.gxf4"; "Stockfish found no reply to it that sets a problem, so only this move was checked"), all the lines
  are in the move list, in green, to step through, and *Replay the solution* goes through each. Solving move by move,
  only the main line is asked; the others are shown after.
  **What Lichess leaves out** (off by default: *Ask what Lichess leaves out*, in ⚙ on the puzzle's bar and in Tactics'
  settings; `src/lib/puzzleExtend.ts`, `src/services/puzzleExtra.ts`): Lichess asks for one line, against the one reply it
  picked. With this on, a Lichess puzzle (new, or one you missed) goes on once it's solved: the board goes to another reply
  they could try, or to the move after Lichess's last, and asks what you play. The puzzle's result is already in by then
  and stays as it is, for Lichess too: a wrong move only says to try again, *Show it* gives the answer, and *Next* is
  there all along. What you'd written already isn't asked again. After a miss the lines are only shown, and only Lichess's
  is replayed. In the move list Lichess's line is green and what was added a paler green, with a line under it saying so.
  The lines are the ones a game card would have (above), worked out in the background while you solve (about 8 seconds of
  Stockfish for the middle puzzle; the next puzzle's too), at most two. Most of what that finds isn't worth asking: Lichess
  picks the toughest reply, so the others are mostly answered by taking what's hanging. So a line is only asked when Maia
  says that fewer than two in three players at your level find an answer in it, as far as the last such answer, and
  when Stockfish at depth 20 still has it as the only good move. Not ready at the verdict, nothing is asked and the lines
  are only shown when they come. On real puzzles rated 1600 to 2600 (Lichess's open database), for a player at 2100: every
  critical line would have added something to 64 of 145 puzzles, and in the middle case 84% of players at that level find
  its hardest answer; asked this way it's 28 of 163, one in six, with one or two more moves of yours each
  (`scripts/bench/puzzleExtend.ts`).
  **A miss shows what they'd have done**: your game's move again is a
  miss without asking, and so is any move that doesn't hold; then the board stays on your move, and the words name
  their best line after it (as far as it wins something, three of their moves at most: "They'd answer 17...Nxe4 18.Bxe4
  Qxe4"), with Stockfish's move in green. Nothing plays by itself: their line is in the move list, and → steps through
  it at your pace. When Stockfish doesn't answer (offline, or it won't start), nothing is scored: it
  says so, your line stays, and you check again, as Positional's test does. **The kind comes after you answer**,
  never before: what you played in the game (and, where many moves held, whether they found the punishment), with
  a link to it, then what kind of slip it was in the game, the Games tab's kinds ("In your game this was: Allowed
  their tactic (17...Nxe4 won a piece)"; `src/lib/slipReveal.ts`). A review from before lines were kept gets them
  from Stockfish first, kept with the game, so the Games tab tells that slip from then on too. When it can't be told
  (an unclear one, or no engine line), nothing is said. Then what you wrote
  about the move when you reviewed the game (the three whys and *next time I will…*). The moves in what you wrote are
  links: hover one (tap it on a phone) and the board darkens and shows that position.
  **Then their tactic**: once you've found a better move, *Now find their tactic* puts your game's move on the board
  and asks for their side's answer to it, as a puzzle of its own ("Now their move: find how they could punish
  17.Qa4"; `src/lib/theirTactic.ts`). Your move in the game is named only then, and the kind of slip and your own notes wait
  until this step is over, since they'd give it away. Any move of theirs that punishes about as well counts. It isn't scored:
  the better move is what wins the position back. The step comes only when their answer wins something (a slip that
  just made your position worse has no tactic to find), when you found the better move (a miss plays the punishment
  for you), and when Stockfish has worked it out by then, on the review's own Stockfish while you solve.
  **Cards made before**, which asked for the punishment from the position after your move, are put the new way the
  first time Win back (or the Games tab) opens, with everything they've done kept: when they're due, solved in a
  row (won back at two), why you last missed them. Their punishment stays with them, for a miss with your game's
  move to play. Each is stamped a millisecond after the copy it came from, so it takes that copy's place on your
  other devices while anything done to the card there since is newer still and wins (and is put the new way in turn). The Tactics tab
  shows why you miss most often, with what to do about it, and how many cards are coming back. Blocks of
  puzzles to solve again guard against tilt: a bar under the block's name has a piece per puzzle (solved, missed,
  this one, to come) that shares the width, with the count solved and missed beside it; your rating stays hidden
  until the block ends; three misses in a row, or a quick miss right after a miss, bring up a breather (a run needs
  none: three misses end it, and it starts easy after each). *End early* in the bar (in ⋯ on a phone) ends a block or a run before its
  end, but never in the middle of a puzzle: asked for during one, the puzzle on the board is finished first (solve
  it, or show the solution: a miss, back to solve again), then the block ends, so a hard puzzle can't be skipped by
  ending. A reload brings back the same puzzle, and starting another kind of block over one that's on the board
  counts it as a miss, back to solve again: a puzzle shown is a puzzle answered. With Lichess connected they're picked around your
  Lichess puzzle rating and, if you let them, count toward it. Every puzzle is kept in your history with
  the time it took (synced), for the balance of the three. On a phone a block is one screen, like training,
  in the frame every exercise shares ([the board](board-and-phone.md)): its bar ("Tactics · 3 of 10", with the way
  back to the home, a run's misses left, and ⋯: the day's three parts, End early, and how you solve: write the line
  first, the arrows, your time per puzzle, which thumb; the badge of a puzzle you missed or from your game, or a run's level, sits over what to do), the board as big as the screen allows (your clock in your
  player strip), the move strip under it or, where there's room, beside it (a wheel, as in the builder: a flick back through your line stops at the puzzle's position, and scrolling again goes on into the game), the feedback sheet with what to do and your line, and the buttons
  where the board layout puts them (Settings → Board): named in a bar along the bottom with the arrows, Check with
  Take back beside it and Solution at the far end; in Compact, Take back and Solution as small icons at the strip's end and
  Check only as the big button at the sheet's foot. "Show the
  solution?" takes their place while it asks. **Between two moves? Write both**: when a position has more than one
  move of yours, Check asks *Which one is your answer?* (a button per move, in the order you wrote them) and scores
  only that one, and the others stay in your analysis. It asks at every such position in your answer, right or wrong,
  so the question gives nothing away. In Compact the main button of the moment is full width at the
  sheet's foot, where the thumb is: once your line has a move the instructions give way to **Check my line ✓**
  (it's nowhere else: a ✓ by the strip as well was pressed by accident while turning the wheel), then *Next puzzle*
  or *Replay the solution*. On a computer the board is as big as the window allows, and beside it come the moves,
  the step buttons under them and the sheet right under those, with Check, Take back and Show solution (then Next
  or Replay) in its row, right under what to do or how it went. The whole
  how-to (on a computer under the buttons) is for the first puzzle of a sitting (six hours, kept on the device, so a phone reloading a page it put
  away doesn't bring it back mid-block); after that what to do is one line, "White to play · write your whole
  line, then check it", with ⓘ for the rest, and after 20 lines checked (synced) it's always the one line. On a
  computer: Enter checks your line, then goes on to the next puzzle (or Replay the solution); ← → step, Home and
  End go to the puzzle's position (once it's over, the game's start) and your line's end, Backspace takes back a
  move, s asks to show the solution, and ? lists the keys (the page behind takes none while the list is open). After a miss the box
  shows the solution first, then why you missed it (six choices, two rows); the end of a block or a run
  is [the end of every session](home-and-plan.md), its buttons at the bottom too. **Nothing moves at Check**: the board
  keeps its place and size, *Next puzzle* or *Replay the solution* is where Check was, and the rest comes in around
  them. **Stockfish's box is at the top from the start** (a phone: above the board; a computer: first in the column beside
  it), as in the builder and a game's review: it says *Hidden while you solve*, searches nothing, and its lines come up in it once the
  puzzle is over (not while you replay the solution or look for an only move). On a phone the box is one line until then, so the board is that much
  higher: at Check nothing moves, and the board comes down, the same size, when the lines come up. Their room comes out of the board's: with 2 lines
  the board stays nearly as wide as the screen, with 5 it's about 300 px with the move strip beside it (⚙ on the box sets how many; drag
  the grip for a bigger board). The sheet under it has how it went, why you missed it and your line (Take back and
  Solution stay by the strip, grayed out); on a computer the reasons and your notes are under the buttons. Your games' mistakes work
  the same way.

With **Hide ratings** on (Settings → Training → Ratings, the default), puzzles' ratings, your Lichess puzzle rating and its
changes aren't shown; puzzles are still picked and counted the same way.

[← Back to the README](../README.md)
