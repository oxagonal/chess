---
name: ui-ux
description: The rules and working order for any change to how Tabiya looks or works on screen, UI and UX alike - a new page, box, button, chip, color, size, spacing or layout; an exercise screen; and flow changes - a new step, what opens or closes by itself, where a button goes, what happens after an answer, a default, a key. Use before writing CSS or moving a control; not for logic, data, sync or engine work with no visible change.
---

# UI and UX in Tabiya

The look is settled and the owner likes it; most work is a change *inside* it. The truth lives in code, not here:
colors in `scripts/gen-tokens.mjs`, scales in `scripts/style-scales.mjs`, the rules in docs/architecture.md
("Color and buttons"), boards and phones in docs/board-and-phone.md. This skill is the decisions and the order.

## The owner's decisions (rules, with why)

Keep this list current: when the owner decides something about how the app looks or works, add it here (with why, in
their words if short) in the same commit as the change. A question they haven't answered isn't a decision.

- **Less taps.** Count them; the common path is what matters (Settings → Data → What you use shows it).
- **One green button per screen**, for that screen's next step, **white text on the green** (never dark on green).
  Green that means several things stops meaning "next". A row's button in a list is plain; in the studio a panel's
  `primary` is drawn plain unless it's marked `next-step`.
- **No engine line plays by itself after an answer** ("i don't learn anything when a engine line passes over really
  fast"): the board stays where they answered, the line is named in words and stepped through with →.
- **One very bad day doesn't count** in what the app works out about them ("that one super red day may skew it"): leave it
  out, and say which day was left out.
- **Counts show the day's share, not the pile** ("i feel like i can't switch off openings … because there are so many to
  review every day"): a badge or a button that says 200 makes the day feel lost before it starts. The whole pile is
  said once, small, where they manage it.
- **The orange number is what's left of Today** ("3a"), everywhere the same number: Home's tab, the browser tab, the app's
  icon. It reaches nothing when Today is done. What's waiting beyond that is said in words, never in orange on a tab.
- **A pile that only grows gets a rule, not a smaller number** ("they still pile up but i just don't see them anymore"):
  fewer come in and they leave sooner. One clean solve and a Lichess puzzle is done, the two costliest mistakes of a game
  come back, the costliest first, and a block is only missed puzzles while more than 30 wait (picked over hiding them or
  letting them run out). A clean start says what it keeps before the tap, deletes nothing and can be undone for a week.
- **A hole in their prep doesn't pull them out of what they're doing** ("4A", "still let me add a move as solon says the one
  move rule"; then "instead of sucking me into builder"): where a game left their prep, whatever the rarity, the review
  itself asks for the five-factor read, then a move, and adds it. No button to the builder there. What needs more goes on
  a list with its own place in the day.
- **Don't ask for what the app already knows** ("do we even need takeaways … we know already what types of mistakes were
  made"): a game's takeaways and what to study fill themselves in from the mistakes; no box or tags to fill by hand.
- **Work that never ends gets a day's share with an end** ("5A"): three openings to fix a day, picked once, one after
  another, then done and on with today. Finishing them doesn't bring in a fourth; the whole list stays where it was (Next gap).
- **What can't be taken back has one button, away from what's flicked** ("i accidentally pressed check puzzle a couple times
  today … take it away from the scroll bar and just have the big bottom bar"): Check is only the big one at the foot of a
  phone puzzle. No "are you sure?" ("idk if i want to have to press another button every time").
- **A card goes away when there's nothing left to do in it**, and what it covers never says the same thing under it.
- **What their games say is said narrowly, and at the moment it's true** ("6A", then "7A"): a review says "You've hung a piece
  before" with the dates as links, once they've answered, from the third time on (or "earlier this game too"). Never the
  count: "for me it is a little discouraging but also makes me want to do more tactics", so it says what comes of it
  instead (three puzzles of that kind, and they do come). How long they took over the move is always in the review box ("I 100% miss
  seeing how long it took me"): never the thing dropped to make room on a phone. Broad kinds ("you missed their
  reply") happen about 100 times a month and say nothing. Puzzles lean a third toward the kind they slip on, and never
  say which ones beforehand (it would give the puzzle away).
- **A game against the computer says nothing until it's over** ("7A", Play it out): no evaluation, no marks while they
  play; at the end one move, where it slipped, with a start again from right there as the one green button. It's reached
  from where the question comes up (the builder, a review), not from a page of its own.
- **A loss gets a rematch only where they were winning** ("1A"): from the move that let it go, against a computer at the
  opponent's rating, under the review's next step and never green there. Won, the game says *Rematch* beside *Lost*; no
  count, nothing due.
- **What rarely comes up gets less of their time, not a place in the queue** ("2A"): opening moves met in fewer than 1 in
  100 games come back at 80% remembered instead of 90%. Fewer reviews because they're worth less, not because they're hidden.
- **The stop lock never comes in the middle of the game they're in** ("bark + foqos shut me out during a game"): it waits for that game's end
  (Lichess says when; on Chess.com, as long as a game can last), and the notification says when it locks. The next game gets no wait.
- **An endgame drill is a different line each time it's played** ("just have it play a different line each time i play", "and likely more if i
  get them wrong"), and each one has to test them: "don't let it blunder a pawn or a fork or go straight into a 3 fold repetition".
- **One next button at an end, not two** (a review, an endgame drill): where they came from picks it (`src/lib/endNext.ts`).
  From Today, what's next today; from their games or the list, the next one. Picked over a green and a gray one side by side.
- **Setting something up is done in Settings, with the thing to paste or type at the top** ("can you move this to settings
  instead? i don't see where to paste the bark example"): the box was in the second of four steps, two taps deep on Plan.
  The page that uses it keeps one link that says whether it's set up.
- **A small control gets a bigger reach, not a bigger look** ("A" for the move strip's arrows: 44 by 44 to a tap, drawn as
  before; wider arrows and both at one end were turned down).
- **Near-black pages, flat gray groups** (look A: "i love it way way way more than anything any round did before").
  Large titles, things that belong together in one group, no borders, glows or gradients. "if apple does almost pure
  black it's ok if we do it"; an earlier, lighter gray was "too gray".
- **Corners: 5, 8, 12 and nothing rounder** ("a lot of them seem a little too rounded? or maybe there's different
  radii"; groups went "down to 12 px"). No pills: a label has the small corner. No circle buttons in the builder.
- **Boxes you type or pick in are dark, with an outline** ("i also miss the dark text box and picker").
- **The move list keeps its shading**: side lines and numbers a step above the rows ("only black on move list is hard
  to read").
- **Blue for what's picked or on** (`--blue-fill` with white: a segmented choice, a switch, a tick box, the question
  you're on, whose turn it is), the same blue as the move you're on. Green stays for the next button, and for done and
  right as text, a tint or a ring. The builder's own controls keep their green.
- **The move you're on is solid blue** (`--move-on`), never green: that box competed with the one green button. A
  phone's move strip has a blue line under it instead.
- **Your moves are amber, theirs blue, equally light** (picked over green and blue, purple, aqua and orange; "reuse
  colors already in the site"): arrows from `sideArrow`/`trailStep` in src/lib/lineTrail.ts, names `--mine`/`--theirs`.
  Green and red on a board are verdicts only (best move, right, wrong).
  They're the app's green and red, not Lichess's ("the green and red can be tabiya's green and red though"): `VERDICT`, picked so
  that half see-through over a light square the green comes out as `--good`. The exact tokens go pale and olive there. The red is
  `--bad`'s hue but deeper and less see-through ("the red arrow kind of looks pinkish", then "A looks good"): a light red is
  pink on cream, though it's red on near-black.
- **Two blues on a board, and they have to look different**: their moves (`sideArrow(false)`) and another move worth showing, such as
  the game's in Positional (`OTHER_MOVE`, deeper). A sky blue was tried and sat too close to theirs.
- **The pieces stay cburnett**: "kind of a classic … no need to change something familiar". Don't propose other sets.
- **Several saved moves: each arrow's weight is how often it's played** (`sideArrows`; picked over all alike and over one
  bold move), the wide ones underneath. A puzzle's written line is one thickness, its older moves darker and a little fainter
  (they were thinner too: "don't make the arrows thinner"). Arrows
  must stay apart where they stack ("the arrows blur together"), and light, not deep ("those ambers are too dark").
- **Arrows: Lichess's shape, a short fade over the piece, about half see-through** (`arrowShape.ts`), "so that when two arrows
  clash the shapes are clear". Turned down: a gap cut around the arrow on top ("distracts from the board"), rounded corners,
  swept-back barbs and a fade along the whole arrow ("something duolingo rather than apple would do"), all blue, gray ones.
- **The board's last move is in the mover's color, soft, in two tones** (`--board-mine-from`/`-to`, `--board-theirs-from`/`-to`):
  paler where the piece left, richer where it landed ("i like the softer last moves but want the two tones … a little more
  different"). A deep amber was turned down ("the orange highlights are too much"); keep it light. A picked-up piece takes its
  side's color.
- **Videos open on YouTube, at the moment** (the player in the app and the API key were dropped: "yes drop player and api
  key"). A video row says when the position shows, how long it stays and what's played next; the whole row is the link.
- **Videos are part of the work, after the answer** (owner's yes to all four, 2026-12-27): one quiet line in a game's review and
  on Win back's cards, *The same pawns* in the search, and *Lessons* for every lesson. A video says what to play,
  so nothing of it shows before you've answered.
- **Lessons are Study's fourth part**, not a seventh tab (owner's yes, 2026-12-28): a lesson can be about any part of the
  training. Each position has an editable tag, one of the plan's four parts, picked by the mistake sorter; the time counts under it, and only
  once a position is answered (watching isn't training). Before that a middlegame position's tag says only *Middlegame*: "Tactics" would give it away.
  *Next position* under the video skips the video itself to just before the next one (asked for: "can we have it do that on the embed").
- **No mint, no serif, no monospace.** Inter everywhere; same-width digits come from `tabular-nums`, not a font.
- **The opening builder's controls stay as they are** ("leave buttons on builder as today"): change what they do,
  not how they look. They're listed in `BUILDER`/`BUILDER_PARTS` in scripts/style-scales.mjs.
- **Exercise layouts per device**: the phone and the computer each have their own tuned layout
  (`src/components/ExerciseFrame.tsx`, `src/lib/exerciseLayout.ts`). Change one, then check the other didn't move.
  On a computer the first box beside the board starts exactly where the board does ("the top of the board is not
  aligned with the move list"): a small row above it, like a puzzle's clock, takes the player strip's height.
- **Corners inside corners are concentric, as Apple does it**: the inside radius is the outside radius minus the gap
  between them ("use the apple philosophy of inside radius"). A gap as big as the outside radius or bigger: the
  smallest radius we have. Not the logo: tried on it and taken back ("barely noticeable and not needed"), it stays square.
- **Things line up, across and down** ("have it align things horizontally and vertically as talked about in the linear
  one"): an icon, a chip and a number share their label's vertical center; all text in a panel starts at one left edge
  (a wider thing, like a row's hover box, hangs out over it); less space inside a group than between groups; a
  container's padding is bigger than the gap between containers. Judge it by what's drawn, with the real font loaded.
  A mark alone in a button that ever shows its box (pressed, open) sits in the middle of it ("three dots off center").
- **A text box beside a board, on a phone: the box on top and the whole board under it while typing**, everything else
  away ("use the text box keyboard behavior from game review on all text boxes"). It works by itself
  (`src/components/useTypingView.ts`); mark a new box's question and buttons `data-typing-with`, extras
  `data-typing-hide`. Phone fields are 16px or iPhones zoom the page.
- **Maia is an option in the Engine tab, off until turned on** ("building everything into an engine tab that has the option
  to show maia or not show maia"; first it was a tab of its own): shares beside Stockfish's lines and one more line for
  the top human move they leave out. Every evaluation stays Stockfish's, and nothing of Maia is teal ("don't like the teal").
  That line is searched as deep as the rest, and goes where its evaluation puts it ("shouldn't we have it at the top?").
  Evaluations shown side by side come from searches about as deep as each other. It's in the exercises' box too ("want maia
  here", a lesson's solved position), hidden with Stockfish's lines until they've answered.
- **A threat is shown by passing** (`--`, as ChessBase writes it; `p` in a review): "so i can show the mate instead of
  making a random move in between". Only in lines tried in a game, never in the repertoire.
- **What an evaluation is worth at their level is said, never judged by** ("At your level White wins 61% after e4", one line
  on a phone: "to save space just use win %"; in reviews, White's side, no download): the 5-point rule, old reviews and cards stay as they are.
- **Words in a box are read from the move the box is about**: the idea of a sealed move from after that move, "Why is Rc2
  better?" from after Rc2, not from the game's own move.
- **A move tried once isn't their prep** ("e4 is not my prep. i was tilted and decided to play this gambit"): what's said
  about a game goes by the file as it was when it was played, and by their own move order.
- **Toggles and picked buttons are flat**: the app's own small toggle (`.engine-switch`), no shadow under the knob or the
  picked button ("did you add shadows to the toggle? revert the toggles").
- **A miss is said in one short gray line that names the better move** ("Ne4 was stronger."): not in red, no points, no
  announcement that it comes back.
- **Three colors on the board**: amber is your move, blue is theirs, purple is what you draw or point at yourself
  (arrows and circles, `src/lib/lineTrail.ts`), all in the app's own arrow shape (`src/lib/arrowShape.ts`).
- **Evaluations from White's side** everywhere, in text and color (+ White is better, even for Black's games).
- **Plain words**: say what happens ("Check my line"), no jargon, few em dashes, American spelling.
- **Two shades of the same green in a puzzle's moves**: Lichess's own line in green, what the app added to it paler
  (`mt-solution`, `mt-extra`), with a line saying which is which. What's added never changes the puzzle's result.
- **What they never press goes behind ⋯, not away** ("8A"): the builder link, Re-analyze and Reset layout in a review, + Over-the-board
  game on Games, after zero presses in 30 to 77 visits.
- **After a line with a miss, it only waits for a move missed before** ("6B"): a first miss gets two seconds, and any touch of the
  note or the board keeps it there.
- **Once a month, what it came to** ("2A", Your month): facts and no praise, one page behind one plain button on Plan until
  they've looked, and one thing for the month that starts. It never comes back by itself after that.
- **Three moments a review, not every mistake**: "it is a bit too much sometimes and i've lost the scope" (six moments of four
  questions kept them from reviewing at all). The three costliest; the rest listed under them, *2 more, if you want them*, never
  the next step. Keep the thinking (finding the better move, saying why it's better), take the length off.
- **On a phone a review asks in its Review tab, nothing over the tabs** ("not use pop ups for the questions, instead putting them in
  the review tab now that we have more space. this will make it easier to press"): the moments are buttons 44 px high, the
  question is right under them, 1 2 3 4 and *Next question* at the tab's foot, and the tab comes to it by itself.
- **On a computer the review pane is one menu and one open question** ("review pane is getting kind of cluttered now. maybe we
  should have a dropdown for it too?", then "C" of three): the menu at the top says where in the review you are, the question
  you're on has the room, the answered ones are a line each, and what's pressed once in a while is in a ⋯.
- **Done reviewing waits for the answers** ("done reviewing shouldn't be available until ive filled everything needed"): needed
  is the three whys at each of the three moments, or *Skip it*; *Next time I will…* and extra moments aren't. While it's locked it
  says what's left, and there's always a button to that (`stillToAnswer`, src/lib/threeWhys.ts, is the one rule).
- **While Stockfish's lines are hidden, a phone's box is one line** ("when the engine is hidden it takes up a lot of blank
  space"): the board moves up and keeps its size, and moves down when the lines are back. They picked it knowing it moves; it's
  the one thing that may move the board. A computer's box keeps its rows.
- **Why did I play it is a tap** ("maybe we can do a button for why i played it too?… the choice is always to me"): up to three
  guesses and *It just looked natural*, none picked for them. Why the better move is better stays typed.
- **Study's topics can take turns** ("can i have the openings endgames and positional switch in a rotation?"): one topic at a time,
  1, 2 or 4 weeks each, set once on Plan and never asked about again. Picking a focus by hand starts its turn.
- **Moves that were played have Stockfish's ??, ? and ?! wherever they're listed after the game** ("also use engine annotations ?? ? etc",
  on a play-out's analysis board; "auto populate annotations here", on an endgame's): the same symbols and colors as in a review,
  without a press. Never while it's still being played.
- **Time trouble isn't one of a review's three moments** ("this one is with 0.4s left. use different ones as main 3 not time trouble"):
  under 10 seconds (`SCRAMBLE`, the same line Win back draws) it's with the extra ones, its clock beside it, and it comes back to
  solve only when nothing else does.
- **A tap on a marked move shows the move**, in a note you read and in a box you wrote in ("clicking Nh5 opens the text box instead of
  the preview"): the keyboard only comes for a tap on the other words.
- **Nothing between a phone's title row and Stockfish's first line** ("seems like there's a gap between first row and stockfish"): no room
  kept there for a bar that page never has.
- **Endgames goes by kind of ending** ("endgames A", when asked "what's the best way to organize my endgame stuff?"): your games', the
  added and the classic ones together, due first, a gray tag for where each is from. *Practice due* stays mixed.
- **Friction on purpose stays**: puzzles never give the answer away or skip the thinking ("the friction should make
  me learn"); in a review Stockfish stays hidden until they've answered, and their better move
  is **sealed** in the signed envelope until they open it (one extra tap on purpose, at every mistake), and why its move
  is better is told only after they've said it themselves ("See what Stockfish sees in a5"). Stockfish
  opens by itself where it does today.
- **Several first moves written on a puzzle: they choose which one is their answer** ("make me choose which one i think
  is right"), so they can keep the moves they dropped. It asks whenever there are several, so it never hints.
- **After a better move on their own slip, they look for what the other side had** (their tactic), not scored.
- **What they reach for first is where it goes**: right-clicking the last move of a line in a note adds that line ("my
  first instinct was to right click … and try to find an add line button"). A move a note only mentions is an idea, not
  a line, and is never added.
- **No scores for the week** (rounds, a week as a tournament): "round feels like wrong incentive".
- **The end of a session reports, it doesn't praise**: a fact from that session or nothing, then the one thing to do.
  They get a lot of feedback already, so leave out before adding. One short page for every session
  (`SessionEnd`, rules in src/lib/sessionEnd.ts); with nothing to say, Details opens by itself instead of leaving the
  page empty; no advice repeated every time ("Take five minutes off" was cut); what to drill is named without its
  answer ("Move 12", not "12.Bh4"); no page between two steps of one session.
- **The logo's folded corner means "come back to this"** ("love the fold"): the board's corner folds on a position to see
  again, its move's cell folds too, and Home lists them. It's the logo's green, a mark and not a button for the next
  step. Nothing else gets a folded corner.
- **?? becomes ! once it's won back** ("an easy way to see what blunders are won back"): the mark is a tinted tile
  (`src/components/SlipMark.tsx`) that turns over once, as the mistake is solved for the second time; after that the green
  ! stands wherever the ?? did (games list, a review's moves, moments and questions). Never on a mistake not won back.
  Endgames from your games too ("can we add ?? into ! there too?"): the drill turns it, a session's end shows it.
- **The right move is green, what was played is red**, on the board of a review: at a mistake, and where you forgot your
  prep ("i want the right move to be green like for mistakes"). Amber and blue are for whose move it is, elsewhere.
- **A session's end counts all of it**: what was played out is in the count and has its card, not only the puzzles.
- **Board sounds are Walnut** ("short slide, walnut"): real wood, and one hit each ("lichess and chess.com have the capture
  as a single sound"); castling slides, then lands once. "Bad sounds make it feel cheap": no beeps, no jingles, and a new
  sound is heard on a page before it goes in.
- **What they never press goes behind ⋯, ⚙ or ?, not away** (six picks from their own usage counts, "1A but keep the FEN button.
  2A. 3A. 4A. 5A. 6A."): one row under a review's board on a computer (back, forward, Pass, Play it out, Lichess, Chessable, FEN;
  the board took the other row's height); a phone's training strip has only Show move beside it, Skip and End are in ⋯; a
  pane's ✕ and + show with the mouse; a review's Table/List is in the explorer's ⚙ (the builder keeps its switch); Openings
  has one ? and one + New chapter, with Import in it; a note's position and idea symbols are under More symbols.
- **Names for pet lines**: the owner's own name for a position is beside the move that reaches it everywhere the line is
  shown, and saving one says so with Undo ("i was too scared to try it bc what if it didn't work how i thought").

## UI: what to reach for, in this order

1. **A shared part** in `src/components/ui.tsx`: `Button`/`ButtonLink` (`kind="primary"` only for the one next
   step; default plain; `ghost` for quiet ones; `small`), `Chip` (a label does nothing; a link has `href`/`onClick`
   and ends in ›; a status has a `tone`), `PageHeader`, `MoreMenu`, `Empty`. Exercises use `ExerciseFrame`.
2. **An existing class or element** next to the thing you're changing (search src/styles.css first; add rules beside
   related ones, never reformat the file). `h2` is a panel's title; `h3` is already the small label (a section's or a
   field's name); `.muted`/`.small` for secondary text; `.row`/`.col` for layout.
3. **Tokens only** in new CSS: color tokens (surfaces `--bg`…`--panel3`, text `--text`/`--muted`/`--faint`, tints
   `--good-bg` etc., grays `--gray-NN`, `--white`/`--black`), sizes `--fs-*`, weights `--fw-*`, small labels
   `--label-*`, spacing `--sp-*`, radii `--radius-*`, shadows `--shadow-*`/`--ring-*`. A tint or alpha of a token is
   `color-mix(in oklab, var(--bad) 28%, var(--bg))` or `color-mix(in srgb, var(--black) 45%, transparent)`.
   Read the current values in the token blocks at the top of src/styles.css.
4. **A new token only through its script**, never by hand in styles.css: a color goes into `INPUT`/`RULES` in
   scripts/gen-tokens.mjs, then `node scripts/gen-tokens.mjs` (it rewrites the look's block and the Higher contrast
   block); a scale step goes into scripts/style-scales.mjs, then `node scripts/scale-codemod.mjs`. Say why in the
   commit; a new step is a new decision.
5. **No inline colors or sizes in TSX** (`style={{ color: … }}`): the lint can't see them and Higher contrast won't
   reach them. Use a class.
6. **Phone hit areas**: 44px to press, without a bigger look. The rule at the end of src/styles.css gives every button a
   see-through edge up to that; a line of text with room around it sets a longer `--reach-y`, buttons close together a
   shorter one. `node scripts/touch-size.cjs http://localhost:<port>` measures it and fails when one lies over its neighbor.

## UX: the rules for a flow change

- **Count the taps of the common path before and after**, and write both numbers in the report.
- **The next step sits in the same place every time** (the same button, the same spot under the thumb or the
  mouse), so it can be hit without looking. On a computer keep it near the board, not a screen away.
- **Don't open what the owner will close.** If they close something every visit, it shouldn't open by itself.
- **Remember the last choice** (a tab, a source, a filter) instead of resetting to a default each visit.
- **A way back on every screen**, and no dead ends: an empty state says what to do and has the one green button.
- **Stockfish is at the top on every board** ("ppl always know where to look for the same info", asked for twice: a puzzle's was moved into the
  sheet to keep the board still, and they wanted it back). Its box is there from the start with its lines hidden
  ("Hidden while you solve"); on a phone it's one line until they come.
- **Nothing jumps while they read or tap**: no board that drops or shrinks at the verdict, no button that moves
  under the finger. On a phone the exercise board takes the space that's left, so anything that appears above or
  below it moves and shrinks it: keep its room from the start or put it in the sheet. (Stockfish's box alone may move it, never
  resize it: one line while hidden.) At a puzzle's Check nothing moves at all.
- **A key for what's pressed often** (keys live in `src/lib/boardKeys.ts`, listed by `?` in `src/components/KeysHelp.tsx`).
- **Act first, explain behind ⓘ.** A screen that needs a paragraph before the first tap is the wrong screen.
- **Ask the usage counter before assuming** (Settings → Data → What you use; `src/services/buttonUsage.ts`). Know
  its limits: only clicks count (keys don't), "shown" is once per visit and misses what appears later, one button can
  show under several labels, and a few days is short. "Never pressed" is a hint: propose removing, never just remove.
- **Errors in plain words** (`src/lib/friendlyError.ts`), never "Failed to fetch".

## Checks, every time

```
npx vitest run src/test/styleLint.test.ts src/test/tokens.test.ts   # raw colors, off-scale sizes/weights/radii/spacing
npx tsc --noEmit
node scripts/phone-overflow.cjs http://localhost:<port> [new routes]   # nothing scrolls sideways or spills at 390x844
node scripts/one-green.cjs http://localhost:<port>                     # at most one filled green button per screen
node scripts/alignment.cjs http://localhost:<port>                     # rows, left edges, gaps and corners line up
```

- Look at it at **390×844 and 1280×800**, and once with **Higher contrast** (Settings → Board, or
  `document.documentElement.dataset.contrast = 'high'`): surfaces and text change there, so a hand-picked color or
  text faded with `opacity` stands out.
- A dev server of your own: `VITE_CACHE_DIR=<scratch>/vcache node_modules/.bin/vite --port <port> --strictPort`,
  opened with `?fake&seed` for made-up data; stop it by its pid. In a fresh worktree link `node_modules` from the
  main checkout and run `node scripts/copy-engine.mjs` first, or Stockfish won't start.
- When the owner should see it before it ships (a new look, a moved or hidden control), use the `show-on-real-app`
  skill for before/after shots and `comparison-page` for the choices. Then `npm test` and `npm run build`.
- Update the docs/ page of the area whose behavior changed.

## Mistakes that happened here, and what to do instead

- **One step on two buttons** (the strip's ✓ and "Check my line" on a phone puzzle): first both were green, then one went
  plain, and the small one was still pressed by accident while turning the wheel beside it. One step, one button. (Again in the
  review on a computer: the last moment's questions and the list under them both ended with *Done reviewing*.)
- **A row under a small board cut off its last buttons** (the builder with *+ Add line*, on laptop windows of 1280x720 and
  1366x768: Lichess's button was out of reach). A row that can't wrap needs an order for what goes first, the never
  pressed and what a key does; look at it at those sizes too.
- **The board dropped 51px and shrank at the verdict** (Stockfish's line appeared above it): keep the room
  from the start.
- **A 0.5px font change re-wrapped a nearly full line** (Win back's prompt gained a line on a phone): check both sizes
  after any size change.
- **A new row of choices was under the card's foot on the owner's phone**: checked with two lines of Stockfish, they have five and Maia's
  row, so the card is 80 px shorter. Look at a phone screen with `phoneEngineLines: 5` and `phoneEngineMaia: true` too.
- **A container's padding moved every child** (the builder's Explorer tabs grew when a panel's padding changed):
  scope padding to your own box.
- **A renamed token broke old rules silently** (the value just drops, no error): search for every use before
  renaming or removing one.
- **A long name pushed the Result column off a phone screen** with no hint that the table scrolls: truncate with an
  ellipsis and keep what matters in view.
- **A feature looked unused** because it's used by key or appears after the visit is counted: check the counter's
  limits before proposing to remove it.
- **A new class took over an old one's name** (`.field` rules reached a form nobody was looking at): search styles.css
  for the name before using it.
- **A row's hover box hung 8px out of its card on purpose, and spilled on a phone**: hang things out only where the card
  has room for it, and run the phone check after any negative margin.
