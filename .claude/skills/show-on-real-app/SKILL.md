---
name: show-on-real-app
description: Show a UI change, stylesheet or design idea on the real Tabiya app with screenshots at phone and computer size, from the dev server with the network stand-ins and the sample profile. Use for mockups, design or brand rounds, before/after pairs, measuring the board or layout, and checking a proposed style before it goes into src/styles.css.
---

# Show it on the real app

Mockups of this app are made on the app itself, not drawn: the dev server, the stand-ins for the network data,
the sample profile, and the change injected as a stylesheet (or a small page script), then the standard screens
taken at phone and computer size. This skill packages that so a design round starts at "here's my stylesheet".

## 1. Start a dev server of your own

```
mkdir -p <scratch>/vcache
VITE_CACHE_DIR=<scratch>/vcache nohup node_modules/.bin/vite --port <port> --strictPort > <scratch>/vite.log 2>&1 &
```

- Pick a free port (5450 and up). Each server needs its own `VITE_CACHE_DIR`: two servers sharing one Vite cache
  load two copies of React and the builder and game review crash.
- In a git worktree, link the main checkout's packages first (`ln -s <main repo>/node_modules node_modules`);
  that's exactly the case where the separate cache matters.
- Stop it by its pid when done (`kill $(pgrep -f "vite --port <port>")`), and only your own.

## 2. Take the screens

```
node .claude/skills/show-on-real-app/harness.cjs --port <port> --out <scratch>/shots \
  --css <your.css> --pairs --labels "Today,After" --devices phone,desk --screens home,puzzle,puzzle-solved,games
```

- `--out` is a folder outside the repo (your scratchpad). The seeded browser profiles live in `<out>/.profiles`,
  one per device and port, made on the first run and copied for every shot.
- `--css` is injected into every page and kept last in `<head>`, so it wins over the app's own styles. `--js` runs a
  script in every page before the app (for changes CSS can't make: an extra button, moved text). Say in your
  report what was scripted, since it isn't the real component.
- `--pairs` takes each screen as the app is and with your change, from the same saved state, and writes
  `before-*.png`, `after-*.png` and a labeled `pair-*.jpg`. Without it, one shot per screen (with the change, if any).
- Screens: `home study tactics puzzle puzzle-solved winback games review builder endgames positional plan settings`,
  or any hash route (`'#/linesmap?scope=white'`). `puzzle` writes the first stand-in puzzle's line (Qh5xf7#) without
  checking it; `puzzle-solved` checks it.
- Devices: `phone` (390×844 at 2×; `--scale 1` for shots only you look at), `desk` (1280×800), `desk1440`, `desk1024`.
- `--fresh` uses an empty profile, for a new user's first visit.
- `measure.json` has, per shot, the board's top and width, whether the page scrolls sideways, and page errors.

**Many small options** (a color, a shape, one mark on the board): don't run the harness once per option. Open the page
once with Playwright, swap one `<style id="opt">` between shots, and clip to the part that changes; 16 options at two
sizes took under half a minute. Put shape and color on two axes in one grid (a row per shape, a column per color), show
two or three finalists on whole screens, and measure a color next to what it sits on, not alone: a half-transparent
green over tan squares had turned olive.

Look at every shot before reporting (contact sheets help), and fix what looks off.

## 3. The phone check with your change

```
THEME=<your.css> node scripts/phone-overflow.cjs http://localhost:<port>
```

Nothing may scroll sideways or spill at 390×844 (CLAUDE.md, Checks). Run it with the change injected before
proposing it.

## Rules that apply to every mockup

- Made-up names only. The sample profile is made up; never type in real usernames or real players.
- No course or book text in a screenshot.
- Evaluations are written from White's side (+ White is better).
- Never call the deployed site's `/api` endpoints; the harness blocks every host except the dev server and Google
  Fonts.
- The owner's look is settled ("Today, refined" plus the generated tokens, docs/architecture.md's "Color and
  buttons"): white text on green, one green button per screen for the next step, no mint. A mockup that changes
  the look should say so plainly.
- If you build a review page from the shots, read every file you put on it first.
