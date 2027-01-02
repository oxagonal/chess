/*
 * Phone check (a standing rule, see CLAUDE.md; a board's labels in their own squares too): at 390x844 no page may scroll sideways, and nothing may spill
 * out of its box. Needs the dev server (npm run dev) and Playwright's Chromium (preinstalled in Claude's cloud
 * sessions):  node scripts/phone-overflow.cjs [baseUrl] [route ...]
 *
 * It switches on the dev server's stand-ins for the network data (src/dev/fakeNetwork.ts: the strong-games
 * database, Lichess's explorer, tablebase and puzzles, answered from made-up games) and seeds the sample profile
 * (src/dev/seed.ts: a repertoire, games with reviews, their mistakes, an endgame, Positional's project, model
 * games). Then it visits every page (and any extra hash routes given), and the views that need that data: the
 * game review's phone tabs at each stage (Explorer, Similar games with a game opened, Tablebase at 8 and at 7
 * pieces), the endgame's "what's the result?", Solve again and Lichess puzzles (each with the bar's ⋯ open), where your points went (the middlegame
 * by kind of slip), Review a game, Positional, the model
 * games, the builder's variation picker and Settings' sections. A view whose data doesn't show counts as failed too. SHOTS=<folder> saves a
 * screenshot of each. THEME=<file.css> injects that stylesheet into every page (kept last in <head>), to check a
 * proposed style before it's in src/styles.css (the show-on-real-app skill uses it). ONLY=<regex> checks just the
 * views with data whose name has them.
 * Another phone or another way to hold it (touch-size.cjs and one-green.cjs take these too): SIZE=393x852 for its
 * screen, LAYOUT=bar or named for the board's buttons (Settings → Board), BOARD=0.6 for a board pulled smaller with the
 * grip (the moves and the buttons are beside it then).
 * Safari can be stricter than Chromium: anything spilling past its box here can drag the page sideways there.
 */
const { chromium, devices } = require('playwright');
const base = process.argv[2]?.startsWith('http') ? process.argv[2] : 'http://localhost:5173';
const extra = process.argv.slice(process.argv[2]?.startsWith('http') ? 3 : 2);
const ROUTES = ['', 'study', 'repertoire', 'linesmap', 'outofbook', 'positional', 'endgames', 'watch', 'puzzles', 'games', 'mistakes', 'plan', 'settings', ...extra];
/** SHOTS=<folder>: a screenshot of each page and view there too. */
const SHOTS = process.env.SHOTS;
/** ONLY=<regex>: just the views with data whose name matches (while fixing one); none matching is a failure. */
const ONLY = process.env.ONLY && new RegExp(process.env.ONLY, 'i');
const enc = encodeURIComponent;
const [PW, PH] = (process.env.SIZE ?? '390x844').split('x').map(Number);
/** The phone the checks use. */
const PHONE = { ...devices['iPhone 13'], viewport: { width: PW, height: PH } };
/** Before the app starts: the stand-ins on, and a board of that size on every page that has a grip. */
const beforeApp = (ctx) =>
  ctx.addInitScript((scale) => {
    localStorage.setItem('tabiya:fake-network', '1');
    if (scale) for (const p of ['puzzles', 'train', 'model', 'endgames', 'playout', 'endgame-analysis', 'builder', 'review']) localStorage.setItem(`chess-prep:phoneBoard:${p}`, scale);
  }, process.env.BOARD);
/** Once it's seeded: the question about the board's buttons answered. */
const pickLayout = (page) => page.evaluate(async (boardLayout) => (await import('/src/db/settings.ts')).updateSettings({ boardLayoutPicked: true, boardLayout }), process.env.LAYOUT ?? 'compact');

