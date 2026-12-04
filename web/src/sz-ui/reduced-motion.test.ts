import { describe, expect, it } from 'vitest';
import { readReducedMotion } from './format';

describe('readReducedMotion (TC-SZ-08)', () => {
  it('is true only when the query matches', () => {
    expect(readReducedMotion({ matches: true })).toBe(true);
    expect(readReducedMotion({ matches: false })).toBe(false);
  });

  it('means motion is allowed when the API or the query is missing', () => {
    expect(readReducedMotion(null)).toBe(false);
    expect(readReducedMotion(undefined)).toBe(false);
  });

  it('does not trust a truthy non-boolean', () => {
    expect(readReducedMotion({ matches: 'yes' as unknown as boolean })).toBe(false);
  });
});
