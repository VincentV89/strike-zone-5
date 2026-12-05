// The barrel (T-HX-46, T-HX-122, T-HX-137, T-HX-141; ST-HX-15, ST-HX-22; contract-hud-extra-api).
// Importing the barrel also keeps index.ts from counting as an unloaded file at 0 percent.

import { describe, expect, it, vi } from 'vitest';
import type { GameView, SimEvent } from '../round-engine/index';
import * as barrel from './index';
import {
  HUD_EXTRA_CONFIG,
  HUD_EXTRA_COPY,
  createIndicatorState,
  createKillFeed,
  damageIndicators,
  formatKillRow,
  isHudExtraVisible,
  projectIndicators,
  reduceIndicators,
  reduceKillFeed,
  selectRadarModel,
} from './index';
import type {
  ActorRef,
  DamageIndicator,
  HudExtraCopy,
  IndicatorState,
  IndicatorView,
  KillFeed,
  KillFeedEntry,
  KillFeedRow,
  RadarBlip,
  RadarModel,
} from './index';

const VALUE_NAMES: readonly string[] = [
  'HUD_EXTRA_CONFIG',
  'HUD_EXTRA_COPY',
  'createIndicatorState',
  'createKillFeed',
  'damageIndicators',
  'formatKillRow',
  'isHudExtraVisible',
  'projectIndicators',
  'reduceIndicators',
  'reduceKillFeed',
  'selectRadarModel',
];

/** The published narrow signatures (business-logic-model-hud-extra section 5). */
interface Published {
  readonly isHudExtraVisible: (view: GameView) => boolean;
  readonly selectRadarModel: (view: GameView) => RadarModel;
  readonly createKillFeed: () => KillFeed;
  readonly reduceKillFeed: (feed: KillFeed, events: readonly SimEvent[], nowTick: number) => KillFeed;
  readonly formatKillRow: (entry: KillFeedEntry, copy: HudExtraCopy) => KillFeedRow;
  readonly damageIndicators: (view: GameView, events: readonly SimEvent[]) => readonly DamageIndicator[];
  readonly createIndicatorState: () => IndicatorState;
  readonly reduceIndicators: (
    state: IndicatorState,
    view: GameView,
    events: readonly SimEvent[],
  ) => IndicatorState;
  readonly projectIndicators: (
    state: IndicatorState,
    view: GameView,
    reducedMotion: boolean,
  ) => readonly IndicatorView[];
}

describe('barrel (T-HX-46, T-HX-122)', () => {
  it('exports exactly the pinned value names at run time', () => {
    expect(Object.getOwnPropertyNames(barrel).sort()).toEqual([...VALUE_NAMES].sort());
  });

  it('keeps the helpers, formatters and read primitives out of the barrel', () => {
    const names = Object.getOwnPropertyNames(barrel);
    for (const internal of [
      'formatDegrees',
      'formatOpacity',
      'formatUnit',
      'readField',
      'readAt',
      'readLength',
      'saturatingAdd',
      'HIDDEN_RADAR',
      'EMPTY_ROW',
      'actorRef',
      'readPlayerFrame',
      'offsetInFrame',
      'bearingDegrees',
    ]) {
      expect(names, internal).not.toContain(internal);
    }
  });

  it('exports frozen tables and functions', () => {
    expect(Object.isFrozen(HUD_EXTRA_CONFIG)).toBe(true);
    expect(Object.isFrozen(HUD_EXTRA_COPY)).toBe(true);
    for (const name of VALUE_NAMES.filter((n) => !n.startsWith('HUD_'))) {
      expect(typeof Reflect.get(barrel, name), name).toBe('function');
    }
  });

  it('works end to end using nothing but the barrel', () => {
    const view = {
      tick: 10,
      phase: 'Combat',
      player: { pos: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: -1 } },
      bots: [{ id: 'bot-01', alive: true, pos: { x: 0, y: 0, z: -10 } }],
    };
    const events = [
      { type: 'ShotFired', shotId: 1, shooterId: 'bot-01', origin: { x: 0, z: -10 } },
      { type: 'ShotHit', tick: 10, shotId: 1, targetId: 'player' },
      { type: 'EntityKilled', tick: 10, targetId: 'bot-02', killerId: 'player', headshot: true },
    ];
    expect(isHudExtraVisible(view)).toBe(true);
    expect(selectRadarModel(view).blips).toHaveLength(1);
    const feed = reduceKillFeed(createKillFeed(), events, 10);
    expect(formatKillRow(feed.entries[0], HUD_EXTRA_COPY).text).toBe('You eliminated Bot 02 (Headshot)');
    const state = reduceIndicators(createIndicatorState(), view, events);
    expect(projectIndicators(state, view, false)).toEqual([{ key: 'bot-01', bearingDeg: 0, opacity: 1 }]);
    expect(damageIndicators(view, events)).toHaveLength(1);
  });
});

describe('type surface (T-HX-141, ST-HX-22)', () => {
  it('each function is assignable to its published narrow signature (checked by tsc, not by Vitest)', () => {
    const published: Published = {
      isHudExtraVisible,
      selectRadarModel,
      createKillFeed,
      reduceKillFeed,
      formatKillRow,
      damageIndicators,
      createIndicatorState,
      reduceIndicators,
      projectIndicators,
    };
    expect(Object.keys(published)).toHaveLength(9);
    const refs: readonly (ActorRef | RadarBlip)[] = [{ kind: 'player' }, { id: 'a', x: 0, y: 0 }];
    expect(refs).toHaveLength(2);
  });
});

describe('module load (T-HX-137, FM-HX-1, ST-HX-6)', () => {
  it('importing every core file with Date, performance and Math.random throwing does not throw and calls nothing', async () => {
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => {
      throw new Error('clock');
    });
    const timer = vi.spyOn(performance, 'now').mockImplementation(() => {
      throw new Error('timer');
    });
    const dice = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('dice');
    });
    try {
      vi.resetModules();
      const loaded = await Promise.all([
        import('./index'),
        import('./hud-extra-config'),
        import('./hud-extra-copy'),
        import('./event-read'),
        import('./player-frame'),
        import('./radar'),
        import('./kill-feed'),
        import('./damage-indicators'),
      ]);
      expect(loaded).toHaveLength(8);
      for (const mod of loaded) expect(Object.getOwnPropertyNames(mod).length).toBeGreaterThan(0);
      expect(clock).not.toHaveBeenCalled();
      expect(timer).not.toHaveBeenCalled();
      expect(dice).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
      timer.mockRestore();
      dice.mockRestore();
    }
  });
});