/** What spills on the page now (run in the page). */
function measure() {
  const W = document.documentElement.clientWidth;
  const sw = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
  const out = [];
  const name = (el) => el.tagName.toLowerCase() + '.' + String(el.className.baseVal ?? el.className).trim().split(/\s+/).slice(0, 2).join('.');
  // A box scrolls sideways on purpose when a rule (or its style) sets its overflow-x; one whose overflow-x is auto
  // only because its overflow-y is (a phone tab, a sheet: CSS makes the other axis auto too) mustn't: its sideways
  // scroll is a bug, as the Similar games pane's was.
  const rules = [];
  const collect = (list) => {
    for (const r of list) {
      if (r instanceof CSSMediaRule && !matchMedia(r.media.mediaText).matches) continue;
      if (r instanceof CSSStyleRule && /^(auto|scroll)$/.test(r.style.overflowX)) rules.push(r.selectorText);
      if (r.cssRules) collect(r.cssRules);
    }
  };
  for (const sheet of document.styleSheets) {
    try {
      collect(sheet.cssRules);
    } catch {
      /* another site's sheet */
    }
  }
  const onPurpose = new Map();
  const sidewaysOnPurpose = (el) => {
    if (!onPurpose.has(el)) {
      let yes = /^(auto|scroll)$/.test(el.style.overflowX);
      for (const sel of rules) {
        if (yes) break;
        try {
          yes = el.matches(sel);
        } catch {
          /* a selector matches() can't read */
        }
      }
      onPurpose.set(el, yes);
    }
    return onPurpose.get(el);
  };
  for (const el of document.querySelectorAll('body *')) {
    const rc = el.getBoundingClientRect();
    if (!rc.width || !rc.height || el.closest('svg') || getComputedStyle(el).visibility === 'hidden') continue;
    const cs = getComputedStyle(el);
    // A vertical scroll box that scrolls sideways too. (Not by one pixel: an iPhone then drags all of it sideways, and it
    // springs back.)
    if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && !sidewaysOnPurpose(el) && el.scrollWidth > el.clientWidth) {
      out.push(`scrolls sideways: ${name(el)} ${el.clientWidth} < ${el.scrollWidth}`);
    }
    // Inside a box that scrolls sideways on purpose, or one that cuts it off (a line ending in …) and is itself
    // on screen: fine.
    let scroller = false;
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const ox = getComputedStyle(a).overflowX;
      if ((ox === 'auto' || ox === 'scroll') && sidewaysOnPurpose(a)) {
        scroller = true;
        break;
      }
      if (ox === 'hidden' || ox === 'clip') {
        const box = a.getBoundingClientRect();
        if (box.right <= document.documentElement.clientWidth + 1 && box.left >= -1) {
          scroller = true;
          break;
        }
      }
    }
    if (scroller) continue;
    // Sticking out of the screen, or its content spilling out of its own box.
    if (rc.right > W + 1 || rc.left < -1) out.push(`off screen: ${name(el)} ${Math.round(rc.left)}..${Math.round(rc.right)}`);
    else if (cs.overflowX === 'visible' && el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0 && cs.display !== 'inline') {
      // (and which child sticks out)
      const right = rc.left + el.clientLeft + el.clientWidth;
      const kid = [...el.children].map((k) => [k, k.getBoundingClientRect().right]).sort((a, b) => b[1] - a[1])[0];
      // (A child pulled out to the screen's edge on purpose, a negative margin, still on screen: fine.)
      if (kid && kid[1] > right + 1 && kid[1] <= W + 1) continue;
      // (…or a grandchild's few pixels of such a bleed.)
      if (el.scrollWidth - el.clientWidth <= 6 && rc.left + el.scrollWidth <= W + 1) continue;
      // (A thumb's bigger reach, on purpose: an empty, see-through ::before or ::after past the button's edge, still on screen.)
      // (Its own, or a button's inside it.)
      const past = [el, ...el.querySelectorAll('button, a, summary, label')].flatMap((e) =>
        ['::before', '::after']
          .map((p) => getComputedStyle(e, p))
          .filter((c) => c.content === '""' && c.position === 'absolute' && c.backgroundColor === 'rgba(0, 0, 0, 0)' && c.backgroundImage === 'none')
          .map((c) => e.getBoundingClientRect().right - (parseFloat(c.right) || 0)),
      );
      // (A count on a button's corner, half over its edge on purpose: components/BoardButtons.)
      if ([...el.querySelectorAll('.ic-count')].some((i) => i.getBoundingClientRect().right + 1 >= rc.left + el.clientLeft + el.scrollWidth && i.getBoundingClientRect().right <= W + 1)) continue;
      if (past.some((x) => x > right && x <= W + 1 && rc.left + el.clientLeft + el.scrollWidth <= x + 2)) continue;
      out.push(`spills: ${name(el)} ${el.clientWidth} < ${el.scrollWidth}${kid && kid[1] > right + 1 ? ` (${name(kid[0])} ends ${Math.round(kid[1] - right)}px past it)` : ' (its text runs past it)'}`);
    }
  }
  // Every board's labels, each in its own rank or file (on a small board they were a whole square off).
  for (const wrap of document.querySelectorAll('.cg-wrap')) {
    const b = wrap.querySelector('cg-board')?.getBoundingClientRect();
    if (!b?.width) continue;
    for (const [set, up] of [['ranks', true], ['files', false]]) {
      const labels = [...wrap.querySelectorAll(`coords.${set} coord`)];
      const black = !!wrap.querySelector(`coords.${set}.black`);
      labels.forEach((el, i) => {
        const text = document.createRange();
        text.selectNodeContents(el);
        const r = text.getBoundingClientRect();
        const at = up ? (r.top + r.height / 2 - b.top) / (b.height / 8) : (r.left + r.width / 2 - b.left) / (b.width / 8);
        const own = up === black ? i : 7 - i;
        if (Math.floor(at) !== own) out.push(`label ${el.textContent} is on square ${at.toFixed(1)} from the ${up ? 'top' : 'left'}, not ${own}`);
      });
    }
  }
  return { W, sw, out };
}

