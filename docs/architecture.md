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
    fsrsFit.ts      FSRS's numbers fitted to your own answers, bad days left out (services/fsrsFit.ts runs it)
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
    maia.ts         what Maia's net reads and says: a position as numbers, which answer is which move, the ratings
    playOut.ts      a position played out: how Maia's move is picked, when it's decided, where it slipped
    rematch.ts      where a lost game's rematch starts (your last move that let a won game go), and one that's won
    month.ts        what a month came to: its numbers against the month before's, a move you got and one that still slips
    usage.ts        what you use: time per page, days used and counts, as plain text to copy (Settings → Data)
    videoList.ts    your video list: a video's positions, packed small, and looking a position up (below)
    endgameKind.ts  which kind of endgame a position is (rooks, knight against pawns, …), for finding videos about it
    videoMatch.ts   which videos' titles are about a line: opening names, moves, pawn structure
    videoTags.ts    positions tagged by hand in videos (earlier versions), and finding them
    lessons.ts      Lessons: where a video stops for you to solve, your changes to that, how each went
    lessonPart.ts   a lesson position's tag: openings, tactics, positional or endgames, by the mistake sorter's rules
    lessonAnswer.ts Stockfish's lines put right by the tablebase, for a position's solution
  db/             Dexie (IndexedDB) schema, settings, repertoire mutations, change stamps for sync; live.ts:
                  the reads everything on screen shares (chapters, moves, cards, settings…), read once
  services/       network + persistence glue: explorer cache, game sync, coverage runner, backup,
                  device sync (cloudSync.ts) through your account (account.ts: Sign in with Lichess;
                  syncFiles.ts: the synced copy's groups of rows), the video list (videoList.ts, its own database
                  and its own file in the account, below) and Maia (maia.ts: how likely each move is for a human of a rating;
                  below)
  components/     chessground Board, explorer panel, small UI pieces (ui.tsx: PageHeader, the head of every top-level page;
                  Chip and Button, below); the videos that show a position
                  (PositionVideos.tsx; VideoMoment.tsx: one line under an answer); ExerciseFrame.tsx: one frame for every exercise (the top bar with
                  the day's parts, lib/dayStrip.ts; the feedback sheet), TodayCard.tsx's TodayNext / TodayContinue its ends
  pages/          one component per tab
  workers/        web workers: countParts.ts counts a scouted player's games into the position index; maia.ts runs
                  Maia's net (maia.wasm, built from scripts/maia/); fsrsFit.ts fits the review spacing to your answers
  dev/            dev server only, never in a build: stand-ins for the network data and a sample profile (below)
  worker/         the Cloudflare Worker's routes, run by worker/index.ts: the phone stop check (stop.ts,
                  /api/stop), the stop watcher (watch.ts, /api/push/…), accounts for sync (account.ts,
                  /api/account/…; /api/time, your chess minutes a day and week's plan for a planner)
  App.tsx         tab registry + hash router
  look.css        the look on top of the parts: groups, titles, corners, bars (after styles.css)
  styles.css      every style; its first blocks are the color tokens and the Higher contrast set, written by
                  scripts/gen-tokens.mjs, then the scale tokens, written by scripts/scale-codemod.mjs (below)
```

### Maia

`humanMoves(key, rating, { before })` in `src/services/maia.ts` gives every legal move of a position with how likely
a human of that rating is to play it. Any page can ask; `maiaOnDevice()` says whether that would
start the 5.3 MB download. `before`, the positions on the way there, makes it right 2 or 3 more times in 100.

- **The net** is Maia-3 5M, the authors' weights (GPL-3.0, `public/maia/README.txt`). `scripts/fetch-maia.mjs` runs
  before `npm run dev` and `npm run build`: it downloads them from the authors' page on Hugging Face (21 MB), keeps
  the part that predicts moves, makes its numbers 8-bit ones and checks the result's hash. The file isn't in the
  repository. A build without the network has no net, and the Engine tab says it couldn't be downloaded.
- **It runs** in a worker, in WebAssembly written for this net alone (`scripts/maia/maia.c`, 21 KB built, committed as
  `src/workers/maia.wasm`; `scripts/maia/build.sh` rebuilds it): a general runtime for such nets is a 15 MB file.
  About 20 ms a position on a computer and 8 MB of memory, given back after a minute without questions.
- **The tests** (`src/test/maia.test.ts`) hold the numbers it reads and the moves it answers with to the authors' net.
  A mistake there gives believable nonsense, not an error.

### The link's preview card

A text or a post that has the site's link shows a card: the `og:` tags in `index.html` and the picture
`public/share.jpg` (1200×630). When the look changes, redraw the picture from fresh phone screenshots with
`scripts/share-card.cjs` (the two commands are at its top). Every page has the same card: the part of an address after
`#` never reaches the server. Messaging apps keep a card they've already fetched for a while.

### Going to a page you've been to

The next frame after the press shows how the page looked (a copy of its elements), while the page itself is drawn out of
sight; it takes the copy's place once nothing on it has moved for 120 ms, 0.6 seconds at most
(`src/components/usePageTurn.ts`). A press on the copy is made on the page as soon as the same button is there. Back
goes to the place you had scrolled to, which has a copy of its own.

- **What's kept** (`src/services/pageCopies.ts`): the first screenful of each page in the bar and Study's parts, for the
  day, on this device (the cache `tabiya-pages`: not synced, not in a backup, gone with *Delete all data* and with each
  new version), so the first visit after the app opens is as quick; and builders and reviews as you left them (one copy a
  chapter or game, not one a move), until the app closes. A page is copied under its plain address only while nothing on it has
  been pressed: what you open there isn't what that address opens. A new page that people come back to goes into `KEPT`.
- **An address changed in place** (`replaceHash`) is the same page, not a turn.
- **The check**: `node scripts/page-turn.cjs` (dev server running) goes round all of them on a phone and a computer: the
  copy is there at once and looks like the page, Back finds its place, a press on the copy arrives, quick changes end on
  the last page, and the builder's panes keep their size.

### Adding a tab (e.g. engine-powered game review)

Tabs are registered in the `TABS` array in `src/App.tsx`; add a page component under `src/pages` and an
entry there. Games are stored with full move lists and, when available, clock times (`StoredGame.clocks`),
and `GameViewer` in `src/pages/Games.tsx` already replays games on a board — a Stockfish (WASM) review
would plug into that viewer or a new `review` tab.

## Color and buttons

- **Tokens come from the generator.** `scripts/gen-tokens.mjs` (with `scripts/color.mjs`) builds every color token
  from three inputs, the way Linear generates its themes: a warm base hue for the grays, the green, and a contrast
  value, in OKLCH (equal lightness looks equally light whatever the hue). It writes two blocks at the top of
  `src/styles.css`: the look (`/* tokens:start` to `/* tokens:end */`) and, after it, the Higher contrast setting's
  set (`/* contrast:start` to `/* contrast:end */`: the same rules at contrast 1.25, only the tokens that change,
  under `:root[data-contrast='high']`). Never edit either by hand: change the inputs or rules in the script and run
  `node scripts/gen-tokens.mjs` (`--check` only checks; `--contrast 1.4` prints another contrast without touching
  styles.css). `src/test/tokens.test.ts` fails if the blocks and the script disagree, checks that the higher set
  reads more clearly, and that the stop page (`src/worker/stop.ts`) and the page shown when the app fails to start
  (`index.html`) use the same values.
- **Higher contrast** (Settings → Board, `highContrast`, synced): `src/lib/contrast.ts` sets `data-contrast="high"`
  on `<html>` and remembers it on the device, so a page starts in it before the settings load. Anything drawn from
  tokens follows it; a color written by hand wouldn't, which is one reason the lint below forbids them.
- **The look: gray groups on a near-black page** (look A, December 26). A page is `--bg` (#090808); what belongs
  together sits on one flat gray (`--panel`), with no border, shadow or gradient, and its rows are split by a
  hairline. A box you type or pick in is darker than its group (`--field`) with a thin outline, so it never looks
  like a button; a plain button is white at 9% (`--fill`). Titles are large, small labels are gray and in plain
  case. Corners come in three sizes: 5 for labels, 8 for buttons and fields, 12 for groups (10 for the track joined
  buttons sit in), drawn as continuous curves where the browser can. `src/look.css`, loaded after `styles.css`,
  holds what the look changes on the parts and pages; the base rules are in `styles.css`.
- **Green is the next step, blue is where you are.** The solid green is the one next button (and, as text, a tint or a
  tick: done and right, `--good-soft` for its light text). What's picked or on is `--blue-fill` with white: a segmented choice, a chosen chip, a tick
  box, Stockfish's switch, the question you're on, whose clock is running, the move you're on. The opening builder's
  own controls keep their green.
- **Your moves are amber, theirs blue**: `--mine` and `--theirs` for names, `sideArrow` and `trailStep` in
  `src/lib/lineTrail.ts` for arrows (pairs of equal OKLCH lightness; its test holds them to it). `src/lib/arrowShape.ts`
  draws every arrow the app puts on a board (`Board`'s `arrows`), as chessground custom shapes.
- **Use the tokens, not new hex values:** surfaces `--bg`, `--field`, `--bg2`, `--panel` to `--panel3`; hairlines `--border` and `--field-line` and button
  fills `--fill`, `--fill-hover` (white at a strength, so they show on any surface); text
  `--text`, `--muted`, `--faint`; tinted boxes and chips `--good-bg`/`--good-border`, `--bad-bg`/`--bad-border`/
  `--bad-soft`, `--info-bg`/`--info-border`, `--warn-bg`/`--warn-border`/`--warn-soft`; translucent green in four
  strengths `--accent-a1` to `--accent-a4`; white and black `--white`, `--black` (text on fills; shadows, scrims,
  masks); grays between the surfaces and the text, named by lightness, `--gray-34` to `--gray-90` (strokes,
  swatches, legends); the three
  thirds `--third-tactics`, `--third-games`, `--third-study`; charts `--chart-1` to `--chart-8`; and fixed colors
  with a meaning of their own: move glyphs `--glyph-*`, the Repertoire views `--v-memory`/`--v-coverage`/
  `--v-results`, tags for panes, sources and kinds `--tag-gold`/`--tag-sky`/`--tag-coral`/`--tag-violet`, a board
  in a preview `--board-*`, `--chessable`, the sealed move's envelope and slip `--paper-*`. Another token with an alpha is `color-mix(in srgb, var(--x) N%,
  transparent)`; a tint of one on a surface is `color-mix(in oklab, var(--bad) 28%, var(--bg))`. Charts where any
  two colors can touch (the lines map) use only `--chart-1`, `--chart-4` and `--chart-5`, and gray past those
  three: never cycle more hues.
- **Scales.** `scripts/style-scales.mjs` holds them; they're tokens in `src/styles.css` between `/* scales:start`
  and `/* scales:end */`:
  - type, 15 sizes: `--fs-10` · 11 · 12 · 13 · 14 · 15 · 16 · 17 · 18 · 20 · 22 · 24 · 30 · 34 · `--fs-40` (a
    page's title is 30, on a phone 34);
  - weights: `--fw-text` 400, `--fw-control` 550 (plain buttons, tabs), `--fw-heading` 650 (headings, filled
    buttons, moves), `--fw-strong` 750 (numbers, big titles);
  - one small label (a section's or a field's name, a table's column heads): `--label-size` 13px, `--label-weight`
    600, gray, never in capitals;
  - spacing for paddings, margins and gaps: `--sp-2` · 4 · 6 · 8 · 10 · 12 · 16 · 20 · 24 · 32 · `--sp-48` (0 and
    a 1px nudge besides; past 32px a size is layout, not spacing);
  - radii: `--radius-5` (labels, marks) · `--radius-8` (buttons, fields) · `--radius-10` (a track of joined buttons) ·
    `--radius-12` (groups) · `--radius-pill` (circles and bars, never a label), or a percentage;
  - shadows: `--shadow-panel` (none), `--shadow-raised` (a board), `--shadow-float` (menus, popovers, sheets, toasts),
    `--ring-focus` (a field with the keyboard's focus), `--ring-right` (the right move's green ring round the board).

  `node scripts/scale-codemod.mjs` writes the scale block from style-scales.mjs and snaps every declaration to the
  scales (a size halfway goes up, 12.5px to 13px; spacing and radii halfway go to the coarser grid, 14px to 16, 18px
  to 16); run it after changing a scale (on-scale CSS comes out the same). It put the stylesheets on the
  scales in the first place (29 font sizes, 30 paddings and 16 radii before it).
- **The opening builder's controls stay exactly as they are** (the owner asked for it): the move strip, Stockfish's
  switch, gear and lines, the pane tabs, the board pane's buttons, the top row and its overview sheet, the Moves and
  Explorer panes' controls, and the plain buttons, small buttons, badges and pills they're made of keep their sizes,
  paddings, radii and weights, on the scales or not. `BUILDER` and `BUILDER_PARTS` in style-scales.mjs list them;
  the codemod leaves them alone and the lint lets them be.
- **The lint** (`src/test/styleLint.test.ts`, in `npm test`) reads every stylesheet under `src/` and fails, listing
  each declaration with its line, on: a raw color (hex, `rgb()`/`hsl()` and the like, or a color's name) outside the
  generated blocks; a font size, weight, radius or spacing value off the scales; a label in capitals; and a scale block that doesn't match
  style-scales.mjs. What may stay off them is its `ALLOW` list (empty) and the builder's controls above.
- **Chips and buttons** (`src/components/ui.tsx`). `Chip` has three kinds told apart at a glance: a label (only
  text: no hover, it does nothing), a link (`href` or `onClick`: it ends in a › and lights up under the pointer,
  because it opens something) and a status (`tone`: good, bad, warn, info, tinted like the badges). `Button` and
  `ButtonLink` name the hierarchy: `kind="primary"` is the screen's one green next step, the default `secondary` the
  plain button, `ghost` a quiet one; `small` for the small size. New code uses them; old markup with the same classes
  (`primary`, `ghost`, `chip`) looks the same.
- **One green per screen.** A filled green button (`primary`) is the next step on that screen, and there is at most
  one. A second choice is the plain button, and so is every row's button in a list (at most the first one to do is
  green). Selected toggles (left or right thumb, Plan's Today and Month) are blue, and
  "Copied" is a tint, not a fill. Where several panels show at once (the computer's builder and game review), a
  panel's own `primary` button is drawn plain unless it's marked `next-step`: the board's Add line, Next gap and
  Continue, and the review's Done reviewing. In the builder the green goes to Add line while there's something to add,
  then to Next gap once you've answered one, else to Play from memory. On Openings an open form (`takes-green`) has it.
  `node scripts/one-green.cjs` (dev server running) visits every screen at phone and computer size and lists any with
  more than one.
- **Things line up.** An icon, a chip or a number shares its label's vertical center; all the text in a panel starts at
  one left edge; space inside a group is smaller than between groups, on one scale (`--sp-*`); a corner inside another
  is the outside one minus the gap between them. `node scripts/alignment.cjs` (dev server running) measures it on every
  screen by what's drawn, with the real font: rows out of line by more than half a pixel (it exits with an error), and,
  to look through, text edges a few pixels apart, gaps off the scale and corners that aren't concentric.
- **White text on green, never dark text.** The button green is `--accent-strong` (white at 3.08:1, accepted); hover
  and press go deeper (`--accent-hover`, `--accent-press`), never lighter. The buttons' hover looks are under
  `@media (hover: hover)`: a phone keeps the hover look on the last button touched. A blue fill is `--blue-fill` (white at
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

- `videos.ts` is the program on your computer that keeps the video list, made up: 40 videos that play the sample openings,
  with drawn pictures, and a series to solve along with (`lessons.ts`). The sample profile is connected to it, so the Videos pane fills when it's opened. (Open the dev server
  at `localhost`: at `127.0.0.1` it shares its name with the program.)

Not faked: the Worker's `/api` routes (sync, the stop watcher: the dev server answers them with its page, which the app
takes as "not there"), signing in with Lichess and its studies, our own copy of the Lichess explorer (asked only
without a token) and the speedrun index. Their panes show the states they show anyone without them.

The phone check (`scripts/phone-overflow.cjs`) switches the stand-ins on, seeds the profile and, after the pages,
visits the views that need the data, each with what must show (a view whose data doesn't show fails): the game
review's tabs in the opening (the explorer's Lichess, Masters with its games, OTB), Similar games in the middlegame
with a game opened and more games, the tablebase at 8 pieces and at 7, the endgame's "what's the result?", Solve
again, new Lichess puzzles, Review a game, Positional with Find the plan and the project's strong games, the model
games, the builder's variation picker, the exercise bar's ⋯ sheet (a puzzle, Win back) and Settings' sections. A box
may scroll sideways only if its CSS sets `overflow-x` (as `.table-wrap` does): one that scrolls only because of its
`overflow-y` (a phone tab) is reported, which is how the Similar games pane's long rows were missed before. Views marked
`typing` tap a text box and check that only it and the whole board show, above the keyboard. It runs four phones side
by side (about a minute). `SHOTS=<folder>` saves a screenshot of each page and view.

## Reading notes (`scripts/notation/`)

The moves in a note are found in the browser, as you type, by the site's own code: `src/lib/noteMoves.ts`, with
`src/lib/squareOrMove.ts` for whether "h6" is a square or a pawn's move. That second question is answered by the words
around it: each clue ("to …", "… square", "plays …") has a weight in `src/lib/squareWeights.json` (17 KB), and the sum
says which. Python learns the weights and checks the whole reader, and never runs on the site:

```
python3 -m venv <scratch>/venv && <scratch>/venv/bin/pip install chess
<scratch>/venv/bin/python scripts/notation/notation.py fetch    # the books, into scripts/notation/corpus/ (not committed)
<scratch>/venv/bin/python scripts/notation/notation.py train    # writes src/lib/squareWeights.json
<scratch>/venv/bin/python scripts/notation/notation.py check    # edge cases, answer key, both counts below
<scratch>/venv/bin/python scripts/notation/notation.py read "e4 e5 Nf3" "A note to try"
```

- **The books**: Edward Lasker's *Chess and Checkers: the Way to Mastership* (1918, Project Gutenberg #4913) and *Chess
  Strategy* (1915, #5614), and Capablanca's *Chess Fundamentals* (1921, #33870), all public domain. Their old notation
  writes a pawn's move ("P-g6", "P-KKt3") and a square ("g6", "KKt3") differently, so every one comes labeled. In
  today's wording: the Wikibook *Chess Opening Theory*, whose page titles give the position each note is on, and
  Wikibooks' 181 other chess pages (all CC BY-SA 4.0).
- **By hand** (`lessons.json`): 426 squares and pawn moves of the Wikibooks that it was least sure about, told apart by
  hand. They teach the most: old books barely help once these are in.
- **Both use the app's code** (`parse.ts` runs it), so what's learned and checked is what the site does.
- **A note it reads wrong** goes in `edge-cases.json`, in made-up words (never a course's), with how it should read:
  `train` learns from it, `check` and the app's tests (`src/test/noteEdgeCases.test.ts`) hold it. `labels.json` is the
  answer key: 527 squares and pawn moves of the Wikibook, picked at random and labeled by hand, never trained on.
- **Where it stands** (`check`, 2,773 notes): 91% of numbered moves are links, none to another move number; the rest
  mostly need moves the note leaves out. 84% of the other moves are links too. In the answer key, 382 of 400 squares stay words (96%) and 125 of 127 pawn
  moves are links (98%).

### Moves without their letters (`src/lib/pasteRows.ts`, `src/lib/bareMoves.ts`)

A line copied from Chessable's Learn tab is rows of moves with the piece pictures left out and the next number stuck
to the move before it ("9... d610. e2"), each note on the rows after its move. `pasteRows.ts` finds every place in a
paste the line could carry on (a row of nothing but moves, or a move number where a sentence starts) and takes the
ones whose numbers follow on. Without letters it tries every piece that could have made each move, keeps the 60
likeliest lines as it goes, and takes the likeliest one that works to its end. What makes one likelier: it's the
board's move, one of yours, or in the opening book; the notes name it by its number; and `bareMoves.ts`'s clues (which
piece goes to that square this early, whether it would hang there, whether it takes back), whose weights are in
`src/lib/bareMoveWeights.json` (26 KB, in a chunk with the paste reader, loaded with the builder), learned from games: any month of
[Lichess's public games](https://database.lichess.org) (CC0), here January 2013:

```
zstdcat lichess_db_standard_rated_2013-01.pgn.zst | node_modules/.bin/tsx scripts/notation/letters.ts   # about 20 s
<scratch>/venv/bin/python scripts/notation/pastes.py            # how many lines it reads right (--show: what it doesn't)
```

`pastes.py` writes real annotated lines (25 games of the books above, 683 openings of the Wikibook) out the ways a copy
can look, pastes each with its line on the board, half of it, another line and nothing, and counts the lines it reads
whole. Of the 683 openings, before this reader and with it:

| How the copy looks | Its line on the board | Nothing on the board |
| --- | --- | --- |
| Rows of moves, with letters | 13.5% → 99.7% | 10.1% → 99.6% |
| Rows of moves, no letters (the Learn tab) | 1.0% → 99.7% | 0.6% → 89.6% |
| The same with no line breaks | 1.0% → 57.2% | 0.4% → 50.1% |
| Numbers and notes only (the Explorer tab) | 100% → 100% | needs the line on the board |
| Moves and notes in one paragraph, as a book | 16.7% → 73.6% | 12.7% → 74.4% |

Of the 71 openings it doesn't get whole with no letters and nothing on the board, it lists the first wrong move to
check in 55. The books' games go deeper (35 moves on average, counting both sides'): 48% whole with nothing on the board, 100% with the
game on it. The Wikibook is a hard test for the paragraph kind, as its pages often start with the move they're on.

## Accounts and sync on Cloudflare

The site runs on Cloudflare's Workers Free plan: static files from `dist/`, and a Worker (`worker/index.ts`) for
`/api/…`, with two kinds of Durable Object (SQLite-backed, listed in `wrangler.jsonc`; a new class needs a new
migration tag, never an edit to an old one, and so does taking one out): `StopWatch`, one per phone with the stop watcher
on, and `Account`, one per Lichess username (`idFromName` of the lowercased name).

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
- **The video list** is a second file in the same account (`?file=videos` on `head`, `get`, `put` and `write`): the same
  pieces, manifest and compare-and-swap, but a table, a version and a size limit (128 MB) of its own, so a big list never
  slows or blocks the sync of the training data.
- **Testing**: `src/test/account.test.ts` runs the Worker's routing and the `Account` object against an
  in-memory SQLite (`node:sqlite`), with a stand-in for lichess.org; never the deployed site.

### The video list

`src/lib/videoList.ts` turns what the program on your computer knows of a video (every change of its board, by second) into
its positions: the second each first shows, how long it stays, the move played next. They're packed 100 videos to a pack: a
position is a 64-bit hash of its key with its numbers beside it, 16 bytes, in columns sorted by hash, so a lookup is a binary
search per pack and nothing is unpacked into objects. Measured on 5,000 made-up videos (1.2 million positions, 20 MB): a
lookup takes 0.01 ms, opening a pack 0.2 ms, matching 5,000 titles 8 ms.

`src/services/videoList.ts` keeps the packs and the thumbnails in a database of their own (`tabiya-videos`, never in the sync
of the training data or in backups) and brings them up to date when the Videos pane opens, at most once a minute:

- **From the program**, once connected: `http://127.0.0.1:47614`, this computer only. `GET /v1/list` says how many videos
  there are and the newest one's time, `/v1/videos?after=<time>` gives those read since, 50 or so at a time, and
  `/v1/thumb/<id>` a picture. It answers only Tabiya's own pages. Browsers ask before a site may reach this computer, so the first
  question is only asked when you press Connect.
- **With the account**, signed in: a pack is a group (`p0`, `p1`, …) named by its hash, its thumbnails another (`t0`, …). New
  videos go into the last pack, so a night's videos change one pack and a phone downloads only that. Thumbnails come down
  a pack at a time, when one of them is shown. Two computers that both added videos: the second save is refused, takes in the
  other's and goes again. The same videos always pack to the same bytes, so devices agree on the hashes. A lesson's positions are a
  group too (`l.<video>`), fetched when the lesson is opened.

A pack's head also says which pawn structures and kinds of endgame are on the board for 20 seconds or more in each video
(`kindsOf`), for *The same pawns*. A list made before that is read from the program once more, whole.

### Stockfish on this computer

`src/services/engine.ts` picks for each search: the helper at `http://127.0.0.1:47616` when this browser is connected to it (`src/services/engineHere.ts`) and it answers,
else the worker with the browser's Stockfish. Never both for one question.

- `GET /v1/engine` says it's there. `POST /v1/search` takes a position, depth, number of lines, time and moves (never Stockfish's own commands) and answers with a
  line of JSON per line found, `{"best"}` last. Closing the connection stops the search. It runs one search at a time for all of the app's four engines, a
  question that something waits on (`keep`) before the Stockfish box.
- An answer that ends without `{"best"}`, 8 seconds of silence, or a refusal: the browser's Stockfish does the search over, and what was shown stays until it's deeper.
- A helper that's gone is looked for again when there's something to search, at most every 30 seconds, and nothing waits for that. A page's first search waits up
  to a quarter of a second to hear whether it's there.
- Being connected is kept in this browser's `localStorage`: it's about this computer, so it isn't synced.
- The stand-ins (`?fake`) answer for everything on 127.0.0.1, so with them on the helper is never there.

### Lessons

`src/pages/Watch.tsx` plays a series in YouTube's embedded player (`src/services/ytPlayer.ts`, the IFrame Player API: no
key, nothing downloaded; the player is never covered or changed, and while you solve the page with it only waits, paused).
`GET /v1/series` on the program on your computer says which playlists to solve along with and what's been read, and
`/v1/lesson/<id>` gives a video's positions by the second and the seconds at which the speaker asks for a solution; an older
program answers 404, and the page says so. `src/lib/lessons.ts` turns that into stops. A stop's id is its position's (a hash of
the pieces), so your changes and tries still belong to it when a video is read again with times a little off.

