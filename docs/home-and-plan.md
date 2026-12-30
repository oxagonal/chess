# Home, Plan and the 1/3 rule

Where a session starts (Home), how the tabs are laid out, and the Plan tab: your week, the 1/3 split, game picks and the stop rule.

- **Welcome and Your first week** (Home) — for someone new: no account, everything stays in the browser. With no
  chapters yet, Home opens on a short welcome with one green button, **Try a sample opening** (a small Italian Game
  and Caro-Kann to try everything on, deleted like any chapter from its ⋯ menu), and beside it *Make my own* (Openings
  with + New chapter open) and *Paste PGN* (Openings with Import open), then "Or just warm up: a puzzle run". Under
  it, **Your first week**: five steps that tick themselves off (add an opening, learn its first moves, bring in your
  games, solve your first puzzles, check your gaps), each with a line on it, and the next one with a button there.
  With one step left it's a single line ("One setup step left: check your gaps · Do it"). *Optional extras*: sync
  your devices (Connect Lichess with *Also sync my devices*, then the same on each device), adding it to a phone's home screen, and where the data lives. It
  comes first on Home until your first moves are learned, then after Today until its steps are done; Hide puts it
  away (Settings → Data brings it back). How the buttons around the board look is asked the first time a board
  appears ([the board](board-and-phone.md)). The guides themselves are where they're used: Settings → Accounts
  (Lichess, Chess.com, sync). Pages with nothing in them yet say what they're
  for and how to start: Openings has the sample, Games asks for your usernames.
