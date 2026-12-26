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
- **YouTube videos** (Settings → Videos) — videos about the position on the board, in the builder's
  *Videos* pane (on a computer, add it from a pane's **+**; on a phone, the *Videos* tab, worked out only while it's open) and on each structure's card in Positional, from
  YouTube channels you choose, read with YouTube's official Data API v3. Signed in with Lichess, nothing
  more is needed: the finder uses **Tabiya's shared key**, through the site's server (`/api/yt/…`, a
  Cloudflare Worker: `src/worker/ytProxy.ts`), which forwards only the four read-only calls the finder
  makes (channels, playlist items, videos, search) with only the parameters it sends, and adds the key from
  a Worker secret, so the key is never in the app or this repository. To keep the one Google Cloud project's
  10,000 units a day for everyone, each Lichess user gets 1,000 units a day across their devices, three
  searches of them, and the site stops at 9,500 (`src/worker/ytBudget.ts`, a Durable Object that counts
  units per user and day, reset at midnight Pacific time like YouTube's quota). The server checks your
  sign-in with Lichess (`/api/account`) and remembers whose it is for a day by the token's SHA-256 (never
  the token, `src/worker/ytAuth.ts`). Indexing a channel of 1,000 videos takes about 40 units, and keeping
  ten such channels up to date about 30 a day. **Your own key** stays optional (free: you make it in Google
  Cloud and restrict it to this site's address and the YouTube Data API; Settings has the steps): when you
  add one it's used instead, straight from the browser (your own 10,000 units, no sign-in needed, and the
  shared quota is left to others). It stays on the device you paste it on, like the Lichess login: it isn't
  synced or put in backups. Where the shared key isn't set up (the server answers 503, or a copy of the
  site without the Worker), Settings and the finder say to add your own key. Nothing is downloaded or
  scraped from YouTube: the videos play in YouTube's embedded player. Before the first update you agree to the YouTube Terms of
  Service and the finder's privacy note (Settings → Videos → *Privacy and YouTube's terms*, also
  linked under the finder, which names YouTube as the source), as YouTube's developer policies ask.
  The index keeps each video's title, a shortened description, tags, chapters (the timestamps in its
  description, "12:30 Sicilian Four Knights"), length and the game links in its description, on each device
  in a database of its own (`tabiya-videos`, never synced and not in backups). An update asks only for the
  uploads since last time (a channel's list of uploads costs 1 unit per 50 videos, their details 1 more, of
  the 10,000 a day Google gives a project), asks again about videos older than 25 days and drops what's
  older than 30 (YouTube's rule), stays under 9,000 units a day (with the shared key: under your 1,000)
  and carries on the next day where it stopped. It runs by itself once a day while the finder is shown,
  or with *Update the index now*; Settings shows the last update and the units used today.
  Videos are matched by the opening names along the line (Lichess's, family, variation and sub-variation,
  and your own names): a chapter or title that names the exact variation ranks first, and a chapter's link
  starts at its time; videos on the whole opening come lower, and one about another line of the family or
  another opening counts for little or nothing ("Sicilian Dragon" for a Najdorf, "Four Knights Game" for a
  Sicilian Four Knights, "King's Indian Attack" for a King's Indian). Spellings are evened out (Grünfeld,
  Gruenfeld; Defence, Defense; King's, Kings; 4 Knights), and how telling a name is comes from the whole
  book of names ("Najdorf" alone is a Sicilian, "Four Knights" alone could be three openings). Numbered
  moves in a title or chapter count for it when they're this line's (up to the board's move counts most)
  and against it when they're another line's (6.Bg5 for a 6.Be3 Najdorf); the pawn structure's name
  counts too. Lectures on many openings, Shorts and long streams without a chapter on it rank lower. Each
  video says why it matched. A search of all of YouTube (100 units) is an extra you press for, and its
  results aren't kept.
- **Playing a video** — a video's picture or title plays it in the finder, in YouTube's embedded player
  (its IFrame Player API, in privacy-enhanced mode: `youtube-nocookie.com`), above the lists and starting at
  its chapter or game; it keeps playing while you step through the line on the board. With a modifier key
  (or the middle button) the link opens YouTube instead. The player is YouTube's own, unchanged: never under
  200x200 and never covered (YouTube's developer policies, III.I.6), `src/components/VideoPlayer.tsx`.
- **Tagging positions as a video plays** — *Tag positions* under the player opens the video with a board
  under it (on a phone) or beside it (on a wider screen), never over it. Choose where the video's moves
  start (the position the finder is at, the start position, or a FEN) and press *Start tagging* when the
  video shows it; then play the moves on the board as the video plays them, and each position is stamped
  with the player's current time (`getCurrentTime()`). *Take back* removes a wrong move and the time it
  made (never a time saved before); ◀ ▶ step along the moves you played, keeping their times, to play
  another line from an earlier position; −10s, +10s and +30s skip through the video; *Mark here* stamps
  the board's position at the time now (again, if it had one); a position the video reaches twice keeps
  the first time. *Save* keeps the video's timeline: one row per video in the `videoTags` table, with the
  video's id and a compact list of [position key, second, the move that got there], nothing from YouTube's
  API (`src/lib/videoTags.ts`, `src/components/VideoTagger.tsx`). Tags are yours: they sync and are in
  backups, like your notes. At a position you tagged, the finder lists the video first, under *You tagged
  this position*, with "at 12:34"; opening it starts the player there (two seconds early, as you play a
  move a moment after the video shows it), and while a video plays, *This position: at 12:34* jumps it to
  the position on the board. Its title and picture come from the 30-day index (a tagged video no longer in
  it shows only its id; the player shows the rest).
- **YouTube's logo** — YouTube's developer policies (III.F.2) ask for YouTube's branding wherever what its
  API gives is shown, following its branding guidelines
  (developers.google.com/youtube/terms/branding-guidelines). Tabiya is useful without YouTube, so it shows
  the YouTube logo (not "developed with YouTube") next to the feature: at the top of the finder, in the
  tagging view, and in Settings → Videos (the channels there come from the API), linked to YouTube
  as the guidelines require. It's the "Full Color" logo for dark backgrounds from YouTube's own download
  (brand.youtube), shown 20px tall (the guidelines' minimum for Data API clients), with clear space around
  it at least the size of the triangle in its icon (9px), on the app's solid background, never recolored or
  otherwise changed, and never the most prominent thing on the page. No stable Google-hosted address serves
  the logo on its own (only zip downloads), so the PNG ships with the app (`src/assets/youtube/`, cut to its
  edges and resized, which the guidelines allow); it's YouTube's trademark, not covered by Tabiya's license
  (Settings → Data → About & credits says so).
- **Danya's speedruns, by opening** — the finder also reads the [Naroditsky Speedrun Opening
  Index](https://ookinizay.github.io/openings.html), a fan's table of the openings in five of his series
  (Sensei, Back to 3000, Masterclass, Top Gun, Beginner to Master: about 475 games, written down by hand,
  so a few may be wrong), each with Danya's color and where the game starts in the video. Its games are
  matched by their opening's name like a video's chapters, and each links to its time in the video. It
  needs no YouTube key (it's shown even before you add one); the table is read from that site at most once
  a week and kept on the device, and nothing of it is in this repository (`src/lib/speedrunIndex.ts`).
- **Speedrun games in their videos** — many speedrunners play their series on a public Lichess or
  Chess.com account, but the videos come out when they come out, not after each sitting. A series in
  Settings is a channel's videos (the words their titles share, or a playlist) and the account; its games
  download like a scouted player's (Builder → Players), and the games that reach the position on the
  board come first in the finder, each with its video at the time the game starts. A game linked in a
  video's description is in that video (at the timestamp on the link's line, if any), and so is one whose
  opponent a chapter names. For an account used only for the series, the rest are lined up by their
  times (`src/lib/speedrunAlign.ts`): the videos in order (by episode number when most have one), the
  games in order, each video taking a run of consecutive games played before it came out (a live
  stream's recording: while it ran) whose time adds up to the video's length. Each game's time is
  worked out from when the next one started (Lichess) or the last one ended (Chess.com), pauses
  included, as a recording has them; a long gap starts a new sitting. Every way of cutting the games into
  runs gets a cost (the time not fitting the video's length, a run starting or ending mid-sitting, games
  left out, a video with no games, "Game 1, Game 2…" chapters not matching the count), and a forward and
  backward pass over all of them gives each game the chance it's in each video, not only one best
  guess. Where in the video comes from the games before it in its run (or the nearest game whose place is
  known), the video's cuts spread evenly. Each link says how sure it is (very likely, likely, maybe) and
  how far off the time may be. On made-up series (sittings of 5–12 blitz games, some cut into two
  videos, a few games left out, videos edited down to 80–100%), 99% of games land in the right video and
  80% within a minute and a half; where every sitting is cut into two videos, 94%, with the links near
  the cut marked less sure; of over 3,000 links it gave 95% or more, across harder mixes too, one was
  wrong. Games on an account used for other things too are only linked by the description or the
  chapters.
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
- **Table or List** — each explorer pane has two views, switched at the top (remembered per pane):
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
