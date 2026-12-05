// Tests of audio-engine.ts against hostile callers and hostile ports (BR-AU-TOT-01 to 04;
// T-AU-TOT-1 to 5, T-AU-100 to 104, T-AU-107, T-AU-110, T-AU-121, T-AU-165, T-AU-166, T-AU-170).
// Fixtures are built in this file.

import { describe, expect, it } from 'vitest';
import type { GameView } from '../round-engine/index';
import { createRng } from '../sim-core/index';
import type { SimEvent } from '../sim-core/index';
import { createAudioEngineCore, resolveOptions } from './audio-engine';
import type { AudioEngine, AudioEngineOptions, AudioPort, PortStart, VoicePlan } from './audio-types';

// ---- fixture block: a recording fake port, recipes, events and a view (copied per test file) ----
type Fault = 'throw' | 'garbage' | undefined;
interface Fake {
  readonly port: AudioPort;
  readonly log: string[];
  readonly plans: VoicePlan[];
  readonly faults: Record<string, Fault>;
  readonly clock: { now: number | (() => unknown) };
  readonly script: { running: unknown; start: () => Promise<unknown>; onPlay: (() => void) | null };
  gesture: (() => void) | null;
}

function makeFake(): Fake {
  const log: string[] = [];
  const plans: VoicePlan[] = [];
  const faults: Record<string, Fault> = {};
  const clock: Fake['clock'] = { now: 10 };
  const script: Fake['script'] = { running: true, start: async () => 'running', onPlay: null };
  let nextId = 0;
  const fake: Fake = {
    log,
    plans,
    faults,
    clock,
    script,
    gesture: null,
    port: {
      arm: (onGesture) => {
        log.push('arm');
        if (faults['arm'] === 'throw') throw new Error('arm');
        fake.gesture = onGesture;
        if (faults['arm'] === 'garbage') return 5 as unknown as () => void;
        return () => {
          log.push('unarm');
        };
      },
      start: async () => {
        log.push('start');
        if (faults['start'] === 'throw') throw new Error('start');
        if (faults['start'] === 'garbage') return 'RUNNING' as unknown as PortStart;
        return (await script.start()) as PortStart;
      },
      isRunning: () => {
        log.push('isRunning');
        if (faults['isRunning'] === 'throw') throw new Error('isRunning');
        if (faults['isRunning'] === 'garbage') return 1 as unknown as boolean;
        return script.running as boolean;
      },
      now: () => {
        log.push('now');
        if (faults['now'] === 'throw') throw new Error('now');
        if (faults['now'] === 'garbage') return NaN;
        return typeof clock.now === 'function' ? (clock.now() as number) : clock.now;
      },
      setGains: (master, sfx, rampS) => {
        log.push(`setGains ${master} ${sfx} ${rampS}`);
        if (faults['setGains'] === 'throw') throw new Error('setGains');
      },
      play: (plan) => {
        log.push('play');
        plans.push(plan);
        if (faults['play'] === 'throw') throw new Error('play');
        if (faults['play'] === 'garbage') return NaN;
        script.onPlay?.();
        nextId += 1;
        return nextId;
      },
      stop: (id) => {
        log.push(`stop ${id}`);
        if (faults['stop'] === 'throw') throw new Error('stop');
      },
      close: () => {
        log.push('close');
        if (faults['close'] === 'throw') throw new Error('close');
      },
    },
  };
  return fake;
}

const SPATIAL = ['fire-rifle', 'fire-pistol', 'fire-sniper', 'footstep', 'enemy-death'];
const SOUND_LIST = [
  'fire-rifle',
  'fire-pistol',
  'fire-sniper',
  'reload',
  'footstep',
  'hit-confirm',
  'player-damage',
  'enemy-death',
  'menu-click',
  'victory',
  'defeat',
];
function fixtureRecipes(): unknown[] {
  return SOUND_LIST.map((id) => ({
    id,
    durationS: 0.2,
    spatial: SPATIAL.includes(id),
    layers: [
      { wave: 'square', startHz: 300, endHz: 100, delayS: 0, attackS: 0.002, decayS: 0.05, gain: 0.4 },
      { wave: 'noise', startHz: 0, endHz: 0, delayS: 0, attackS: 0.002, decayS: 0.05, gain: 0.3 },
    ],
  }));
}

