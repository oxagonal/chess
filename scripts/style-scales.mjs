// Tabiya's type, weight, spacing, radius and shadow scales, and what the codemod (scripts/scale-codemod.mjs) and the
// style lint (src/test/styleLint.test.ts) share: a small CSS reader and the allow-list.
//
// The scales are tokens in src/styles.css, in the block between /* scales:start and /* scales:end */, which
// `node scripts/scale-codemod.mjs` writes from this file (the lint fails if the two disagree).

/** Type: 15 sizes, in px (34: a page's title on a phone; 17: a row's title there). */
export const FONT_SIZES = [10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 30, 34, 40];
/** Weights: four roles (small labels have their own, LABEL.weight). */
export const WEIGHTS = { text: 400, control: 550, heading: 650, strong: 750 };
/** Spacing: 11 steps, in px (paddings, margins, gaps). 0 and a 1 px nudge are allowed besides. */
export const SPACES = [2, 4, 6, 8, 10, 12, 16, 20, 24, 32, 48];
/** Radii, in px: labels and marks 5, buttons and fields 8, groups 12; 10 for the track joined buttons sit in (8 and its 2 px). */
export const RADII = [5, 8, 10, 12];
/** The one small label (a section's or a field's name, a table's heads): plain case, gray, a touch heavy. */
export const LABEL = { size: 13, weight: 600 };

// A shadow's color: black or white at a strength (no raw colors outside the generated token block).
const black = (p) => `color-mix(in srgb, var(--black) ${p}%, transparent)`;
/** Five shadows: a panel on the page (none: it's a flat group), something raised off it (a board), a floating menu or sheet, and two rings. */
export const SHADOWS = {
  panel: 'none',
  raised: `0 10px 30px ${black(45)}`,
  float: `0 16px 40px ${black(55)}`,
  // Keyboard focus on a field: a soft ring in the link blue.
  'ring-focus': '0 0 0 3px color-mix(in srgb, var(--accent2) 22%, transparent)',
  // The right move: the green ring round the board (a wrong move and a hint use the same ring in red and amber).
  'ring-right': '0 0 0 4px var(--good)',
};

/** The scale tokens, as the CSS block styles.css holds (after the generated color tokens). */
export function scaleBlock() {
  const L = ['/* scales:start (written by scripts/scale-codemod.mjs from scripts/style-scales.mjs: change them there) */', ':root {'];
  L.push('  /* Type: 15 sizes. */');
  L.push('  ' + FONT_SIZES.map((n) => `--fs-${n}: ${n}px;`).join(' '));
  L.push('  /* Weights: text, controls (plain buttons, tabs), headings, filled buttons and moves, numbers and big titles. */');
  L.push('  ' + Object.entries(WEIGHTS).map(([k, v]) => `--fw-${k}: ${v};`).join(' '));
  L.push('  /* The small label (a section\'s or a field\'s name, a table\'s column heads), in plain case. */');
  L.push(`  --label-size: ${LABEL.size}px; --label-weight: ${LABEL.weight};`);
  L.push('  /* Spacing: paddings, margins and gaps. */');
  L.push('  ' + SPACES.map((n) => `--sp-${n}: ${n}px;`).join(' '));
  L.push('  /* Radii: labels and marks 5, buttons and fields 8, a track of joined buttons 10, groups 12. --k stretches a corner for');
  L.push('     the continuous kind where the browser draws it (src/look.css). The pill is for circles and bars, never a label. */');
  L.push('  --k: 1;');
  L.push('  ' + RADII.map((n) => `--radius-${n}: calc(${n}px * var(--k));`).join(' ') + ' --radius-pill: 999px;');
  L.push('  /* Shadows. */');
  for (const [k, v] of Object.entries(SHADOWS)) L.push(`  --${k.startsWith('ring') ? k : `shadow-${k}`}: ${v};`);
  L.push('}');
  L.push('/* scales:end */');
  return L.join('\n');
}
export const SCALE_START = '/* scales:start';
export const SCALE_END = '/* scales:end */';
export function scaleBlockIn(css) {
  const a = css.indexOf(SCALE_START);
  const b = css.indexOf(SCALE_END);
  return a < 0 || b < a ? null : css.slice(a, b + SCALE_END.length);
}

/**
 * The step nearest to n. Halfway between two steps it goes to the larger (type: a 12.5px size becomes 13px), or with
 * `grid`, to the one on the coarser grid (a multiple of 16, then 8, then 4: 3px becomes 4, 5px becomes 4, 14px 16,
 * 18px 16), so spacing rounds up as often as down and the pages keep their length.
 */
export function snap(n, steps, { grid = false } = {}) {
  const coarse = (x) => (x % 16 === 0 ? 16 : x % 8 === 0 ? 8 : x % 4 === 0 ? 4 : x % 2 === 0 ? 2 : 1);
  let best = steps[0];
  for (const s of steps) {
    const d = Math.abs(s - n) - Math.abs(best - n);
    if (d < 0 || (d === 0 && (grid ? coarse(s) > coarse(best) || (coarse(s) === coarse(best) && s > best) : s > best))) best = s;
  }
  return best;
}

/**
 * The opening builder's controls stay exactly as they are: the owner asked for it. Their declarations are left
 * alone (sizes, paddings, radii, weights), off the scales or not, and the lint lets them be.
 */
