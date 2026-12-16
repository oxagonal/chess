import { describe, expect, it } from 'vitest';
import { isStaleChunkError } from '../lib/staleChunk';

describe('a file of an older version', () => {
  it('is told apart from other errors, in each browser’s wording', () => {
    expect(isStaleChunkError(new TypeError('Failed to fetch dynamically imported module: https://x/assets/Studio-CKmvTMlZ.js'))).toBe(true);
    expect(isStaleChunkError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isStaleChunkError(new TypeError('error loading dynamically imported module: https://x/assets/a.js'))).toBe(true);
    expect(isStaleChunkError(new TypeError("Cannot read properties of undefined (reading 'san')"))).toBe(false);
  });
});
