// Types for scripts/color.mjs (the tests import it).
export function parse(color: string): { r: number; g: number; b: number; a: number };
export function hex(rgb: { r: number; g: number; b: number }): string;
export function toOklch(color: string): { l: number; c: number; h: number };
export function oklch(l: number, c: number, h: number): string;
export function luminance(color: string): number;
export function contrast(a: string, b: string): number;