export const BUILDER = [
  // The move strip (shared with the exercises: one strip).
  /\.mstrip\b|\.ms-|\.strip-btn|\.gap-strip/,
  // Stockfish: its switch and gear, its lines, its bar.
  /\.engine\b|\.engine-|\.evalbar\b/,
  // The pane tabs: the studio's on a computer, the phone studio's (and its other controls).
  /\.pane-tab|\.dv-|\.studio-(actions|add|menu)|\.ps-|\.phone-studio/,
  // The board pane's buttons (Add line, Continue, the position buttons).
  /\.bp-|\.pos-btn|\.add-line-btn|\.continue-btn|\.add-btn|\.add-msg/,
  // The builder's top row, and the overview sheet its button opens on a phone.
  /\.builder-head|\.chapter-switch|\.head-counts|\.gap-btn|\.gap-sub|\.gap-done|\.ov-icon|\.ov-sheet|\.judge-toggle|\.no-train-toggle/,
  // The Moves pane's controls and its list of moves (each move a button).
  /\.moves-head|\.moves-panel|\.movelist2|\.ml-/,
  // The Explorer pane's controls: its sources, Table and List, its columns.
  /\.src-tab|\.ex-view|\.ex-head|\.explorer-cols/,
];
/**
 * The plain controls the builder's buttons are made of (buttons, small buttons, badges, pills, small segmented
 * choices): their paddings, sizes, radii and weights stay too, so the builder's buttons don't move.
 */
export const BUILDER_PARTS = /^(button, \.btn|button\.small, \.btn\.small|\.badge|\.pill|button\.ghost|\.segmented button\.small)$/;
export const FROZEN_IN_PARTS = /^(padding|padding-.*|font-size|font-weight|border-radius)$/;

export const isBuilder = (selector) => BUILDER.some((re) => re.test(selector));
/** Whether the codemod leaves a declaration alone (and the lint lets it be). */
export function frozen(selector, prop) {
  return isBuilder(selector) || (BUILDER_PARTS.test(selector) && FROZEN_IN_PARTS.test(prop));
}

/**
 * Every declaration in a stylesheet: { rule (an id per block), selector, at (the @media etc. it's in), prop, value,
 * start, end } where start/end are the value's offsets in the text. Comments and strings are skipped; nested blocks are followed.
 */
export function declarations(css) {
  const out = [];
  const stack = []; // { header, isRules, id }
  let segStart = 0;
  let ids = 0;
  let i = 0;
  const n = css.length;
  const flush = (end) => {
    const top = stack[stack.length - 1];
    if (!top || top.isRules) return;
    // (Past the comments before it: "/* why */ color: …".)
    let from = segStart;
    for (;;) {
      while (from < end && /\s/.test(css[from])) from++;
      if (css.startsWith('/*', from)) from = css.indexOf('*/', from + 2) + 2;
      else break;
    }
    const raw = css.slice(from, end);
    const colon = indexOutside(raw, ':');
    if (colon < 0) return;
    const prop = raw.slice(0, colon).trim();
    if (!/^-{0,2}[a-zA-Z][\w-]*$/.test(prop)) return;
    let vs = from + colon + 1;
    let ve = end;
    while (vs < ve && /\s/.test(css[vs])) vs++;
    while (ve > vs && /\s/.test(css[ve - 1])) ve--;
    const sel = stack.filter((b) => !b.header.startsWith('@')).map((b) => b.header).pop() ?? '';
    const at = stack.filter((b) => b.header.startsWith('@')).map((b) => b.header);
    out.push({ rule: top.id, selector: sel, at, prop: prop.toLowerCase(), value: css.slice(vs, ve), start: vs, end: ve });
  };
  while (i < n) {
    const c = css[i];
    if (c === '/' && css[i + 1] === '*') {
      const e = css.indexOf('*/', i + 2);
      i = e < 0 ? n : e + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      i = skipString(css, i);
      continue;
    }
    if (c === '(') {
      i = skipParens(css, i);
      continue;
    }
    if (c === '{') {
      const header = stripComments(css.slice(segStart, i)).trim().replace(/\s+/g, ' ');
      const isRules = /^@(media|supports|container|layer|document)\b/.test(header);
      stack.push({ header, isRules, id: ids++ });
      segStart = i + 1;
    } else if (c === ';') {
      flush(i);
      segStart = i + 1;
    } else if (c === '}') {
      flush(i);
      stack.pop();
      segStart = i + 1;
    }
    i++;
  }
  return out;
}
function stripComments(s) {
  return s.replace(/\/\*[\s\S]*?\*\//g, '');
}
function skipString(s, i) {
  const q = s[i];
  for (let k = i + 1; k < s.length; k++) {
    if (s[k] === '\\') k++;
    else if (s[k] === q) return k + 1;
  }
  return s.length;
}
function skipParens(s, i) {
  let depth = 0;
  for (let k = i; k < s.length; k++) {
    const c = s[k];
    if (c === '"' || c === "'") k = skipString(s, k) - 1;
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return k + 1;
  }
  return s.length;
}
function indexOutside(s, ch) {
  for (let k = 0; k < s.length; k++) {
    const c = s[k];
    if (c === '"' || c === "'") k = skipString(s, k) - 1;
    else if (c === '(') k = skipParens(s, k) - 1;
    else if (c === ch) return k;
  }
  return -1;
}

/** The top-level parts of a value (outside parentheses), split on spaces, with their offsets in the value. */
export function parts(value) {
  const out = [];
  let k = 0;
  while (k < value.length) {
    while (k < value.length && /\s/.test(value[k])) k++;
    if (k >= value.length) break;
    const s = k;
    while (k < value.length && !/\s/.test(value[k])) {
      if (value[k] === '(') k = skipParens(value, k);
      else if (value[k] === '"' || value[k] === "'") k = skipString(value, k);
      else k++;
    }
    out.push({ text: value.slice(s, k), start: s, end: k });
  }
  return out;
}
