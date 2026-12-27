// Tabiya's colors from three inputs (a warm base hue, the green, a contrast value), the way Linear generates its
// themes, in OKLCH: equal lightness looks equally light whatever the hue, and a blue keeps its hue as it gets
// lighter or darker. The output is hex, so nothing about browser support changes.
//
//   node scripts/gen-tokens.mjs                    rewrites the token blocks at the top of src/styles.css: the
//                                                  look (contrast 1) and the Higher contrast setting's set
//   node scripts/gen-tokens.mjs --check            fails if those blocks aren't what the inputs give
//   node scripts/gen-tokens.mjs --contrast 1.4     prints the tokens at another contrast (styles.css is left
//                                                  alone); add --selector '…' to print them under another selector
//
// src/test/tokens.test.ts checks that styles.css holds this script's output, so a hand edit to a token fails the
// tests: change the inputs or rules here instead, and run the script.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as C from './color.mjs';

export const INPUT = {
  // 1. Base: one warm hue for every gray, its tint strongest in the mid grays and fading toward black and white.
  base: { h: 75, peakC: 0.012, peakL: 0.66, fade: 0.0187 },
  // 2. Accent: the one live color (the next step, what's live).
  accent: { h: 138, c: 0.146 },
  // 3. Contrast: 1 is the app's look. It scales the surface steps and each text level's distance from its surface.
  contrast: 1,
  // Settings → Board → Higher contrast: the same rules at this contrast (styles.css's second block, applied when
  // <html> has data-contrast="high").
  high: 1.25,
  // Fixed meanings, by hue only: their lightness comes from the same rules as the accent's.
  status: { info: { h: 252, c: 0.122 }, bad: { h: 25, c: 0.164 }, warn: { h: 72, c: 0.14 }, alt: { h: 298, c: 0.124 } },
};

// The rules (the numbers are chosen so that contrast 1 lands on the look the app had before the generator).
export const RULES = {
  // The surfaces by lightness: a near-black page, gray groups on it (panel), and two steps on those. A field is a
  // dark box, a touch above the page.
  surfaces: { bg: 0.137, field: 0.156, bg2: 0.202, panel: 0.223, panel2: 0.254, panel3: 0.291 },
  // White at a strength, so they show on any surface: a hairline (borders, rows), a field's outline, a plain button and
  // one pointed at.
  whites: { border: 0.13, 'border-soft': 0.13, 'field-line': 0.17, fill: 0.09, 'fill-hover': 0.14 },
  // Text levels by WCAG contrast on --panel, the surface most text sits on (faint still gets 4.5:1 on --panel3).
  text: { text: 14.35, muted: 6.55, faint: 5.58 },
  // A fill carries white text at this ratio: the green buttons' 3.08:1, which the owner accepts.
  fillWhite: 3.08,
  // Above the fill, as OKLCH lightness offsets: the line step (green text, rings) and the soft step (light text).
  line: 0.069, soft: 0.146,
  // Hover and press on a fill go a touch deeper, so white text gets more contrast, not less.
  hover: -0.03, press: -0.06,
  // Tinted boxes and chips (Solved, an error, a hint, Won/Lost) and their borders: the same for every hue.
  tintBg: { l: 0.27, c: 0.036 }, tintBorder: { l: 0.415, c: 0.07 }, tintText: { l: 0.8, c: 0.088 },
  // Red and blue text at one lightness: equal lightness looks equally strong.
  statusL: 0.675,
  // Translucent green (rows, chips, rings, board squares): four steps.
  overlay: [0.08, 0.16, 0.28, 0.5],
  // The three thirds (tactics, your games, study): a documented palette, checked with the dataviz validator for
  // all pairs, colorblind readers included, on --panel and --bg. Your games' lighter blue is Plan's; the darker
  // #2d74ca Home used looked the same as the study purple to a deuteranope.
  thirds: { tactics: '#dc831e', games: '#4caad7', study: '#855bcd' },
  // A chart family at one lightness, hues ordered so neighbors stay apart for colorblind readers (passes the
  // validator for adjacent pairs). Charts where any two colors can touch (the lines map) use chart-1, 4 and 5 only,
  // the triple that passes for all pairs, and gray for the rest.
  chart: { l: 0.665, slots: [[250, 0.13], [50, 0.15], [178, 0.115], [85, 0.14], [352, 0.15], [140, 0.15], [295, 0.14], [25, 0.16]] },
  // Fixed colors with a meaning of their own, the same at any contrast. Grays between the surfaces and the text
  // (strokes, swatches, legends, the evaluation bar), on the base hue and named by their OKLCH lightness.
  grays: [34, 40, 46, 52, 57, 62, 79, 85, 90],
  // Move glyphs, in the colors players know from Lichess and Chess.com.
  glyphs: { brilliant: '#2fc2a5', good: '#7cc35a', interesting: '#d97fe2', dubious: '#62b5ea', only: '#a9c4e8', inaccuracy: '#e6c35c' },
  // The Repertoire views' own colors (memory, coverage, results), and the tags that tell the builder's panes, the
  // explorer's sources and the kinds of work apart.
  views: { memory: '#3fae52', coverage: '#338ced', results: '#d05ea8' },
  tags: { gold: '#e2b13c', sky: '#6fa8dc', coral: '#e05a4f', violet: '#9f86f0' },
  // A board drawn in a preview (its light and dark squares, the green of its arrows' labels), under a note's move, and the
  // last move's two squares, laid over them in the color of whoever moved: paler where the piece left, richer where it
  // landed (chosen on both woods by OKLab distance: always apart from each other and from a plain square); Chessable's blue for its mark.
  board: {
    light: '#e8d8b4', dark: '#b9a27c', arrow: '#1f8a2b', peek: '#c1ae91',
    'mine-from': 'rgba(255, 206, 122, 0.6)', 'mine-to': 'rgba(255, 184, 76, 0.75)',
    'theirs-from': 'rgba(166, 208, 250, 0.55)', 'theirs-to': 'rgba(136, 188, 243, 0.76)',
  },
  brands: { chessable: '#034fdf' },
  // The sealed move's envelope (components/SealedMove), in the board's paper colors: its front, the flap, the inside,
  // the torn edge, the slip in it, the slip opened out as a card with its quieter text; ink for both; the pen's blue.
  paper: { front: '#ecd3aa', flap: '#f6e4c6', inside: '#c4a578', edge: '#fff8ea', slip: '#fffdf7', card: '#f4ead6', quiet: '#6b6256', ink: '#24211d', pen: '#2f5c9e' },
};

