# Your data, backups and sync

Where your data lives, backups, and keeping your devices in step.

- **Sync between devices** — optional: keep your phone and computer in step through a secret gist in your
  own GitHub account (see below).

All data lives in your browser (IndexedDB). Nothing is uploaded anywhere unless you turn on sync, and then
only to your own GitHub gist; usernames are only sent to lichess.org / chess.com to download your games.
The video finder asks YouTube's API about the channels you list (and searches when you ask): with your own
key straight from the browser, otherwise through Tabiya's server with its shared key, which sees your
Lichess username and counts your units for the day (Settings → YouTube videos → *Privacy and YouTube's terms*). Use **Settings → Export backup** to keep a copy. Scouted players' downloaded games aren't in it: after a
restore they download again.

## Syncing your phone and computer

Each device has its own copy of your data; **Settings → Connections → Sync between devices** keeps them in step. There's
no server to run — the data goes to a secret gist in your GitHub account:

1. Create a GitHub token with only the **gist** permission (the link in Settings pre-fills it; choose *No
   expiration*).
2. Paste it into Settings → Connections → Sync between devices on your computer and press **Connect**.
3. Do the same on your phone, with the same token (*Copy token for another device* helps).

Repertoires, notes, training progress and history, games, scouted players, coverage results and settings sync — your
Lichess API token stays on each device, and so do the scouted players' downloaded games: each device downloads its own
when you open the player (tens of thousands of a player's games made every sync too heavy for a phone). It syncs when the app opens, about 20 seconds after you change
something (at most every 2 minutes while you keep going), when you switch away from the app, and every minute
while it's open if another device has synced. GitHub keeps every version of the gist, so big tables are split
into small files (a busy month of games, your cards) and a sync uploads only
the ones that changed, and reads only the ones that changed (file by file, by their fingerprint in the gist's
manifest; nothing at all when no other device has synced since). If GitHub ever refuses to save to the gist (it
grew too big), Tabiya moves your data to a fresh gist by itself, and your other devices follow it; when sync keeps
failing, *Start a fresh sync gist* in Settings does the same by hand. Changes merge record by record (the newer edit of each move/card wins; deletions carry over), so
training on both devices between syncs loses nothing. A game keeps what you added on either device (your
review, takeaways, what to work on, notes, the engine's findings), even when the other one downloaded it later. With sync on, **Restore backup** and **Delete all
data** apply to every device.

[← Back to the README](../README.md)
