// The barrel at run time (SEC-AF-14, T-AF-100). The type names are pinned from the syntax of
// index.ts in public-surface.test.ts.

import { describe, expect, it } from 'vitest';
import * as barrel from './index';

describe('app-flow barrel (T-AF-100)', () => {
  it('exports exactly the six pinned values', () => {
    expect(Object.getOwnPropertyNames(barrel).sort()).toEqual(
      [
        'focusTargetFor',
        'initialAppState',
        'isSimulationRunning',
        'loadingPercent',
        'reduce',
        'storageNoticeVisible',
      ].sort(),
    );
  });

  it('runs a first transition through the published names only', () => {
    const start = barrel.initialAppState();
    expect(start.screen).toBe('Boot');
    const next = barrel.reduce(start, { type: 'PlatformReported', supported: true, missing: [], storage: 'ok' });
    expect(next.state.screen).toBe('MainMenu');
    expect(barrel.focusTargetFor(next.state)).toBe('play-game');
    expect(barrel.isSimulationRunning(next.state)).toBe(false);
    expect(barrel.storageNoticeVisible(next.state)).toBe(false);
    expect(barrel.loadingPercent(next.state)).toBe(0);
  });
});