const EYE = { x: 0, y: 1.65, z: 0 };
const DIR = { x: 0, y: 0, z: -1 };
const VIEW = {
  player: { eye: EYE, yawDeg: 0 },
  bots: [
    { id: 'bot-01', pos: { x: 8, y: 0, z: -3 }, alive: false },
    { id: 'bot-02', pos: { x: -6, y: 0, z: 4 }, alive: true },
  ],
};
function shot(shooterId: string, weaponId = 'assault-rifle', tick = 5, x = 8): unknown {
  return { type: 'ShotFired', tick, shotId: tick, shooterId, weaponId, origin: { x, y: 1, z: -3 }, dir: DIR };
}
function hit(targetId: string, tick = 5): unknown {
  return { type: 'ShotHit', tick, shotId: 1, targetId, zone: 'body', damage: 20, absorbed: 0 };
}
function kill(targetId: string, tick = 5): unknown {
  return { type: 'EntityKilled', tick, targetId, killerId: 'player', headshot: false };
}
function step(entityId: string, tick = 5): unknown {
  return { type: 'Footstep', tick, entityId, pos: { x: 4, y: 0, z: 1 } };
}
const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

function engineOn(fake: Fake, recipes: unknown = fixtureRecipes()): AudioEngine {
  return createAudioEngineCore(fake.port, { recipes, rng: createRng(0x7e57).fork('variation') });
}
async function running(fake: Fake, recipes?: unknown): Promise<AudioEngine> {
  const engine = engineOn(fake, recipes);
  engine.unlockOnGesture();
  fake.gesture?.();
  await settle();
  fake.log.length = 0;
  return engine;
}
// A rest parameter, so an explicit undefined view is passed on and not replaced by the default.
function send(engine: AudioEngine, events: unknown, ...view: unknown[]): void {
  engine.onEvents(events as readonly SimEvent[], (view.length === 0 ? VIEW : view[0]) as GameView);
}
function count(fake: Fake, name: string): number {
  return fake.log.filter((entry) => entry.split(' ')[0] === name).length;
}
// ---- end of fixture block ----

function revoked(target: object): object {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}

describe('the hostile-input table (BR-AU-TOT-01 to 04, T-AU-TOT-1 to 5, T-AU-100 to 104)', () => {
  it('a non-list batch is badBatch with no port call (T-AU-102)', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    const batches = [undefined, null, 5, 'abc', {}, { length: 1e9 }, revoked([]), () => 1];
    for (const batch of batches) send(engine, batch);
    expect(engine.status().dropped.badBatch).toBe(batches.length);
    expect(fake.log).toEqual([]);
  });

  it('entries that are null, a primitive, a revoked proxy or have a throwing getter are badEvent (T-AU-101)', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    const thrower = { type: 'ShotFired' };
    Object.defineProperty(thrower, 'tick', {
      get() {
        throw new Error('no');
      },
    });
    send(engine, [null, 5, 'x', revoked({}), thrower, shot('player', 'w'.repeat(1_000_000)), shot('x'.repeat(65))]);
    expect(engine.status().dropped.badEvent).toBe(7);
    expect(fake.log).toEqual([]);
  });

  it('a proxy over [] with length 1e9 reads at most 256 elements and counts the rest (T-AU-103)', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    let traps = 0;
    const big = new Proxy([] as unknown[], {
      get(target, key, receiver) {
        traps += 1;
        return key === 'length' ? 1e9 : Reflect.get(target, key, receiver);
      },
    });
    send(engine, big);
    expect(traps).toBeLessThanOrEqual(257 + 1);
    expect(engine.status().dropped.overBatch).toBe(1e9 - 256);
    expect(engine.status().dropped.badEvent).toBe(256);
    expect(fake.log).toEqual([]);
  });

  it('a sparse array of length 4294967295 and a 1,000-event batch have bounded work (T-AU-104)', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    send(engine, new Array(4294967295));
    expect(engine.status().dropped.overBatch).toBe(4294967295 - 256);
    const before = engine.status().dropped.overBatch;
    send(engine, Array.from({ length: 1000 }, (_, i) => step('player', i)));
    expect(engine.status().dropped.overBatch - before).toBe(744);
  });

  it('hang guard: 2,000 calls of 256 events finish inside 2 s (a hang guard, not performance evidence)', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    const batch = Array.from({ length: 256 }, (_, i) => (i % 2 === 0 ? shot('player') : hit('bot-02')));
    const t0 = performance.now();
    for (let i = 0; i < 2000; i++) send(engine, batch);
    expect(performance.now() - t0).toBeLessThan(2000);
  }, 10000);

  it('a missing or malformed view makes world cues drop and own cues still play (T-AU-121)', async () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const thrower = {
      get player(): unknown {
        throw new Error('no');
      },
      bots: [{ id: 'bot-01', get pos(): unknown { throw new Error('no'); } }],
    };
    for (const view of [null, undefined, 5, proxy, thrower, { player: {}, bots: 'x' }]) {
      const fake = makeFake();
      const engine = await running(fake);
      send(engine, [shot('bot-01'), kill('bot-01'), shot('player'), hit('bot-02')], view);
      expect(fake.plans.map((p) => p.sound)).toEqual(['fire-rifle', 'hit-confirm']);
      expect(engine.status().dropped.badListener).toBe(1);
      expect(engine.status().state).toBe('running');
    }
  });

  it('setVolumes, playUi and unlockOnGesture return normally for hostile arguments (T-AU-TOT-1)', async () => {
    const engine = await running(makeFake());
    for (const v of [undefined, null, 5, 'x', {}, [], revoked({}), Symbol('s'), 5n]) {
      expect(() => engine.setVolumes(v as number, v as number)).not.toThrow();
      expect(() => engine.playUi(v as 'menu-click')).not.toThrow();
      expect(() => engine.unlockOnGesture()).not.toThrow();
      expect(() => engine.onEvents(v as readonly SimEvent[], v as GameView)).not.toThrow();
    }
    const volumes = engine.status().volumes;
    for (const v of [volumes.master, volumes.sfx]) expect(v >= 0 && v <= 1).toBe(true);
  });
});