/**
 * The views that need the seeded data or the stand-ins, in order (each goes on from the one before unless it
 * has `go`). `tab`: the phone studio's tab to open (by its label, or its place); `label`: what that tab must be
 * called (the review's third tab is named for the game's stage); `click` (one or a list), `clickIf` (when it's
 * there), `rightClick`, `key` and `play` (a move on the board, before any click): what to do then; `expect`: what must show (the data), else the view fails.
 */
// (In the Bottom bar and Named buttons, LAYOUT, an exercise's big button and its ⋯ are in the bar along the bottom.)
const NEXT = ':is(.continue-btn, .board-bar .primary, .board-bar button:has-text("Skip"))';
const MORE = ':is(.endgame-phone, .board-bar) .menu-trigger, .endgame-side button:text-is("End it here")';
const VIDEO_LINE = 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3 O-O Bd3 Nbd7 Qc2 Re8 Nge2 Nf8 O-O c6';
function views(s) {
  const game = (g) => `games/${enc(g.id)}?ply=${g.ply}`;
  return [
    { name: 'review in the opening: Moves', go: game(s.review.opening), tab: 'Moves', expect: '.ps-tab:not([hidden]) *' },
    { name: 'review in the opening: Review', tab: 'Review', expect: '.ps-tab:not([hidden]) *' },
    { name: 'review in the opening: Explorer (Lichess)', tab: 3, label: 'Explorer', expect: '.ps-tab:not([hidden]) table.data tbody tr' },
    { name: 'review in the opening: Explorer (Masters)', click: '.ps-tab:not([hidden]) .src-tab.s-masters', expect: '.ps-tab:not([hidden]) table.data tbody tr' },
    { name: 'review in the opening: Explorer (Masters, its games)', click: ['.ps-tab:not([hidden]) .explorer-cols', '.columns-pop button[aria-label="List"]'], expect: '.ps-tab:not([hidden]) .ex-games-table tr' },
    { name: 'review in the opening: Explorer (OTB)', click: ['.columns-pop button[aria-label="Table"]', '.ps-tab:not([hidden]) .explorer-cols', '.ps-tab:not([hidden]) .src-tab.s-otb'], expect: '.ps-tab:not([hidden]) table.data tbody tr' },
    { name: 'review in the opening: Explorer (back to Lichess)', click: '.ps-tab:not([hidden]) .src-tab.s-lichess', expect: '.ps-tab:not([hidden]) table.data tbody tr' },
    { name: 'review in the middlegame: Similar games', go: game(s.review.middlegame), tab: 3, label: 'Similar games', expect: '.ps-tab:not([hidden]) .ss-game' },
    { name: 'review in the middlegame: Similar games, a game opened', click: '.ps-tab:not([hidden]) .ss-game-head >> nth=0', expect: '.ps-tab:not([hidden]) .ss-game.open .ss-game-body' },
    { name: 'review in the middlegame: Similar games, more games', click: '.ps-tab:not([hidden]) .ss button.link-btn:has-text("More games")', expect: '.ps-tab:not([hidden]) .ss-game >> nth=7' },
    // (At 8 pieces the third tab is still the middlegame's, with the tablebase a tap away: it knows the captures.)
    { name: 'review at 8 pieces: Similar games', go: game(s.review.eight), tab: 3, label: 'Similar games', expect: '.ps-tab:not([hidden]) .look-pick button:text-is("Tablebase")' },
    { name: 'review at 8 pieces: Tablebase picked', click: '.ps-tab:not([hidden]) .look-pick button:text-is("Tablebase")', expect: '.ps-tab:not([hidden]) .tb-row' },
    { name: 'review at 7 pieces or fewer: Tablebase', go: game(s.review.seven), tab: 3, label: 'Tablebase', expect: '.ps-tab:not([hidden]) .tb-row' },
    { name: 'review at 7 pieces or fewer: Moves', tab: 'Moves', expect: '.ps-tab:not([hidden]) *' },
    { name: 'Endgames: a kind opened', go: 'endgames', click: '#eg-rook-endings .eg-fold-head', expect: '#eg-rook-endings .eg-card' },
    { name: 'Endgames: only your games’', go: 'endgames', click: '.eg-from button >> nth=1', expect: '.eg-from button.active:has-text("Your games")' },
    { name: "endgame from a game: what's the result?", go: `endgames?drill=${enc(s.drill)}`, expect: '.eg-ask .eg-choice' },
    // (Lessons, its made-up series: src/dev/lessons.ts. A stop's id comes from its position.)
    { name: 'Lessons', go: 'watch', expect: '.wl-hero' },
    { name: 'a video to solve along with', go: 'watch?v=lesson00001', expect: '.wa-list li' },
    { name: 'a position’s ⋯ in it', click: '.wa-list button[aria-label^="More for"] >> nth=2', expect: '.wa-list button:text-is("Watch from there")' },
    { name: 'a position’s tag open, on a middlegame not answered yet', go: 'watch?v=lesson00101', click: '.wa-list .lesson-tag >> nth=1', expect: '.wa-list button:text-is("Positional")' },
    { name: 'a position set up by hand', go: 'watch?v=lesson00002', click: 'button:text-is("Set one up by hand")', expect: '.wa-setup' },
    { name: 'a position to solve: whose move is it?', go: 'watch?v=lesson00001&solve=19y5nql', expect: '.fs-sheet button:text-is("Black")' },
    { name: 'a position to solve', go: 'watch?v=lesson00001&solve=16qnjah', expect: '.fs-sheet' },
    { name: 'a position’s tries, with the four questions', go: 'watch?v=lesson00001&tries=ppufns', expect: '.endgame-review .whys' },
    { name: 'the endgame analysis board: its moves, marked', tab: 'Moves', expect: '.mt-move[class*="g-"]' },
    { name: 'a video of your own', go: 'watch?v=abcdefghijk', expect: '.watch .ytp' },
    // (Typing with a board on the page: the box with its question over the board, both above the keyboard.)
    { name: 'typing in a game’s note', typing: true, go: `games/${enc(s.review.reviewed)}`, tab: 'Review', click: '.takeaways-text', expect: '[data-typing-part=board]' },
    { name: 'typing an idea of a model game', typing: true, go: `model/${enc(s.modelGames.chapter)}/notes`, click: '.mg-ideas-fields textarea', expect: '[data-typing-part=board]' },
    { name: 'typing a plan for a structure', typing: true, go: 'positional', click: ['button:text-is("Find the plan")', '.sn-editor textarea'], expect: '[data-typing-part=board]' },
    // (The page over the builder: its ? with both explanations open, and + New chapter with Import in it.)
    { name: 'Openings: ? open', go: 'repertoire?scope=all', click: ['.help-btn:visible', '.help-more .how-link:visible >> nth=0', '.help-more .how-link:visible >> nth=1'], both: true, expect: '.help-pop .how-text >> nth=1' },
    { name: 'Openings: + New chapter open', click: ['.help-btn:visible', 'button:has-text("+ New chapter"):visible'], both: true, expect: '.pop-box .new-import' },
    { name: 'a move’s note, More symbols open', both: true, go: `repertoire/${enc(s.chapters.qgd)}`, rightClick: '.ml-move >> nth=2', click: '.anno-more', expect: '.anno-section >> nth=2' },
    { name: 'Learn openings: ⋯ open, Skip and End in it', go: 'train?rep=all&mode=learn', click: '.frame-bar .fb-more', expect: '.bb-compact .fb-more-pop .fb-quit + .fb-quit, :is(.bb-bar, .bb-named) .fb-more-pop' },
    { name: 'Solve again', go: 'solve', expect: '.cg-wrap' },
    // (The exercise bar's ⋯: the day's parts, End early, the settings, in a sheet over the board.)
    { name: 'Solve again: ⋯ open', click: '.frame-bar .fb-more', expect: '.fb-more-pop .fb-quit' },
    { name: 'Tactics: new Lichess puzzles', go: 'puzzles?go=new', expect: '.cg-wrap' },
    { name: 'Tactics: a puzzle checked, Stockfish in its box', play: 'h5f7', click: '.fs-main button, .board-bar .primary', expect: ':is(.fs-sheet, .board-bar) button:has-text("Next")' },
    { name: 'Tactics: a puzzle, ⋯ open', click: '.frame-bar .fb-more', expect: '.fb-more-pop .fb-day' },
    { name: 'Plan: Adjust open, topics taking turns', go: 'plan', click: ['.your-plan button:has-text("Adjust")', '.turns-row button:has-text("2 weeks")'], expect: '.turns-row + .muted' },
    { name: 'Plan: the turns off again', click: '.turns-row button:has-text("Off")', expect: '.your-plan-form' },
    { name: 'Games: where your points went, the middlegame by kind of slip', go: 'games', click: '.points-fold > summary', expect: '.wb-kinds .wb-focus a.btn' },
    { name: 'Games: Review a game', go: 'games', expect: '.games-paths a.btn' },
    { name: 'Review a game: the review', click: '.games-paths .gp-row >> nth=1 >> a.btn', expect: '.ps-tabs' },
    { name: 'Home, a move still sealed', go: '', expect: '.today-adjourned' },
    { name: 'a review with a move sealed', go: game(s.review.sealed), expect: '.sealed-card .next-step' },
    { name: 'a review with a move sealed: opened', click: '.sealed-card .next-step', expect: '.slips' },
    { name: 'a review with a move sealed: opened, the second question', click: '.ps-tab .whys-foot .whys-step >> nth=1', expect: '.ps-tab .whys-reasons .chip:has-text("Too fast")' },
    { name: 'a review: a better move to find first', go: game(s.review.middlegame), tab: 'Review', click: '.qr-moment >> nth=1', expect: '.ps-tab .find-first' },
    // (On the Moves tab Stockfish's closed box leads to it.)
    { name: 'a review: from the Moves tab to what’s asked', click: ['.ps-tabs .k-moves', '.engine-hidden'], expect: '.ps-tab:not([hidden]) .find-first' },
    { name: 'a review: the questions, the third', click: ['.find-first button:text-is("Show it")', '.ps-tab .whys-foot .whys-step >> nth=2'], expect: '.ps-tab .whys-foot .whys-step.on:text-is("3")' },
    { name: 'typing an answer in a review', typing: true, click: '.whys.stepped .whys-box', expect: '[data-typing-part=board]' },
    // (The review's end names the next game, which can be long: it ran past the edge once.)
    { name: "a reviewed game: Review, its end (what's next)", go: `games/${enc(s.review.reviewed)}`, tab: 'Review', expect: '.ps-tab:not([hidden]) .done-next .btn' },
    // (The speed check's player is about 2400, where the full library leads and Find the plan isn't on the page.)
    { name: 'Positional', go: 'positional', clickIf: 'button:text-is("The project and the basics first instead")', expect: '[data-struct]' },
    { name: 'Positional: Find the plan', click: 'button:text-is("Find the plan")', expect: '.find-plan .find-plan-options button' },
    // (Find the plan opened the project's structure; the button opens it if not.)
    { name: "Positional: the project's structure, its strong games", clickIf: 'button.pp-open[aria-expanded="false"]', expect: '.struct-body .ss-game' },
    { name: 'Model games (the library)', go: 'library', expect: '.lib-page' },
    { name: 'a model game played through', go: `model/${enc(s.modelGames.played)}`, expect: '.cg-wrap' },
    { name: "a chapter's model game", go: `model/${enc(s.modelGames.chapter)}`, expect: '.cg-wrap' },
    { name: 'the builder: the variation picker', go: `repertoire/${enc(s.chapters.qgd)}?line=${enc(s.pickerLine)}`, key: 'ArrowRight', expect: '.vp-list' },
    { name: 'the builder: ⚙ of the engine, Maia turned on', go: `repertoire/${enc(s.chapters.qgd)}?line=${enc(s.pickerLine)}`, click: ['.engine-top-buttons button.ghost', '.engine-options label:has-text("Maia")'], expect: '.engine-line-share' },
    // (The sample profile is connected to the made-up program that keeps the video list: src/dev/videos.ts.)
    { name: 'the builder: Videos that show the position', go: `repertoire/${enc(s.chapters.qgd)}?line=${enc(VIDEO_LINE)}`, tab: 'Videos', expect: '.pv-next .chip' },
    { name: 'the builder: Videos, one next move picked', click: '.pv-next .chip >> nth=0', expect: '.pv-next .chip.active' },
    { name: 'the builder: Videos, none show the position', go: `repertoire/${enc(s.chapters.qgd)}?line=${enc('d4 d5 c4 e6 Nc3 h6 Nf3 a6')}`, tab: 'Videos', expect: '.pv-none button' },
    // (Today's openings to fix come from the sample profile's coverage runs, a few seconds after it's seeded.)
    { name: 'Openings to fix: the first one', go: 'fix', expect: NEXT },
    { name: 'Openings to fix: the first one answered', click: '.explorer tbody button:has-text("+") >> nth=0', expect: ':is(.continue-btn, .board-bar button).primary' },
    { name: 'Openings to fix: ⋯ open', click: '.frame-bar .fb-more', expect: '.fb-more-pop .fb-menu' },
    { name: 'Openings to fix: the end', go: 'fix', click: ['.frame-bar .fb-title', NEXT, `div:has(.fb-title:has-text("2 of 3")) > div ${NEXT}`, `div:has(.fb-title:has-text("3 of 3")) > div ${NEXT}`], expect: '.fix-list' },
    // (Settings' other sections: the pages above showed Accounts.)
    { name: 'Settings: locking the apps', go: 'settings?go=set-lock', expect: '#set-lock input' },
    { name: 'Settings: Training', go: 'settings?s=training', expect: '#set-training' },
    { name: 'Settings: Training, its More open', click: '#set-training .settings-more > summary', expect: '#set-training .settings-more[open]' },
    { name: 'Settings: Board', go: 'settings?s=board', expect: '#set-board' },
    { name: 'Settings: Videos', go: 'settings?s=videos', expect: '#set-videos' },
    { name: 'Settings: Data', go: 'settings?s=data', expect: '#set-data' },
    // (The ends of sessions, last: each writes a finished session on top of a made-up history. `end`: src/dev/endSeed.ts.)
    { name: "a run's end: a fact, and an idea to fix", end: ['endRun', 'record'], expect: '.se-fact' },
    { name: "a run's end, its Details open", click: '.end-details > summary', expect: '.end-details[open] .miss-card' },
    { name: "a block's end: the puzzle level to fix", end: ['endBlock', 'quiet'], expect: '.se-fix' },
    { name: "Win back's end: a mistake found, one to fix", end: ['endWinback', 'again'], expect: '.se-fact' },
    { name: "Win back's end, its Details open", click: '.end-details > summary', expect: '.end-details[open] .miss-card' },
    { name: "a game's endgame played out clean: once more turns ?? into !", end: ['endGameDrill'], expect: '.slip-mark.won' },
    { name: "a mistakes block's end", end: ['endWinback', 'quiet', 'apart'], expect: '.end-details' },
    { name: 'Tactics: new ones that lean toward your mistakes', end: ['leaning'], click: 'button:text-is("Block of 10")', expect: '.pz-hero .lead:has-text("defensive")' },
    { name: 'a review: a mistake made before', end: ['sameMistake'], tab: 'Review', click: 'button:text-is("Show it")', expect: '.whys-head .same-mistake a' },
    { name: 'a review: a mistake made before, the envelope opened', end: ['sameMistake', 'sealed'], tab: 'Review', click: '.sealed-card .next-step', expect: '.slips-box .same-mistake a' },
    { name: 'a review: they left your prep, the five to answer', end: ['leftPrep'], tab: 'Review', expect: '.ps-tab .factor-read' },
    { name: 'a review: they left your prep, all five answered', click: ['Material', 'King safety', 'Piece activity', 'Center', 'Pawn structure'].map((f) => `.ps-tab .factor-row:has-text("${f}") button:text-is("Even")`), expect: '.ps-tab .prep-step:not(:has(.factor-read)) .prep-move button' },
    { name: 'a review: they left your prep, your move picked', click: '.ps-tab .prep-move button', expect: '.ps-tab .prep-go .primary' },
    { name: 'a review: they left your prep, writing why', typing: true, click: '.ps-tab .prep-why', expect: '[data-typing-part=box] .prep-why' },
    { name: 'a review: they left your prep, which chapter?', end: ['leftPrep', 'tie'], tab: 'Review', click: ['.ps-tab .prep-move button', '.ps-tab .prep-go .primary'], expect: '.ps-tab .prep-chapters button' },
    { name: 'a review: a mate missed twice in the game', end: ['mateTwice'], tab: 'Review', click: 'button:text-is("Show it")', expect: '.whys-head .same-mistake button' },
    { name: 'a review: a mate missed twice in the game, the envelope opened', end: ['mateTwice', 'sealed'], tab: 'Review', click: '.sealed-card .next-step', expect: '.slips-box .same-mistake button' },
    { name: 'a review opened from Today: its own title row', today: true, go: 'games/' + enc('lichess:fx-00002'), expect: '.phone-studio .review-frame' },
    { name: "a game that isn't here any more", go: 'games/' + enc('lichess:gone'), expect: '.empty a' },
    { name: 'Play it out: who plays the other side', go: 'playout?game=' + enc('lichess:fx-00002') + '&ply=28', expect: '.po-picks button.active' },
    { name: 'Play it out: a move played', play: 'd3a6', expect: '.ex-layout .po-moves, .endgame-phone .menu-trigger' },
    { name: 'Play it out: the end, where it slipped', click: MORE, clickIf: 'button:text-is("End it here")', expect: '.primary:has-text("again")' },
    { name: 'Play it out: going over it', click: ':is(button:has-text("Go over it"), button[aria-label="Go over it"]):visible', expect: ':is(.ps-tabs, .moves-panel):visible' },
    { name: 'a review of a game lost from winning: the rematch', end: ['lostWinning'], tab: 'Review', both: true, expect: '.rematch-card a' },
    { name: 'the rematch: before the first move', click: '.rematch-card a', expect: '.po-picks button.active' },
    { name: 'the rematch: not won yet', play: 'b1c3', click: MORE, clickIf: 'button:text-is("End it here")', expect: '.primary:has-text("again")' },
    { name: 'a review of a game lost from winning: the rematch won', end: ['lostWinning', 'won'], tab: 'Review', both: true, expect: '.rematch-card a' },
    { name: 'Games: a rematch won in the list', go: 'games', expect: '.rematch-won' },
    { name: 'Your month, all of it', end: ['lastMonth'], expect: '.month-moves .month-move >> nth=1' },
    { name: 'Tactics: too many to get to, a clean start offered', end: ['bigPile'], expect: '.pz-mode button:text-is("Clean start")' },
    { name: 'Tactics: a clean start made', click: '.pz-mode button:text-is("Clean start")', expect: '.pz-mode button:text-is("Bring them back")' },
    { name: "an openings review's end", end: ['endTraining', 'again'], expect: '.se-fix' },
  ];
}

