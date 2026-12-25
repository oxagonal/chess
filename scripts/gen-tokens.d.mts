// Types for scripts/gen-tokens.mjs (the tests import it).
export const INPUT: { contrast: number } & Record<string, unknown>;
export const RULES: Record<string, unknown>;
export function generate(contrast?: number): [string, Record<string, string>][];
export function tokens(contrast?: number): Record<string, string>;
export function tokenRule(contrast?: number, selector?: string): string;
export function tokenBlock(): string;
export function blockIn(css: string): string | null;
