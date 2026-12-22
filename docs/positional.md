# Positional

Pawn structures from your games, your notes on them, and reference games, with something to do in each: play a
strong game with your pawns through, guessing your moves.

- **Positional** (Study → Positional; counts as study, positional play; its page opens on a line and *How it
  works*; Home's Today offers it once there's a plan to recall or a structure your games reach often) — the pawn
  structures your games reach (the Games tab's period), found in your games rather than from a list and grouped by their exact
  pawns (`src/lib/structureKey.ts`): the d- and e-pawns on their squares, the c- and f-pawns once they've
  advanced or meet an enemy pawn, the flank files by how many pawns each has. So a3, h3 or ...h6 don't make
  a new structure, but a missing pawn does (after ...bxc6 the b-file is empty and a c-pawn appears), and
  structures that only look alike stay apart (e5 against c6–d5–e6 with no White d-pawn is not a French). A
  structure counts in a game once it has held for 6 plies from move 6 on; a game's own is the first from
  move 8 on. A structure with at least three of your games (or 0.2% of them) is a group, for each of your
  colors; a rarer one joins a group that's only a pawn or two different, else it counts as rare (about a
  third of games are). Each group: a pawns-only diagram, what it is in words ("White e5 (no d-pawn) against
  Black d5–e6 (no b-pawn)"), as which color, your games and score, and those games opened where it starts.
  Where the position is a named structure (isolated queen's pawn, hanging pawns, Carlsbad both ways,
  Caro-Kann/Slav, French chain, Stonewall, Maróczy, Hedgehog, Dragon, Scheveningen, the Boleslavsky hole, the
  closed King's Indian center, Benoni, the Italian/Ruy center, symmetrical, open center; `src/lib/structures.ts`)
  it has its name, which side has it, and the plans for you and your opponent (short summaries in our own
  words). **Strong games with these pawns** (position search): games between two 2200+ players from Lumbra's
  Gigabase that held the same structure, from any opening (the structure index, `gamesdb/POSITIONS.md`),
  with near variants (a flank pawn more or less, a c- or f-pawn on another square) after the exact ones. They're
  ordered by how many of your pieces stand on the same squares, then the same material, then the ratings
  (`src/lib/structureSearch.ts`). Above them, what each side did in the next 8 moves of those games: the pawn
  moves (the breaks and levers) and the squares the pieces went to, each with how many games and the score of
  the side that played it. Tap a game for its position at the structure and the moves after it. The same
  search runs on any position in the builder's and the game review's *Similar games* pane (on a computer, add it from a pane's **+**; in a game review on a phone it's the third tab once the game is past the opening, or a tap away in it).
  **Practice** comes first on each card: **Play a strong game through** opens the closest of those games you
  haven't played yet (the same pawns exactly before a near variant) on the model game page, played for you up to
  where the structure appears; then you guess your side's moves (a wrong guess shows the game's move), and at the
  end you sum up what it teaches in two or three ideas, which can go onto your plan for those pawns (the one that comes back to
  recall). Any game in the list has **Play it through** too, and says once you have (and how many moves you
  guessed). The games played are kept as model games under the structure (`src/lib/structurePractice.ts`;
  synced). **Find the plan** is the quick one: on your own position at the structure, which pawn move you'd aim
  for in the next few moves, out of four (the ones strong players with these pawns played, and others a pawn of
  yours could make), then which your opponent will; the answer shows the one played most (green on the board),
  and how often each was played in those games and how they scored. The top of the page points to your commonest
  structure to start with, and each structure's header says what you've done in it (your plan written, strong games
  played through). **Play your game out** (and *▶ Play it out* beside each of your games with it) puts your
  game's position where the structure appeared against Stockfish at your practice strength (the endgames' practical
  drill, Settings → Endgames, recording nothing here): clearly better there, convert it; otherwise keep it level for
  20 moves, then go over it on the analysis board. **Your mistakes with these pawns** lists the moves the computer review marks in your
  games of the structure (after it appeared), the worst first, each opening the review at that move. Each card
  also lists YouTube videos about the position (Settings → YouTube videos). **Your plan** (the notebook): write
  the plan for a structure in your own words on its card (for each color you meet it as; saved when you click
  away, synced). A plan comes back to recall at the top of the page, *Recall your plans*: the structure's pawns,
  say your plan, *Show my plan*, then *I had it* (next time about 2.5 times later: a day, then 3, 8, 20 days…)
  or *I'd forgotten* (tomorrow again); *Practice in it* opens that structure's card. Plans due count in the Study tab's badge, under Positional.

[← Back to the README](../README.md)