/** A finished session on the sample profile (src/dev/endSeed.ts), and its end opened: read as the app opens, so it's reloaded. */
async function openEnd(page, base, [fn, ...args]) {
  // (Seeded from a page without the app: still running, it would write over the finished session as it closes.)
  await page.goto(`${base}/manifest.webmanifest`);
  const go = await page.evaluate(
    async ([fn, args]) => {
      const m = await import('/src/dev/endSeed.ts');
      await m.seedHistory();
      return m[fn](...args);
    },
    [fn, args],
  );
  await page.goto(`${base}/#/${go}`);
  await page.waitForTimeout(1200);
}

/** A move played on the page's board, by its two squares ("e2e4"). */
async function playMove(page, uci) {
  const at = await page.locator('.cg-wrap').first().evaluate((wrap, uci) => {
    const b = wrap.querySelector('cg-board').getBoundingClientRect();
    const white = !wrap.classList.contains('orientation-black');
    return [0, 2].map((i) => {
      const [file, rank] = [uci.charCodeAt(i) - 97, Number(uci[i + 1]) - 1];
      return { x: b.left + ((white ? file : 7 - file) + 0.5) * (b.width / 8), y: b.top + ((white ? 7 - rank : rank) + 0.5) * (b.height / 8) };
    });
  }, uci);
  for (const { x, y } of at) await page.mouse.click(x, y);
  await page.waitForTimeout(900);
}
/** A view that uses the phone's own parts (its tabs, sheets, keyboard): a computer has no such screen (`both`: there it needs no tab). */
const phoneOnly = (v) => v.typing || (v.tab !== undefined && !v.both) || /\.ps-tab|\.phone-studio|\.frame-bar|\.fb-|\.engine-top|\.pv-/.test([v.click ?? [], v.expect ?? ''].flat().join(' '));

