// The public barrel: it loads without a browser and exports exactly the documented names
// (T-L1, T-L2, rule BR-A1, requirement SEC-SC-12).

import { describe, expect, it, vi } from 'vitest';

// Value exports of index.ts. Type-only exports leave no run-time key. A new name here is a
// contract change for every consumer unit and is reviewed as one.
const EXPECTED_VALUE_EXPORTS: readonly string[] = [
  'DEFAULT_MAX_CATCH_UP_STEPS',
  'DT',
  'EventLog',
  'FixedStepper',
  'InvariantError',
  'NEUTRAL_INPUT',
  'SIM_EVENT_TYPES',
  'STEP_EPSILON_TICKS',
  'STEP_MS',
  'TICK_RATE',
  'UP',
  'ZERO',
  'aabb',
  'aabbCenter',
  'aabbContainsPoint',
  'aabbFromCenter',
  'aabbOverlaps',
  'aabbSize',
  'add',
  'assertNever',
  'capsule',
  'clamp',
  'continuationInput',
  'createFrameTimer',
  'createManualClock',
  'createRng',
  'cross',
  'degToRad',
  'distance',
  'distanceSq',
  'dot',
  'err',
  'invariant',
  'isSimEvent',
  'length',
  'lengthSq',
  'lerp',
  'lerpVec3',
  'normalize',
  'normalizeSimInput',
  'ok',
  'radToDeg',
  'ray',
  'rayAt',
  'scale',
  'secondsToTicks',
  'sub',
  'vec3',
  'vec3Equals',
  'wrapAngle',
];

const NOT_PUBLIC: readonly string[] = [
  'Sfc32',
  'seedState',
  'mix32',
  'hashLabel',
  'childKey',
  'typeLabel',
];

const POISONED = ['window', 'document', 'localStorage', 'navigator'] as const;

describe('barrel (T-L2)', () => {
  it('exports exactly the documented value names', async () => {
    const mod = await import('./index');
    expect(Object.keys(mod).sort()).toEqual([...EXPECTED_VALUE_EXPORTS].sort());
  });

  it('does not re-export names that exist only for the unit tests', async () => {
    const mod = (await import('./index')) as unknown as Record<string, unknown>;
    for (const name of NOT_PUBLIC) expect(name in mod).toBe(false);
  });

  it('the exported functions work together through the barrel alone', async () => {
    const mod = await import('./index');
    const rng = mod.createRng(1).fork('barrel');
    const log = new mod.EventLog();
    log.emit({ type: 'RoundPhaseChanged', tick: 0, phase: 'live' });
    expect(log.drain()).toHaveLength(1);
    expect(mod.vec3(1, 2, 3)).toEqual({ x: 1, y: 2, z: 3 });
    expect(rng.next()).toBeLessThan(1);
    expect(mod.secondsToTicks(1)).toBe(mod.TICK_RATE);
  });
});

describe('loads without a DOM (T-L1)', () => {
  it('imports the barrel while window, document, localStorage and navigator throw on any read', async () => {
    const saved = POISONED.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
    const poison = new Proxy(
      {},
      {
        get(_target, key) {
          if (typeof key === 'symbol') return undefined;
          throw new Error('a poisoned global was read: ' + key);
        },
      },
    );
    try {
      for (const name of POISONED) {
        Object.defineProperty(globalThis, name, { value: poison, configurable: true, writable: true });
      }
      vi.resetModules();
      const mod = await import('./index');
      expect(typeof mod.createRng).toBe('function');
      expect(mod.createRng(5).next()).toBeGreaterThanOrEqual(0);
    } finally {
      for (const [name, descriptor] of saved) {
        if (descriptor === undefined) {
          delete (globalThis as unknown as Record<string, unknown>)[name];
        } else {
          Object.defineProperty(globalThis, name, descriptor);
        }
      }
    }
    for (const [name, descriptor] of saved) {
      expect(Object.getOwnPropertyDescriptor(globalThis, name)?.value).toBe(descriptor?.value);
    }
  });
});
