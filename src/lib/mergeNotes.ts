/** A pasted line's notes and symbols, put with what a move already has. */
import { moveGlyph, POSITION_GLYPHS, toggleGlyph } from './annotations';

/** A note added to one already there: after it (on its own paragraph), unless it's already in it. */
export function mergeNote(existing: string | undefined, add: string | undefined): string | undefined {
  const a = add?.trim();
  const e = existing?.trim();
  if (!a) return e || undefined;
  if (!e) return a;
  return e.includes(a) ? e : `${e}\n\n${a}`;
}

/** Symbols added to those already there: yours stay (a move or position symbol is only added if there's none). */
export function mergeGlyphs(existing: readonly string[] | undefined, add: readonly string[] | undefined): string[] | undefined {
  let out = [...(existing ?? [])];
  const isPos = (g: string) => POSITION_GLYPHS.some((p) => p.symbol === g);
  for (const g of add ?? []) {
    if (out.includes(g)) continue;
    if (moveGlyph({ glyphs: [g] }) && moveGlyph({ glyphs: out })) continue;
    if (isPos(g) && out.some(isPos)) continue;
    out = toggleGlyph(out, g);
  }
  return out.length ? out : undefined;
}
