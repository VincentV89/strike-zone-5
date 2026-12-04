// The two barrels (ST-AV-14, T-AV-119). Importing the core barrel also keeps index.ts from
// counting as an unloaded file at 0 percent. A new export is a contract change: update the lists.

import { describe, expect, it } from 'vitest';
import * as core from './index';
import { ACTOR_CONFIG, ActorViewInitError } from './index';
import type {
  ActorAssetsLike,
  ActorQualityInput,
  ActorStats,
  ActorView,
  ActorViewInitReason,
  ActorViewOptions,
} from './index';

const CORE_VALUES: readonly string[] = ['ACTOR_CONFIG', 'ActorViewInitError'];

describe('core barrel', () => {
  it('exports exactly the pinned value names', () => {
    expect(Object.keys(core).sort()).toEqual([...CORE_VALUES].sort());
  });

  it('the pinned types are usable', () => {
    const quality: ActorQualityInput = { effectDensity: 1, advancedEffects: false };
    const assets: ActorAssetsLike = { mapId: 'm' };
    const options: ActorViewOptions = { reducedMotion: false };
    const reason: ActorViewInitReason = 'host-invalid';
    const stats: Pick<ActorStats, 'marksLive'> = { marksLive: 0 };
    const view: Pick<ActorView, 'dispose'> = { dispose: () => undefined };
    expect([quality, assets, options, reason, stats, view].length).toBe(6);
  });

  it('ActorViewInitError has a closed reason and a literal message that holds no received value (SEC-AV-15)', () => {
    const a = new ActorViewInitError('host-invalid');
    const b = new ActorViewInitError('scene-build-failed');
    expect(a).toBeInstanceOf(Error);
    expect(a.name).toBe('ActorViewInitError');
    expect(a.reason).toBe('host-invalid');
    expect(b.reason).toBe('scene-build-failed');
    expect(a.message).not.toBe(b.message);
    expect(a.message).toBe('actor-view: the scene host, assets or quality profile is not usable');
    expect(b.message).toBe('actor-view: the scene objects could not be built');
    expect((a as unknown as { cause?: unknown }).cause).toBeUndefined();
    const forged = new ActorViewInitError('anything' as unknown as 'host-invalid');
    expect(forged.message).toBe('actor-view: unknown start-up failure');
  });

  it('ACTOR_CONFIG is frozen', () => {
    expect(Object.isFrozen(ACTOR_CONFIG)).toBe(true);
  });
});