`/v1/series` also has `more`: the other videos with something to solve in them, names only. They're kept as one small list
(`kv`, `lessonsMore`), and a lesson of theirs is fetched when it's opened (`openLesson`): all of them in every sync would be
too much for a phone. Their positions go with the video list instead, in the account's own file for it: the computer keeps
the last 1,000 read (`keepLessons`, about 7 KB for a 48-minute lesson) and sends each as a group of its own (`l.<video>`), so another
device downloads just the one it opens (`lessonKept`). An older program doesn't send `more`, and then what's here stays.

A video's positions (`lessons`) and what you've done with it (`lessonWork`: where you left off, stops moved, added or
taken out, whose move it is, notes) are two tables, so a place saved every 15 seconds of playing (quietly, without a sync)
doesn't send the positions again. Tries are endgame tries (`endgameTries`, drill id `v:<video>:<stop>:<side>`), so the
endgames' *Your tries* and four questions work on them as they are.

`src/services/lessons.ts` works a position out in the background while the video plays (`answerFor`): Stockfish at depth 22
with the tablebase's word on each move's result (`lib/lessonAnswer.ts`), then the critical variations as for a game's card
(`lib/solutionTree.ts`). `PuzzleSolver` takes the position itself (`from`) and an `answer` that may still be on its way.
The same lines sort the position (`sortPosition` in `lib/lessonPart.ts`): a lone good move is read as `slipKinds.ts` would read
playing the second best. The app's tags (`sorted`) and yours (`parts`) are two maps on `lessonWork`, so the app can sort again
without touching yours. `services/lessonClock.ts` keeps the time: an `ActivityClock` that waits for an answer, and writes a row per
part and visit (`what: 'lesson'`).

