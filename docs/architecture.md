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
    insights.ts     mastery scores per move and per line
    mygames.ts      opening explorer built from your games
    positionIndex.ts  a scouted player's games as a position index kept in the database (explorer's Players tab)
    importers/      Lichess NDJSON + Chess.com archive parsers/downloaders
    syncMerge.ts    merges two copies of the database row by row (device sync)
    videoText.ts    a YouTube video's duration, chapters, game links and episode number
    videoMatch.ts   which videos are about a line: opening names, moves, pawn structure
    speedrunAlign.ts  which speedrun video a game is in, and where (links, then lining up the times)
  db/             Dexie (IndexedDB) schema, settings, repertoire mutations, change stamps for sync
  services/       network + persistence glue: explorer cache, game sync, coverage runner, backup,
                  device sync (cloudSync.ts) over a GitHub gist (gist.ts), the YouTube index
                  (youtube.ts, its own database, never synced) and speedrun series (speedruns.ts)
  components/     chessground Board, explorer panel, small UI pieces
  pages/          one component per tab
  worker/         the phone stop check (/api/stop), run on Cloudflare by worker/index.ts
  App.tsx         tab registry + hash router
```

### Adding a tab (e.g. engine-powered game review)

Tabs are registered in the `TABS` array in `src/App.tsx`; add a page component under `src/pages` and an
entry there. Games are stored with full move lists and, when available, clock times (`StoredGame.clocks`),
and `GameViewer` in `src/pages/Games.tsx` already replays games on a board — a Stockfish (WASM) review
would plug into that viewer or a new `review` tab.

The data pipelines for the explorer sites are described in `gamesdb/` (`SPEC.md`, `LICHESS.md`, `POSITIONS.md`).

[← Back to the README](../README.md)
