# Tabiya

A local-first opening trainer in the spirit of Chessbook / Chessable / ChessReps, with your games, tactics and
endgames alongside. Everything stays in your browser, with no sign-up; signing in with Lichess is only for syncing
your devices.

**Use it:** https://chess.oxagon.workers.dev. On a phone, open it and add it to the home screen (Safari: Share →
*Add to Home Screen*; Chrome: ⋮ → *Install app*).

## What it does

- **Openings**: build your repertoire as chapters on a board with the Lichess explorer beside it, see how much of
  what you'll meet it covers (*1 in N games*), and fill the biggest gaps first; notes, plans at line ends and
  model games for each chapter. [More](docs/openings.md)
- **Training**: every move you prepared is a spaced-repetition card. Learn new lines, review the due ones, drill
  the weakest. [More](docs/training.md)
- **Your games**: downloads your Lichess and Chess.com games (and takes over-the-board ones), shows where each
  left your prep, and keeps the review short: a 5-minute quick review and the computer's, with what to work on filled in by itself. Two
  paths: *Win back* (your mistakes and endgames as they come due) and *Review a game*, with the points you've won
  back as the score and where they went (the middlegame by kind of slip, each with its fix). Any position, here or in
  your openings, can be played out against Maia (it plays like people of a rating) or Stockfish. [More](docs/games.md)
- **Tactics**: Lichess puzzles in runs that start easy, climb as you solve and end at three misses (no clock to beat), with your misses coming back spaced out.
  [More](docs/tactics.md)
- **Endgames**: a small core of endgames drilled against perfect defense, and practical ones from your
  games. [More](docs/endgames.md)
- **Lessons**: videos that stop at each position for you to solve first, each position tagged with the part of your
  training it belongs to. [More](docs/lessons.md)
- **Positional**: one pawn structure at a time, the one that costs you the most points, as a project with a finish
  line: strong games with those pawns guessed through (Stockfish judges your guesses, with stops to think), timed
  tests on positions the app picks, and your plan in your own words. Every model game in one library.
  [More](docs/positional.md)
- **Explorer**: Lichess at your rating, Masters, over-the-board games, your own games and players you scout, plus
  the videos on your list that show exactly this position, each opened at its moment.
  [More](docs/explorer.md)
- **Plan**: your week, the 1/3 split between tactics, your games and study, game picks and a stop rule.
  [More](docs/home-and-plan.md)
- **On a phone**: the board stays on screen, with a move wheel beside or under it and a grip to size it; its
  buttons compact beside the moves or in a bar along the bottom, as you choose.
  [More](docs/board-and-phone.md)
- **Your data**: all in your browser, with backups and optional sync between your devices: sign in with Lichess on
  each one. [More](docs/data-and-sync.md)

Working on the code: [docs/architecture.md](docs/architecture.md) (the project layout) and `gamesdb/` (the
explorer sites' data).

## Running it

Requires Node 20+.

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (vitest)
npm run build      # static site in dist/ — host anywhere (GitHub Pages, Netlify, a USB stick…)
```

## Putting it online (and on your phone)

It's a static site, hosted on **Cloudflare** (Workers static assets, free plan) at
**https://chess.oxagon.workers.dev**. One-time setup in the Cloudflare dashboard:
**Workers & Pages → Create → Import a repository** → pick this repo, then

- **Project name:** `chess` (pre-filled from `wrangler.jsonc`; it becomes the first part of the address)
- **Production branch:** `main`
- **Build command:** `npm run build`
- **Deploy command:** `npx wrangler deploy` (the default; it runs the Wrangler pinned in `package.json`)

`wrangler.jsonc` tells Cloudflare to serve `dist/` (and runs `worker/index.ts` for `/api/…`: the phone stop check, the
stop watcher and accounts for sync, all within the free plan); `public/_headers` sets caching so a new deploy reaches
phones right away, and keeps other sites from showing Tabiya in a frame. Node 22 is pinned in `.node-version`. Every push to `main` deploys automatically; other
branches get their own preview URL. No rewrite rules are needed because the app uses `#/` URLs. The bottom
of Settings shows which version (commit) is live.

For a shorter address, change your account's `workers.dev` subdomain (Workers & Pages → *Account details*
→ *Subdomain*); it's free.

On the phone, open the site and install it:

- **iPhone (Safari):** Share → *Add to Home Screen*
- **Android (Chrome):** ⋮ → *Install app* / *Add to Home screen*

It then opens full-screen with its own icon and works offline for training (game sync, the explorer and
coverage need a connection). Its icon can show how many moves are due (Settings → Training → *Show due moves on
the app icon*): iPhone and iPad only show a web app's number once it may send notifications — Tabiya
never sends any, and the number is updated whenever the app is open.

**Moving to a new address:** browsers keep the data per website, so the new
site starts empty. Turn on sync ([docs/data-and-sync.md](docs/data-and-sync.md)) on the old site, then on the new one — or
use Settings → Export backup on the old site and Restore backup on the new one. Re-add the home-screen app
from the new URL.

## License & credits

Designed by oxagonal and built together with [Claude](https://claude.com/claude-code), Anthropic's AI coding
assistant.

Tabiya is free software, licensed under the **GNU GPL v3 or later** (see `LICENSE`); the app shows the
notice, the license and a link to this repository under Settings → Data → About & credits.

Board: [chessground](https://github.com/lichess-org/chessground); chess logic:
[chessops](https://github.com/niklasf/chessops); engine: [Stockfish](https://github.com/nmrugg/stockfish.js)
(all GPL-3.0). The moves people play: [Maia-3 5M](https://huggingface.co/UofTCSSLab/Maia3-5M) by the CSSLab, University
of Toronto (GPL-3.0, `public/maia/`), downloaded and made smaller at build time by `scripts/fetch-maia.mjs`.
Piece images: Colin M.L. Burnett (GPL-2.0-or-later). Scheduling:
[ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) (MIT); storage: Dexie (Apache-2.0); UI: React (MIT);
font: Inter (OFL). Positional's tests also use positions from the
[Strategic Test Suite](https://www.chessprogramming.org/Strategic_Test_Suite) by Dann Corbit and Swaminathan Natarajan,
with scores by Ferdinand Mosca's [STS-Rating](https://github.com/fsmosca/STS-Rating), in `public/sts/`. Opening names: [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings)
(public domain / CC0), in `src/data/openings.json` (rebuilt by `scripts/openings-from-lichess.mjs`). Board sounds: made from
CC0 recordings on Freesound (`src/sounds/SOURCES.txt`).