const neutralC = (L) => Math.max(0.002, INPUT.base.peakC - Math.abs(L - INPUT.base.peakL) * INPUT.base.fade);
const gray = (L) => C.oklch(L, neutralC(L), INPUT.base.h);
/** The x in [lo, hi] where f(x) reaches want (f rising or falling). */
function solve(f, lo, hi, want, rising) {
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    if ((f(m) < want) === rising) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}
/** One hue's ramp: the fill (white text at the set ratio) and the steps around it. */
function ramp(h, c) {
  const fillL = solve((L) => C.contrast('#ffffff', C.oklch(L, c, h)), 0.3, 0.95, RULES.fillWhite, false);
  return {
    fill: C.oklch(fillL, c, h),
    line: C.oklch(fillL + RULES.line, c, h),
    soft: C.oklch(fillL + RULES.soft, c * 0.95, h),
    hover: C.oklch(fillL + RULES.hover, c, h),
    press: C.oklch(fillL + RULES.press, c, h),
    tintBg: C.oklch(RULES.tintBg.l, RULES.tintBg.c, h),
    tintBorder: C.oklch(RULES.tintBorder.l, RULES.tintBorder.c, h),
    tintText: C.oklch(RULES.tintText.l, RULES.tintText.c, h),
  };
}
const rgba = (hexColor, a) => {
  const p = C.parse(hexColor);
  return `rgba(${Math.round(p.r * 255)}, ${Math.round(p.g * 255)}, ${Math.round(p.b * 255)}, ${a})`;
};

