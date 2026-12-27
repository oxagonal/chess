# Endgames

The endgames worth knowing, drills against perfect defense, and endgames from your games. The page opens on a line
("A short core until you can play it cold, then real endgames") and *How it works* for the rest.

- **Endgames: learn a small core, then play real ones** (from a look at how Naroditsky, Solon, Studer, Toth and the
  classic endgame authors say to study them: read, solve, then play it out against resistance with a clock).
  The classics marked **Core** are the ones you can't play without (the basic mates, opposition and key squares, queen
  against a pawn on the seventh, Lucena, Philidor, Vancura, short side / long side, rook against pawn); once they're
  all learned the page says so, and review gaps grow past two months (1, 3, 7, 21, 60, 150, 365 days) so theory is
  kept up, not drilled forever. A drill you've played before asks first: **what's the result** (a win or a draw for
  the side to move; the card and the title don't give it away) and, for a classic, **which method** (pick it out of
  three, the same kind of endgame first). A wrong answer means it comes back tomorrow, but you play it out anyway. Leave
  before you've said it and it's asked again when you come back.
  Once a drill has 2 clean finishes in a row it's played **against a clock** (a minute plus 3 seconds a move, 2½
  minutes for the long ones, 4 for practical ones; it runs only on your move; out of time, play on, but it comes back
  tomorrow; can be turned off). **Trade or not** drills ask whether to go into a pawn ending (one where trading rooks
  wins, one where it throws the win away). **Practical endgames** (more than 7 pieces) are played against Stockfish, by
  default its best moves (the most testing defense); or at about 1400 to 2400, where it plays one of its top four
  moves no more than a little worse than its best (never a hung piece or a skipped recapture, and its best once
  the position is decided), not Stockfish's own strength limit, which now and then hangs a rook. Judged by the result, not move by move: converted
  once it's clearly won (+5 for two of its replies) or down to 7 pieces with the tablebase saying it's won; held after
  20 moves about level; slipped once the edge is gone (under +0.8 for three replies) or it's lost; Show a move
  (Stockfish's best), the idea, or Take back count as help. They come from your games the computer has reviewed
  (in the background or by you): an endgame (pieces worth 20 or less, both sides) where you were clearly winning
  (+2.5) and didn't win, from the move where it stopped being simple (under +1.2), or one about level that you lost.
  The tablebase check of your games also catches positions you **resigned** that it says you could hold, and **draws
  agreed** in won ones (a game lost on time isn't one). They're your games' part: they come due in the Games tab's
  *Win back* (after your game mistakes, 3 a day at most, fitted to Home's Time today), count toward Today's games
  part and not its study part, and Next in one of them goes on with that session. A position from your game says how long you had on your clock
  there, and after the try asks **what went wrong and what the plan is**: your note is shown before you play it next
  time. **Your positions**: add one from a video, a book or a lesson (*+ Add a position*): paste a FEN, a Lichess
  analysis link or a PGN from the position, or set it up on a board (pick a piece, tap squares); say what the side
  to move should get (with 7 pieces or fewer the tablebase checks it); a name, the video's link (its time shows on the
  card) and the idea in your words (shown as the hint); and the moves shown, if you like: you guess your side's moves
  through them first, then play it out. With 7 pieces or fewer it's a tablebase drill, with more a practical one.
  Edit or delete it from the drill. **Do endgames decide your games?** At the bottom, from your last 300 reviewed
  games of three months: how many got to an endgame, how often the move that cost you most came in the endgame, and
  how many clearly winning endgames you won, with a button to make endgames your study focus when they cost you
  points (Studer and Solon: a personal decision, by whether your games are decided there). Time on your own games'
  endgames counts as reviewing your games on the Plan tab; the rest is study.
- **Endgames** (Study → Endgames, also linked from Plan; counts as study) — the endgames worth knowing cold (the basic mates,
  king and pawn: opposition, key squares, outside passed pawn; queen against a pawn on the seventh, and holding
  the draw with a pawn on the a- or c-file (the corner and stalemate; mirrored, the h- and f-file); Lucena,
  Philidor, rook against pawn; Réti's and Saavedra's studies), played against perfect defense: Lichess's tablebase
  knows every position with up to 7 pieces, so a move that lets the win or the draw slip is caught at once, with
  the moves that kept it. A winning move that keeps it says how far it left mate against the fastest ("DTM 18
  (the fastest was 14)", in half-moves; DTZ with 6 or 7 pieces, where there's no DTM). After a slip, take it back
  and try again; a hint, or an arrow for a move, if you need one; or give up and see what kept it. Stuck? **Show me how**: the tablebase plays both sides from where you are, a move at a
  time (pause, step back and forth), with the idea beside it; then try it yourself from there. To see *why*,
  the **Analysis board** takes the drill's position and your moves so far, in the same studio as the builder
  and the game review, with everything where the builder has it: Stockfish at the top, the moves under it, and the
  tablebase where the builder has its explorer (on a computer the board on the left and Stockfish, the moves and the
  tablebase stacked beside it; on a phone Stockfish above the board and the tabs Moves and Tablebase under it, opening
  on the tablebase): move for both sides and branch off anywhere, with the same Tablebase panel as a game review (every
  legal move in a table like the explorer's, grouped into the ones that win, draw and lose, your game's move marked,
  what the last move did, and each winning or losing move's DTM and DTZ:
  half-moves to mate, known up to 5 pieces, and to the next capture or pawn move, known up to 7. The best
  of a group is starred: the fastest mate, or the lowest DTZ when there's no DTM, or the longest a lost
  position holds out. "What are DTM and DTZ?" explains them), Stockfish's lines and
  the move tree; *Back to the drill* carries on where you were. After a slip, **See why** sits beside Take back
  (on a phone too, not under Help): the board opens on the position before your move, your move marked in the
  tablebase's list beside the ones that kept it, and *Try again* comes back with it taken back. Once a drill is
  done, **Go over it** opens the same board. **Try from here** carries the drill on from the analysis board's
  position, on your move while the goal still holds (before you're done it's help; once done, it's practice and
  the drill's result stands).
  Every try is kept (`src/services/endgameTries.ts`; synced, in backups), and the analysis board has a **Your tries**
  tab (beside the Tablebase; it opens on it once a drill is done): your tries apart, newest first, and in each
  your moves marked inaccuracy ?!, mistake ? or blunder ??. In a drill against the tablebase those are the moves
  you took back, judged as you played them (a win thrown to a draw is a mistake, to a loss a blunder; a third
  repetition a mistake); in a practical endgame from your games, every move of yours is judged once it ends, by
  the tablebase with 7 pieces or fewer and otherwise by Stockfish (the win chance it lost). Tap a move to see its
  position on the board (a move you took back is shown in red beside it). At every mistake and blunder come the
  four questions, as in a game's review (why you played it, why it isn't ideal, why the better move is better,
  next time I will…), saved with the try, and the lines you try on the board are kept with it too.
  Help of any kind (the analysis board too, before you're done) means it comes back tomorrow. The other side
  defends perfectly, on the tablebase's word: it never gives up a win or a draw it has. Losing, it holds out longest: the
  longest way to mate (DTM), which Lichess has up to 5 pieces. With 6 or 7 it only has DTZ, the moves to the next capture or
  pawn move, and with a pawn ready to be pushed every losing move counts the same there; the defender once gave its
  bishop away to a fork that way, into a won pawn ending. So where the tablebase can't tell its moves apart
  (`wantsEngine`), Stockfish says which are the most stubborn (0.6 seconds, the moves within half a pawn of its
  best; without it, within 2 seconds, the longest DTZ as before). When the other side has several equally good moves, it plays the one that leaves you
  the fewest moves that keep the result, without giving material away (in a draw, every drawing move counts
  as equally good, so the side trying to win doesn't just hand over a piece for a pawn). A win is done at mate, or once you promote, or their king is alone
  against your queen or rook that they can't take, with the win intact (a promotion they can take at once plays on, as does a bare king against a bishop, a knight or pawns:
  the pawn has to queen, and stalemate is never far; a stalemating move says so); a draw once you've held it for 10 moves, it's drawn, or they no longer have enough to mate
  you. When you're winning, a move that brings a position back a third time (or lets their reply do it) is a
  draw, so it's a slip, with the moves that keep the win without repeating; a second time gets a warning. The
  50-move rule counts too, and a slip because of it says so. Your own games join them: those of the last six months that got down to 7 pieces are checked against the
  tablebase (in the background, one question at a time, and never while you're playing a drill; the result can
  only drop on your own moves, so halving the endgame finds the first slip in a handful of questions, not one per move; the games are
  read a few dozen at a time, and one that never gets to 7 pieces is remembered on the device and not read again; if a check is cut
  off while it reads, the next one waits for you to tap Check them now), and where you
  let a result slip you get the position before that move to play again; what kept it there stays hidden until
  you're done. Each drill comes back spaced (1, 3, 7, 21, 60, 150, 365 days), tomorrow after a slip or help; synced.
  The first time a classic drill is the textbook position; after that it's set up another way, so you learn the
  idea and not one position: mirrored, moved along the files, with the colors swapped (you play Black), or with a
  rook or king elsewhere on its line, and the mates with their pieces anywhere. Each new position is checked with
  the tablebase first (the same result, a move that would let it slip, and the mates far enough from mate), and the
  hint's squares move with it. **Another position** deals a new one; **Textbook position** goes back.
  The page opens on what's next (its position, what to do, and one button for everything due), with how many
  you've learned and how many are due; chips jump to each section and fill with its progress. *From your games*
  and *Your positions* say in a line what's there (none yet, or their cards; which games' endgames come is one tap
  away), and each group of the classics is one line (its name, how many are learned, its bar) until opened: the
  group of the drill up next starts open, and a chip opens the group it jumps to. Every drill
  is a card with its position, the side and the goal (win, draw or mate), and where it is: due, new, or a pip
  per clean finish in a row and when it's back.
  A drill has its own address (`#/endgames?drill=…`; `?drill=next` plays the next one due): leave it for another
  tab, or let the phone put the page away, and it opens where you were: the same position, your moves and
  what had been said (kept for the session). On a phone a drill is one screen, like a puzzle, in the frame every
  exercise shares ([the board](board-and-phone.md)): its bar on top (‹ Endgames, "Endgame · Lucena", the clock, and
  ⋯ with the day's three parts and the settings: the clock for drills you know, how Stockfish defends a practical
  one, which thumb; on a computer the day's parts and ⚙ in the bar), the board, your moves so far under it (where other boards have the move strip), the
  feedback sheet with what's happening (in Compact the main button of the moment full width at its foot), and the
  buttons where the board layout puts them (Settings → Board: small icons at the end of the moves in Compact, along
  the bottom in the others): Take back or Next, **Help** (Show a move, Hint, Show me how, Analysis board) and ⋯
  (Next drill, while you play; Give up, Start again, Another position); once a drill is over there's
  one button on: opened from Today, today's next step, with what's done and what's next said above it (one of today's
  Win back goes on with that session); opened from the list, the next drill; while it's shown how, back and on, Play
  and Try it yourself (on a computer, back and on are the move buttons under the moves beside the board). In a practical endgame
  Take back sits beside the main button, as everywhere, not under Help (it still counts as help).
- **Watch and solve** (Study → Endgames → Watch and solve, `#/watch`): an endgame series, or any other lesson on your video list, played in the app beside a
  board, the video stopping at each position for you to solve before you see the answer. The list has the series, each
  episode's positions as little marks (solved, missed, still to do) and where you left off; its one green button goes
  on from there. In an episode YouTube's own player is on the left and a board on the right follows the video (move a
  piece on it to try something; *Follow the video* puts it back).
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
  - **More lessons**: every other video on your list whose speaker asks you to solve something, those you've started first,
    then the last read, with a box to find one by its title or channel. Only their names are on every device: a lesson's
    positions come over when it's opened on the computer with the program, and sync from there.
  - **Where the videos come from**: a program on your computer that reads them (Settings → Videos), given the series'
    playlist. Without it, add a video by its address and set its positions up by hand. What's been read syncs, so a phone
    shows the series too. The time counts as study on endgames; a playing video keeps the clock going.

[← Back to the README](../README.md)