In the dev server the series is made up (`src/dev/lessons.ts`) and a stand-in takes the player's place (`src/dev/player.ts`,
`window.fakePlayer.rate` to run it faster): YouTube itself is never asked.

The data pipelines for the explorer sites are described in `gamesdb/` (`SPEC.md`, `LICHESS.md`, `POSITIONS.md`).

Loading: every page but Home is a chunk of its own (`src/App.tsx`), so the app opens with only what Home needs
(289 KB of script gzipped instead of 514), and the other pages are fetched two seconds later in the
background, so a tab still opens at once and the service worker has them for offline use. Late code is loaded by
`late` (`src/lib/late.tsx`), not React's `lazy`: a Suspense keeps its fallback up for 300 ms once it has shown, so every
page opened in the app's first two seconds waited that long, as did a computer's first builder or review
(`src/components/LateStudio.tsx`: the panes, fetched ahead with the pages, never on a phone). To measure opening:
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

Games reads only the games of the period it lists (`recentGames` in `src/db/live.ts`, one read shared with Home's games
to review); a search or a filter reads all of them, in pieces of three months so the page can draw in between. Going
through many games for something (whose mistakes aren't cards yet, the endgames check, "Do endgames decide your games?")
goes a few milliseconds at a time and keeps each game's answer; rows found that way are written together, since each
write has the page read again. Dexie's own cache is off (`openDb`): it copied every row for each query asking.

**The speed check** opens every page and presses every button, on a phone and a computer, against a production build
with the stand-ins and a made-up profile of two years of use (3,000 games, 1,500 moves). `answers` is the time to the
first frame after the press (what INP measures), `shown` to the moment nine tenths of what it brings is on the page, and
`done` the last change of the page it brings:

```
node scripts/speed.cjs build --out <dir>/dist && npx vite preview --outDir <dir>/dist --port 5480 &
node scripts/speed.cjs seed --dir <dir>/prof
node scripts/speed.cjs pages --dir <dir>/prof                              (each page and view, 5 times)
node scripts/speed.cjs clicks --dir <dir>/prof --json <dir>/clicks.json    (each button once, about 15 minutes)
node scripts/speed.cjs rest --dir <dir>/prof --json <dir>/clicks.json --part 1/3      (what it couldn't press, from a fresh profile)
node scripts/speed.cjs again --dir <dir>/prof --json <dir>/clicks.json --why   (the slow ones again, with what changed when)
```

Run it with nothing else going, one size at a time (`--sizes phone`) for numbers to quote; the first pass is a screening,
and `again` has the last word: it says how many times it could press each one, and one press right after a start is slower
than the rest (the "In games" link on Openings: 88 ms, then 56). In December 2026 it opened every page in under 100 ms and
pressed 1,208 of 1,320 buttons (the rest need a state it doesn't get back to): ten took 100 ms or more in the screening,
none in a quiet run, and half take 16 or less. (The same on December 28: 849 pressed, four at 104 to 112 in the screening,
80 at most alone.) The stand-ins make up the network's answers on the page's own thread, so
"done" is later here than on the site.
What still moves after that is numbers arriving from the network, the engine, and animations. Two things were slow.
Opening Games, 100 times each: 93 ms instead of 528 on a computer, 79 instead of 498 on a phone. And the first tap on the
explorer's My games: 16 ms instead of 152, now that your games are counted once for everything on screen, ten milliseconds
at a time, half a second after an explorer opens (`src/db/yourIndex.ts`).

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