describe('the audio clock (SD-AU-7, T-AU-107)', () => {
  it('a clock outside 0 to 1e9 drops the call and counts one port failure each', async () => {
    for (const bad of [NaN, -1, Infinity, 1e300, 1e9 + 1, '3', null, undefined]) {
      const fake = makeFake();
      const engine = await running(fake);
      fake.clock.now = () => bad;
      send(engine, [shot('player')]);
      expect(count(fake, 'play')).toBe(0);
      expect(engine.status().portFailures).toBe(1);
      expect(engine.status().state).toBe('running');
    }
  });

  it('clock 0 and 1e9 are accepted; an empty batch reads the clock zero times', async () => {
    for (const ok of [0, 1e9]) {
      const fake = makeFake();
      const engine = await running(fake);
      fake.clock.now = ok;
      send(engine, []);
      expect(count(fake, 'now')).toBe(0);
      send(engine, [shot('player')]);
      expect(count(fake, 'play')).toBe(1);
      expect(count(fake, 'now')).toBe(1);
    }
  });
});

describe('bounded work per call (SEC-AU-05, T-AU-110, F-AUN-7)', () => {
  function bots(priorityBlock: number, n: number): unknown[] {
    // priority 0 footstep, 1 bot fire, 2 hit confirm, 3 player damage
    const make = [() => step('bot-02'), () => shot('bot-02'), () => hit('bot-02'), () => hit('player')][priorityBlock];
    return Array.from({ length: n }, () => (make ?? (() => null))());
  }

  it('256 events with priorities rising in four blocks give at most 64 plays and 48 stops', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    send(engine, [...bots(0, 64), ...bots(1, 64), ...bots(2, 64), ...bots(3, 64)]);
    expect(count(fake, 'play')).toBe(64);
    expect(count(fake, 'stop')).toBe(48);
    expect(engine.status().activeVoices).toBe(16);
  });

  it('a descending batch gives 16 plays and no stop', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    send(engine, [...bots(3, 64), ...bots(2, 64), ...bots(1, 64), ...bots(0, 64)]);
    expect(count(fake, 'play')).toBe(16);
    expect(count(fake, 'stop')).toBe(0);
    expect(engine.status().dropped.voiceCap).toBe(240);
  });

  it('a seeded random corpus never exceeds 64 plays per call and 16 active voices', async () => {
    const rng = createRng(0x41554431);
    let total = 0;
    for (let n = 0; n < 1500; n++) {
      const fake = makeFake();
      const engine = await running(fake);
      const batch: unknown[] = [];
      const size = 1 + rng.nextInt(256);
      for (let i = 0; i < size; i++) {
        const pick = rng.nextInt(5);
        batch.push([step('bot-02'), shot('bot-02'), shot('player'), hit('bot-02'), hit('player')][pick]);
      }
      send(engine, batch);
      const plays = count(fake, 'play');
      total += plays;
      expect(plays).toBeLessThanOrEqual(64);
      expect(engine.status().activeVoices).toBeLessThanOrEqual(16);
    }
    expect(total).toBeGreaterThan(1500);
  }, 30000);
});

