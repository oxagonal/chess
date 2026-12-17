# Our own Lichess explorer

Coverage runs, reach figures ("reached 1 in N") and the explorer's **Lichess** tab read our own count of
Lichess games first: a sample of the latest month of [Lichess's open database](https://database.lichess.org)
(public domain), counted position by position for every rating band and speed the Lichess explorer has.
It's a few static sites on Cloudflare, so the app reads it without a Lichess login and without Lichess's
rate limit, several files at once. Positions it doesn't have (fewer games in the sample than its minimum, or
deeper than its last ply) and the example games of the *List* view still come from Lichess.

`src/lib/lichessIndex.ts` is the format (if this text and that code disagree, the code wins),
`gamesdb/lichess.ts` the exporter, `src/services/lichessIndex.ts` the app's side.

## Every month, by itself

`.github/workflows/lichess-explorer.yml` runs on the 6th of each month on GitHub (free for a public
repository): it reads the latest month straight from database.lichess.org, keeps one game in 8, counts them,
and deploys the files. It needs two repository secrets, set once (GitHub → the repository → Settings →
Secrets and variables → Actions → New repository secret):

- `CLOUDFLARE_ACCOUNT_ID`: on the Cloudflare dashboard, Workers & Pages, the Account ID on the right.
- `CLOUDFLARE_API_TOKEN`: Cloudflare → My Profile → API Tokens → Create Token → the "Edit Cloudflare
  Workers" template → Continue → Create.

To run it now, or for another month: GitHub → Actions → Lichess explorer → Run workflow.

## By hand

```bash
npm ci                                       # once
npm run export:lichess                       # the latest month; or --month 2026-11, --sample 8
node gamesdb/deploy-lichess.mjs              # npx wrangler login once first
```

- It needs Node 22.15 or newer (it unpacks the month's .zst itself) and about 6 GB of free disk for its
  temporary files while it runs. It downloads the whole month (about 30 GB, never stored) over 4 connections.
- A month has about 95 million games; one in 8 is about 12 million, counted at about 3,000 games a second
  on a laptop (a bit over an hour, plus the download). `--sample 16` halves the time; `--min-games 5` and
  `--max-ply 24` make the output smaller.
- `--limit 1000000` stops after the month's first million games, to try it.

## What's in it

- The sites are listed in `gamesdb/lichess-sites.json` (the first one's manifest is what the app reads).
  Each is a Worker with static assets, named after its address; one holds at most 20,000 files, so the
  position files are spread over several: file n is on site n % (number of sites).
- `manifest.json` (on every site): the month, the release (on every URL the app asks for, so a new month
  is picked up while the browser keeps the files it has), the sample, the counts, the number of files and
  the sites (`LichessIndexManifest`).
- `p/<n>.bin`: gzipped JSON `{ v, p }`. `p` maps a position's fingerprint (`positionHash` of its key, as the
  over-the-board explorer's) to its moves, most played first: `[uci, [cell, White wins, draws, Black wins,
  cell, …]]`. A cell is a rating band × speed (`cellOf`): the band of the two players' average rating, as the
  Lichess explorer files games, and the speed from the event (or the time control). Positions up to ply 30
  with at least 3 games in the sample are kept.
- `_headers`: CORS for the app, `no-cache` on the manifest, a year's caching on the rest.

The counts are the sample's (one game in 8 of a month), so they're smaller than Lichess's own; what the
app works out from them is the share of each move, which a sample of millions of games gets right for every
position that matters to coverage.
