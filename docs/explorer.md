# The explorer and its sources

The explorer's sources (Lichess, Masters, OTB, your games, players you scout), its columns and views, videos, and where the probabilities come from.

- **Players** — a tab next to the explorer in the builder for scouting opponents: save a player with their
  Lichess / Chess.com usernames (their games since a date you choose, or all of them, in the time controls you pick, are downloaded once on each device, which then only fetches newer games), and any other accounts they play on (a speedrun account, an old one):
  those games are downloaded too and show in their own color (purple) in the explorer's Games column, next to the main
  accounts' count, and are marked in the player's games list. Taking an account off drops its games. The download goes newest first and runs in the background
  while Tabiya is open, whatever page you're on; it saves as it goes, so if it's stopped or the tab is closed it
  carries on from there next time (a player with tens of thousands of games takes the best part of an hour).
  Only a game's first 30 moves are kept (the explorer reads 20, and the game itself is a click away). Or save just a name
  (your over-the-board games against them, plus any PGN you paste), or find them by name in the
  **over-the-board games database** (13 million games from Lumbra's Gigabase, exported and deployed as a
  separate static site — see `gamesdb/SPEC.md`), and see what they play in the position you're on. Which games:
  all of them, online, over the board, or, for a player on both sites, only their Lichess or only their Chess.com
  games (the same choice carries to their games list).
  A player's games are counted once into a position index kept on the device (`src/lib/positionIndex.ts`,
  `src/services/playerIndex.ts`): for every position in their first 40 plies, which games went through it
  and with which move, a few bytes each. The explorer then reads only the position on the board, a few
  small rows, instead of every game: with 150,000 games the moves used to take about twenty seconds (and a
  quarter of a GB) every time Tabiya opened, and now show in a few hundredths of a second, holding a few MB.
  A download adds the games it saves as it saves them; a player downloaded before the index came is counted
  the first time you open them (once, with its progress showing). That first count reads and counts the
  games in workers, a part of 8,192 games each, several at once, so the page carries on meanwhile; the moves
  are replayed on a lean board of its own (`src/lib/fastReplay.ts`, nothing allocated per move) that hands
  anything unusual (odd notation, an illegal move) to chessops, so the index is exactly what chessops would
  count. 30,000 games take about 0.75 s on a 4-core computer (4.4 s before). Their color, which games, their period and
  time controls and their other accounts are applied as a position is read, so changing them counts nothing
  again; the positions after the commonest moves are read ahead, so stepping into one doesn't wait. The List
  view and their Games page still read the games themselves (once while Tabiya is open, keeping only what
  they need). Like the games, the index stays on each device: not synced, not in backups; it takes about
  half as much room again as the games themselves (70 MB for 150,000). To measure it:
  `node scripts/bench-players.cjs` (synthetic games, no real player's; `--count-runs 100` times the first
  count). Each explorer pane remembers its tab
  (Lichess, Masters, My games, Players) on this device.
- **Videos** — the videos that show the position on the board, in the builder's *Videos* pane (on a computer, add it from
  a pane's **+**; on a phone, the *Videos* tab, worked out only while it's open) and on each structure's card in
  Positional. They come from **your video list**: which position is in which video, and at what second. A program on your
  computer makes the list; Tabiya only reads it (below). The search is by the exact position, so it finds a video
  whatever move order it used and whatever its title says.
  - **This position · 17 videos**: each with its picture, title and channel, when the position first shows, how long it's
    on the board in all, and the move played next ("12:34 · 2:40 here, then 11. f3"), the longest stay first. A row opens
    YouTube two seconds before that moment.
  - **The same pawns · 9 videos** (in an endgame, its kind: "Knight against pawns"): videos in which this pawn structure or
    this kind of endgame is on the board for 20 seconds or more, at its first moment. The same line shows under an answer in
    a game's review and on Win back's cards ([Games](games.md)).
  - **Played next**: the moves the videos go on with, and how many do. Point at one to see it on the board; press it to
    keep only its videos.
  - Nothing here: it says so, and a button goes back to the last position of the line that a video shows, with how many.
  - Positions you **tagged by hand** in earlier versions are yours and stay: they show here too ("you tagged this position").
  - **Speedrun games**: games from your speedrun accounts that reached this position, newest first, with the opponent, the
    result and the move played next; a row opens the game on Lichess (at the position) or Chess.com. A speedrun account is
    a player with `speedrun` set: its games are downloaded and counted as any player's (new ones looked for once a day
    while the pane is open), but it isn't in the Players tab. The accounts of the speedrun series older versions had move
    here by themselves (`src/services/speedrunPlayers.ts`); *Move to Videos* in the player's ⋯ menu moves another, and
    Settings → Videos puts one back or removes it.
  - **About this opening**: videos on the list whose titles name the opening, the exact variation first; another line of
    the family or another opening counts for little or nothing ("Sicilian Dragon" for a Najdorf). Spellings are evened out
    (Grünfeld, Gruenfeld; Defence, Defense), how telling a name is comes from the whole book of names, and numbered moves in
    a title count for it when they're this line's and against it when they aren't (`src/lib/videoMatch.ts`).
  - **In Danya's speedruns**: the [Naroditsky Speedrun Opening Index](https://ookinizay.github.io/openings.html), a fan's
    table of the openings in five of his series (about 475 games, written down by hand, so a few may be wrong), matched by the
    opening's name, each at the game's time. It needs no list. The table is read from that site at most once a week and
    kept on the device; nothing of it is in this repository (`src/lib/speedrunIndex.ts`).
