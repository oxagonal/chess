// Puts the app's stylesheets on the scales in scripts/style-scales.mjs: writes the scale tokens after the generated
// color tokens in src/styles.css and rewrites each declaration to use them, snapping a value to the nearest step
// (halfway, a size goes up: 12.5px becomes 13px; spacing and radii go to the coarser grid: 14px becomes 16, 18px 16).
// Run it again any time: on-scale CSS comes out unchanged.
//
//   node scripts/scale-codemod.mjs           rewrite src/styles.css and the pages' own files (FILES)
//   node scripts/scale-codemod.mjs --dry     print what would change, change nothing
//
// The opening builder's controls are left alone (BUILDER in style-scales.mjs): the owner asked for them to stay
// exactly as they are.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { FONT_SIZES, RADII, SPACES, declarations, frozen, parts, scaleBlock, scaleBlockIn, snap } from './style-scales.mjs';

export const FILES = ['../src/styles.css', '../src/look.css', '../src/components/PositionVideos.css', '../src/pages/Watch.css'].map((f) => new URL(f, import.meta.url));

// Weights halfway between two roles go by what the text is. 600 and 700 are headings, names and moves (650) unless
// listed here; small labels get their own.
const CONTROL_600 = /\.nav a|\.tabs button|\.settings-tab|\.ex-g-filter \.chip|\.lm-crumb|\.fb-back/;
const NUMBER_700 = /\.badge$|\.yo-stat b|\.sq-label|\.results-bar|\.mg-result|\.map-row-ready|\.fw-num|\.strip-clock|\.mat-plus|\.ic-count|\.review-timer|\.day-ring text|\.gsq|\.rp-mark|\.eg-clock|\.ex-g-result|\.wb-big|\.wb-today-big|\.plan-day i/;
function weightFor(n, selector) {
  if (n <= 450) return 'text';
  if (n <= 550) return 'control';
  if (n === 600) return CONTROL_600.test(selector) ? 'control' : 'heading';
  if (n === 650) return 'heading';
  if (n === 700) return NUMBER_700.test(selector) ? 'strong' : 'heading';
  return 'strong';
}

// Shadows by what they are: known drop shadows become the tokens (a board raised off the page; a floating menu,
// popover, sheet or toast); rings and insets drawn with tokens stay as they are.
const FLOAT = new Set(['0 16px 40px rgba(0, 0, 0, 0.55)', '0 12px 40px rgba(0, 0, 0, 0.55)', '0 14px 34px rgba(0, 0, 0, 0.55)', '0 14px 40px rgba(0, 0, 0, 0.55)', '0 10px 30px rgba(0, 0, 0, 0.55)', '0 10px 30px rgba(0, 0, 0, 0.5)', '0 10px 28px rgba(0, 0, 0, 0.5)', '0 8px 24px rgba(0, 0, 0, 0.45)']);
const RAISED = new Set(['0 10px 30px rgba(0, 0, 0, 0.45)', '0 6px 18px rgba(0, 0, 0, 0.35)', '0 4px 14px rgba(0, 0, 0, 0.35)']);
function shadowValue(value, selector) {
  return splitTop(value, ',')
    .map((l) => l.trim())
    .map((l) => {
      if (l === 'var(--shadow)') return 'var(--shadow-panel)';
      if (l === '0 0 0 3px color-mix(in srgb, var(--accent2) 22%, transparent)') return 'var(--ring-focus)';
      if (l === '0 0 0 4px var(--good)') return 'var(--ring-right)';
      // (The cheer toast floats over the page, though its shadow was a board's.)
      if (FLOAT.has(l) || (selector === '.cheer-toast' && RAISED.has(l))) return 'var(--shadow-float)';
      if (RAISED.has(l)) return 'var(--shadow-raised)';
      return l;
    })
    .join(', ');
}
function splitTop(s, ch) {
  const out = [];
  let depth = 0;
  let last = 0;
  for (let k = 0; k < s.length; k++) {
    if (s[k] === '(') depth++;
    else if (s[k] === ')') depth--;
    else if (s[k] === ch && depth === 0) {
      out.push(s.slice(last, k));
      last = k + 1;
    }
  }
  out.push(s.slice(last));
  return out;
}

