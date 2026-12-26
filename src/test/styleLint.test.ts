/**
 * The style lint: the stylesheets keep to the color tokens (scripts/gen-tokens.mjs) and to the type, weight, spacing
 * and radius scales (scripts/style-scales.mjs). A failure lists each declaration off them, with its line: use a token
 * (var(--fs-13), var(--fw-heading), var(--sp-8), var(--radius-8), var(--gray-46), …) instead.
 *
 * What may stay off the scales is in ALLOW below, and the opening builder's controls (BUILDER in style-scales.mjs),
 * which the owner asked to keep exactly as they are.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FONT_SIZES, RADII, SPACES, WEIGHTS, declarations, frozen, parts, scaleBlock, scaleBlockIn, type Declaration } from '../../scripts/style-scales.mjs';

const SRC = fileURLToPath(new URL('..', import.meta.url));
function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? cssFiles(p) : p.endsWith('.css') ? [p] : [];
  });
}
const FILES = cssFiles(SRC).map((path) => ({ path, name: path.slice(SRC.length), css: readFileSync(path, 'utf8') }));

/**
 * Off the scales on purpose. Each entry: the selector (exactly as written) and the property, with why. The builder's
 * controls aren't listed here: style-scales.mjs's BUILDER and BUILDER_PARTS keep them as they are, as the owner asked.
 */
const ALLOW: { selector: string; prop: string; why: string }[] = [];

/** The generated blocks (the color tokens, and the Higher contrast set): raw colors live there and nowhere else. */
function generated(css: string): [number, number][] {
  const out: [number, number][] = [];
  for (const re of [/\/\* tokens:start[\s\S]*?\/\* tokens:end \*\//g, /\/\* contrast:start[\s\S]*?\/\* contrast:end \*\//g]) {
    for (const m of css.matchAll(re)) out.push([m.index!, m.index! + m[0].length]);
  }
  return out;
}

const allowed = (d: Declaration) => frozen(d.selector, d.prop) || ALLOW.some((a) => a.selector === d.selector && a.prop === d.prop);
/** Every declaration that breaks `bad`, as "file:line selector { prop: value }". */
function offenders(bad: (d: Declaration) => boolean, { colors = false } = {}): string[] {
  const out: string[] = [];
  for (const f of FILES) {
    const skip = generated(f.css);
    for (const d of declarations(f.css)) {
      if (skip.some(([a, b]) => d.start >= a && d.start < b)) continue;
      if (!colors && allowed(d)) continue;
      if (bad(d)) out.push(`${f.name}:${f.css.slice(0, d.start).split('\n').length} ${d.selector} { ${d.prop}: ${d.value} }`);
    }
  }
  return out;
}

const PX = /^(-?)(\d*\.?\d+)px$/;
const NAMED = new Set(
  ('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse ' +
    'chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta ' +
    'darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet ' +
    'deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray grey ' +
    'green greenyellow honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral ' +
    'lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray ' +
    'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple ' +
    'mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite ' +
    'navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink ' +
    'plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue ' +
    'slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen').split(' '),
);
/** A color written out: #hex, rgb()/hsl() and the like, or a color's name (not a token's name, not white-space). */
function rawColor(value: string): boolean {
  const v = value.replace(/var\(--[\w-]+/g, 'var(').replace(/url\([^)]*\)/g, '').replace(/(["'])[^"']*\1/g, '');
  if (/#[0-9a-f]{3,8}\b/i.test(v) || /\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i.test(v)) return true;
  return (v.toLowerCase().match(/[a-z][a-z-]*/g) ?? []).some((w) => NAMED.has(w));
}
const NOT_COLORS = /^(white-space|text-transform|font|font-family|content|grid-template-areas|grid-area|transition|animation|will-change|counter-.*|list-style.*)$/;

describe('style lint', () => {
  it("styles.css holds the scale tokens from style-scales.mjs (run node scripts/scale-codemod.mjs after changing them)", () => {
    const main = FILES.find((f) => f.name === 'styles.css')!;
    expect(scaleBlockIn(main.css)).toBe(scaleBlock());
  });

  it('no raw colors outside the generated token blocks (use a token, or color-mix of tokens)', () => {
    expect(offenders((d) => !NOT_COLORS.test(d.prop) && rawColor(d.value), { colors: true })).toEqual([]);
  });

  it('font sizes on the type scale', () => {
    const ok = (v: string) => {
      if (/^var\(--(fs-\d+|label-size)\)$/.test(v) || /^(0|inherit|initial|unset|smaller|larger)$/.test(v) || /^[\d.]+(em|rem|%)$/.test(v)) return true;
      // A size that follows the box (max(10px, 2.3cqw)): its px on the scale.
      if (/^(max|min|clamp)\(/.test(v)) return [...v.matchAll(/([\d.]+)px/g)].every((m) => FONT_SIZES.includes(Number(m[1])));
      const m = v.match(PX);
      return !!m && FONT_SIZES.includes(Number(m[2]));
    };
    expect(offenders((d) => d.prop === 'font-size' && !ok(d.value))).toEqual([]);
    // The font shorthand's size too.
    expect(offenders((d) => d.prop === 'font' && /\b[\d.]+px\b/.test(d.value) && !FONT_SIZES.includes(Number(d.value.match(/([\d.]+)px/)![1])))).toEqual([]);
  });

  it('font weights on the scale (400, 550, 650, 750, and the small label)', () => {
    const ok = (v: string) => /^var\(--(fw-(text|control|heading|strong)|label-weight)\)$/.test(v) || /^(inherit|normal)$/.test(v) || Object.values(WEIGHTS).includes(Number(v));
    expect(offenders((d) => d.prop === 'font-weight' && !ok(d.value))).toEqual([]);
  });

  it('radii on the scale (5, 8, 10, 12, a pill, or a share of the size)', () => {
    const ok = (p: string) => p === '0' || /^var\(--radius-(\d+|pill)\)$/.test(p) || /%$/.test(p) || /^[\d.]+em$/.test(p) || (PX.test(p) && [...RADII, 999].includes(Number(p.match(PX)![2])));
    expect(offenders((d) => /^border(-(top|bottom)-(left|right))?-radius$/.test(d.prop) && parts(d.value).some((p) => !ok(p.text)))).toEqual([]);
  });

  it("no -webkit-backdrop-filter (the build adds it, and drops the plain one when both are written: Chrome's bars lost their blur)", () => {
    expect(offenders((d) => d.prop === '-webkit-backdrop-filter')).toEqual([]);
  });

  it('labels in plain case (no capitals)', () => {
    expect(offenders((d) => d.prop === 'text-transform' && d.value === 'uppercase')).toEqual([]);
  });

  it('spacing on the scale (paddings, margins and gaps up to 32px; 0 and a 1px nudge besides)', () => {
    const ok = (p: string) => {
      const m = p.match(PX);
      if (!m) return true;
      const n = Number(m[2]);
      return n <= 1 || n > 32 || SPACES.includes(n);
    };
    expect(offenders((d) => /^(padding|margin|gap|row-gap|column-gap)(-.+)?$/.test(d.prop) && parts(d.value).some((p) => !ok(p.text)))).toEqual([]);
  });
});
