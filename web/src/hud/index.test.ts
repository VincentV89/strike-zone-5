// Tests of the barrel (TSD-HN-06; contract-hud-model). The barrel is imported so it is not an
// unloaded file at 0 percent in the coverage report. The value names are pinned at run time; the
// type names are pinned from the syntax of index.ts in unit-boundary.test.ts.

import { describe, expect, it } from 'vitest';
import * as barrel from './index';
import { HUD_CONFIG } from './hud-config';
import { HudPresenter } from './hud-presenter';
import { NO_HIT_MARKER, reduceHitMarker } from './hit-marker';
import { hudModelEquals, selectHudModel } from './hud-model';

const VALUE_NAMES: readonly string[] = [
  'HUD_CONFIG',
  'HudPresenter',
  'NO_HIT_MARKER',
  'hudModelEquals',
  'reduceHitMarker',
  'selectHudModel',
];

const INTERNAL_NAMES: readonly string[] = [
  'HUD_COPY',
  'weaponLabel',
  'slotLabel',
  'announcementText',
  'alertsOf',
  'reduceAnnouncement',
  'NO_ANNOUNCEMENTS',
  'isDue',
  'stampOf',
  'isFiniteNumber',
  'isRecord',
  'MAX_SHOWN',
  'MAX_TIMER_SEC',
  'MAX_EVENTS_READ',
];

describe('hud barrel', () => {
  it('exports exactly the six pinned values at run time', () => {
    expect(Object.getOwnPropertyNames(barrel).sort()).toEqual([...VALUE_NAMES].sort());
  });

  it('exports the same objects as the files it re-exports', () => {
    expect(barrel.HUD_CONFIG).toBe(HUD_CONFIG);
    expect(barrel.HudPresenter).toBe(HudPresenter);
    expect(barrel.NO_HIT_MARKER).toBe(NO_HIT_MARKER);
    expect(barrel.reduceHitMarker).toBe(reduceHitMarker);
    expect(barrel.selectHudModel).toBe(selectHudModel);
    expect(barrel.hudModelEquals).toBe(hudModelEquals);
  });

  it('does not export an internal name', () => {
    const names = Object.getOwnPropertyNames(barrel);
    for (const internal of INTERNAL_NAMES) {
      expect(names.includes(internal)).toBe(false);
    }
    expect(INTERNAL_NAMES.length).toBe(14);
  });

  it('builds a working presenter from the barrel alone', () => {
    expect(new barrel.HudPresenter()).toBeInstanceOf(HudPresenter);
  });
});
