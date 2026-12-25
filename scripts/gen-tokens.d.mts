// Types for scripts/gen-tokens.mjs (the tests import it).
export const INPUT: { contrast: number; high: number } & Record<string, unknown>;
export const RULES: Record<string, unknown>;
export function generate(contrast?: number): [string, Record<string, string>][];
export function tokens(contrast?: number): Record<string, string>;
export function tokenRule(contrast?: number, selector?: string, except?: Record<string, string> | null): string;
export function tokenBlock(): string;
export function blockIn(css: string): string | null;
export const HIGH_SELECTOR: string;
export function contrastBlock(): string;
export function contrastBlockIn(css: string): string | null;