const PX = /^(-?)(\d*\.?\d+)px$/;
const SPACING = /^(padding|margin|gap|row-gap|column-gap)(-(top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?$/;
const RADIUS = /^border(-(top|bottom)-(left|right))?-radius$/;

/** One declaration's new value, or null to leave it. caps: the rule is a label in capitals (none now: it becomes a small label). */
// The old names of what are now scale tokens, with the same values.
const RENAMED = { 'var(--radius-sm)': 'var(--radius-8)', 'var(--radius)': 'var(--radius-12)', 'var(--shadow)': 'var(--shadow-panel)' };

export function rewrite(d, caps) {
  const { prop, value, selector } = d;
  // Left alone, but for the old names of tokens (the same values under their new names).
  if (frozen(selector, prop)) {
    const s = value.replace(/var\(--(radius-sm|radius|shadow)\)/g, (m) => RENAMED[m]);
    return s === value ? null : s;
  }
  if (prop === 'font-size') {
    const m = value.match(PX);
    if (caps && (m || value.startsWith('var(--fs-'))) return 'var(--label-size)';
    if (!m) return null;
    return `var(--fs-${snap(Number(m[2]), FONT_SIZES)})`;
  }
  if (prop === 'font-weight') {
    if (!/^\d+$/.test(value)) return null;
    return caps ? 'var(--label-weight)' : `var(--fw-${weightFor(Number(value), selector)})`;
  }
  if (RADIUS.test(prop)) {
    const ps = parts(value);
    let s = value;
    for (const p of [...ps].reverse()) {
      let r = p.text;
      const m = r.match(PX);
      if (r === 'var(--radius)') r = 'var(--radius-12)';
      else if (r === 'var(--radius-sm)') r = 'var(--radius-8)';
      else if (m) {
        const n = Number(m[2]);
        // (A 1px corner is square; a 2px one stays rounded.)
        const step = n >= 99 ? 'pill' : n <= 1 ? 0 : snap(n, RADII, { grid: true });
        r = step === 0 ? '0' : `var(--radius-${step})`;
      }
      s = s.slice(0, p.start) + r + s.slice(p.end);
    }
    return s === value ? null : s;
  }
  if (prop === 'box-shadow' || prop === '--shadow') {
    const s = shadowValue(value, selector);
    return s === value ? null : s;
  }
  if (SPACING.test(prop)) {
    const ps = parts(value);
    let s = value;
    for (const p of [...ps].reverse()) {
      const m = p.text.match(PX);
      if (!m) continue;
      const n = Number(m[2]);
      // 0 and a 1px nudge stay; past the scale's top it's a layout size (room kept for something), not spacing.
      if (n <= 1 || n > SPACES[SPACES.length - 1] || (n > 32 && !SPACES.includes(n))) continue;
      const step = snap(n, SPACES, { grid: true });
      const r = m[1] ? `-${step}px` : `var(--sp-${step})`;
      s = s.slice(0, p.start) + r + s.slice(p.end);
    }
    // "16px 18px" that became "16px 16px" is "16px".
    const two = parts(s);
    if (two.length === 2 && two[0].text === two[1].text) s = two[0].text;
    return s === value ? null : s;
  }
  return null;
}

/** The stylesheet on the scales. */
export function transform(css, { withBlock = false } = {}) {
  const ds = declarations(css);
  const capsRules = new Set(ds.filter((d) => d.prop === 'text-transform' && d.value === 'uppercase').map((d) => d.rule));
  const edits = [];
  for (const d of ds) {
    const v = rewrite(d, capsRules.has(d.rule));
    if (v !== null && v !== d.value) edits.push([d.start, d.end, v, d]);
  }
  let out = css;
  for (const [s, e, v] of edits.sort((a, b) => b[0] - a[0])) out = out.slice(0, s) + v + out.slice(e);
  if (withBlock) {
    // The old --radius, --radius-sm and --shadow are now the scale's.
    out = out.replace(/\n  --radius: 12px;\n  --radius-sm: 8px;\n  --shadow: [^\n]*\n/, '\n');
    const now = scaleBlockIn(out);
    if (now) out = out.replace(now, scaleBlock());
    else out = out.replace('/* tokens:end */\n', `/* tokens:end */\n${scaleBlock()}\n`);
  }
  return { css: out, edits };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dry = process.argv.includes('--dry');
  for (const f of FILES) {
    const css = fs.readFileSync(f, 'utf8');
    const { css: out, edits } = transform(css, { withBlock: f.pathname.endsWith('/styles.css') });
    if (dry) for (const [, , v, d] of edits) console.log(`${d.selector} { ${d.prop}: ${d.value} → ${v} }`);
    if (!dry && out !== css) fs.writeFileSync(f, out);
    console.log(`${f.pathname.split('/').slice(-2).join('/')}: ${edits.length} declarations ${dry ? 'would change' : 'changed'}`);
  }
}
