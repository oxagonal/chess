---
name: small-drawings
description: Design a small drawing or mark for Tabiya (an object in a card, an icon, an empty-state picture, a logo or badge) as clean SVG that doesn't look AI-made. Covers the research first, many quick sketches with the reason each was dropped, finalists shown in the real card, and the one motion allowed. Use for "design me one", "is an emoji enough?", logo rounds, or replacing a drawing the owner doesn't like.
---

# Small drawings and marks

This is the way of working that gave the signed envelope for the sealed move, after several logo rounds that didn't
land. The owner picked "One line": the edge of the flap and the signature across it are one pen line.

## 1. Look at the real thing first

- Find photos and accounts of the actual object as chess players used it, not the icon of it. The signed flap came
  from an account of the 1972 match: a detail nobody would invent, and it became the whole idea.
- Write down what each thing you saw *does*. Leave out what only belongs to a lookalike (stamps and airmail edges say
  "mail"; a sealed move was never posted).
- Say in the notes what a page said, what you saw in a picture, and what's your own judgment.
- Pictures of other people's marks are for study: never copied, traced, committed or shown on a page.

## 2. How a drawing gives itself away as AI-made

- **It's the first idea anyone has**: the mail icon, a wax seal, a knight glued onto something.
- **Perfect mirror symmetry and even detail everywhere**, so nothing leads the eye.
- **A second idea stuck on top.** If you can peel it off and the object is still whole, it goes.
- **Parts that almost meet**: slivers of the back showing at a corner, a crease that stops short.
- **Details that are there because the object "has" them**, not because they do something at this size.
- **Light from two directions**, or shade all the way round.
- **The brand green as filler.** Green is the button; a green drawing beside it competes with it.
- **The clever part lives in the caption.** If it has to be explained, it isn't in the drawing.

## 3. How two ideas become one

The second idea is never added. It sits in a line, an edge or a gap the first one already needs:

- one line does two jobs (the flap's edge is the signature);
- the gap between two parts is the second thing;
- the second thing replaces a part (the seal is a clock face, and the flap's edges carry on as its hands).

The name of the second thing is left to the person looking.

## 4. Rules for drawing it

1. It says the one word that matters ("sealed"), and the eye goes to one place first.
2. Six visible parts at most. One or two flat colors plus one accent.
3. One light, from the top left. The only shade is where one part lies on another.
4. Draw on a grid of the size it's shown at, so one unit is one pixel. No line under 2 px at that size.
5. Parts overlap clearly or leave a clear gap (about 3 px at 84 px wide).
6. Paper and board colors: light `#ecd3aa` / `#f6e4c6`, dark `#b58863`, slip `#fffdf7`, pen blue `#2f5c9e`. The real
   board is usually right beside it, so don't draw another board.
7. A paper corner is 2 px. It isn't a button.
8. Under about 1.5 KB of SVG, no embedded images or fonts, ids made unique per use (`useId`).
9. It must hold still. One motion, once, only if it *is* the act (the pen signing, 0.7 s), and none with
   `prefers-reduced-motion`.

## 5. Sketch a lot, and write why each one goes

Make 30 to 40 quick ones before polishing any, in rounds: the obvious ones first to get them out of the way, then
variations of the two or three with an idea in them. Put them in a `sketches.json`:

```json
[{ "name": "Wax and pawn", "why": "The first idea anyone has", "box": "0 0 84 60", "svg": "<rect …/>" },
 { "name": "One line", "why": "Flap edge and signature are one line", "keep": true, "box": "0 0 84 60", "svg": "<path …/>" }]
```

```
node .claude/skills/small-drawings/sheet.cjs <folder>/sketches.json <folder>/sketches.png --sizes 126,84,42
```

draws them on the app's dark card at each size, with the reason under each. **Look at the sheet**, and judge at the real
size, not enlarged: a pawn turned into a keyhole and two clocks into a cassette tape only once they were small.
Name what each one really looks like, not what was meant.

Then three to six finalists. For each: the idea in a sentence, its motion if any, and its weak point.

## 6. Show it where it will live

- Put the finalists in the real card at phone and computer size with `show-on-real-app`, next to what's there now, and
  next to a plain emoji if that was the question. (An emoji is a different drawing on every device and can't be matched
  or opened.)
- Hand them over with `comparison-page`: finalists only, one recommended, its weak point said out loud.
- Read every SVG before it goes on a page or in the app.

## What the owner has said so far

- **Liked:** the signed envelope (one line), the dog-eared board square (the logo), the fold.
- **Didn't like:** a lamp, a T with a long thin tail, marks that look "vibe coded" (glows, gradients, everything
  rounded), the first envelope (a mail icon with a green flap), pills.
- They'd rather see a combination that's actually smart than another tidy icon.
