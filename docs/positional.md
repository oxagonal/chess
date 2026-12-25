# Positional

One pawn structure at a time: the one that costs you the most points, worked on until it's done. The app does the
choosing (which structure, which games, which test positions, whether an answer was good); you do the work.

- **The page** (Study → Positional; counts as study, positional play; Home's Today offers it once there's a plan to
  recall or a structure your games reach often). Your structures come from your games (the Games tab's period),
  found in the games rather than from a list and grouped by their exact pawns (`src/lib/structureKey.ts`): the d-
  and e-pawns on their squares, the c- and f-pawns once they've advanced or meet an enemy pawn, the flank files by
  how many pawns each has. A structure counts in a game once it has held for 6 plies from move 6 on; a game's own is
  the first from move 8 on. A structure with at least three of your games (or 0.2% of them) is a group, for each of
  your colors; a rarer one joins a group that's only a pawn or two different, else it counts as rare. Where the
  position is a named structure (isolated queen's pawn, hanging pawns, Carlsbad, French chain, Stonewall, Maróczy,
  Hedgehog, and so on; `src/lib/structures.ts`) it has its name and short plans for both sides.
- **What a structure costs you** (`src/lib/positionalProject.ts`, after Noël Studer: how often × what it costs).
  For each of your games with a computer review, the points your big slips gave away with its structure on the
  board: Win back's slips (`src/lib/winback.ts`: a move that gives away 0.10 of a point of win chance or more, not in
  a position already lost), from where the structure appeared to 30 plies on, not under 10 seconds on your clock, at
  most a point a game. A structure's points a game is its reviewed games' average, pulled toward the average of all
  your structures while it has few (three games' worth), so one bad game doesn't make a project. Times the share of
  your games that reach it, that's what it costs you over all your games; the structures are ranked by it.
- **Your project**: the costliest structure is proposed (*Start this project*, or *Pick another structure*); once
  started it stays your project until it's done, even if the ranking shifts. Its card says what it costs (about 0.21
  points a game it comes up in, in 13 of your 41 games), the **finish line** and one button for what's next, which the
  app picks in this order:
  1. *Guess through 3 strong games with these pawns* (▶ *Play a strong game through*: the closest game with your
     pawns you haven't played, below; with fewer than 3 in the database, those there are, and with none it's done);
  2. *Pass a test: 70% on 10 positions with these pawns* (*Take a test*; the last 10 answers count, so a bad start
     can be made up);
  3. *Write your plan for it, in your own words* (it opens the structure's plan box).
  Done, it says so and offers the next costliest as the next project (finished ones are kept). Under it, the **trend**:
  points slipped a game with these pawns, averaged five games at a time, oldest left, with the project's start
  dashed and a line on before and since; and **your last 10 losses** with these pawns (folded), each opening the
  review where the structure appeared, with what slipped there. *The structure* opens its full card in place. A
  project your games of the period no longer reach says so, with a way to start on the costliest one.
- **Your other structures** stay one tap away under the project, folded, costliest first, each with what it costs
  (a game it comes up in, and how many games are reviewed) and *Make this my project* inside. A structure's card:
  **Practice** (play a strong game through, Find the plan, play your own game out), its plans, **your plan** (the
  notebook), **strong games with these pawns** (and a link to them in the model-game library), videos, **your mistakes
  with these pawns**, and your games with it.
- **Laid out for your rating** (report idea 10): below about 2000 (the middle rating of your last 20 rated online
  games, Chess.com's turned into Lichess's scale), the page leads with the project and **the basics** (Find the plan
  and your game played out, on the project's pawns), then your plans to recall, tests, the library, and the other
  structures folded. From 2000, the project, your plans to recall, the full library, tests, and the other structures
  open. Nothing is left out, only the order; a link at the foot swaps it (kept, synced).
- **Knowledge or skill?** (Studer's self-diagnosis): one line from the 3×3 answers in your last 10 reviewed losses.
  Where you could say why the better move is better once you saw it, you knew it and didn't find it at the board:
  *Mostly skill* (60% of the moments or more), with *Take a test*. Where you couldn't (you skipped it, or wrote no
  why), *Mostly knowledge*, with *Study* the project's structure. The reasons you tapped come with it (misjudged it 6,
  didn't see it 5…). It needs three answered moments.
- **Play a strong game through**: strong games (both players 2200+) from Lumbra's Gigabase with the same structure,
  from any opening (the structure index, `gamesdb/POSITIONS.md`; near variants after the exact ones). A fianchetto
  counts as part of the structure: the structure's key counts flank pawns only by number, so a g- or b-pawn on its
  third rank (g3, …g6, b3, …b6, at the structure or within six moves of it, the bishop still there or not) on one
  side only makes a game a near variant, said in its row ("with …g6 (fianchetto)", "without your g3"): an IQP with a
  fianchettoed bishop, or a Modern Benoni's …g6 against …Be7, is played differently. Ordered by how
  many of your pieces stand on the same squares, then the same material, then the ratings
  (`src/lib/structureSearch.ts`). The game opens on the model game page, played for you to where the structure
  appears; then you guess your side's moves, with Stockfish judging and a few stops to think (see
  [Model games](openings.md), *Playing a game through*). Each game played is kept as a model game of its own under
  the structure (`src/lib/structurePractice.ts`; synced), and only the games you played through say so in the list:
  the structure index has no ids for its games, so a game is known by its players, its year and its first 20 moves.
  (Before, every game with the same pawns had one id: playing one through marked them all, and another opened the
  first. Games kept then moved to their own ids when the app updated, with your guesses, notes and stops.) They're
  in the [library](openings.md). Above the list, what each
  side did in the next 8 moves of those games: pawn moves and the squares the pieces went to, with how many games and
  the score. The same search runs on any position in the builder's and the game review's *Similar games* pane (on a
  computer, add it from a pane's **+**; in a game review on a phone it's the third tab once the game is past the
  opening, or a tap away in it).
- **Find the plan** (quick, on your own position at the structure): which pawn move you'd aim for, out of four (the
  ones strong players with these pawns played, and others a pawn of yours could make); then **which piece you'd
  improve, and to where** (the squares strong players' pieces went to, where you have a piece of that kind and the
  square isn't your pawn's or already your piece's of that kind, and squares a piece of yours could step to that they
  didn't); then which pawn move your opponent will aim for. Each answer shows the one played most (green on the board),
  and how often each was played in those games and how they scored.
- **Positional tests** (`#/positional/test`; `src/lib/positionTests.ts`, `src/services/positionTests.ts`; after
  Studer's: game-like, mixed, no hint which kind, timed, a written decision). Six positions with your project's pawns,
  picked by the app:
  - **your quiet mistakes** with those pawns: the computer review's big slips there whose better move is quiet;
  - **moments in strong games** with those pawns (three a game, from two to eleven moves after the structure appears,
    your side to move, the 60 closest games) where Stockfish finds a quiet best move that stands out: the position
    isn't decided (within 2.5 pawns, no mate), the second best gives away at least 4 points of win chance (about 0.4
    of a pawn around level), and the best move is no capture or check, with no capture in the first 4 plies of its line;
  - about **one in five with a threat** to meet instead: passing would give away 15 points of win chance or more.
  Stockfish looks at the moments in the background on the computer review's own engine (a quick look at depth 10,
  then depth 14 where the best move might stand out, and depth 10 for passing), one at a time while Positional or the
  test is open, until 24 qualify, and keeps what it found on this device (the `testChecks` table, never synced), so
  it's done once. Quiet moves that stand out are rare in strong games (a few positions in a hundred), which is why it
  looks at many. Your own mistakes needn't have one move that stands out, as long as the position is open and quiet.
  The test page says how many are ready and starts with what there is.
  - **The Strategic Test Suite** (STS, by Dann Corbit and Swaminathan Natarajan) makes up the six when the positions
    above run short, after them: Ferdinand Mosca's re-scored file from STS-Rating (`epd/STS1-STS15_LAN_v6.epd`: 1,188
    positions where the best move is at least 10 centipawns ahead of the second, each with Stockfish 15's ten best
    moves scored 1–100, the best 100), shipped as a data file (`public/sts/sts-v6.json`, `src/lib/sts.ts`) fetched
    only when a test needs it. A position is used when its best move stands out: the second best scores 75 or less
    (684 of them). Your side to move first, then the nearest your project's pawns, then the nearest your level (one
    move scoring half or more: 4, two: 3, more: 2), themes mixed. Its theme (Undermine, Knight outposts…) gives the
    kind of answer away, so it shows only at the reveal, with the suite's scored moves and the credit. Partial
    credit: your move gets its points (the best 100, the others their share, a move outside the ten none); 70 or more
    counts as good, 40 or more an inaccuracy, 15 or more a mistake. The session's score adds a suite position's
    points out of 100 and 1 for each other good answer. Credited in Settings → Data → About too.
  - **Time**: a limit a position from your main time control (the one most of your games are played at: 15 minutes
    for classical, 5 for rapid, 1 for blitz, as Studer suggests), with shorter ones on offer (kept, synced). Over time
    you can still answer; it's noted.
  - **Each position**: play the move you'd play (*Take the move back* to change it), write why in a line, *Check*.
    Then the reveal: how your move scores against Stockfish's best (Good under 5 points of win chance, an inaccuracy
    under 10, a mistake under 15, else a blunder: Lichess's lines), Stockfish's three best lines (found while you
    think, at depth 16), what the strong game played (or what you played in your game, or your book's answer), your
    reason, and whether there was a threat. Arrows: Stockfish's best green, the game's blue, yours red when it wasn't
    good. If Stockfish can't judge your move (it doesn't answer), nothing is scored or saved: it says so, and *Check*
    asks again.
  - **Misses come back** spaced like tactic cards: tomorrow, then 3, 7 and 30 days later while you answer them well,
    done after two good answers in a row (missed again, tomorrow again). A position answered well the first time is
    done. Up to two missed positions come back in a session; the Positional page says how many are back today.
  - **Difficulty** keeps you at 60–80%: each position's level (1–5) is the depth from which Stockfish's best move
    stopped changing (a move a quick look finds is easier than one that only shows itself deep down: up to depth 4 is
    1, 5–7 is 2, 8–10 is 3, 11–12 is 4, deeper 5). Your level starts at 3 and, after every five answers, goes up when
    more than 80% of your last ten were good and down under 60%; a session takes the positions nearest it.
  - **The result**: how many were good and the score with partial credit (70% passes), which come back, and that
    they count toward the project.
  - On the same frame as every exercise: the top bar (back to Positional, *Test · 2 of 6*, the clock, the day's parts
    with study lit, in ⋯ on a phone, the session's track) and the feedback sheet with *Check* or *Next position* at its foot.
- **Add a position** (`#/positional/add`): a position from a book you own: its FEN, the answer (played on the board,
  optional) and your notes. It's kept in your browser like your other data (synced to your devices, in backups), never
  in the app itself, and comes up in your next test (your book's answer counts as good too).
- **Play your game out** (and *▶ Play it out* beside each of your games with it) puts your game's position where the
  structure appeared against Stockfish at your practice strength (the endgames' practical drill, recording nothing
  here): clearly better there, convert it; otherwise keep it level for 20 moves, then go over it.
- **Your plan** (the notebook): write the plan for a structure in your own words on its card (saved when you click
  away, synced). A plan comes back to recall at the top of the page, *Recall your plans*: the structure's pawns, say
  your plan, *Show my plan*, then *I had it* (next time about 2.5 times later) or *I'd forgotten* (tomorrow again).
  Plans due count in the Study tab's badge, under Positional.

[← Back to the README](../README.md)