/**
 * The views in three parts, each for a browser of its own: a view goes on from the one before it, so a part starts only
 * where one opens its own page. (All in one browser, the last ones didn't show: the ones before had left too much behind.)
 */
function viewParts(all) {
  const cuts = ['Solve again', "a run's end: a fact, and an idea to fix"].map((name) => all.findIndex((v) => v.name === name));
  return [all.slice(0, cuts[0]), all.slice(cuts[0], cuts[1]), all.slice(cuts[1])];
}

module.exports = { ROUTES, views, viewParts, openEnd, playMove, phoneOnly, showView, PHONE, beforeApp, pickLayout };

/** While typing: the box and the board both on the part of the screen above the keyboard, one under the other. */
function typingOff() {
  const [box, board] = ['box', 'board'].map((p) => document.querySelector(`[data-typing-part=${p}]`)?.getBoundingClientRect());
  if (!box || !board) return 'no box with its board';
  const seen = parseFloat(document.documentElement.style.getPropertyValue('--vv-h'));
  if (box.top < 0 || board.top < box.bottom) return `the board (from ${Math.round(board.top)}px) is under the box (${Math.round(box.top)} to ${Math.round(box.bottom)}px)`;
  if (board.bottom > seen + 1) return `the board ends at ${Math.round(board.bottom)}px, under the keyboard (${seen}px)`;
  return board.width < seen * 0.4 ? `the board is only ${Math.round(board.width)}px` : '';
}