describe('re-entry and one read per field (T-AU-165, T-AU-166)', () => {
  it('a play that re-enters onEvents with 20 cues never leaves more than 16 active voices', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    let inner = 0;
    fake.script.onPlay = () => {
      if (inner >= 3) return;
      inner += 1;
      send(engine, Array.from({ length: 20 }, () => shot('bot-02')));
    };
    send(engine, Array.from({ length: 20 }, () => shot('bot-02')));
    expect(engine.status().activeVoices).toBeLessThanOrEqual(16);
    expect(engine.status().state).toBe('running');
  });

  it('20 positioned cues and 5 kills read view.player once and view.bots once; each roster field once', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    const reads = { player: 0, bots: 0, id: 0, pos: 0 };
    const bot = {
      get id() {
        reads.id += 1;
        return 'bot-01';
      },
      get pos() {
        reads.pos += 1;
        return { x: 3, y: 0, z: 3 };
      },
    };
    const view = {
      get player() {
        reads.player += 1;
        return { eye: EYE, yawDeg: 0 };
      },
      get bots() {
        reads.bots += 1;
        return [bot];
      },
    };
    const batch = [
      ...Array.from({ length: 20 }, () => shot('bot-01', 'assault-rifle', 5, 4)),
      ...Array.from({ length: 5 }, () => kill('bot-01')),
    ];
    send(engine, batch, view);
    expect(reads).toEqual({ player: 1, bots: 1, id: 1, pos: 1 });
    expect(count(fake, 'play')).toBe(16);
  });

  it('a flipping eye getter cannot move a pan computed earlier in the same call', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    let n = 0;
    const player = {
      get eye() {
        n += 1;
        return n === 1 ? EYE : { x: 1e6, y: 0, z: 0 };
      },
      yawDeg: 0,
    };
    send(engine, [shot('bot-01', 'assault-rifle', 5, 10), shot('bot-01', 'assault-rifle', 5, 10)], { player, bots: [] });
    expect(fake.plans).toHaveLength(2);
    expect(fake.plans[0]?.pan).toBe(fake.plans[1]?.pan);
    expect(n).toBe(1);
  });
});

describe('the factories are total (T-AU-170, SDD-AU-10)', () => {
  it('a port that is null or has no methods never makes a public method throw', async () => {
    for (const port of [null, undefined, {}, { arm: 5, start: 'x' }] as unknown as AudioPort[]) {
      const engine = createAudioEngineCore(port, { recipes: fixtureRecipes() });
      for (let i = 0; i < 6; i++) {
        expect(() => engine.unlockOnGesture()).not.toThrow();
        expect(() => engine.onEvents([] as unknown as SimEvent[], VIEW as unknown as GameView)).not.toThrow();
        expect(() => engine.playUi('menu-click')).not.toThrow();
        expect(() => engine.setVolumes(0.1, 0.1)).not.toThrow();
      }
      await settle();
      const status = engine.status();
      expect(status.state === 'idle' || status.state === 'unavailable').toBe(true);
      expect(status.portFailures).toBeGreaterThan(0);
      expect(() => engine.dispose()).not.toThrow();
    }
  });

  it('resolveOptions: a usable rng is the parent of the two forks', () => {
    const labels: string[] = [];
    const parent = {
      next: () => 0.5,
      fork: (label: string) => {
        labels.push(label);
        return { next: () => 0.25, fork: () => parent };
      },
    };
    const resolved = resolveOptions({ recipes: [1, 2], rng: parent });
    expect(labels).toEqual(['noise', 'variation']);
    expect(resolved.recipes).toEqual([1, 2]);
    expect(resolved.noise.next()).toBe(0.25);
    expect(Object.isFrozen(resolved)).toBe(true);
  });

  it('resolveOptions: anything else gives the default seed and never throws', () => {
    const hostileFork = { next: () => 0.5, fork: () => { throw new Error('no'); } };
    const notRngLike = { next: () => 0.5, fork: () => 5 };
    const thrower = {
      get rng(): unknown {
        throw new Error('no');
      },
    };
    const expected = createRng(0x41554449);
    const noiseFirst = expected.fork('noise').next();
    for (const options of [undefined, null, 5, {}, { rng: 5 }, { rng: {} }, { rng: hostileFork }, { rng: notRngLike }, thrower, revoked({})]) {
      const resolved = resolveOptions(options);
      expect(typeof resolved.noise.next()).toBe('number');
      expect(typeof resolved.variation.next()).toBe('number');
      if (options === undefined) expect(resolved.noise.next).not.toBeUndefined();
    }
    expect(resolveOptions(undefined).noise.next()).toBe(noiseFirst);
  });

  it('resolveOptions: the noise and variation streams are separate and repeatable', () => {
    const a = resolveOptions({ rng: createRng(3) });
    const b = resolveOptions({ rng: createRng(3) });
    expect(a.noise.next()).toBe(b.noise.next());
    a.variation.next();
    a.variation.next();
    expect(a.noise.next()).toBe(b.noise.next());
  });
});