/** Every token, in order, grouped: [group comment, { name: value }][]. */
export function generate(contrast = INPUT.contrast) {
  const k = contrast;
  const S = RULES.surfaces;
  const s = Object.fromEntries(Object.entries(S).map(([n, l]) => [n, gray(S.bg + (l - S.bg) * k)]));
  for (const [n, a] of Object.entries(RULES.whites)) s[n] = rgba('#ffffff', Number((a * k).toFixed(3)));
  const t = {};
  for (const [n, target] of Object.entries(RULES.text)) {
    const want = Math.min(1 + (target - 1) * k, C.contrast('#ffffff', s.panel) - 0.01);
    t[n] = gray(solve((L) => C.contrast(gray(L), s.panel), C.toOklch(s.panel).l, 1, want, true));
  }
  const { info, bad, warn, alt } = INPUT.status;
  const green = ramp(INPUT.accent.h, INPUT.accent.c);
  const blue = ramp(info.h, info.c);
  const red = ramp(bad.h, bad.c);
  const amber = ramp(warn.h, warn.c);
  const groups = [
    ['White for text on the fills; black for shadows, scrims and masks. The same at any contrast.', { white: '#ffffff', black: '#000000' }],
    ['Surfaces: a near-black page, fields, groups and steps on them; hairlines and button fills, white at a strength.', s],
    ['Text, by contrast on --panel.', t],
    [
      'The green: a fill for white text (3.08:1), deeper on hover and press; green text and rings; light text; tints.',
      {
        'accent-strong': green.fill,
        'accent-hover': green.hover,
        'accent-press': green.press,
        accent: green.line,
        good: green.line,
        'good-soft': green.soft,
        'good-bg': green.tintBg,
        'good-border': green.tintBorder,
        ...Object.fromEntries(RULES.overlay.map((a, i) => [`accent-a${i + 1}`, rgba(green.line, a)])),
      },
    ],
    [
      'Blue: links (5.6:1 on panels), a fill for white text, their moves, tinted boxes.',
      {
        accent2: C.oklch(RULES.statusL, info.c, info.h),
        'blue-fill': blue.fill,
        'blue-hover': blue.hover,
        theirs: C.oklch(RULES.statusL + 0.1, 0.079, info.h),
        'info-bg': blue.tintBg,
        'info-border': blue.tintBorder,
      },
    ],
    ['Red: text, light text on its tint, tinted boxes.', { bad: C.oklch(RULES.statusL, bad.c, bad.h), 'bad-soft': red.tintText, 'bad-bg': red.tintBg, 'bad-border': red.tintBorder }],
    [
      'Amber carries dark text (white on amber can\'t reach 3:1); your moves\' names.',
      { warn: C.oklch(0.761, warn.c, warn.h), mine: C.oklch(0.761, warn.c, warn.h), 'warn-soft': C.oklch(0.84, 0.1, warn.h), 'warn-bg': amber.tintBg, 'warn-border': amber.tintBorder },
    ],
    ['Purple: a scouted player\'s other accounts, and the like.', { alt: C.oklch(0.749, alt.c, alt.h) }],
    [
      'Charts: the three thirds, and a family at one lightness.',
      {
        ...Object.fromEntries(Object.entries(RULES.thirds).map(([n, v]) => [`third-${n}`, v])),
        ...Object.fromEntries(RULES.chart.slots.map(([h, c], i) => [`chart-${i + 1}`, C.oklch(RULES.chart.l, c, h)])),
      },
    ],
    ['Grays between the surfaces and the text, named by lightness: strokes, swatches, legends.', Object.fromEntries(RULES.grays.map((l) => [`gray-${l}`, gray(l / 100)]))],
    ['Move glyphs, in the colors players know.', Object.fromEntries(Object.entries(RULES.glyphs).map(([n, v]) => [`glyph-${n}`, v]))],
    [
      'The Repertoire views\' colors; tags for the builder\'s panes, the explorer\'s sources, kinds of work.',
      { ...Object.fromEntries(Object.entries(RULES.views).map(([n, v]) => [`v-${n}`, v])), ...Object.fromEntries(Object.entries(RULES.tags).map(([n, v]) => [`tag-${n}`, v])) },
    ],
    ['A board in a preview, and the page\'s board under a note\'s move (dimmed with its pieces); Chessable\'s blue for its mark.', { ...Object.fromEntries(Object.entries(RULES.board).map(([n, v]) => [`board-${n}`, v])), ...RULES.brands }],
    ['The sealed move\'s envelope and its slip of paper.', Object.fromEntries(Object.entries(RULES.paper).map(([n, v]) => [`paper-${n}`, v]))],
  ];
  return groups;
}

/** The tokens as one flat { name: value } map. */
export function tokens(contrast = INPUT.contrast) {
  return Object.assign({}, ...generate(contrast).map(([, g]) => g));
}

