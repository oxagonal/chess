# Working on this repo

Tabiya (formerly Chess Prep): a local-first opening trainer (React + Vite + Dexie/IndexedDB), deployed as a static site on
Cloudflare at https://chess.oxagon.workers.dev. README.md is the short overview; the features are in docs/, one page
per area (openings, training, games, tactics, endgames, lessons, positional, explorer, home-and-plan, board-and-phone,
data-and-sync), and the project layout is in docs/architecture.md.

## Saving work — do it automatically, don't ask

The owner doesn't want to be asked about pull requests, merging or pushing. `main` is the production
branch: Cloudflare deploys every push to it.

1. Before starting, bring the session branch up to date: `git fetch origin main && git merge origin/main`.
2. After each finished change, run `npm test` and `npm run build`. If both pass, commit, then push the
   session branch **and** `main` (`git push origin HEAD:main`). Never force-push `main`; if the push is
   rejected, merge `origin/main` and push again.
3. Don't open pull requests unless asked. If tests or the build fail, fix them rather than pushing.
4. To confirm a deploy went live, the bottom of Settings shows the commit it was built from ("Version
   abc1234"); the same string is in the site's main JS bundle.

## Working with agents

- Reuse an agent (send it a message) for follow-ups in an area it already knows, while its history is still
  modest. Start a new one only for a new area, or when the old one's history has grown large: every step of
  a reused agent re-reads its whole history.
- Keep few agents running at once, and do small tasks in the main session. The owner is weighing agent work
  against doing it all in one session, so when an agent finishes, note its token count (from its completion
  notice) in the summary.

## Checks

- `npm test` — vitest unit tests (src/test)
- `npm run build` — typecheck + production build into dist/
- `npm run dev` — local dev server on http://localhost:5173
- `node scripts/phone-overflow.cjs` (with the dev server running) — the phone check: at 390x844 no page may
  scroll sideways, no box by even a pixel, and nothing may spill out (Safari can drag the whole page sideways where Chromium
  just clips). Run it after any change to a page's layout, and add the hash route of any new page or view as an
  argument (e.g. `node scripts/phone-overflow.cjs linesmap?scope=white`). With the stand-ins on and a sample profile
  seeded it also checks the views that need data; add a new one to `views()` in the script.
  Now and then, and after a change to the board's buttons or its size, also: `LAYOUT=bar`, `LAYOUT=named` (Settings → Board's other
  two layouts), `BOARD=0.6` (a small board) and `SIZE=393x852` (one-green and touch-size take them too).
- `node scripts/one-green.cjs` (with the dev server running) — the one-green rule: no screen may have more than one filled
  green button, on a phone or a computer. Run it after adding or moving a `primary` button; add a new screen to `more()`.
- `node scripts/touch-size.cjs` (with the dev server running) — the touch check: on a phone every button has 44 by 44 px to
  press around it, measured by what a finger gets, not by what's drawn. A new small button gets it from the rule at the end
  of src/styles.css (`--reach-x`, `--reach-y`); something small on purpose goes into `KNOWN` with its reason.
- `node scripts/alignment.cjs` (with the dev server running) — do things line up: icons and labels on one line, one left
  edge in a panel, gaps on the scale, corners inside corners. A row out of line fails, and so does an exercise's board that isn't level with the box beside it; the rest is a list to look
  through. Run it after a round of layout changes. Don't edit files while a browser check runs: the page reloads under it.
- `node scripts/page-turn.cjs` (with the dev server running) — going to a page you've been to shows a copy of it at once
  (docs/architecture.md, "Going to a page you've been to"): is it there, does it look like the page, does a press on it
  arrive, does Back find its place. Run it after a change to a page's layout, the router or the builder's panes.
- `node scripts/speed.cjs` — the speed check: opens every page and presses every button on a production build and times
  each (docs/architecture.md, "The speed check", has the commands). Run it after a change to what a big page reads;
  nothing should take over 100 ms to answer. Quote numbers only from a run with nothing else going.
- To show a change on the real app (mockups, design rounds, before/after pairs, a stylesheet before it goes into
  styles.css), use the `show-on-real-app` skill (.claude/skills/show-on-real-app/): one script takes the standard
  screens at phone and computer size from a seeded profile, with the change injected. `THEME=<file.css>` runs the
  phone check with a stylesheet injected; `VITE_CACHE_DIR=<dir>` gives a dev server its own cache, so several can run.
- To put options in front of the owner (logo boards, before/after pairs, choices with a recommendation), use the
  `comparison-page` skill (.claude/skills/comparison-page/): a spec in, a checked page out, made a private artifact.
- For a small drawing or a mark (an object in a card, an icon, a logo), use the `small-drawings` skill
  (.claude/skills/small-drawings/): how the signed envelope was made, and what makes a drawing look AI-made.
- Before a night's work or any open-ended "improve the app" (and before proposing a feature nobody asked for), read the
  `night-run` skill (.claude/skills/night-run/): the rules the owner picked for it, and the list of ideas already dropped.
- Before any change to how the app looks or works on screen (a box, a button, a layout, a new step, what opens by
  itself), read the `ui-ux` skill (.claude/skills/ui-ux/): the owner's decisions, the tokens and parts, the checks.
- Stand-ins (dev server only, src/dev/): made-up answers for the network data local testing can't reach. Open the
  dev server with `?fake` to switch them on (`?fake=0` off), `?seed` to also seed that browser (docs/architecture.md).

## Things to keep in mind

- Before telling the owner how the app behaves (what a setting does, which choices it has, where something is), look
  it up in the code and name the screen or setting. Don't answer from memory, least of all in a long session whose
  earlier parts have been summarized; if it wasn't checked, say so.

- When asked to speed something up, the owner's "100x" is the aim: 100 times faster ("i meant for you to make each button
  100x faster"), down to one refresh of the screen (about 16 ms), the fastest anyone can see. Start with a benchmark: time
  each step of the slow path over about 100 runs, find where the time goes, then fix that. Report before and after, how
  many times faster each is, and for whatever stays short of the aim what holds it there, measured.

- When a feature's behavior changes, update its page in docs/ (README.md only when the short feature list there
  changes). Keep README.md short: the pitch, what it does in a line per area, running and hosting it.

- Evaluations are always written from White's side, everywhere (+ White is better, − Black is better), never
  from the player's side, even in text like "You were clearly better (−2.6)" for Black.

- All user data lives in the browser (IndexedDB). Schema changes need a new `db.version(n)` in
  src/db/db.ts — never edit an existing version.
- Device sync (src/services/cloudSync.ts, src/lib/syncMerge.ts) relies on every write to a synced table
  going through Dexie, which stamps `modifiedAt`. A new table holding user data must be added to
  `SYNC_TABLES` (and to the backup's table list in src/services/backup.ts). The exception is data that
  can be downloaded again and gets big: scouted players' games (`playerGames`) stay on each device,
  because 30,000 of one player's games in every sync crashed phones.
