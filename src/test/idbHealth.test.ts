import { describe, expect, it } from 'vitest';
import { isConnectionLost } from '../db/idbHealth';

describe('Safari losing the database connection', () => {
  it('is told from other errors', () => {
    expect(isConnectionLost(new Error('Attempt to get records from database without an in-progress transaction'))).toBe(true);
    expect(isConnectionLost({ name: 'UnknownError', message: 'Connection to Indexed Database server lost. Refresh the page to try again' })).toBe(true);
    // Dexie wraps it: the inner error says so.
    expect(isConnectionLost({ name: 'DatabaseClosedError', message: 'x', inner: 'UnknownError: Attempt to get records from database without an in-progress transaction' })).toBe(true);
    expect(isConnectionLost(new Error('GitHub refused (HTTP 403)'))).toBe(false);
  });
});