/**
 * Put the app on a view (from `views()`, or a check's own): open it, then do its clicks. A slow start (other checks running)
 * is tried once more from the top; a view that goes on from the one before it can't be. All four browser checks use it.
 */
async function showView(page, base, v, { wait = 900, then = 500 } = {}) {
  for (let again = !!v.end || v.go !== undefined; ; again = false) {
    try {
      if (v.end) await openEnd(page, base, v.end);
      if (v.today) await page.evaluate(async (h) => (await import('/src/services/fromToday.ts')).noteFromToday('#/' + h), v.go);
      if (v.go !== undefined) {
        await page.evaluate((h) => (window.location.hash = '#/' + h), v.go);
        await page.waitForTimeout(v.wait ?? wait);
      }
      if (v.tab !== undefined && !(v.both && page.viewportSize().width > 900)) await tabOf(page, v).click({ timeout: 5000 });
      if (v.play) await playMove(page, v.play);
      if (v.rightClick) await page.locator(v.rightClick).first().click({ button: 'right', timeout: 5000 });
      for (const c of [v.click ?? []].flat()) await page.locator(c).first().click({ timeout: 5000 });
      if (v.clickIf && (await page.locator(v.clickIf).count())) await page.locator(v.clickIf).first().click({ timeout: 5000 }).catch(() => {}); // (gone by now: `expect` says whether it's there)
      if (v.key) await page.keyboard.press(v.key);
      if (v.expect) await page.locator(v.expect).first().waitFor({ state: 'attached', timeout: 12000 });
      return await page.waitForTimeout(then);
    } catch (e) {
      if (!again) throw e;
      await page.evaluate(() => (window.location.hash = '#/settings'));
      await page.waitForTimeout(1500);
    }
  }
}
const tabOf = (page, v) => (typeof v.tab === 'number' ? page.locator('.ps-tabs [role=tab]').nth(v.tab - 1) : page.locator('.ps-tabs [role=tab]', { hasText: v.tab }).first());

