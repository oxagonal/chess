# Our own Lichess explorer

Our own count of Lichess games: every game of the latest month of [Lichess's open database](https://database.lichess.org)
(public domain), counted position by position for every rating band and speed the Lichess explorer has.
It's a few static sites on Cloudflare, read without a Lichess login and without Lichess's rate limit. The
app asks Lichess's own explorer first, everywhere (the Lichess tab, coverage runs, reach figures), and
uses this only when Lichess can't answer: in the minute it makes us wait after a 429 (every request
waiting then that this has is answered at once), when it isn't reachable, or without a Lichess login.
Positions it doesn't have (fewer than 3 games in the month, or deeper than its last ply) and the example
games of the *List* view wait for Lichess.

`src/lib/lichessIndex.ts` is the format (if this text and that code disagree, the code wins),
`gamesdb/lichess.ts` the exporter (with `lichessWorker.ts`, `lichessCount.ts` and `fastKey.ts`),
`src/services/lichessIndex.ts` the app's side.

## Every month, by itself

`.github/workflows/lichess-explorer.yml` runs on the 6th of each month on GitHub (free for a public
repository): it reads the latest month straight from database.lichess.org, counts every game, and deploys
the files. It needs two repository secrets, set once (GitHub → the repository → Settings → Secrets and
variables → Actions → New repository secret):

- `CLOUDFLARE_ACCOUNT_ID`: on the Cloudflare dashboard, Workers & Pages, the Account ID on the right.
- `CLOUDFLARE_API_TOKEN`: Cloudflare → My Profile → API Tokens → Create Token → the "Edit Cloudflare
  Workers" template → Continue → Create.

To run it now, or for another month: GitHub → Actions → Lichess explorer → Run workflow. A run should take
1 to 2 hours (GitHub stops a job at 6). It first deletes tools the runner's image has and we don't use, to
make room for the temporary files (GitHub only promises 14 GB free), or uses /mnt when that's bigger.

## By hand

```bash
npm ci                                       # once
npm run export:lichess                       # the latest month; or --month 2026-11, --sample 8
node gamesdb/deploy-lichess.mjs              # npx wrangler login once first
```

- It needs Node 22.15 or newer (it unpacks the month's .zst itself). It downloads the whole month (about
  31 GB, never stored) over 4 connections.
- A month has about 95 million games. The main thread downloads and unpacks them; worker threads (one per
  core but one; `--workers`) play their first moves. On 4 cores that's 25,000 to 35,000 games a second, so
  45 to 65 minutes of counting, then 10 to 15 for writing the files. (Before: one thread, one game in 8,
  85 minutes.)
- Temporary files: about 16 GB for a month to ply 30 (167 bytes a game; `--tmp <folder>` puts them
  elsewhere, e.g. a bigger disk). `--max-ply 20` makes about half as much, `--sample 8` an eighth.
- `--limit 1000000` stops after the month's first million games, to try it (a minute).
- `--min-games 5` halves the output (see below).

## What's in it

- The sites are listed in `gamesdb/lichess-sites.json` (the first one's manifest is what the app reads).
  Each is a Worker with static assets, named after its address; one holds at most 20,000 files (Cloudflare's
  free plan), so the position files are spread over several: file n is on site n % (number of sites). A new
  site in the list is created by the next deploy.
- `manifest.json` (on every site): the month, the release (on every URL the app asks for, so a new month
  is picked up while the browser keeps the files it has), the sample (1: every game), the counts, the number
  of files and the sites (`LichessIndexManifest`).
- `p/<n>.bin`: gzipped JSON `{ v, p }`. `p` maps a position's fingerprint (`positionHash` of its key, as the
  over-the-board explorer's) to its moves, most played first: `[uci, [cell, White wins, draws, Black wins,
  cell, …]]`. A cell is a rating band × speed (`cellOf`): the band of the two players' average rating, as the
  Lichess explorer files games, and the speed from the event (or the time control). Positions up to ply 30
  with at least 3 games in the month are kept.
- `_headers`: CORS for the app, `no-cache` on the manifest, a year's caching on the rest.

A whole month (95 million games) to ply 30 with at least 3 games is about 47 million positions and 1.7 GB,
in 98,304 files (17 KB each on average) over 5 sites. The app reads one file per position it looks up, so
more positions means more files, not bigger ones. The size goes with the number of games (the number of
positions with at least n games grows in step with the games, as Zipf's law for openings has it) and drops
with the minimum: about 18 bytes a game at 3, 13 at 5, 9 at 10. Going deeper than ply 30 adds almost nothing
(hardly any position past move 15 is in 3 games of a month) but costs time and temporary space; ply 20 is
5% smaller.

The counts are Lichess's games of one month, so they're smaller than Lichess's own explorer (all its
years); what the app works out from them is the share of each move.
