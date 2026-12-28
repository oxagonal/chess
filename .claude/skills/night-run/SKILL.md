---
name: night-run
description: How a night of work on Tabiya goes (a UI/UX round, a bug hunt, a cleanup, "keep going while I sleep") so it brings a few changes worth having instead of many small ones - what to read first, what counts as a reason, how many visible changes, what gets measured, and the ideas already tried and dropped. Use for any open-ended or overnight request to improve the app, and before proposing a new feature or a "fun" idea nobody asked for; not for one named change or bug.
---

# A night's work

The owner asked for it this way: "not drastic but substantial and helpful changes … how do we keep from making pointless
changes or spinning in circles or making changes just to make changes?" These rules are the answer they picked.

## Before anything

1. **One goal for the night, said as a problem.** Theirs if they gave one ("game review sends me into the builder"). None
   given: take it from what they said or sent that day, or from the usage data, and write it down first.
2. **Read [dropped.md](dropped.md)** (ideas tried or turned down, with why) and the decisions in the `ui-ux` skill. An idea on
   either list isn't proposed again unless something changed, and then say what.
3. **Which kind of night is it?** One of these, in turn; look in the last nights' commits for which came last:
   - **Build** one thing they picked.
   - **Hunt bugs** by doing whole tasks from start to end, the way a person would, on a phone and a computer.
   - **Take away**: what isn't used, said twice, or in the way (a control only as a choice, below).
   Button size and speed have checks of their own (`touch-size.cjs`, `speed.cjs`): run them, but they aren't a night's goal.

## Every change

- **A reason**: something they said, a number, or a bug that can be shown. "Cleaner", "more modern" and "other apps have it"
  aren't reasons.
- **Say first what should get better**, as something to count (taps, seconds, pixels, lines to read), measure it before and
  after, and write both down. If it didn't get better, it comes back out.
- **Three visible changes a night at most.** Bugs don't count. The rest become choices for the morning, each with its cost
  and a recommendation, also when that's "no".
- **Removing or hiding a control is always a choice**, never done overnight.
- **"Nothing worth changing" is a good result.** Say what was looked at and left alone.

## Once a week

- Ask for **What you use** (Settings → Data) if it isn't there, and check that last week's changes get used. One that
  doesn't: offer to take it out.

## The morning

One private page (the `comparison-page` skill): what changed, each with its reason and its number before and after; what was
looked at and left; the choices, with pictures and a recommendation. Then:

- each answer goes into the `ui-ux` skill's decisions when it's a rule, and **every "no" into [dropped.md](dropped.md)**, with
  why, in the same commit as the work it belongs to.

## What helps from their side

- One goal, said as a problem. Screenshots with a line each, saved up over the day. The usage data once a week. An answer to
  every choice, also "no".
- A prompt to paste: *Tonight: [what annoyed me]. Read the dropped ideas first. Three visible changes at most, each with its
  reason and a number before and after. If nothing is worth changing, say so.*
