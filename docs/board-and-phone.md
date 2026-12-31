# The board, the studio and phones

Things every board shares (material, piece icons, Stockfish, the buttons under it) and how the pages work on a phone or in a narrow window.

- **Where things are**: the same kind of information in the same place on every board, so you know where to look.
  - **Stockfish** at the top: on a phone its row above the board (the evaluation, the lines and the depth), on a
    computer the top of the column beside the board (the studio's Engine pane). Puzzles and your games' mistakes
    are solved without it: its box is there, saying so, and its lines come up in it once the puzzle is over.
  - **The moves** right under the board on a phone (the move strip; in an endgame drill, its moves so far), and on a
    computer under Stockfish (the studio's Moves pane) or in the column beside the board.
  - **The explorer** (the builder, a game review): the tab after Moves on a phone, the pane under the moves on a
    computer. In an endgame the **tablebase** takes its place, in the same slot, in the explorer's color and as a
    table like the explorer's: on the endgame analysis board (Moves, then Tablebase; it opens on the tablebase) and in
    a game that gets down to 7 pieces.
  - **Notes** go with the moves: in the move list in the studio, and with what to do in training (a missed move's
    note), never under the board.
  - **What to do and how it went**: the feedback sheet (below), under the moves on a phone, right under the moves in
    the column beside the board on a computer.

- **One frame for every exercise** (`src/components/ExerciseFrame.tsx`): puzzles, your game mistakes, opening
  training, the endgame drills, and a game's review opened from Today, look the same around the board, so you never
  have to work out where you are in the day or where the next button is (Tesler's law: the app keeps track, not you).
  - **The bar on top**, the same height and place on a phone and a computer. On a computer: **‹** with where it goes
    (the way back), what you're doing ("Tactics · 3 of 10", "Mistakes · 2 of 6", "Review · 4 of 7", "Endgame · Queen
    mate"), the exercise's own small things (✓ and ✗ so far, a run's misses left, a drill's clock), *End early* in a
    block of puzzles, then **the day's three parts** (tactics, your games, study: a short bar each in its color,
    filled as far as it's come today, the one this exercise counts toward lit; a tap opens Today; "Today: 1 of 3 done"
    beside them) and **⚙**, this exercise's settings in a sheet that hangs over the board (a puzzle: write the line
    first, its arrows, your time per puzzle, which thumb; training: its options; an endgame: the clock, how
    Stockfish defends a practical one, which thumb). On a phone the bar keeps to four things so the title fits in
    full: **‹** (alone), the title ("Run · Puzzle 12"), the exercise's progress (a run's misses left, a drill's
    clock; a block's ✓ and ✗ are on its track) and **⋯**, ‹ and ⋯ each a 44 px target. ⋯ opens one sheet over the
    board: the day's three parts, each with its bar and how far it's come ("4 of 10 · here" for this one), and
    *Open Today*; then *End early* with what it does ("End the run after this puzzle. What you solved is kept."),
    where there is one; then the exercise's settings, the same as ⚙'s (`src/lib/exerciseLayout.ts` says which goes
    where). Under the bar a thin track: a block's puzzles, a session's moves. The day's parts show however the
    exercise was started (from Today, a tab, a link): what you do there counts toward today's parts all the same, so
    the bar says where it puts you in the day (`src/lib/dayStrip.ts`, worked out from Today's own list, so the two
    always agree). Before there's a chapter or a game (Home has no Today yet) the bar leaves them out.
  - **On a computer** the board is as big as the window allows under what's above it (the bar, a run's Combo
    line), with the side column right beside it (24 px away) and nothing scrolling: at 1280×800 a puzzle's board is
    552 px and Win back's 584 (648 and 688 at 1440×900; at most 880 on a very large screen). Beside it, top-aligned:
    the clock (level with the player's name), Stockfish once a puzzle is over, the moves, the step buttons (|‹ ‹ › ›| and *Puzzle*, back to the
    puzzle's position) under the moves rather than under the board, then the feedback sheet right under them, where
    your eye already is (`useExerciseBoard` in `src/components/ExerciseFrame.tsx` measures what's above; the size
    is in whole squares). The same for puzzles, Win back and your game mistakes, opening training, the endgame
    drills and Positional's test.
  - **The feedback sheet** under the board: what to do now, right or wrong and why (a status block at its top, in
    the kind's color: what to do blue, right green, wrong red, a nudge or the answer amber), what goes with it (your
    line, why you missed it, a missed move's note), and the main button of the moment at its foot. On a phone the
    sheet takes the room under the board (the board's size never depends on it) and in Compact the main button is
    full width at its foot, under the thumb: *Check my line ✓*, *Next puzzle*, *Replay the solution*, *Continue* at
    a line's end, *Take back* after a slip, *Next* (a puzzle has it only there; in training and
    the endgame drills its small icon by the strip stays); in the bottom-bar layouts the bar at the foot has it. On a computer the sheet
    sits right under the moves and the step buttons beside the board, its buttons in one row with the main one first.
  - **The end of a session** is the same everywhere (a puzzle block or run, a training session, Win back): the
    [short end](home-and-plan.md) in the sheet, and its main button is **Continue: (the next part)**, or Home once the
    day is done. An endgame drill keeps its board, with what's next on today's list under the result. The bar stays where it was, so going
    on to the next part only changes what's under it. A game's review keeps the studio's own top bar unless it was
    opened from Today (its row, its button, the end of the part before): then it has the frame's bar, with ‹ back to
    Today.

- **The buttons around the board** (asked the first time a board with buttons appears on a touch screen, as a sheet
  over it, and in Settings → Board behind its ⋯ line, with a small drawing of each): three layouts, the same on every board (the builder, game review, the endgame analysis board,
  training, model games, puzzles and the endgame drills), so the same kinds of buttons are always in the same
  places: the step arrows (tap for a move, hold to keep going, faster the longer you hold, as in the Chess.com app; in the builder a held ▶ stops at a branch and opens the variation picker, a sheet from the bottom on a phone), the main button (+ Add line, Show move, Check, Next, Replay, Take back after a slip,
  Continue), take back beside it, the ones used less (Solution, Skip, Help) at the far end, and ⋯ for the rest.
  - **Compact** (the default): the most room for the board, as described below. The moves are a strip you flick
    (it is the step arrows), the buttons small icons at its end on your thumb's side, and made small with the grip
    the board leaves room beside it for the strip and a column of buttons. No bar at the bottom.
  - **Bottom bar**: the strip stays under the board (beside a smaller one), and along the bottom the main buttons
    with their names, then big ⏮ ◀ ▶ ⏭ and ⋯ (similar to the Lichess app). The builder's ⋯ moves down there from
    its header.
  - **Named buttons**: the strip under the board, and one bar along the bottom where every button is an icon over
    its name, ◀ ▶ nearest your thumb (similar to the Chess.com app).
  An endgame drill has no strip to step through (you play on against the defense): its moves so far sit in the
  strip's place, with the buttons at their end in Compact. *Buttons for your: Left / Right thumb* puts the main
  buttons and the arrows on that side in every layout. The choice is synced between your devices, like the thumb:
  it's how you like to work, each layout fits itself to the screen, and picking it once (on a tablet, say) carries
  to your phone, where it matters. The sheet asks until a layout is picked, or *Keep Compact* is tapped. On a computer every board has the studio's row of
  move buttons under it (training, model games and their notes, puzzles, the over-the-board game you're entering,
  and an endgame drill while it's shown how) and its other buttons in the column beside it, whichever layout; on an iPad the studio shows the strip under the
  board in Compact and the arrows in the others.

- **Material** (builder, game review, puzzles): above and below the board, the pieces each side is up and
  +points for the side ahead, like Lichess, drawn as the board's own pieces in one color (the pieces taken, in
  their color: solid for White's, an outline for Black's). In the builder on a phone it sits at the ends of the
  evaluation bar (below).
- **Your moves are amber, theirs blue**, on every board: the arrows of your saved moves in the builder, its variation
  picker (arrows, row numbers and names), the line you write in a puzzle, the move training shows you, and the prep a
  game left. The two are equally light at every step (OKLCH), so neither side stands out. With several saved
  moves each arrow's weight is how often it's played: thick for the commonest, thin for the rarest (their moves by the
  explorer's games, asked for one position at a time below your goal, yours by the shares you've set; alike when
  that isn't known), the wide ones underneath. In lists, your move's name is amber and theirs light blue. Green and red on a board stay verdicts: the best move, the right answer, a mistake. They're
  the app's own green and red (`VERDICT`, src/lib/lineTrail.ts), not the ones that come with chessground; the red is a step deeper
  than on the pages, and less see-through than the other arrows, as a light red looks pink on cream squares. A move that's neither
  (the game's beside Stockfish's best, another idea as good) is a deeper blue than their moves (`OTHER_MOVE`).
- **Arrows the app draws** have Lichess's shape (sharp, with square barbs) and a short fade where they start: clear in the
  middle of the piece, so it stays easy to see, and in full by the edge of its square. They're about half see-through, so
  where two lie on each other (e6 and e5, Be3 and Bf4) both shapes show.
- **What you draw yourself** (a right-click drag, or two fingers on a phone) has the same shape in purple: arrows, the
  circle on one square, and the circle on a square you point at in a note. Purple is the study color, a step deeper on the
  board, so it stands apart from the blue for colorblind readers too. On a computer, Shift, Alt or both still draw in
  red, blue or yellow.
- **The last move**'s two squares are in the color of whoever moved, softer than the arrows: paler where the piece left,
  richer where it landed. Your side is the one at the bottom, and stays yours when you flip the board. A picked-up piece's
  square is its side's color too.
- **Sounds** (Settings → Board, on unless you switch them off, with a volume; each device has its own): a wooden hit
  when a piece lands, a harder one for a capture, a short slide into one landing for castling. Your own move is the
  loudest, a reply a little softer, stepping through moves softer still, and holding an arrow key doesn't rattle: a move
  passed before it lands is silent. A jump to another position makes no sound, and neither does a move only pointed at in
  a note. Writing a puzzle's line always makes the plain sound, so it never says that a move takes something. An iPhone on
  silent stays silent and music plays on. Every board has them by itself: `src/lib/moveSound.ts` reads the sound off the
  two positions, `src/services/boardSound.ts` plays it (from memory, fetched when the first board opens: 18 KB), and
  `src/sounds/SOURCES.txt` says where the recordings are from.
- **Fold the corner** (the builder and a game review): the board's bottom right corner is a small green fold. Tap it and
  it folds over, like a page's: the position is one to **come back to**, and Home lists it with its board
  ([home and plan](home-and-plan.md)). Tap it again there to unfold it, and it's off the list. In your lines a fold is
  the position's, so it's there by any move order and in every chapter of that color; in a game it's that move's, or a
  move's in a line you tried. The move it comes after has its corner folded in the move list too. The first position has
  none. Under a finger it takes less than half the corner square, so the piece there still moves. Folds sync and go into
  backups (`src/db/folds.ts`, `src/lib/folds.ts`).
- **Promoting**: moving a pawn to the last rank brings up the pieces on that square's column (queen on the square,
  then knight, rook, bishop), as on Lichess and Chess.com. Only a tap that starts on a piece after the column is up
  chooses it, and nothing in its first quarter second counts: the end of the drag that brought it up (a finger often
  lets go a little below the square) used to land on the knight.
- **Moves with piece icons**: *Moves as Nf3 / ♘f3* (Settings, and the builder's ⋯ → View) writes moves with
  figurines instead of letters, like Chess.com: the board's pieces in one color with their inner lines cut out,
  solid for White's moves and an outline for Black's, in the move lists, the move strip and training's line.
- **Chessable / Copy FEN in one tap** (beside the move strip on a phone; training at a line's end): the first time in a sitting it copies the position's FEN and opens
  Chessable's opening explorer (paste it into its FEN box; its address can't take a position); after that,
  with Chessable open in its tab, the same button just copies the FEN, and a small Chessable button beside it
  opens Chessable again. The button shows Chessable's rook (its logo, from Chess.com's brand resources), loaded from Chess.com's own
  server when the page shows it, not copied into the app.
- **Under the board in a studio** (the builder, game review and the endgame analysis board, on a computer or
  an iPad): the move buttons (start, back, forward, end) in an even row across the board, like Chess.com's, then small buttons for
  Flip, Fit (the pane snaps to the board), Next gap (the builder), ▷ *Play* (the
  position [played out](games.md) against Maia or Stockfish), and the position elsewhere: *Lichess* (its analysis board), *Chessable* (its opening explorer, with the position's FEN
  copied as it opens) and *FEN* (copies it). They keep to the board's edges; on a small board the moves get a row
  of their own and these four show just their icons (pointing at one says what it does). **In a game review on a
  computer it's one row**, and the board gets the other row's height: back and forward, *Pass*, ▷, *Lichess*, *Chessable* and *FEN*.
  Start and end are the Home and End keys (or a press on a move), and *Where you left prep*, *Flip the board* (**x**) and
  *Fit the pane to the board* are in the page's ⋯, top right. On a touch screen
  (an iPad) with the Compact layout the move strip, the phone's wheel, takes the move buttons' place: flick it to
  go through the line.
- **A pane's ✕ and +** (close it, add another here) show while the mouse is on the pane, or on Tab; on a touch screen they're always there.
- **Stockfish's lines**: click a line to play its first move, or a move in it to play the line up to there. With a
  mouse, pointing at a move in a line shows the position after it on the page's board, darkened, as a note's moves do
  (docs/openings.md), or on a small board where that one can't be seen whole (always, with
  Settings → Board → *Moves you point at* on *Small board*). How many
  lines is in ⚙ (phones and computers each keep their own). Lichess's cloud analysis is used when it goes deeper
  than Stockfish here and has as many lines as you asked for; it often keeps only one, and then Stockfish's own
  lines show.
  The lines change all together, once Stockfish has said the whole set at a new depth, so a move never shows on two rows
  (`src/lib/engineLines.ts`).
  Whatever depth it got to in a position is kept, finished or not, and there at once when you come back, even
  after a reload or closing the app: "kept · depth 32" while Stockfish searches again (its lines take over once they
  go deeper), just "depth 32" when that's already as deep as your depth setting, and nothing is searched again. With
  more lines asked for than were kept, the kept ones fill in until the search has them all at depth 12. Lichess's
  lines are kept too: the deepest wins. Kept on each device for the last 5,000 positions, from depth 12 on
  (`src/services/keptLines.ts`). Judging your moves never uses them.
- **Stockfish on this computer**: with the helper program running and *Connect* pressed once (Settings → Board → Engine, computers only), every search
  uses full Stockfish there instead of the browser's small one, one at a time and at most a minute each, so the computer stays cool. Without the helper, or
  if it's lost halfway, the browser's Stockfish does it by itself. Phones and other computers aren't affected
  (`src/services/engineHere.ts`; [architecture](architecture.md)).
- **On a phone the box is one line while its lines are hidden** (a review's questions, a puzzle you're solving): it says why
  (*Hidden while you work it out ›*, and in a review a tap goes to what's asked), and the board and everything under it move up by the
  rows that aren't drawn: with 5 lines and Maia's row, 100 px. The board keeps its size (`closedBy`, PhoneStudio): it
  moves down again when the lines come back, which is when you go on to the next question, not the moment you tap an answer. On a computer the
  box keeps its room.
- **What people play (Maia)**, in the same box as Stockfish's lines. On a computer the pane is called **Engine**, and
  *Maia* beside its ⚙ turns it on or off; on a phone it's in ⚙ (each keeps its own, and it starts off). It's there in
  the opening builder, the game review, the endgame analysis and
  the exercises (puzzles, your own mistakes, a lesson's positions), where it stays hidden with Stockfish's lines until you've answered. Maia is a neural network trained on
  Lichess games (Maia-3, by the CSSLab at the University of Toronto) that guesses the move a player of a given rating
  makes, so it says what you'll face once the explorer has no more games.
  - Beside each of Stockfish's lines, how many of 100 such players play its first move.
  - One more line under them, marked with two people: the move they play most that Stockfish doesn't list, from 5 in
    100 on, with Stockfish's line after it and its evaluation. That's often the mistake worth knowing how to punish.
    It's searched on its own, as deep as the lines above it (a Stockfish of its own, so neither they nor a computer
    review wait for it). Until it's that deep, an evaluation that says it's better than a listed line shows as "…":
    Stockfish has looked deeper and put it below them. Once it is, the row goes where its evaluation puts it, the top
    included (`src/lib/alsoLine.ts`). With nothing to add it says the moves people play are above; the row stays, so
    the board under it doesn't move.
  - Every line and evaluation is Stockfish's: Maia only says how often a move is played, and the bar beside the board
    and the verdicts on your moves never use it. In a review, while Stockfish's lines are hidden, so is this.
  - **Players rated**, in ⚙: *Like you* is your rating in Settings, as a Lichess one; or pick any from 600 to 2600.
    The pick syncs.
  - The first time you turn it on, it downloads (5.3 MB, with its progress in its row). It then stays on the device
    and works offline. Until then nothing of it is loaded.
  - How right it is: on 4,800 positions from Lichess games of October 2025 (after the ones it learned from), its
    first guess was the move played in 53 of 100 and one of its first three in 81 of 100, best among strong players
    (58 of 100 above 2200, 47 below 1000). In endgames with up to 7 pieces the first guess was right in 68 of 100.
    The shares can be taken at their word: moves it gives 25% are played about 24 times in 100. Its first guess is
    among Stockfish's first two lines in 65 of 100 positions, and among the first five in 85.
- **On a phone** the builder is full screen, like the Lichess app's analysis board: no tab bar at the bottom;
  **‹** at the top left opens the Overview (below), which has the way back to the page you came from;
  opened from a training session, ‹ goes back to it.
- **The Openings tab on a phone is the builder**: it opens where you last were in it (else all of your first color's
  chapters), and the overview sits above it. Pull down on the builder's top (the header, with the green Overview icon
  in its middle, or Stockfish's lines under it), or tap ‹ or the icon, and the overview comes down over the screen, following your
  finger (from the top, not a side: iOS's own swipe-back owns the left edge, and its home gesture the foot). The
  pull starts below the status bar, where iOS takes touches for itself (the Dynamic Island, Notification Center). On Stockfish's lines only a clear pull counts (further, and more
  nearly straight down), so a tap there still plays the line; the board, the move strip and the grip never start
  one. Its foot is the way back, a grabber saying
  *Builder* (as the builder's top says *Overview*): tap it or push it up (or push its head up), and it goes; **‹** at the builder's top left opens it too. It's the whole overview, one page, for the
  builder's chapter or color: from your games, today's reviews, the chapters, gaps, the map and the rest, with
  Memory, Coverage and In games. While it's open the app's tabs show at the foot, and *‹ (page)* at its top left goes
  back to the page you came from. Its scope picker opens that chapter's or color's builder with the overview still
  open, on the position you were on when that builder has it; links to a chapter's or color's overview
  (`#/repertoire?scope=…`) open its builder with the overview open. (It offers no button to open the builder it's
  over.) On a computer or an iPad the same overview is a pane of the builder (see Openings).
- **On a phone** the builder and the game review work like the Lichess and Chess.com apps: Stockfish sits
  at the top (switch it on or off there — phones keep their own engine settings, e.g. fewer lines), the
  board stays on screen, the moves, explorer, computer review and the rest are tabs under it (each
  scrolling in its own box), and the move buttons sit at the bottom. Drag the grip under the board to make it
  smaller: it sticks softly (detents) at the sizes where each layout fits best, full size, the move strip
  beside the board with its buttons under it, and with its buttons in a column of their own, and moves freely
  in between. Where the screen's height keeps the board narrower than the screen, dragging down goes on past
  "as big as fits" to a board as wide as the screen (what's under it gets less room and scrolls), and a
  double-tap on the grip goes between the two (the builder, game review, training and puzzles). With Stockfish on, its evaluation bar sits beside the board (as in the Lichess app) and its own bar
  row at the top folds away (its switch and ⚙ move to the end of the first line), so the tabs get that height;
  the tabs under the board are a strip like the overview's views, each with its icon and color (Moves
  green, Explorer pink, Coverage blue, Videos red, the same colors as the studio's pane tabs on a computer);
  Coverage's "reached 1 in N" sits under its name (just "1 in N" on a narrow phone) so all four names fit. A game's
  review has three: Moves, Review, and one for what the position calls for, named after it: **Explorer** in the
  opening (Lichess's division of the game), **Similar games** after it, **Tablebase** at 7 pieces or fewer. The others
  are a tap away at its top (the tablebase from 8 pieces, where it knows the captures, each of which leaves 7, and
  says the other moves are unknown, as on Lichess); one picked by hand stays until the game moves into another stage. In the
  builder the line's moves are a **strip like Chess.com's apps**, a wheel you turn: scroll it and the board
  follows, the move in the middle (boxed) being the position on the board. It scrolls freely, as far as your
  swipe throws it (a flick goes a long way, a slow drag a move at a time: no snapping while it moves, which on
  iPhones kills the momentum), and once it stops it settles with the nearest move in the middle; tap a move, or
  play one on the board, and it turns there itself. As on Chess.com it turns back as far as
  the first move, and the back arrow from there (⌃ or ‹ at its ends step a move back or on) goes to the
  starting position. Under a thumb each arrow answers to about 44 by 44 pixels, more than it looks: a little into the
  wheel, and over and under the strip. Under a full-size board it's one row under the grip, with slim icon buttons at its end, on
  your thumb's side: **+** (*Add line*, green when the line on the board isn't all in the chapter) and
  *Chessable* / *Copy FEN*. Once the line on the board is all in the chapter, + gives way to *Train* and, when your
  games left these lines somewhere still open, *Your games*, each with its count on its corner (in the other
  layouts too, named); in Compact, Chessable then waits at the top of ⋯, to keep the wheel's room. Made smaller with the grip, the board leaves room beside it and the strip stands
  there as a thin column on your thumb's side (62px: the move's figurine and squares, its number small), with
  the buttons stacked above it (*Chessable* / *Copy FEN*, then **+**, the one used most, nearest the strip). Made
  smaller still, the strip stays alone on your thumb's side and the buttons move to a column on the board's
  other side, low down: the board sits nearer your thumb, so its far edge is in reach, and the buttons are
  within reach across it. There's no bottom bar (in Compact; the other layouts put these buttons in theirs, and only
  the strip goes beside a smaller board). Training, model games, puzzles and game review do the same, at full
  size too where the screen's height keeps the board narrower than the screen and leaves room at its side. The
  **material** each side is up
  sits at the two ends of the evaluation bar's column (the board's top side at the top), stacked, taking room
  from the bar only when a side is up something: one icon per kind of piece with a small count, the three
  most valuable kinds at most, and the +points, so even a completely won position takes little room. With
  Stockfish's lines off (the room they took is free) it's a row under the board across the screen, like
  Chess.com's (your side's on the left); when the material is even the row folds away with a quick slide, so
  there's no empty gap, and its room always comes from the tabs, never the board.
  The **game review** on a phone has the same move strip (the game's moves; in a line you tried, the game up to
  it and then the line, in italics) and one slim button beside it, ⋯ (*Play it out* first, then the game: when and where, its links, Flip
  the board, and the position in Lichess / Chessable / as a FEN); **‹** back to your games is at the top, at the
  start of the opponent's bar. Its tabs look like the builder's (each with its icon and color): *Moves*, *Review*
  (the quick review, the takeaways, then the computer review: one place) and a third named for what the position
  calls for: *Explorer*, *Similar games* or *Tablebase* (see the tabs above). Its material stays beside the players' names. The top row is ‹, the chapter
  switcher, the Overview icon and ⋯ (no color chip: the board's side says it). *Next gap* is with the buttons by the
  move wheel in the compact layout (a target with how many are left under it), at the top in the bottom-bar ones.
  In the upright wheel a move too long for it (♖f5xf7#, bxc8=♕#) is made smaller, just enough to fit whole; the rest
  keep their size. The overview's top row is the same: ‹ and its chapter picker beside it. ⋯ stays shorter than the screen (and scrolls in
  itself if it isn't): *Play from memory*, *Play it out* (against Maia or Stockfish), then *Train from here* (or *Train this chapter*), *Your choices* and
  *Paste from your course*, then groups that open in place: *This chapter* (its page, Map of your lines,
  rename, delete), *View* (scoresheet or inline, ?! marks, Flip the board, moves as letters or
  piece icons, which thumb) and *This position* (Lichess, Chessable, Copy FEN). Moves you play
  on the board aren't saved until you press **+** (Add line). In a review, *← Games* in the bottom row goes back to the list.
- **Under a thumb every button has 44 by 44 pixels to press**, with the look it had: a see-through edge around the small
  ones, as far as the gap to the next one goes. Buttons that stand close share the gap between them, and a few are smaller
  on purpose: the moves in the wheel (you swipe it), Stockfish's lines (close together so the board keeps its size), the
  board's folded corner (the squares come first) and the rows of a menu.
- **In a narrow window** (half a computer screen, a tablet held upright) nothing scrolls either: the studio
  keeps a layout of its own for narrow windows (the board as big as fits, Stockfish, the moves and the review
  or the explorer beside it, or under it when the window is taller than wide), saved apart from the
  full-width one; training, puzzles and the endgame drills keep their side column, and the board is never
  taller than the window (a puzzle's board leaves room for both players, on an iPad held sideways too). Held
  upright (a tablet in portrait, any window clearly taller than wide) their side column goes under the board
  instead, as in the studio: one column as wide as the board, the step buttons first in it, the board as big as
  leaves room for what's under it, rather than a small board beside a narrow strip with half the screen empty. On a
  tablet the Games list folds its Type column under the date and keeps an opening's name to two lines.
  Training and puzzles on a phone have the same grip under the board. *Buttons for your: Left thumb / Right
  thumb* (in Settings, training's options, the puzzles' settings and the builder's ⋯ → View) puts the main
  buttons of the bottom row on that side (Continue, Show move, Check, Next, Replay; + Add line in the builder),
  and "Keep trying" under the thumb when you ask for a puzzle's solution. Made small enough with the grip, the
  board leaves room beside it: the move strip stands there on that thumb's side, with its buttons above it (the
  builder, training, the game review, model games and the endgame analysis board); smaller still, the buttons
  move to a column on the board's other side, low down, so the board sits nearer your thumb (training and model
  games as the builder); the board keeps its size. The same
  move strip (a wheel the board follows, piece icons if you chose them) is on every phone board you step
  through: model games (your guesses green or red, the opening played for you dimmed), puzzles (under the
  board, instead of the arrows; while you solve it shows only the moves up to where you are), the endgame
  analysis board (with back, Try from here, Chessable / Copy FEN and the position's menu as slim buttons) and
  entering an over-the-board game. Settings → Training can turn off the board's
  animations: pieces jump straight to their squares, on every board.
  Arrows and circles work as in the Lichess app: keep one finger on the board and drag another (a tap with
  it draws a circle; a tap on an empty square clears them; it can be turned off in Settings).
- **Typing beside a board** (`src/components/useTypingView.ts`): tap a text box on a page with a board and, while the
  keyboard is up, the screen holds just the box with its question at the top and the whole board under it, as big as
  fits; everything else comes back, where you were on the page, when the keyboard goes. It's the same for
  every box: a review's questions, a move's note and the plan (builder and training), *What did you learn?*, a model
  game's ideas and stops, an endgame's note, Positional's plans and notebook, a pasted game. A long answer grows its
  box to about half the space, then scrolls in it. A box that takes the cursor by itself (after a move on the board)
  doesn't switch the view until you tap or type. For a new box: mark what belongs with it `data-typing-with` (else a
  note's own box is taken), and anything in there that isn't needed while typing `data-typing-hide`.
- **Turning the phone**: text keeps its size (iOS otherwise enlarges it sideways and sometimes keeps it enlarged after
  turning back).
- **No blur at the top** (home-screen app): iOS blurs the top of an app whose icon was added while the page asked for a
  `black-translucent` status bar (Tabiya did until Dec 25, 2026), and nothing on the page can stop it: seven setups,
  tried on an iPhone, were all blurred with such an icon and all sharp once it was added again. iOS reads that setting
  only when the icon is added, so never put it back in `index.html`. On an iPhone with an old icon, the foot of Settings
  says how to add it again without losing anything (`oldIcon` in `src/lib/screenFit.ts`). The page scrolls as in a
  Safari tab, under a solid strip of its own (`.top-strip` in `src/App.tsx`).
- **An empty strip under the tab bar**: newer iPhones can give a home-screen app a screen that's short by the status
  bar's height (WebKit bug 313800; it depends on when the icon was added). Nothing can be drawn in the strip, so the
  tab bar drops the room it otherwise leaves for the home indicator (`src/lib/screenFit.ts`). The line with the version
  at the foot of Settings says how much of the screen the app has.
- **The tab bar stays at the foot after typing** (an iPhone's home-screen app): iOS can go on treating the screen as ending
  above the keyboard once it has closed, and what's held to the foot of the screen then floats halfway up while what's
  held to the top is right. So the tab bar and the sheets at the foot are placed from the top, by the app's own height
  (`appHeight` in `src/lib/screenFit.ts`), and pages as tall as the screen take that height (`--dvh` in `src/styles.css`,
  used instead of `100dvh`). When it has happened, the version line at the foot of Settings says so ("keyboard left 399").
- **The move you're on** is solid blue in every list of moves, with a blue line under it in a phone's move strip:
  solid green is for the one button to press next. A game review's win-chance graph has the same blue line where you
  are, and a green one where your prep ended.

- **Keys** (a computer): the board screens share them, the same key doing the same thing wherever it works: ← →
  step (in the builder → at a branch opens the variation picker: ↑↓ choose, → or Enter play, 1–9 a row, ← or Esc
  close; outside it ↑↓ switch to the other moves from the same position), Home and End go to the ends, x flips the
  board (builder, game review), in the builder a adds the line on the board and g goes to the next gap, Enter goes on (a puzzle's check
  and next, training's Continue). **?** anywhere lists them, this screen's first (`src/lib/boardKeys.ts`). Keys
  don't act while you type in a box.

- **The way back** is the same on every board screen on a phone: **‹** at the top-left of its first row (the
  builder's header, game review's header with the opponent, the result, the speed and the date, the exercise
  frame's bar on a puzzle, a training session or an endgame drill, and a model game's top row). These screens are full screen, like the builder: no tab
  bar, so its room goes to the board.

[← Back to the README](../README.md)