const START = '/* tokens:start';
const END = '/* tokens:end */';

/** The tokens as one CSS rule (`except`: leave out the ones with the same value there). */
export function tokenRule(contrast = INPUT.contrast, selector = ':root', except = null) {
  const lines = [`${selector} {`];
  for (const [comment, all] of generate(contrast)) {
    const group = Object.fromEntries(Object.entries(all).filter(([name, value]) => !except || except[name] !== value));
    if (!Object.keys(group).length) continue;
    lines.push(`  /* ${comment} */`);
    for (const [name, value] of Object.entries(group)) {
      const o = value.startsWith('#') ? C.toOklch(value) : null;
      lines.push(`  --${name}: ${value};${o ? ` /* oklch(${o.l.toFixed(3)} ${o.c.toFixed(3)} ${o.h.toFixed(1)}) */` : ''}`);
    }
  }
  lines.push('}');
  return lines.join('\n');
}

/** The block styles.css holds: the rule for contrast 1, between its markers. */
export function tokenBlock() {
  return [`${START} (generated by scripts/gen-tokens.mjs: change its inputs and run it, never edit here) */`, tokenRule(), END].join('\n');
}

/** The token block as it is in a stylesheet's text (with its markers), or null. */
export function blockIn(css) {
  const a = css.indexOf(START);
  const b = css.indexOf(END);
  return a < 0 || b < a ? null : css.slice(a, b + END.length);
}

const HIGH_START = '/* contrast:start';
const HIGH_END = '/* contrast:end */';
export const HIGH_SELECTOR = ":root[data-contrast='high']";
/** The Higher contrast setting's block: the tokens that differ at INPUT.high, under HIGH_SELECTOR. */
export function contrastBlock() {
  return [
    `${HIGH_START} (Settings → Board → Higher contrast: generated by scripts/gen-tokens.mjs at contrast ${INPUT.high}, the tokens that change) */`,
    tokenRule(INPUT.high, HIGH_SELECTOR, tokens()),
    HIGH_END,
  ].join('\n');
}
/** The Higher contrast block as it is in a stylesheet's text, or null. */
export function contrastBlockIn(css) {
  const a = css.indexOf(HIGH_START);
  const b = css.indexOf(HIGH_END);
  return a < 0 || b < a ? null : css.slice(a, b + HIGH_END.length);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const opt = (name) => {
    const i = argv.indexOf(name);
    return i < 0 ? undefined : argv[i + 1];
  };
  const contrast = opt('--contrast') === undefined ? INPUT.contrast : Number(opt('--contrast'));
  const file = new URL('../src/styles.css', import.meta.url);
  if (contrast !== INPUT.contrast || opt('--selector')) {
    console.log(tokenRule(contrast, opt('--selector') ?? ':root'));
  } else {
    const css = fs.readFileSync(file, 'utf8');
    const now = blockIn(css);
    const want = tokenBlock();
    const nowHigh = contrastBlockIn(css);
    const wantHigh = contrastBlock();
    if (!now) {
      console.error('No token block (/* tokens:start … tokens:end */) in src/styles.css.');
      process.exit(1);
    }
    if (argv.includes('--check')) {
      if (now !== want || nowHigh !== wantHigh) {
        console.error('src/styles.css has hand-edited tokens: run node scripts/gen-tokens.mjs.');
        process.exit(1);
      }
      console.log('Tokens up to date.');
    } else {
      // The Higher contrast set goes right after the look's.
      const out = css.replace(now, want);
      fs.writeFileSync(file, nowHigh ? out.replace(nowHigh, wantHigh) : out.replace(want, `${want}\n${wantHigh}`));
      const T = tokens();
      const r = (fg, bg) => C.contrast(fg, bg).toFixed(2);
      console.log(now === want && nowHigh === wantHigh ? 'Tokens already up to date.' : 'Wrote the token blocks in src/styles.css.');
      console.log(`white on accent-strong ${r('#fff', T['accent-strong'])}, hover ${r('#fff', T['accent-hover'])}, press ${r('#fff', T['accent-press'])}, blue-fill ${r('#fff', T['blue-fill'])}`);
      console.log(`text ${r(T.text, T.panel)}, muted ${r(T.muted, T.panel)}, faint ${r(T.faint, T.panel)} on panel; faint ${r(T.faint, T.panel2)} on panel2`);
    }
  }
}