/** A phone of its own with the sample profile, going through `pick(seeded)`; what it found, a line each. */
async function visit(br, n, pick) {
  const ctx = await br.newContext(PHONE);
  // The stand-ins on (they answer the other sites in the page); everything else off the network.
  await beforeApp(ctx);
  if (process.env.THEME) {
    const css = require('fs').readFileSync(process.env.THEME, 'utf8');
    await ctx.addInitScript((css) => {
      const st = document.createElement('style');
      st.textContent = css;
      const keepLast = () => document.head && document.head.lastElementChild !== st && document.head.appendChild(st);
      const start = () => { keepLast(); new MutationObserver(keepLast).observe(document.head, { childList: true }); };
      if (document.head) start(); else document.addEventListener('DOMContentLoaded', start);
    }, css);
  }
  await ctx.route('**/*', (r) => (new URL(r.request().url()).hostname === new URL(base).hostname ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  const lines = [];
  let bad = 0;
  let shot = 0;
  page.on('pageerror', (e) => lines.push(`    (page error: ${e.message.split('\n')[0]})`));
  await page.goto(base + '/');
  await page.waitForTimeout(1500);
  const seeded = await page.evaluate(async () => {
    const m = await import('/src/dev/seed.ts');
    return m.seedSample();
  });
  const list = pick(seeded);
  // (The question about the board's buttons shows on the pages; answered for the views, it would cover them.)
  if (list.some((v) => !v.page)) await pickLayout(page);
  for (const v of list) {
    let problem = '';
    try {
      await showView(page, base, v, { wait: v.page ? 2500 : 1500, then: v.page ? 0 : 800 });
      if (v.label) {
        const label = (await tabOf(page, v).innerText()).trim();
        if (!label.includes(v.label)) problem = `its tab says "${label}", not "${v.label}"`;
      }
      if (v.typing) problem ||= await page.evaluate(typingOff);
    } catch (e) {
      problem ||= `didn't show (${e.message.split('\n')[0]})`;
    }
    if (problem) {
      bad++;
      lines.push(`${v.name}: NOT CHECKED: ${problem}`);
      continue;
    }
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${n}${String(++shot).padStart(2, '0')}-${v.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home'}.png` });
    const res = await page.evaluate(measure);
    const sideways = res.sw > res.W;
    if (sideways || res.out.length) bad++;
    lines.push(`${v.name}: ${sideways ? `SCROLLS SIDEWAYS (${res.sw}px)` : 'no sideways scroll'}${res.out.length ? `, ${res.out.length} spilling` : ''}`);
    for (const o of res.out.slice(0, 8)) lines.push('    ' + o);
  }
  await ctx.close();
  return { bad, lines };
}

if (require.main === module) (async () => {
  const br = await chromium.launch();
  const pages = ONLY ? [] : ROUTES.map((r) => ({ name: `#/${r}`, go: r, page: true }));
  // Four phones side by side.
  const part = (n) => (s) => viewParts(views(s))[n].filter((v) => !ONLY || ONLY.test(v.name));
  const found = await Promise.all([() => pages, part(0), part(1), part(2)].map((pick, n) => visit(br, n, pick)));
  for (const f of found) for (const l of f.lines) console.log(l);
  await br.close();
  const none = !found.some((f) => f.lines.length);
  if (none) console.log(`Nothing checked: no view's name matches ${ONLY}`);
  process.exitCode = none || found.some((f) => f.bad) ? 1 : 0;
})();
