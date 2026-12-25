# Architecture

How the code is laid out, for whoever works on it.

## Project layout

```
src/
  lib/            pure logic, unit-tested (no DOM, no DB)
    chess.ts        position keys (FEN minus clocks, legal-ep only), SAN/UCI helpers on top of chessops
    graph.ts        RepGraph: repertoire as a position graph (paths, topo order, orphans)
    pgn.ts          PGN ⇄ repertoire edges (variations, comments)
    srs.ts          FSRS wrapper, retrievability, difficulty labels
    trainer.ts      plans each training line (what to auto-play, what to ask)
    coverage.ts     "1 in N" reach-probability analysis
    prep.ts         compares games with repertoires (forgot prep / they left your prep / end of prep)
    modelGames.ts   model games: a chapter's main branches, choosing master games, guessing a game's moves
    modelStudy.ts   playing one through: a guess scored by Stockfish, the 3–5 stops and what you write there
    modelLibrary.ts the one library of model games: where each comes from, the next one to play
    positionalProject.ts  Positional's project: structures ranked by what they cost you, its finish line and
                    trend, Knowledge or skill?, the rating that sets the page's order
    positionTests.ts  Positional tests: which positions qualify, scoring a move, spaced misses, difficulty, sessions
    sts.ts          the Strategic Test Suite pool (public/sts/, read at run time): which positions, partial credit
    slipKinds.ts    what kind of slip each middlegame slip was (allowed, missed, miscalculated, positional, a
                    thrown win by rating, unclear), from the review's stored lines; the check against your tags
    slipReveal.ts   a Win back card's slip told once you've answered it ("In your game this was: …")
    tacticCards.ts  missed puzzles and your game mistakes as spaced cards, every game card your position before
                    the move; older punishment cards put that way (reformed)
    insights.ts     mastery scores per move and per line
    mygames.ts      opening explorer built from your games
    positionIndex.ts  a scouted player's games as a position index kept in the database (explorer's Players tab)
    fastReplay.ts   replays games' moves quickly for the position index (chessops for anything unusual)
    importers/      Lichess NDJSON + Chess.com archive parsers/downloaders
    syncMerge.ts    merges two copies of the database row by row (device sync)
    dayParts.ts     today's session as positions with a finish line: each part's size, caps, the week's days
    usage.ts        what you use: time per page, days used and counts, as plain text to copy (Settings → Data)
    videoText.ts    a YouTube video's duration, chapters, game links and episode number
    videoMatch.ts   which videos are about a line: opening names, moves, pawn structure
    videoTags.ts    follow-along tags: positions stamped with a video's time as it plays, and finding them
    speedrunAlign.ts  which speedrun video a game is in, and where (links, then lining up the times)
  db/             Dexie (IndexedDB) schema, settings, repertoire mutations, change stamps for sync; live.ts:
                  the reads everything on screen shares (chapters, moves, cards, settings…), read once
  services/       network + persistence glue: explorer cache, game sync, coverage runner, backup,
                  device sync (cloudSync.ts) through your account (account.ts: Sign in with Lichess;
                  syncFiles.ts: the synced copy's groups of rows), the YouTube index (youtube.ts, its own database,
                  never synced), YouTube's embedded player (ytPlayer.ts, its IFrame Player API) and
                  speedrun series (speedruns.ts)
  components/     chessground Board, explorer panel, small UI pieces (ui.tsx: PageHeader, the head of every top-level page); the video finder (VideoFinder.tsx,
                  VideoPlayer.tsx, VideoTagger.tsx); ExerciseFrame.tsx: one frame for every exercise (the top bar with
                  the day's parts, lib/dayStrip.ts; the feedback sheet), TodayCard.tsx's TodayNext / TodayContinue its ends
  assets/         files bundled with the app (YouTube's logo, from YouTube's own download: its trademark,
                  not under the GPL)
  pages/          one component per tab
  workers/        web workers: countParts.ts counts a scouted player's games into the position index
  dev/            dev server only, never in a build: stand-ins for the network data and a sample profile (below)
  worker/         the Cloudflare Worker's routes, run by worker/index.ts: the phone stop check (stop.ts,
                  /api/stop), the stop watcher (watch.ts, /api/push/…), accounts for sync (account.ts,
                  /api/account/…) and the shared YouTube key (/api/yt/…: ytProxy.ts, the Lichess sign-in
                  check ytAuth.ts, the daily budget ytBudget.ts)
  App.tsx         tab registry + hash router
  styles.css      every style; its first block is the color tokens, written by scripts/gen-tokens.mjs (below)
```

