// Color math for the token generator (scripts/gen-tokens.mjs), with no dependencies: sRGB, OKLab/OKLCH
// (Ottosson 2020) and WCAG 2 contrast.

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** '#rgb', '#rrggbb', '#rrggbbaa' or 'rgb(a)(…)' -> { r, g, b, a }, r, g, b from 0 to 1 (gamma-encoded). */
export function parse(str) {
  const s = String(str).trim().toLowerCase();
  let m = s.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    const n = (i) => parseInt(h.slice(i, i + 2), 16) / 255;
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) : 1 };
  }
  m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/);
  if (m) return { r: +m[1] / 255, g: +m[2] / 255, b: +m[3] / 255, a: m[4] === undefined ? 1 : +m[4] };
  if (s === 'white') return { r: 1, g: 1, b: 1, a: 1 };
  if (s === 'black') return { r: 0, g: 0, b: 0, a: 1 };
  throw new Error(`Not a color: ${str}`);
}
export const hex = ({ r, g, b }) => '#' + [r, g, b].map((x) => Math.round(clamp01(x) * 255).toString(16).padStart(2, '0')).join('');

function rgbToOklab({ r, g, b }) {
  const R = toLinear(r), G = toLinear(g), B = toLinear(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}
function oklabToLinear({ L, a, b }) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return {
    r: 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    b: -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  };
}
/** A color's OKLCH: { l, c, h }. */
export function toOklch(color) {
  const o = rgbToOklab(typeof color === 'string' ? parse(color) : color);
  const c = Math.hypot(o.a, o.b);
  let h = (Math.atan2(o.b, o.a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { l: o.L, c, h: c < 1e-4 ? 0 : h };
}
const inGamut = (lin, eps = 1e-6) => [lin.r, lin.g, lin.b].every((x) => x >= -eps && x <= 1 + eps);
/** OKLCH -> hex, keeping L and h and lowering the chroma until the color fits sRGB. */
export function oklch(l, c, h) {
  const lab = (C) => ({ L: l, a: C * Math.cos((h * Math.PI) / 180), b: C * Math.sin((h * Math.PI) / 180) });
  let lin = oklabToLinear(lab(c));
  if (!inGamut(lin)) {
    let lo = 0, hi = c;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklabToLinear(lab(mid)))) lo = mid;
      else hi = mid;
    }
    lin = oklabToLinear(lab(lo));
  }
  return hex({ r: fromLinear(clamp01(lin.r)), g: fromLinear(clamp01(lin.g)), b: fromLinear(clamp01(lin.b)) });
}

/** WCAG 2 relative luminance and contrast ratio. */
export const luminance = (color) => {
  const { r, g, b } = typeof color === 'string' ? parse(color) : color;
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
};
export const contrast = (a, b) => {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
