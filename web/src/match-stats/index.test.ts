// The public surface of match-stats (domain-entities-round-engine section 8, ST-RE-11).

import { describe, expect, it } from 'vitest';
import * as barrel from './index';

describe('match-stats barrel', () => {
  it('exports exactly StatsTracker as a value', () => {
    expect(Object.keys(barrel).sort()).toEqual(['StatsTracker']);
    expect(typeof barrel.StatsTracker).toBe('function');
  });

  it('a tracker built through the barrel counts a round', () => {
    const t = new barrel.StatsTracker({ won: 0, lost: 0 });
    expect(t.finishRound('Victory')).toEqual({ won: 1, lost: 0 });
  });
});