### Adding a tab (e.g. engine-powered game review)

Tabs are registered in the `TABS` array in `src/App.tsx`; add a page component under `src/pages` and an
entry there. Games are stored with full move lists and, when available, clock times (`StoredGame.clocks`),
and `GameViewer` in `src/pages/Games.tsx` already replays games on a board — a Stockfish (WASM) review
would plug into that viewer or a new `review` tab.

## Color and buttons

- **Tokens come from the generator.** `scripts/gen-tokens.mjs` (with `scripts/color.mjs`) builds every color token
  from three inputs, the way Linear generates its themes: a warm base hue for the grays, the green, and a contrast
  value, in OKLCH (equal lightness looks equally light whatever the hue). It writes the block between
  `/* tokens:start` and `/* tokens:end */` at the top of `src/styles.css`; never edit that block by hand: change the
  inputs or rules in the script and run `node scripts/gen-tokens.mjs`. `src/test/tokens.test.ts` fails if the block
  and the script disagree, and checks that the stop page (`src/worker/stop.ts`) and the page shown when the app fails
  to start (`index.html`) use the same values. `node scripts/gen-tokens.mjs --contrast 1.25` prints a higher-contrast
  set (for a later Higher contrast setting) without touching styles.css.
- **Use the tokens, not new hex values:** surfaces `--bg` to `--panel3` (a border is the next surface up), text
  `--text`, `--muted`, `--faint`; tinted boxes and chips `--good-bg`/`--good-border`, `--bad-bg`/`--bad-border`/
  `--bad-soft`, `--info-bg`/`--info-border`, `--warn-bg`/`--warn-border`/`--warn-soft`; translucent green in four
  strengths `--accent-a1` to `--accent-a4` (another token with an alpha: `color-mix(in srgb, var(--x) N%,
  transparent)`); the three thirds `--third-tactics`, `--third-games`, `--third-study`; charts `--chart-1` to
  `--chart-8`. Charts where any two colors can touch (the lines map) use only `--chart-1`, `--chart-4` and
  `--chart-5`, and gray past those three: never cycle more hues.
- **One green per screen.** A filled green button (`primary`) is the next step on that screen, and there is at most
  one. A second choice is the plain button. Selected toggles (left or right thumb, Plan's Today and Month) aren't
  buttons and keep their green.
- **White text on green, never dark text.** The button green is `--accent-strong` (white at 3.08:1, accepted); hover
  and press go deeper (`--accent-hover`, `--accent-press`), never lighter. A blue fill is `--blue-fill` (white at
  3.09:1).
- **Evaluations are always from White's side** (+ White is better, − Black is better), in text and in color.

## Testing with made-up data (dev server only)

Local testing can't reach some of the network data the app reads, so the panes built on it never drew in the dev
server or in the phone check. `src/dev/` has stand-ins for it and a sample profile, all made up:

- `fakeNetwork.ts` is the switch. vite.config.ts's `devStandIns` plugin (`apply: 'serve'`) adds it to the dev
  server's page; a build never runs the plugin, and nothing else imports `src/dev` (`src/test/devStandIns.test.ts`
  checks that), so none of it is in `dist/`. It does nothing until switched on in that browser: `?fake` in the dev
  server's address (it sticks; `?fake=0` turns it off), or localStorage `tabiya:fake-network` = `1`. Then it answers
  the app's `fetch` to the hosts in `hosts.ts`; everything else goes to the network.
