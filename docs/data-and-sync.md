# Your data, backups and sync

Where your data lives, backups, and keeping your devices in step.

- **Sync between devices** — optional: turn it on on each device (it signs in with Lichess) and they keep in step (see below).
- **Settings, in five sections** — **Accounts** (Lichess, Chess.com, sync, game import), **Training** (training,
  your rating and where the explorer's probabilities come from, hidden ratings), **Board** (the buttons around a
  phone's board, which thumb, piece icons, where a move you point at shows, drawing, animation, Higher contrast, Stockfish), **Videos** (your video list) and **Data** (what
  you use, backups, deleting data, About & credits). One section at a time, picked in the bar at the top (kept there
  as you scroll on a computer); the same settings as before, each section a screen or two on a phone where the one
  page was six and a half. A link to a part of Settings (Home's Getting started, the Videos pane) opens its
  section at that part (`src/lib/settingsSections.ts`). The version the site was built from is at the foot of every
  section.
- **Higher contrast** (Settings → Board) — the same colors further apart, everywhere in the app: lighter text (the
  gray text reaches 7:1 on panels) and panels a step clearer from the page; the green, the buttons and the board
  stay as they are. It's saved and synced with the other settings, and each device remembers it so a page opens in
  it straight away. The colors come from the same generator as the normal ones, at a higher contrast
  ([architecture](architecture.md#color-and-buttons)).
- **What you use** (Settings → Data) — the last 30 days from what the app already records: the days you used it,
  the time per page (the pages that keep time: puzzles, game review, your mistakes, opening training, the builder,
  model games, Out of book, endgames, Positional) and per third, and how many opening moves were trained, puzzles
  solved and games reviewed. *Copy* puts it on the clipboard as plain text: page names, minutes and counts only,
  no usernames, games, opponents or notes (`src/lib/usage.ts`). Nothing is sent anywhere; *The text* shows what's
  copied. It also lists **buttons**: the ones you press most, and the ones on screen in 10 or more visits that you
  never press, each with its page. The text gives the presses, then how many of the visits that had the button on
  screen used it, in all and on a phone's layout and a computer's ("208 times, on 2 of the 3 visits it was on
  screen"). Presses are never set against visits: one visit can hold sixty presses, and that read as "142 of 9". The
  visits have been counted this way since 2026-12-27, so older counts show only their presses.
  - A button was *on screen* in a visit if at least half of it was visible at some point, however late it
    appeared, or if you pressed it. Another page, or coming back after half an hour away, is a new visit; stepping
    through a line isn't. A button under an open window or sheet still counts as on screen.
  - A button is known by its words: numbers folded ("Review 7" and "Review 12" are one), an opponent's name cut,
    how many are left dropped, and a button that changes its words kept as one (*Next gap*, *Check my line* with or
    without its ✓, *Take back*, *Add line*). Moves on the page (c4, Nf3) aren't buttons and are left out. Both also
    apply, when read, to counts already kept: what's stored isn't rewritten. A button that shows a name (a player, a
    study) says what to count it as instead, with `data-count="Edit a player"`: do the same on any new one.
  - The keys that act as buttons (the arrows, Home, End, Backspace, Enter, x, a, g, h, s) are counted by name ("Key Home") when
    the page used them, never while you type in a box. No other key is looked at.
  - Each device counts its own and keeps them a day at a time for 60 days, in its own row of the synced settings
    table, so the list adds up your devices. The row is written quietly: pressing buttons never starts a sync of its
    own, and the counts go up with the next one something else starts. A tap on a checkbox's label counts once.
    (`src/lib/buttonUsage.ts`, `src/services/buttonUsage.ts`)

When a site doesn't answer, the app says so in plain words (`src/lib/friendlyError.ts`): no connection ("Couldn't
reach Lichess for new puzzles. You may be offline, or Lichess is slow. Nothing is lost: try again in a moment."), a
site asking to slow down, or a site's own trouble, instead of the browser's "Failed to fetch" or a bare "HTTP 503".
The app's own messages, already written for people, stay as they are.

All data lives in your browser (IndexedDB). Nothing is uploaded anywhere unless you sign in to sync, and then
only to your account on Tabiya's server; usernames are only sent to lichess.org / chess.com to download your games.
The Videos pane asks YouTube nothing: it searches your video list on the device and links to YouTube. *Lessons*
(in Study) plays its videos in YouTube's own player, so YouTube sees you watch them, as on any page with a video.
Use **Settings → Data → Export backup** to keep a copy (Restore, clearing the explorer cache and deleting data are
behind the ⋯ line under it). Scouted players' downloaded games aren't in it: after a
restore they download again. Your video list isn't either (the program on your computer has it), but the positions you
tagged in videos by hand are (the `videoTags` table, one small row per video), and they sync like your notes. So are
the videos of *Lessons*: their positions, and your place, stops, tags and notes in each.

## Syncing your phone, tablet and computer

Each device has its own copy of your data; **Settings → Accounts → Sync between devices** keeps them in step.
Tap **Turn on sync** on each device, in any order (or tick *Also sync my devices* when you tap **Connect Lichess**:
one Lichess button does both). That's all: no sign-up, nothing to copy. A device already connected to Lichess (for
the explorer or puzzles) signs in at once; one that isn't goes to lichess.org to approve Tabiya first, which
connects Lichess on it too. The first sync on each device merges its data with the
account's: nothing on it counts as deleted, nothing is lost. A device whose data came from another Lichess account
(it last synced as someone else) asks before signing in as a different one, since the two can't be separated
afterwards; cancel to keep its data as it is.

What the server keeps: your synced data and your Lichess username, never your Lichess token or password. Signing
in sends your Lichess token once; the server asks lichess.org whose it is and forgets it, and the device gets a
session of its own (kept on that device only, never synced or in backups; the server keeps only a hash of it).
**Sign out** ends this device's session (its data stays here and in the account); **Delete account** removes
the synced data and every device's session from the server (each device keeps its own copy, and signing in again
starts a new account from it). A device whose session ended elsewhere stops syncing and says so.

Repertoires, notes, training progress and history, games, scouted players, coverage results, the positions you tagged
in YouTube videos, the videos you solve along with, the ones with a folded corner (to come back to) and settings sync — your Lichess connection stays on each device, and so do the scouted players' downloaded games: each device
downloads its own when you open the player (tens of thousands of a player's games made every sync too heavy for a
phone). **Your video list** (Settings → Videos) syncs too, as a file of its own in the account, apart from all that: when the Videos
pane or Lessons opens, a device downloads the parts that changed, so a big list never slows the rest down. The positions read from your
lessons (the newest 1,000) go in the same file, and a phone fetches a lesson's when you open it. *Check now* looks for
both the list and everything else.

Everything else syncs when the app opens, about 20 seconds after you change something (at most every 2 minutes while you
keep going), when you switch away from the app, and every minute while it's open if another device has synced (a
check of the account's version, nothing more). The data is kept in groups (a busy month of games, your cards, each
compressed), and a sync uploads only the groups that changed and downloads only the ones it doesn't have (nothing at
all when no other device has synced since). Changes merge record by record (the newer edit of each move/card wins;
deletions carry over), so training on two devices between syncs loses nothing: when two devices save at the same
moment, the second is told the account changed, reads it again and merges. A game keeps what you added on either
device (your review, takeaways, what to work on, notes, the engine's findings), even when the other one downloaded
it later. With sync on, **Restore backup** and **Delete all data** apply to every device. Positional's test
positions (the ones you answered, and the ones you added from your own books) sync and go into backups like the
rest; Stockfish's look at the positions it offers stays on each device (it's worked out again), and so do the lines
the Stockfish box kept in the positions you looked at ([board and phone](board-and-phone.md); *Delete all data*
clears them). Maia, once you've turned it on, takes 5.3 MB on that device, in a cache of its own (`tabiya-maia`): it's
not synced or backed up, since it downloads again, and *Delete all data* removes it. The rating you picked for it
syncs with your settings. What you write at a model game's stops is kept with the game, and your Positional project in the
synced settings table. When a newer version of the app saves the synced data in a new form, a device still on an older one stops syncing and says to
reload the app; once it has updated, it syncs again with nothing lost (its own changes are upgraded on the device first).

