// Types for scripts/style-scales.mjs (the style lint imports it).
export const FONT_SIZES: number[];
export const WEIGHTS: Record<'text' | 'control' | 'heading' | 'strong', number>;
export const SPACES: number[];
export const RADII: number[];
export const CAPS: { size: number; weight: number; tracking: string };
export const SHADOWS: Record<string, string>;
export function scaleBlock(): string;
export function scaleBlockIn(css: string): string | null;
export function snap(n: number, steps: number[], opts?: { grid?: boolean }): number;
export const BUILDER: RegExp[];
export function isBuilder(selector: string): boolean;
export function frozen(selector: string, prop: string): boolean;
export interface Declaration {
  rule: number;
  selector: string;
  at: string[];
  prop: string;
  value: string;
  start: number;
  end: number;
}
export function declarations(css: string): Declaration[];
export function parts(value: string): { text: string; start: number; end: number }[];
