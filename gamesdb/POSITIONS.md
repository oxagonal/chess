# Over-the-board opening explorer and structure index

The builder's explorer has an **OTB** tab: Lumbra's Gigabase (OTB, CC BY-NC 4.0) counted position by
position, with filters for rating, years and time control. Positional's position search reads the
**structure index** next to it: strong games (both players 2200+) filed by the pawn structure they
reached. Both are built on your computer from the same download as the games database (`SPEC.md`) and
deployed as a static site of their own, `https://otbpositions.oxagon.workers.dev`.

`src/lib/otbExplorer.ts` is the format (if this text and that code disagree, the code wins);
`gamesdb/positions.ts` is the exporter.

## Build and deploy

```bash
npm ci                                                                  # once
npm run export:positions -- --release 2026-11-11 ~/Downloads/LumbrasGigaBase_OTB.si5
cd gamesdb && npx wrangler deploy -c positions.wrangler.jsonc           # npx wrangler login once first
```

- Use the same file as the games database: the Scid 5 download (`.si5`, needs Python 3 with
  python-chess, as for `export.ts`) or the PGN. `--release` is the Gigabase version; it must change with
  every new deploy (the app caches the files by it).
- On four weeks of real games it ran at about 2,400 games a second: about 75 minutes for 10.5 million
  games. Expect around 5 GB of temporary files while it runs and 1–1.5 GB of output. It prints progress
  every 10 seconds.
- If the output is too big: `--since 1990` leaves out older games, `--min-games 5` drops more rare
  positions, `--max-ply 24` stops counting earlier, `--structure-elo 2400` keeps fewer games in the
  structure index.
- Don't commit the output or upload it anywhere other than this Cloudflare deploy (Lumbra's licence is
  non-commercial and asks for credit, which the app gives in About).

## What's in it

- `manifest.json`: the release, counts and settings it was built with (`OtbExplorerManifest`).
- `p/<0–8191>.bin`: gzipped JSON `{ v, p }`. `p` maps a position's fingerprint (`positionHash` of its key:
  the FEN's first four fields, en passant only when it can be taken) to its moves, most played first:
  `[uci, [cell, White wins, draws, Black wins, cell, …]]`. A cell is one rating band × year band × time
  control (`cellOf`); a game counts in the band of its two players' average rating. A position is in the
  file `shardOf(fingerprint)`. Positions up to ply 30 with at least 3 games (decided or drawn; games
  without a result are left out) are kept.
- `s/<0–4095>.bin`: gzipped JSON `{ v, g }`, the structure index. Each game between two players rated
  2200+ that held a pawn structure (`lib/structureKey`) is filed once, at its main structure, in the file
  `structureFileOf(structure)`: structures that can be near each other (the same d- and e-pawns, the
  same sides with a c- and an f-pawn) share a file. An entry is `[structure, White, Black, White's rating,
  Black's rating, date, result, ply, event, moves]` (moves in `lib/gamesdb`'s encoding).
- `_headers`: CORS for the app, `no-cache` on the manifest, a year's caching on the rest.