- **Where the video list comes from** (Settings → Videos) — on the computer that has the program, open it and press
  **Connect to the list on this computer** (once: the browser may ask whether Tabiya may reach this computer). From then on,
  opening the Videos pane brings in what's new, whenever the program is open; with it closed, the copy in the browser
  still works. Signed in to sync, the list reaches your other devices through your account, as a file of its own
  ([your data](data-and-sync.md)). Tabiya itself never downloads anything from YouTube and asks YouTube nothing: the pane
  only links to it. *Delete the list* takes it off this device, your account and your other devices.
- **Explorer columns** — the explorer's ⚙ picks its columns (games, %, 1 in N, Stockfish eval, result, score
  at your level, moves to know, last played; saved with your settings, so they sync; columns added since you
  last chose show once, until you choose again). A **Σ** row under the moves totals the position, as
  Lichess does: every game that reached it, and their results. In *My games* and *Players* each move shows when it was
  last played, and 🔍 lists the games behind a move or the position (any move order) on the Games tab.
  Badges: ⚡ on a reply after which only one or two of your moves hold (a sharp line), and ↻ on your usual
  move — what you answer their last move with elsewhere (…Bg4 → h3), else a move you play in several
  other positions — when it's about as good as the best here.
- **The explorer's top row** — the sources (Lichess, Masters, OTB, My games, Players) as one strip with an icon
  and color each, *Table* / *List* beside it, and ⚙ for the columns, which of your games count (My games;
  the period also shows in the Σ row, and ⚙ gets a dot when it's not the usual year) and the Lichess pool.
  In a game review *Table* / *List* is in ⚙, so the sources get the room.
  On a narrow pane the strip drops its icons and says *Mine*, each tab as wide as its name. *Players* is one row: the player, their color,
  which of their games, ⓘ for where the games come from, and ⋯.
- **OTB** — over-the-board games of every level, from Lumbra's Gigabase, counted position by position (up to
  move 15, positions with 3 games or more), with a row of filters under the strip: *Rating* (the two
  players' average: under 1800, 1800–1999, 2000–2199, 2200–2399, 2400–2599, 2600+ or unrated), *Years* and
  *Time* (classical, rapid, blitz), each a short checklist, none ticked meaning all. The filters are applied
  in the app, so changing them doesn't fetch anything again. The counts are a static site of their own,
  built on your computer from the Gigabase download and deployed to Cloudflare (`gamesdb/POSITIONS.md`);
  until then the tab says it isn't set up yet. The same export files strong games (both players 2200+) by
  their pawn structure, for position search in Positional.
- **Table or List** — each explorer pane has two views, switched at the top (in a game review, in ⚙; remembered per pane):
  *Table*, the moves played here, or *List*, the games. In *My games* and *Players*, *List* shows every game that reached the
  position (any move order), newest first, with the date, players and ratings, result (yours in color), time
  control, the move played here and the moves after it, and ↗ to open one of your games at that move. In
  *Lichess* and *Masters* it lists the explorer's example games (Lichess's four highest rated and four most
  recent; up to 15 master games), with the move played here; *moves ▸* loads the rest. Chips above the list
  keep only the games with one reply. Point at any move for its position on the page's board, darkened, as in Stockfish's lines; click the
  first one to play it.

## Where the probabilities come from

| Source | Notes |
| --- | --- |
| **Lichess games at your rating** (default) | Lichess's own explorer (`explorer.lichess.org`), its counts of all its games: it needs **Settings → Accounts → Connect Lichess** (Lichess requires a login for the explorer since 2026; no permissions are requested). When it can't answer, our own count of Lichess's open database stands in (`gamesdb/LICHESS.md`: every game of the latest month, about 95 million, every rating band and speed, on a few static Cloudflare sites rebuilt monthly by a GitHub workflow): in the minute Lichess makes us wait after a 429 (every request waiting then that our count has is answered at once, so a coverage run keeps going), when Lichess isn't reachable, or without a Lichess login. Its answers say so under the table (*From our own count of Lichess's games of …*), aren't cached, and give way to Lichess's own counts once the wait is over. Positions it doesn't have (fewer than 3 games in the month, or past move 15) and the *List* view's example games wait for Lichess. Filtered by rating band(s) and time controls. Requests go one at a time, per Lichess API etiquette, with a gap between them learned from its answers: after an HTTP 429 the whole queue waits the full minute Lichess asks for (even across a reload), then goes slower (the gap doubled, never back below a quarter above the gap that was refused), and narrows again slowly while requests go through; the gap is kept on the device, so the next visit starts at a pace Lichess took (`src/lib/pacer.ts`). Answers are cached in IndexedDB: what's on screen is refreshed after 30 days, while background work (coverage runs, depth checks) uses a cached position up to six months old. |
| **Your own opponents** | Built from your imported Lichess + Chess.com games — what people actually play against *you*. Small samples are noisy, but it's very personal. |
| **Masters** | Lichess masters database. |
| **OTB** | Lumbra's Gigabase (over-the-board games, CC BY-NC 4.0), exported by `gamesdb/positions.ts` into `https://otbpositions.oxagon.workers.dev`: each position's moves by rating band, years and time control, filtered in the app. Files are fetched once per release and the last few are kept in memory. |

Chess.com doesn't publish an opening-explorer API, so Chess.com ratings are converted to the
equivalent Lichess rating (approximate formula in `src/lib/ratings.ts`) to pick explorer bands. You can
also pick bands manually in Settings, or use "your own opponents" as the source.

[← Back to the README](../README.md)