- `answers.ts` answers in each site's own format: the strong-games sites (the over-the-board explorer and
  structure index, `POSITIONS.md`; the games database, `SPEC.md`), Lichess's opening explorer (masters and Lichess,
  their games' PGN), tablebase, puzzles and cloud eval (always "not there", so Stockfish in the page answers), and
  game imports and ratings for the made-up account `sample.player` (Lichess's game export, Chess.com's archives).
- `fixtures.ts` makes the data: three opening lines (your Queen's Gambit and Italian as White, Caro-Kann as Black),
  each played on with seeded random legal moves into your games and 30 strong games. Each line ends with the pawn
  move that sets the games' main structure, so your games' structures are in the structure index. Players, events
  and usernames are invented, some very long to stress layouts (usernames have a dot, which no real account can).
  The tablebase goes by material, a move's verdict looking one move past it, the position's the best of its moves'.
- `seed.ts` fills the browser's database with a sample profile: two chapters with branches, ten of your games with
  computer reviews (some reviewed) and one over the board for each of the chapters' lines, their mistakes as puzzle
  cards due now, an endgame from a game tried once, Positional's project and two model games, and the made-up
  usernames with a made-up Lichess token (the explorer is only asked with one). `?seed` in the address runs it (and
  switches the stand-ins on); seeding again changes nothing.

Not faked: YouTube (the video finder lists its own index, which needs a YouTube key to fill), the Worker's `/api`
routes (sync, the stop watcher, the shared YouTube key: the dev server answers them with its page, which the app
takes as "not there"), signing in with Lichess and its studies, our own copy of the Lichess explorer (asked only
without a token) and the speedrun index. Their panes show the states they show anyone without them.

The phone check (`scripts/phone-overflow.cjs`) switches the stand-ins on, seeds the profile and, after the pages,
visits the views that need the data, each with what must show (a view whose data doesn't show fails): the game
review's tabs in the opening (the explorer's Lichess, Masters with its games, OTB), Similar games in the middlegame
with a game opened and more games, the tablebase at 8 pieces and at 7, the endgame's "what's the result?", Solve
again, new Lichess puzzles, Review a game, Positional with Find the plan and the project's strong games, the model
games, the builder's variation picker, the exercise bar's ⋯ sheet (a puzzle, Win back) and Settings' sections. A box
may scroll sideways only if its CSS sets `overflow-x` (as `.table-wrap` does): one that scrolls only because of its
`overflow-y` (a phone tab) is reported, which is how the Similar games pane's long rows were missed before. `SHOTS=<folder>` saves a screenshot of each page and view.

## Accounts and sync on Cloudflare

The site runs on Cloudflare's Workers Free plan: static files from `dist/`, and a Worker (`worker/index.ts`) for
`/api/…`, with three kinds of Durable Object (SQLite-backed, listed in `wrangler.jsonc`; a new class needs a new
migration tag, never an edit to an old one): `StopWatch`, one per phone with the stop watcher on, `Account`,
one per Lichess username (`idFromName` of the lowercased name), and `YouTubeBudget`, one for the site (below).

- **Sign in** (`POST /api/account/signin`): the app sends a Lichess token; the Worker checks it once with
  `GET https://lichess.org/api/account` and doesn't keep it; the account makes a session (32 random bytes) and
  stores only its SHA-256. The session is `<username>.<secret>`, so every later request goes straight to its
  account, which checks the hash. No Worker secret is needed.
- **The synced copy**: a manifest (each group's encoding, hash and number of pieces) plus the pieces, stored
  under keys made from the group and its hash, so a device skips groups it has. Saves are compare-and-swap on a
  version counter (409 when another device saved first; the app reads again and merges). A big save sends its
  pieces first (`put`), then the save (`write`); pieces nothing refers to are deleted at the next save.
- **Budget**: a sync is one to three requests (`head`, then `get` for new groups, `write` when something
  changed); a save writes a few rows (the version with the manifest, a row in and a row out per changed group).
- **Testing**: `src/test/account.test.ts` runs the Worker's routing and the `Account` object against an
  in-memory SQLite (`node:sqlite`), with a stand-in for lichess.org; never the deployed site.

### The Worker and its secrets

`worker/index.ts` serves the app's files and a few routes (see `wrangler.jsonc`). `/api/yt/<endpoint>`
forwards the video finder's four read-only YouTube Data API calls (an allow-list of endpoints and
parameters: anything else gets a 400) and adds the key from the Worker secret **`YOUTUBE_API_KEY`**, sent as
the `x-goog-api-key` header. Without the secret it answers 503 (`sharedKeyMissing`) and the app says to add
your own key; `/api/yt/status` says whether it's there. Only signed-in Lichess users may use it
(`Authorization: Bearer <Lichess token>`, checked with lichess.org/api/account and remembered by the
token's SHA-256 for a day); the units are counted per user and day in the `YT_BUDGET` Durable Object
(`YouTubeBudget`, migration `youtube-budget`) before the call goes out. The secret is added in the
Cloudflare dashboard (Workers & Pages → `chess` → Settings → Variables and Secrets → Add → type *Secret*),
never in the repository; the key itself should be restricted to the YouTube Data API v3 in Google Cloud.

The data pipelines for the explorer sites are described in `gamesdb/` (`SPEC.md`, `LICHESS.md`, `POSITIONS.md`).

Loading: every page but Home is a chunk of its own (`src/App.tsx`), so the app opens with only what Home needs
(289 KB of script gzipped instead of 514), and the other pages are fetched two seconds later in the
background, so a tab still opens at once and the service worker has them for offline use. A page whose chunk
is in is rendered as it is, not through Suspense (which holds a fallback for 300 ms). To measure opening:
`node scripts/bench-load.cjs` against `vite preview` of a build (100 loads as a returning user, the CPU slowed
4x: Home's content in 563 ms instead of 611, script 289 ms instead of 310).

Home's own reads: the tables most of the app wants (your chapters, moves, cards, repertoires, coverage runs,
the settings) are each read once and shared by everything on screen, live (`src/db/live.ts`), with what's
worked out from them (graphs, the counts of what's due) kept while they stay the same arrays; so the clock
ticking only counts again. A query that filters (`.filter()`, `anyOf`) reads a row at a time, each waiting its
turn behind everything else the page reads, so Home reads whole ranges and sorts them out itself; a count reads
every row too (`anyRows` in `src/db/db.ts` asks whether there's one). Today comes first: the rest of Home is
drawn once it's up. To measure: `node scripts/bench-home.cjs` (seeds a made-up heavy or new profile, then
times 100 loads of Home: Today shown, its boards filled, the page settled, the long tasks; and the main
thread's work as the clock ticks and after a write). With 3,000 reviewed games and 1,500 moves (a production
build, the median of 100 loads): Today in 258 ms instead of 1,037, its boards filled in 312 instead of 1,037,
and a minute of Home left open 123 ms of the main thread instead of 530.

The builder reads a chapter's or a scope's moves (and the plans, and the explorer's usual moves) from the one shared
read of all moves (`movesByChapter` in `src/db/live.ts`), not with live queries of its own: a live query through an
index keeps every row's key it read (to know when to read again), which took over a second of the main thread after
each edit with a big repertoire. Studio panes behind another tab can be left undrawn (`whileVisible` in
`src/components/Studio.tsx`: the Overview, a whole page, was drawn again at every move). A coverage run keeps each
position's legal moves as hashes of where they lead (`successorsOf` in `src/lib/coverage.ts`), so finding
transpositions after an edit doesn't play every move again. To measure: `node scripts/bench-builder.cjs` (seeds four
made-up chapters with 1,600 lines and 2,000 games, stubs Lichess's explorer, then times 100 runs of each step: a move
played on the board until the move list, the explorer, Stockfish's first line and the coverage figure show it; ← and
→; opening a chapter or a color; Add line and the explorer's +; `prof` says where a step's time goes). A production
build, the median of 100 runs on a computer: adding a line shows in 32 ms instead of 1,040 and its gaps are worked
out again in 1.3 s instead of 4.8; the explorer's + 24 ms instead of 1,465; opening all of a color 91 ms instead of
631, a chapter 92 instead of 293; Stockfish's first line after a move 84 ms instead of 312.

[← Back to the README](../README.md)
