---
name: comparison-page
description: Build a review page for the owner to compare options and decide, and make it a claude.ai artifact: logo boards (each mark in the top bar, as browser tabs, at 64/32/16 px on dark and light, blurred), before/after screenshots, choices with a recommendation, tables, research notes with sources. Use after design or logo rounds, mockups (see show-on-real-app), or any "show me the options" request.
---

# Comparison pages

The owner decides from pages like these: one per round, private artifacts, scannable on a phone. This skill turns
a folder of images and a short spec into that page, checks it, and publishes it.

## 1. A folder for the page

Make a folder in your scratchpad (never in the repo). Copy in every image and SVG the page will show, under short
relative paths (`img/…`, `logo/…`). Screenshots: JPEG, about 1280 wide for a computer and 520–780 for a phone, so the
page stays light. Use `show-on-real-app` to make them.

## 2. Write `spec.json` next to them

```json
{
  "title": "Logos from more of chess",
  "search": "Two to four plain sentences on what the page is, what someone does on it, how it looks.",
  "lede": "One or two sentences: what this round is and what to decide.",
  "note": "Small print: where the screenshots come from, what's made up.",
  "sections": [
    { "type": "rules", "heading": "What the research says", "items": [
      { "title": "One idea, few shapes", "text": "What the source says.", "so": "What it means here.", "sources": [["Apple HIG: App icons", "https://…"]] } ] },
    { "type": "logos", "heading": "New marks", "note": "…", "items": [
      { "name": "Dog-ear", "tag": "new", "idea": "…", "watch": "…", "recommended": true,
        "lockupDark": "logo/x-lockup-dark.svg", "lockupLight": "logo/x-lockup-light.svg",
        "markDark": "logo/x-mark-dark.svg", "markLight": "logo/x-mark-light.svg", "mark16Dark": "logo/x-16.svg" } ] },
    { "type": "choices", "heading": "1. Where Stockfish goes", "intro": "…", "items": [
      { "name": "A. Behind a tap", "text": "…", "consequence": "…" },
      { "name": "C. A tab in the box", "text": "…", "consequence": "…", "recommended": true } ],
      "figures": [{ "src": "img/q1.jpg", "width": 1650, "height": 1068, "caption": "…" }],
      "recommendation": "C, because …" },
    { "type": "figures", "heading": "Mockups", "items": [{ "src": "img/m1.jpg", "width": 1640, "height": 900, "caption": "…", "narrow": false }] },
    { "type": "table", "heading": "Measured", "columns": ["", "Today", "After"], "rows": [["Board width", "504", "552"]] },
    { "type": "text", "heading": "What isn't exact", "paragraphs": ["…"], "bullets": ["…"] },
    { "type": "ask", "heading": "For you to decide", "items": ["Hide it behind a tap, or …?"] }
  ],
  "sources": [["Label", "https://…"]]
}
```

- Text is plain; `**bold**` is the only markup. Every string is escaped.
- A `logos` item needs at least `lockupDark` and `markDark`; the light and 16 px versions fall back to them.
- A figure can be a video (sounds, motion): `"video": "clip.mp4"` with its still as `src`. `"phone": true` keeps a phone-shaped
  picture or video phone-sized.
- `"side": true` on a figures or choices section puts its pictures side by side on a computer and one under the other on
  a phone: cut a wide strip into its pictures, or it's too small to read there.
- `recommended: true` outlines a card or choice in green. Sections can be `"decided": true` (a "decided" badge).
- More than three headed sections get a row of jump links at the top; `"wrapLinks": true` shows them all at once, for a
  long report.
- **The link preview** (the card with a picture when the page's link is texted or posted) is made for every page:
  `build.cjs` draws `thumb.png` (1200×630) from the title and the page's recommended marks, else its first
  screenshot, else Tabiya's mark, and names it in the page's head. To choose what's on it, add
  `"preview": { "title": "Shorter title", "text": "One short line", "images": ["logo/x-mark-dark.svg"] }`: up to four
  SVG marks, or one screenshot. Keep the title under about 50 characters; it's read at 300 px wide.

## 3. Build and check

```
node .claude/skills/comparison-page/build.cjs <folder>/spec.json
node .claude/skills/comparison-page/check.cjs <folder>
```

`check.cjs` serves the folder, opens it at 1280×800 and 390×844, scrolls through (lazy images), and reports sideways
scroll, page errors, missing files and images that didn't load. It scans every SVG and HTML file for scripts,
embedded images, base64 and outside links, and flags font files. It checks the link preview's size and draws it as a
text message shows it (`.check/preview-in-a-text.png`): look at that one too. It writes full-page screenshots to
`<folder>/.check/` and the file list for publishing to `<folder>/.check/files.json`. Exit code 2 means problems.

Then look at the screenshots yourself (crop the full-page shot into screen-sized pieces), and fix what looks off.

## 4. Before publishing

- **Read every file you didn't write**: every SVG (long path data can be shortened when printing) and look at every
  image. Don't publish what you can't read (fonts, binary files). Agents' files count as not written by you.
- **No private or real-person content**: made-up names only, no real usernames or opponents from screenshots, no
  course or book text, no personal details. Evaluations from White's side.
- Claims on the page must match the sources or the measurements; say "my read" where it's judgment.

## 5. Publish

Call the artifacts `guide` once per session (topic `pages`) if you haven't. Then `publish_files` with a title and
`icon`, and the list from `.check/files.json` (it's already index.html first, with absolute paths). To update a page,
republish with the slug and `base_version`. When you tell the owner, say you **created** or **updated** the
artifact (never "published"), give the link, and keep the message to what they need to decide.

To give an older page a link preview, republish it with a `thumb.png` and
`<link rel="artifact-thumbnail" href="thumb.png">` right after its `claude:search` line, and nothing else changed.