- **Today** (Home) — today's session: the three thirds of the 1/3 rule as parts with a number of positions and a
  finish line (`src/lib/dayParts.ts`), each capped so a backlog waits for tomorrow instead of making the day long.
  **Tactics**: a block's worth of puzzles (your block size; "10 puzzles: 3 to solve again, 7 new"), every other one a
  puzzle you missed that's due, or all of them while more than 30 wait ("10 puzzles to solve again"); a run counts its
  puzzles toward it too. **Your games**: the Games tab's two paths, in
  order. *Win back*, one session: the game mistakes that are due (a block's worth at most), then the endgames from
  your games that are due (3 at most); then *Review a game*, the game picked to review (your reviews a day, Settings →
  Training): "5 mistakes, then 2 endgames to solve again, then the game vs X". The row's button says which is next
  (*Win back*, then *Review a game*), and its "or" the other one. **Study**: your study focus, the day's openings to fix
  (3; [openings](openings.md)), the opening moves due (40 at most), then today's new moves (none while more than 60 are due), or the endgames due (3 at most; the
  classics and your own positions: those from your games are your games' part) or the plans to recall (5 at most).
  With a study focus other than openings, up to 20 opening moves a day come after it ("3 endgames due, then 20 opening
  moves"), so openings can take a back seat without being forgotten. Either way the review is only the day's share, not
  the whole pile, and takes the most useful moves first ([training](training.md)). A part's size is
  what's done today plus what's left, so it holds still as you go. A part with nothing to count (nothing due, nothing
  new) is measured by its share of today's planned time instead, as the plan does: your week plan's slots for today,
  else a seventh of your weekly hours, a third each. The time is recorded either way, for the Plan tab and the week's
  split. A better move you sealed in a review and haven't opened is a line of its own there (*Adjourned*, with its
  envelope): one tap goes back to it. With no games at all, Your games is neither done nor to do: it says so, with
  *Bring in your games*, and isn't counted. Today waits until there's a chapter or a game.
  On a phone the green button for the next part stays in view, just over the tab bar, while the parts scroll by.
  **Time today**, under the head line: 15, 30, 45 or 60 minutes, or *All* (the whole list, as above; the default
  each day). A pick fits every part to it (`fitTo`): a third of the time each, the most overdue first within each
  (mistakes, then your games' endgames, before the game; reviews, then openings to fix, then new moves), and what one part doesn't need going to the parts that
  still have something to do. So a short day keeps every part, smaller ("5 puzzles", "6 moves"), and the game's
  review waits for a day with room for it (about 12 minutes of the games' share). The parts open at that size: a
  block of that many puzzles or mistakes, a review or Learn of that many moves (the most useful, whichever
  color); with another study focus, study's time goes to it before the opening moves; what isn't done stays due. The fit is worked out once, when you pick the time, and kept for the day
  (`src/services/todayTime.ts`): finishing a part doesn't make room for more of it. Picking again fits what's left
  to the new time.
  Each third is a row: its position on a board (about a third of a phone's width), then its title, how far along it
  is on a bar ("4 of 10", or "12 min of 20 min" for a part measured by time; its time is in the bar's tooltip), what
  to do there, a line on it, and a quiet "or …" line with the other ways to spend it (Positional is offered once
  there's something to do there: a plan to recall, or a structure your games reach often; its position is your
  Positional project's, once you've started one). The head line says how
  many positions and about how long ("28 positions · about 35 min"), then how many thirds are left. The row up next
  is lit, and one big **Start today's session** (then *Continue: Your games*, or *Resume*) at the foot of the card
  runs the day part after part, "or tap a part to do just that one"; on a computer the three rows sit side by side (a
  smaller board in a narrow column, the words under it when there's no room beside), and the button is at the top,
  beside the title; the day's end there is a strip, its words beside *Keep going* (on its own line under the title
  where the card is narrow). A row that's done shows a check and keeps its last position, dimmed (kept on this device for
  the day), with what was done ("10 puzzles · 9 right", "9 of 10 solved again, 1 endgame played, 1 game reviewed", "7 moves reviewed")
  and *More puzzles*, *Another game* or the study topics as its "or" (a block or session still open is there to carry
  on with). With everything done, the card says so, what comes due tomorrow ("Tomorrow: 6 to solve again, 14 opening
  moves to review", the day's share of them) and that a day off doesn't reset anything. Done before your daily goal (the plan's minutes for today),
  it offers **Keep going: N min** (the minutes left of the goal): one tap and the card fits another round of the
  three parts to those minutes, out of everything still due (mistakes, opening moves, endgames, new puzzles) rather
  than the day's plan, and opens its first part (with Win back already done today, your games' part is another
  block of it, of the size fitted; the same when a longer time is picked once it's done). Past the goal, or on a day off, a quieter *More today? About 15 min*
  does the same.
  **The end of every session** (a puzzle run or block, a single puzzle, Win back, an openings review) is one short
  page (src/components/SessionEnd.tsx, its rules in src/lib/sessionEnd.ts), with at most two things to read:
  - *A fact*, or nothing: something you found after missing it at least twice ("You found the back-rank mate you
    missed on Dec 3 and Dec 14"), or a number over every similar session of the last 30 days, with at least five of
    them ("7 clean in a row, your most since Nov 14"). A tie, or a session under your usual, says nothing; each kind of
    fact is said once a week at most; no praise.
  - *To fix*, only when a button does it: the idea you miss clearly more than the rest (*Solve 10 forks*, a block of only
    those) or the puzzle level; a game mistake missed at least twice in a row (*Open the game*); an opening move missed
    again within 30 days (*Drill it*).
  - Everything else is under *Details* ("12 solved · 4 missed · 19 min"): the numbers and your misses, each with its
    position and answer. It's closed, except when there's no fact and nothing to fix.

  **Continue: (the next part)** is the main button at the foot of each, and of a game review or an endgame drill
  opened from Today, where the frame's buttons always are ([one frame for every exercise](board-and-phone.md)). Opened
  from your games or the Endgames list, those two end with the next game or the next drill instead: one button either
  way, and today's when there's no next one. A part that isn't finished yet (a run that ended early)
  comes first again ("Finish tactics"). Every exercise's bar shows the day's three parts, the one it counts
  toward lit, however it was started. After the last part, **Done for today**: what each part came to, this week's days, what
  tomorrow holds, and Home.
  Something you started and left (a training session, a puzzle block, an endgame drill) turns its third into
  Resume (Win back's block, or an endgame from your games, is Your games' Resume). Each third not done yet shows
  one position on a small board, with what to do there under its line; a tap on either opens it. **Your games**: the
  first of your game mistakes that's due, as the mistakes solver serves them (the costliest
  first), as Win back puts it: your position before the move, from your side, their move before it marked, and
  "Your move, as in your game" (nothing about what kind of mistake it was); with none due, the first endgame from
  your games that's due ("Play it out: White to win"); once Win back is done, the game to review, at the first of its
  moments ("3 moments to look at, starting here"), or how it ended if the computer hasn't reviewed it yet. **Tactics**: the puzzle on the board of a block
  you left, else a puzzle you missed that's due again ("Try it again: you missed it on Dec 3", opening a block of the
  puzzles you missed, since a run mixes nothing in), else the next one Lichess already sent for a block ("Solve this
  one"). Home never asks Lichess for a puzzle just to show one, so with runs (fetched as they go) there's no board
  until something is due. **Study**: with openings to fix left today, the commonest of them ("Openings to fix: 3,
  the commonest first"); else a position from your study focus to drill or add to (openings), or an endgame or
  a pawn structure. With nothing due and no gap worked out yet, as when you're new, openings shows your first move not
  learned yet, else where your line ends ("see what they play next"), and with no chapters the position your own games
  reach most, to start one from there.
- **This week** (Home, under Today) — the days you trained this week as seven squares (today outlined; "4 of 7
  days"), and the week's time split between tactics, your games and study as one bar against the 1/3 rule, with the
  week's time against your weekly hours and the Plan tab for the detail (its per-third targets are unchanged).
- **The orange number is what's left of Today** (`src/services/todayLeft.ts`, `leftOf` in `src/lib/dayParts.ts`): one on
  Home, the positions still to go in all three parts. It goes down with each one done and is gone when Today is done,
  however much is still waiting; what's waiting in all is said in words where you manage it (Study, Tactics, the Openings
  overview, Win back). The browser tab's title and the home-screen icon show the same number, and Study's menu and cards
  show Study's share of it. Settings → Training puts it on each tab instead (Study, Tactics, Games) or turns it off.
- **Come back to** (Home, over Your openings, once there's something in it): the positions whose board corner you folded
  in the builder or a game review ([the board](board-and-phone.md)), the newest first, each with its board, the move it
  comes after and its chapter (or the game's opening). One tap opens it where it was: the builder on that line, or the
  game at that move, even when you last left the game somewhere else. Unfold the corner there and it's off the list. A
  row shows (four, three on a phone), and *Show all* the rest. A chapter deleted since opens the line in all of its
  color's chapters; a deleted game's folds aren't listed.
- **Your openings** (Home, under Today) — one compact card, its figures smaller than Today's title and its labels in
  plain case, so Today stays what the eye goes to. First each color at a glance: how much of your games go down
  lines you know well, what's due (a count: Today and the color's overview start it), *Overview ›*, the chapters
  that need work (under 90% known; each opens the builder) and one thing to do next: the top item of the overview's
  *From your games* for that color, as "From your games: Italian · answer 6...h6" (or *review 5...a6* where you
  forgot your move, *extend after 9.Be3* where your line ended). With nothing from your games, the biggest gap
  instead ("Biggest gap: 1.e4 c5 2.c3 · 1 in 40") and *all gaps →*. Tapping it opens the builder at that position.
  Then your recent games against your prep, in the Games tab's period: how often you forgot your prep, how often
  they left it, and the average moves in book, with the most-forgotten move; when all three are 0, one line says
  so instead ("None of the 16 games in this period went down your lines."). At the foot of Home: moves learned,
  mature (reviewed 3+ weeks apart) and reviews today. On a wide screen Home is two columns: Today (and anything
  that needs you now: a note, the guide while it comes first) in the first, the rest (the guide later on, Your
  openings, the tally) in the second; on a phone, one column in that order.
- **The tabs follow the 1/3 rule** (tactics · your games · study): **Home · Study · Tactics · Games · Plan ·
  Settings**. *Study* opens a menu of its parts, each a page of its own: **Openings** (your repertoire:
  chapters, the builder, training, model games, Out of book), **Positional** (the pawn structures your games
  reach and their plans), **Endgames** and **Lessons** (videos that stop at positions for you to solve); each shows what's due in it (and, with the counts on each tab, the Study
  tab the total). The Study page
  itself (#/study) shows them as cards: what's due in each, one button for the next step (*Review*, else *Learn*;
  *Recall* the plans that are due, else *Practice*; *Practice N due* endgames; *Continue* the lesson you're in), the other ways in under it (each color's
  overview, the Explorer, *+ Add a position*) and ⋯ for the rarer ones (New chapter, Import, Out of book, Map of your
  lines). *Tactics*
  is puzzles and the ones you missed. *Games* is your games, their reviews and their mistakes to solve again.
  Each tab, and each part of Study, takes you back to where you were in it; old addresses (#/repertoire,
  #/puzzles, #/endgames) still work.
- **Plan tab, planning first.** At the top, **Your plan**, made from four answers (*Adjust*): the days you can
  train, the time on a training day, your study focus and the games that count as training. Under the focus, **Take turns**
  (off, or 1, 2 or 4 weeks each) has openings, endgames and positional follow each other as the focus, changing on Mondays:
  the plan's line says "endgames until Jan 10, then positional play". Whose turn it is is worked out from the day the first one
  started (`src/lib/studyTurns.ts`), so your devices agree and nothing waits for a tap; picking a focus anywhere starts its turn
  there, from the nearest Monday, and *Other* ends the turns. Endgames and plans that come due outside their turn wait for it;
  openings keep their 20 moves a day. Tabiya fills in the
  week, a third each, nothing on the days off (`dayTargets`, `trainDays`). The plan in one line ("5 days a week ·
  1 h 15 min a day"), the week as seven days with each one's time (✓ once in, dashed for a day off, the past ones
  missed dimmed), and one line on where it stands: this week's time against the plan, and when behind, about
  how much a training day it takes from today (a missed day moves onto the rest of the week, at most half again
  a day's time: `weekCatchUp`); then the third furthest behind with a button to it. Then the stop rule, and
  **Your games**: the next session by your stop rule, and
  your last three playing sessions with the games picked from each as worth reviewing (below), why each one
  (*You were +2.6 and lost*), ✓ once reviewed and a *Review* button; while the computer is still going through a
  session's games it says so ("more picks may come"). **Set exact times** (open while there are some) has the
  week plan's slots: a day, a time and a task, each with a Start button to its third, taking the place of that
  day's share. Everything else is folded under **History**: How it went, your days, looking back and logging
  time away from the app.
- **Game picks: review 2–3 games a session, not all of them.** At blitz volume reviewing every game doesn't
  happen, and a pile of 85 makes you review none. The computer looks at your last two days' games in the
  background (quickly, at depth 10, while the app is open and on screen; it steps aside while you have a game's
  review open, and *Analyze my new games in the background* in Settings turns it off). From its evaluations each
  session gives up to three picks, most worth it first: a loss after being clearly better (70%+ to win), a
  draw from a winning position (80%+), the biggest swing on one of your moves, a loss on time; a won game counts
  half. The rest count as looked at. Picked games' mistakes become puzzles as soon as they're analyzed (only
  the picks, so the puzzle queue doesn't flood). The *next game to review* (Home's Today list, after *Done
  reviewing* a game opened from your games) is the newest pick not reviewed yet, or an over-the-board game.
- **Plan tab: the 1/3 rule** (Noël Studer), under *How it went* — training time split evenly between tactics, your games (playing
  and reviewing them) and study (one topic at a time; openings at most a third — a warning says when they take
  more). Time is recorded as you use the app (training, the builder, game review, puzzles — only while it's on
  screen and you're using it), games you play count from their clocks (the speeds you choose; both players' time, with
  the seconds a move adds, `gameDurationMs`: within 4% of the real time on public games of 1 to 5 minutes), and time away
  from the app is logged by hand. Today, this week, last week or 30 days against your weekly hours (today:
  against what your week plan has for today, by third, else a seventh of the week), what's furthest
  behind with a button to it; your week's plan (at the top, above) has slots with a day, time, third and the
  exact task (removing one asks first). A ring
  shows the time by third and part (tactics orange; playing and reviewing in blues; openings, endgames,
  positional play and other in violets; openings split into *train*, solid, and *build*, the time in the builder,
  striped), with white tick marks where each third would end if they were even. Each
  third is labeled on the chart beside its slices (under the ring on a phone): its time against its target and
  its parts. A colored square stands for a slice, so a third made of parts (your games, study) is labeled by
  name and its parts carry the colors. Your games show how many of the picked ones you've reviewed (the goal
  is all of those, not every game), a link to the latest one that isn't, and a warning once more than one
  session's picks (3) are waiting. Under it, what your
  games say to study: the last 30 days' mistakes, sorted by the app into tactics, openings, positional and endgames
  (`src/lib/takeaways.ts`, counted once a day), and the topic of study most of them are in, with a button to make it
  your study focus (from 5 mistakes; tactics isn't a topic of study, it's a third of its own). *Looking back*:
  the last 4, 8 or 12 weeks side by side — training time by third against your weekly hours, games, score and
  rating per speed (and per site, when you play on both), and your sessions checked against your stop rule: where it said stop, whether you kept
  playing, and how you scored in the games after "stop" against the ones before (weeks with nothing at all fold
  into one line, and the weekly average starts at the first week with anything recorded). The stop rule comes first.
  *Your days*, under the ring, zooms Year / Month / Day. **Month**: a small ring a day (its time split by third,
  the time in the middle, bold once it reached that day's plan; a dot under a day with picked games not reviewed).
  **Year** (half a year on a phone, a year where there's room): a square a day, as big as its time against its
  plan (more doesn't make it bigger: showing up counts, not grinding) and colored by what the time went to —
  near-white when it was split like your plan, else the third that took over (a day of only playing is blue);
  tap one for its numbers and *Open day*. **Day**: the big ring for that day, your playing sessions (games less
  than 45 minutes apart) as strips of squares — won green, drew gray, lost dark, ✓ once reviewed, a green ring
  around the picked ones, each opening its review — with the score, the rating from the first game to the last, and a line where your stop rule would have
  said stop (and how the games after it went), then the time recorded that day (✕ deletes one).
- **Your month** (`#/month`, `src/pages/Month.tsx`, counted by `src/lib/month.ts`) — once a month is over, the Plan tab offers
  what it came to, at the top, until you've looked (two weeks at most); after that it's a line under *History*. A month with
  fewer than three days of training has none. On the page:
  - the days you trained, the hours (with your games at the speeds that count, as on Plan) and the games you reviewed;
  - **what changed** since the month before: opening moves you know well (the lines map's Growing or Solid, at each month's end,
    from your answers), new puzzles solved the first time (from 20 a month), pieces hung per 10 games (from 10 reviewed by the
    computer). The month before is left out when it has too little;
  - **the move you finally got**: missed three times or more over the two months, then right at least three times running, the last
    miss a week or more behind; and **the one that still slips**: missed most of its last six times. A day counts once, by its
    first answer, and the first time you ever saw a move doesn't. Each on a small board;
  - **one thing for the new month**: the part of your training your games' mistakes cost the most points in, and a button that makes
    the study topic with the most your study focus. Moves in time trouble (under 10 seconds) don't count.

  It says facts only. `?m=2026-11` in the address shows an earlier month.
- **Stop rule** (Plan tab) — pick it before you play: stop after so many games, losses in a row, rating points
  down, or a loss on time. Games less than 45 minutes apart count as one session, Chess.com's and Lichess's together (points
  down are counted on one site at one speed, the one you're playing now: a Lichess rating isn't a Chess.com one). Once it says stop, it keeps
  saying so for two hours: a win after it (which ends a losing streak) or a break that starts a new session
  doesn't undo it, and it says how many games you've played since, how they went and how long it holds.
  Home tells you when you hit it, and your phone can too: an iPhone/iPad Shortcut runs when you open Chess.com, asks `/api/stop` about your
  latest Chess.com and Lichess games, and sends you back to the Home Screen if it says STOP (when Chess.com's list is over 5 minutes
  old it says how old). With device sync
  on, the rule lives in your account and Tabiya keeps it up to date, so you only ever change it in Tabiya. A link
  from when sync went through a GitHub gist answers that it's out of date: copy the new one from Plan into the
  Shortcut.
  That check only runs when you open the app, so for the games you play without leaving it there's *Notify me
  when to stop*: a watcher on Tabiya's server (a Cloudflare Durable Object per device, `/api/push/…`) keeps looking at
  your games and sends a notification when your rule says stop, with a heads-up when one more loss would hit it,
  then, if you keep playing, the running total since (won 4, lost 8 and 40 points down) at most every half
  hour, not after every game; the rule saying stop again within those two hours is the same stop (on an
  iPhone, from Tabiya on the Home Screen). Daily games don't count toward a session.
  **How soon.** Lichess is asked every minute while you're playing (every 10 seconds once one more loss would hit your
  rule), so a Lichess stop comes within a minute. Chess.com's public answers are copies: each is made when someone first
  asks for it and handed out unchanged for 30 minutes (measured on December 28, 2026; before December there was a way to
  ask for the games as they were right then, and a stop came within a minute). Three of them have your games: the
  month's list, its PGN download and your ratings page, which counts wins, losses and draws. The watcher reads one every 10
  minutes in turn (`src/worker/chesscomCopies.ts`), so a Chess.com stop usually comes within 10 minutes: about 6 typically,
  where asking for the list and the PGN together took 15 and up to 30. The ratings page doesn't say in which order you won and
  lost, so it only counts as a stop when every order would be one; otherwise the next list decides (up to 20 minutes).
  The Plan tab shows how old the newest copy it has is ("Chess.com's games as of 4 min ago: 3 games this session").
  It can't quietly stop: each look books the next one before it starts, it reads only the newest end
  of Chess.com's month of games (a busy month runs to 5 MB, and reading all of it each time could be cut
  off by Cloudflare's limits), if your rule can't be read it goes by the last one it read, and when a phone drops its
  notifications the watcher keeps a note of it. Each
  time Tabiya opens it asks the watcher how it's doing, starts it again if it stopped looking, hands it a
  renewed subscription, and if only you can fix it (notifications turned off) says so on Home and the Plan
  tab. Notifications belong to one install: a new phone, or Tabiya put on the Home Screen again, starts without them, so if
  a phone of yours has had them on, Home on the new one says they're off, with *Turn it on* (✕ and it isn't said there again).
  A watcher that Tabiya hasn't been opened on its phone to renew for 30 days ends by itself (the phone may be
  gone); opening Tabiya there starts it again. The watcher only takes a browser's push service (Google's,
  Mozilla's, Apple's or Microsoft's) as the address to notify, and *Send a test* works once a minute.
  **Locking the app** (**Settings → Accounts → Lock the Chess.com app**, or *the Chess.com and Lichess apps*, by your
  usernames; iPhone and iPad, iOS 27; *Notify me when to stop* has a link to it that says whether it's set up): Shortcuts can
  run something when a notification comes in, but lists only apps from the App Store, not a web app on the Home Screen. So
  the watcher also sends a message to [Bark](https://github.com/Finb/Bark) (free, open source), an automation on Bark's
  notification starts a profile in [Foqos](https://www.foqos.app/) (free), and Foqos blocks the apps in it for as long as the
  profile says, whichever site the stop came from. The box for Bark's link is at the top (any of the examples Bark shows will
  do), then *Send a test lock*, and the four steps are under it. The message goes out with the notification, so the panel
  offers to turn *Notify me when to stop* on where it's off. It's sent when your rule says stop, again if you play on, and is
  tried again for half an hour if Bark doesn't answer (`src/worker/lock.ts`). **It lets you finish the game you're in**, and the
  notification says when it locks. Lichess says live whether you're in a game and which one: asked every 5 seconds while the lock
  waits (as often as Lichess says is fine), so it locks within seconds of that game's end, and a game started after it gets no
  such wait. Chess.com doesn't say, and its games come up to 10 minutes late, when the next one has usually begun: there it waits
  as long as a game at your time control can last (both clocks run down: 6 minutes at 3+0; 30 at most), so a game you start after
  the notification can still be cut off. Over 250 made-up sessions of someone who plays on, the lock used to come in the middle of a
  game 229 times on Chess.com and 6 on Lichess; now never in the game you were in when you were told, and on Lichess in none at all.
  The phone check lets a Lichess game in progress be finished too ("OK. Finish the game you're in, then stop"). Bark's server gets a title and a fixed
  sentence, nothing about your games.
- **Ratings hidden** (Settings → Training → Ratings, on by default) — yours, your opponents' and puzzles' ratings, and what
  you gained or lost, aren't shown anywhere: the games list, the game review, the Plan tab's sessions and look back,
  review picks and puzzles. A stop rule's "points down" is only offered while they're shown. After Noël Studer's
  [rating mindset](https://nextlevelchess.com/chess-rating-mindset/): judge your progress by your play, not a number
  that swings with every game. The explorer's rating bands and Stockfish's strength in practical endgames stay.

[← Back to the README](../README.md)