### Your chess time in a planner

**Settings → Accounts → Share your chess time** gives a code for a time planner (Bumbai). It reads `GET /api/time` with the
code in the Authorization header and gets your minutes a day for the last five weeks, playing (your games' clocks, at
every speed) and training (recorded or logged by hand), when they were last sent, and the week's plan: its hours and the
set times. No games, names or notes. `POST /api/time` with `{minutes}` sets the week's hours (`weeklyMinutes`), the one thing
the code can change: whichever side changed them last wins, and Tabiya takes the planner's at its next sync (within ten
minutes, or as the app opens). The days and plan are sent after each sync that changed them (`src/services/timeShare.ts`, `src/lib/chessTime.ts`), so games
played elsewhere count once Tabiya has downloaded them. *Stop sharing* deletes the days, the plan and the code. Nothing is kept
unless you turn it on.

### Sync before accounts

Before accounts, sync went through a secret gist in your own GitHub account. That's gone: a device that still
synced that way says so in Settings and keeps its data, and signing in with Lichess syncs it again. A phone stop
check link from those days says to copy the new one from Plan. The old gists stay on GitHub until you delete them
there (the sync gist, and a small *Tabiya stop rule* one if you set up the phone check), and the GitHub token made
for it can be revoked.

[← Back to the README](../README.md)

## Safe mode

If the app closes by itself as it starts (a phone running out of memory, say) twice in a row, the next start is
in safe mode. Sync, game analysis, Coverage, players' downloads and the other background work stay off, the
puzzle run or endgame you were in is put aside, and it opens on Settings. A note at the top says what the app was
doing when it last closed (the pages it was on and the jobs it had begun), for finding the cause. *Start normally*
brings back what was put aside; *Start normally, without the run or endgame I was in* leaves it out, in case it's
what made the app close. In a browser, adding `?safe` to the address (chess.oxagon.workers.dev/?safe) starts in
safe mode too. (services/crashGuard.ts: each start notes it's under way and takes the note off once it has been
up 45 seconds or you leave the app; a start that still finds the note knows the last one crashed. An open tab
says every 2 seconds that it's alive, so opening several tabs one after another isn't taken for crashes, and a tab
opened in the background leaves no note.)
