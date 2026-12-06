// Tests of audio-engine.ts through a recording fake port (BR-AU-GES, VOL, SYN, TOT-06; T-AU-GES,
// T-AU-VOL, T-AU-162 to 164, T-AU-167, T-AU-168, T-AU-172 to 175). All run in Node: the fake port
// logs every call and the clock is a script. Fixtures are built in this file.

import { describe, expect, it } from 'vitest';
import type { GameView } from '../round-engine/index';
import { createRng } from '../sim-core/index';
import type { SimEvent } from '../sim-core/index';
import { createAudioEngineCore } from './audio-engine';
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

describe('gesture and lifecycle (BR-AU-GES-01 to 08)', () => {
  it('a new engine is idle and 100 calls before a gesture make no port call (T-AU-GES-1, T-AU-122, T-AU-168)', () => {
    const fake = makeFake();
    const engine = engineOn(fake);
    expect(engine.status().state).toBe('idle');
    for (let i = 0; i < 100; i++) {
      send(engine, [shot('player')]);
      engine.playUi('menu-click');
    }
    expect(fake.log).toEqual([]);
    expect(engine.status().dropped.notRunning).toBe(200);
  });

  it('notRunning counts calls, not events, whatever the arguments (T-AU-168)', () => {
    const engine = engineOn(makeFake());
    for (let i = 0; i < 100; i++) engine.onEvents(undefined as unknown as SimEvent[], null as unknown as GameView);
    expect(engine.status().dropped.notRunning).toBe(100);
  });

  it('unlockOnGesture arms once; a second call and calls in other states do nothing (T-AU-GES-2)', async () => {
    const fake = makeFake();
    const engine = engineOn(fake);
    engine.unlockOnGesture();
    engine.unlockOnGesture();
    expect(count(fake, 'arm')).toBe(1);
    expect(engine.status().state).toBe('armed');
    fake.gesture?.();
    await settle();
    engine.unlockOnGesture();
    expect(count(fake, 'arm')).toBe(1);
  });

  it('a gesture starts the port once and the engine runs with the stored volumes (T-AU-GES-4)', async () => {
    const fake = makeFake();
    const engine = engineOn(fake);
    engine.unlockOnGesture();
    expect(count(fake, 'start')).toBe(0);
    fake.gesture?.();
    expect(engine.status().state).toBe('starting');
    await settle();
    expect(engine.status().state).toBe('running');
    expect(count(fake, 'start')).toBe(1);
    expect(fake.log).toContain('setGains 0.8 1 0');
    expect(engine.status().unlockAttempts).toBe(0);
  });

  it('a gesture while starting, running or disposed makes no second start (T-AU-113, T-AU-167)', async () => {
    const fake = makeFake();
    let release: (v: string) => void = () => undefined;
    fake.script.start = () => new Promise<string>((resolve) => (release = resolve));
    const engine = engineOn(fake);
    engine.unlockOnGesture();
    fake.gesture?.();
    for (let i = 0; i < 100; i++) fake.gesture?.();
    expect(count(fake, 'start')).toBe(1);
    release('running');
    await settle();
    for (let i = 0; i < 100; i++) fake.gesture?.();
    expect(count(fake, 'start')).toBe(1);
    engine.dispose();
    const before = fake.log.length;
    for (let i = 0; i < 100; i++) fake.gesture?.();
    expect(fake.log.length).toBe(before);
  });

  it('start outcome unavailable gives unavailable with reason unsupported and drops the listener', async () => {
    const fake = makeFake();
    fake.script.start = async () => 'unavailable';
    const engine = engineOn(fake);
    engine.unlockOnGesture();
    fake.gesture?.();
    await settle();
    expect(engine.status()).toMatchObject({ state: 'unavailable', reason: 'unsupported' });
    expect(fake.log).toContain('unarm');
    expect(count(fake, 'close')).toBe(1);
  });

  it('suspended goes back to armed; the fifth suspended attempt gives blocked (T-AU-GES-6, T-AU-163)', async () => {
    const fake = makeFake();
    fake.script.start = async () => 'suspended';
    const engine = engineOn(fake);
    engine.unlockOnGesture();
    for (let attempt = 1; attempt <= 4; attempt++) {
      fake.gesture?.();
      await settle();
      expect(engine.status()).toMatchObject({ state: 'armed', unlockAttempts: attempt });
    }
    fake.gesture?.();
    await settle();
    expect(engine.status()).toMatchObject({ state: 'unavailable', reason: 'blocked', portFailures: 0 });
    expect(fake.log).toContain('unarm');
    expect(count(fake, 'close')).toBe(1);
  });

  it('four suspended attempts and then running reset the attempt count (T-AU-GES-6, T-AU-163)', async () => {
    const fake = makeFake();
    let n = 0;
    fake.script.start = async () => ((n += 1), n <= 4 ? 'suspended' : 'running');
    const engine = engineOn(fake);
    engine.unlockOnGesture();
    for (let i = 0; i < 5; i++) {
      fake.gesture?.();
      await settle();
    }
    expect(engine.status()).toMatchObject({ state: 'running', unlockAttempts: 0 });
  });

  it('five throwing starts give failed, not blocked (SDD-AU-6, T-AU-163)', async () => {
    const fake = makeFake();
    fake.faults['start'] = 'throw';
    const engine = engineOn(fake);
    engine.unlockOnGesture();
    for (let i = 0; i < 5; i++) {
      fake.gesture?.();
      await settle();
    }
    expect(engine.status()).toMatchObject({ state: 'unavailable', reason: 'failed', portFailures: 5 });
    expect(count(fake, 'start')).toBe(5);
  });

  it('an out-of-vocabulary start result is never running (T-AU-112, T-AU-163)', async () => {
    for (const value of ['RUNNING', 1, null, {}, undefined, true, 'run']) {
      const fake = makeFake();
      fake.script.start = async () => value;
      const engine = engineOn(fake);
      engine.unlockOnGesture();
      fake.gesture?.();
      await settle();
      expect(engine.status().state).toBe('armed');
      expect(engine.status().portFailures).toBe(1);
    }
  });

  it('a rejecting start and a thenable with a throwing then are suspended without an unhandled rejection', async () => {
    const seen: unknown[] = [];
    const onRejection = (reason: unknown): void => {
      seen.push(reason);
    };
    process.on('unhandledRejection', onRejection);
    const hostileThenable = {
      get then(): unknown {
        throw new Error('then');
      },
    };
    for (const start of [() => Promise.reject(new Error('no')), () => hostileThenable]) {
      const fake = makeFake();
      fake.script.start = start as () => Promise<unknown>;
      const engine = engineOn(fake);
      engine.unlockOnGesture();
      fake.gesture?.();
      await settle();
      expect(engine.status().state).toBe('armed');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
    process.off('unhandledRejection', onRejection);
    expect(seen).toEqual([]);
  });

  it('cues sent before the engine runs are dropped and never replayed (BR-AU-GES-06, T-AU-GES-5)', async () => {
    const fake = makeFake();
    const engine = engineOn(fake);
    send(engine, [shot('player')]);
    engine.unlockOnGesture();
    send(engine, [shot('player')]);
    fake.gesture?.();
    await settle();
    expect(count(fake, 'play')).toBe(0);
    expect(engine.status().dropped.notRunning).toBe(2);
  });

  it('a start that resolves after dispose is ignored and adds no port call (T-AU-114, T-AU-GES-7)', async () => {
    const fake = makeFake();
    let release: (v: string) => void = () => undefined;
    fake.script.start = () => new Promise<string>((resolve) => (release = resolve));
    const engine = engineOn(fake);
    engine.unlockOnGesture();
    fake.gesture?.();
    engine.dispose();
    const before = fake.log.slice();
    release('running');
    await settle();
    expect(fake.log).toEqual(before);
    expect(fake.log.filter((e) => e === 'close')).toHaveLength(1);
    expect(engine.status()).toMatchObject({ state: 'disposed', reason: null });
    engine.dispose();
    expect(fake.log).toEqual(before);
  });

  it('when the port stops running the next call sets armed and drops the cues (T-AU-GES-9)', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    fake.script.running = false;
    send(engine, [shot('player')]);
    expect(engine.status().state).toBe('armed');
    expect(count(fake, 'play')).toBe(0);
    expect(engine.status().dropped.notRunning).toBe(1);
    fake.script.running = true;
    fake.gesture?.();
    await settle();
    expect(engine.status().state).toBe('running');
  });

  it('a sticky-activation port calls back inside arm: idle, armed, starting, running (T-AU-164)', async () => {
    const fake = makeFake();
    const arm = fake.port.arm;
    fake.port.arm = (cb) => {
      const remove = arm(cb);
      cb();
      return remove;
    };
    const engine = engineOn(fake);
    engine.unlockOnGesture();
    expect(engine.status().state).toBe('starting');
    await settle();
    expect(engine.status().state).toBe('running');
    expect(count(fake, 'start')).toBe(1);
    engine.dispose();
    expect(fake.log).toContain('unarm');
  });

  it('an arm that calls back and then throws does not throw to the caller (T-AU-164)', async () => {
    const fake = makeFake();
    fake.port.arm = (cb) => {
      cb();
      throw new Error('late');
    };
    const engine = engineOn(fake);
    expect(() => engine.unlockOnGesture()).not.toThrow();
    await settle();
    expect(engine.status().state).toBe('running');
  });

  it('a failed arm returns to idle and a later unlock works (SDD-AU-7, T-AU-164)', async () => {
    for (const fault of ['throw', 'garbage'] as const) {
      const fake = makeFake();
      fake.faults['arm'] = fault;
      const engine = engineOn(fake);
      engine.unlockOnGesture();
      engine.unlockOnGesture();
      expect(engine.status()).toMatchObject({ state: 'idle', portFailures: 2 });
      fake.faults['arm'] = undefined;
      engine.unlockOnGesture();
      expect(engine.status().state).toBe('armed');
    }
  });

  it('a remover that arrives after the engine was disposed inside arm is called once', () => {
    const fake = makeFake();
    let engine: AudioEngine | null = null;
    fake.port.arm = () => {
      engine?.dispose();
      return () => {
        fake.log.push('late-remove');
      };
    };
    engine = engineOn(fake);
    engine.unlockOnGesture();
    expect(fake.log.filter((e) => e === 'late-remove')).toHaveLength(1);
  });
});

describe('volume (BR-AU-VOL-02, 04, 05; T-AU-VOL-2, 4, 5, 6)', () => {
  it('master 0 schedules no voice and counts muted; so does sfx 0 (T-AU-VOL-2, T-AU-115)', async () => {
    for (const [m, s] of [[0, 1], [0.8, 0], [5e-324, 5e-324]] as const) {
      const fake = makeFake();
      const engine = await running(fake);
      engine.setVolumes(m, s);
      send(engine, [shot('player'), hit('bot-02')]);
      expect(count(fake, 'play')).toBe(0);
      expect(engine.status().dropped.muted).toBe(2);
    }
  });

  it('all eleven sounds are scaled by both volumes (T-AU-VOL-6)', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    engine.setVolumes(0, 1);
    send(engine, [
      shot('player', 'pistol'),
      shot('player', 'sniper'),
      shot('player'),
      { type: 'WeaponEvent', tick: 5, entityId: 'player', kind: 'reload-start' },
      step('player'),
      hit('bot-02'),
      hit('player'),
      kill('bot-02'),
      { type: 'RoundEnded', tick: 5, result: 'Victory', reason: 'x' },
      { type: 'RoundEnded', tick: 5, result: 'Defeat', reason: 'x' },
    ]);
    engine.playUi('menu-click');
    expect(count(fake, 'play')).toBe(0);
    expect(engine.status().dropped.muted).toBe(11);
  });

  it('while running a change sends the gains with ramp 0.02; before running it is only stored (T-AU-VOL-4, 5)', async () => {
    const fake = makeFake();
    const engine = engineOn(fake);
    engine.setVolumes(0.3, 0.6);
    expect(fake.log).toEqual([]);
    expect(engine.status().volumes).toEqual({ master: 0.3, sfx: 0.6 });
    engine.unlockOnGesture();
    fake.gesture?.();
    await settle();
    expect(fake.log).toContain('setGains 0.3 0.6 0');
    fake.log.length = 0;
    engine.setVolumes(0.5, 0.25);
    expect(fake.log).toEqual(['setGains 0.5 0.25 0.02']);
  });

  it('bad arguments keep the value; -0 is stored as +0 (T-AU-115)', async () => {
    const engine = await running(makeFake());
    engine.setVolumes(NaN, 0.5);
    expect(engine.status().volumes).toEqual({ master: 0.8, sfx: 0.5 });
    engine.setVolumes('1' as unknown as number, Infinity);
    expect(engine.status().volumes).toEqual({ master: 0.8, sfx: 0.5 });
    engine.setVolumes(-0, -3);
    const volumes = engine.status().volumes;
    expect(Object.is(volumes.master, 0)).toBe(true);
    expect(volumes.sfx).toBe(0);
    engine.setVolumes(7, 7);
    expect(engine.status().volumes).toEqual({ master: 1, sfx: 1 });
  });
});

describe('from event to port call (BR-AU-CUE, SPA, SYN)', () => {
  it('an own cue plays centred and unattenuated with the recipe layers (T-AU-SPA-7)', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    send(engine, [shot('player')]);
    expect(fake.log).toEqual(['isRunning', 'now', 'play']);
    const plan = fake.plans[0]!;
    expect(plan.sound).toBe('fire-rifle');
    expect(plan.pan).toBe(0);
    expect(plan.layers).toHaveLength(2);
    expect(plan.layers[0]?.peak).toBeCloseTo(0.4, 12);
    expect(engine.status()).toMatchObject({ activeVoices: 1, voicesStarted: 1 });
  });

  it('a bot shot is panned and attenuated by its distance from the listener (T-AU-SPA-5, 6)', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    send(engine, [shot('bot-01', 'assault-rifle', 5, 10)]);
    const plan = fake.plans[0]!;
    expect(plan.pan).toBeGreaterThan(0.9);
    const distance = Math.sqrt(100 + 0.65 * 0.65 + 9);
    expect(plan.layers[0]?.peak).toBeCloseTo(0.4 * (1 - (distance - 2) / 58) ** 2, 9);
  });

  it('a recipe whose spatial flag is false plays a world cue centred and at full gain (T-AU-SPA-8)', async () => {
    const recipes = fixtureRecipes() as { id: string; spatial: boolean }[];
    for (const r of recipes) if (r.id === 'footstep') r.spatial = false;
    const fake = makeFake();
    const engine = await running(fake, recipes);
    send(engine, [step('bot-01')]);
    expect(fake.plans[0]?.pan).toBe(0);
    expect(fake.plans[0]?.layers[0]?.peak).toBeCloseTo(0.4, 12);
  });

  it('a positioned cue with no listener is dropped as badListener, an own cue still plays (T-AU-SPA-9, T-AU-121)', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    send(engine, [shot('bot-01'), shot('player')], { player: null, bots: 5 });
    expect(engine.status().dropped.badListener).toBe(1);
    expect(count(fake, 'play')).toBe(1);
  });

  it('a cue below gain 0.01 is dropped as inaudible before it takes a voice (T-AU-SPA-10)', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    send(engine, [shot('bot-01', 'assault-rifle', 5, 55)]);
    expect(engine.status().dropped.inaudible).toBe(1);
    expect(count(fake, 'play')).toBe(0);
    expect(engine.status().activeVoices).toBe(0);
  });

  it('enemy-death is placed from the bot in the view, dead bots included (T-AU-CUE-7)', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    send(engine, [kill('bot-01')]);
    expect(fake.plans[0]?.sound).toBe('enemy-death');
    expect(fake.plans[0]?.pan).toBeGreaterThan(0.5);
    send(engine, [kill('bot-77'), kill('player')]);
    expect(count(fake, 'play')).toBe(1);
  });

  it('an unknown weapon and a missing recipe count noRecipe (T-AU-CUE-3, T-AU-REC)', async () => {
    const fake = makeFake();
    const engine = await running(fake, (fixtureRecipes() as { id: string }[]).filter((r) => r.id !== 'footstep'));
    expect(engine.status().missing).toEqual(['footstep']);
    send(engine, [shot('player', 'rocket'), step('player')]);
    expect(engine.status().dropped.noRecipe).toBe(2);
    expect(count(fake, 'play')).toBe(0);
  });

  it('events in one call keep their relative timing, capped at 0.1 s (T-AU-SYN-8, D-AU-18)', async () => {
    const fake = makeFake();
    fake.clock.now = 20;
    const engine = await running(fake);
    send(engine, [
      shot('player', 'pistol', 100),
      shot('player', 'pistol', 103),
      shot('player', 'pistol', 105),
      shot('player', 'pistol', 109),
      shot('player', 'pistol', 400),
    ]);
    const begins = fake.plans.map((p) => p.layers[0]?.beginS ?? 0);
    expect(begins[0]).toBeCloseTo(20.005, 12);
    expect(begins[1]).toBeCloseTo(20.005 + 3 / 60, 12);
    expect(begins[2]).toBeCloseTo(20.005 + 5 / 60, 12);
    expect(begins[3]).toBeCloseTo(20.105, 12);
    expect(begins[4]).toBeCloseTo(20.105, 12);
  });

  it('events are handled in order and ignored events cost nothing (T-AU-162)', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    send(engine, [{ type: 'RoundPhaseChanged', tick: 1, phase: 'Combat' }, hit('player'), shot('player')]);
    expect(fake.plans.map((p) => p.sound)).toEqual(['player-damage', 'fire-rifle']);
  });

  it('empty, all-invalid and ignored-only batches make no port call and read no clock (T-AU-162, T-AU-107)', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    send(engine, []);
    send(engine, [null, 5, {}]);
    send(engine, [{ type: 'RoundPhaseChanged', tick: 1, phase: 'Combat' }]);
    expect(fake.log).toEqual([]);
    expect(engine.status().dropped.badEvent).toBe(3);
  });
});

describe('the draw ledger (BR-AU-SYN-05, IV-AU-5, T-AU-172)', () => {
  function engineWithRng(fake: Fake, draw: () => unknown): { engine: AudioEngine; draws: () => number } {
    let draws = 0;
    const rng = { next: () => ((draws += 1), draw() as number), fork: () => rng };
    const engine = createAudioEngineCore(fake.port, {
      recipes: fixtureRecipes(),
      rng: rng as unknown as AudioEngineOptions['rng'],
    });
    engine.unlockOnGesture();
    fake.gesture?.();
    return { engine, draws: () => draws };
  }

  it('exactly two draws per mapped cue, also for a muted cue and an inaudible cue', async () => {
    const fake = makeFake();
    const { engine, draws } = engineWithRng(fake, () => 0.5);
    await settle();
    send(engine, [shot('player'), { type: 'RoundPhaseChanged', tick: 1, phase: 'Combat' }, shot('player', 'rocket')]);
    expect(draws()).toBe(2);
    engine.setVolumes(0, 1);
    send(engine, [shot('player')]);
    expect(draws()).toBe(4);
    engine.setVolumes(0.8, 1);
    send(engine, [shot('bot-01', 'assault-rifle', 5, 55)]);
    expect(draws()).toBe(6);
    expect(engine.status().dropped.inaudible).toBe(1);
  });

  it('a bad draw value still gives two draws and a finite plan (T-AU-108, T-AU-172)', async () => {
    for (const bad of [1n, 'x', NaN, 1, -0.1, undefined, null, Symbol('s'), { valueOf: () => 0.5 }]) {
      const fake = makeFake();
      const { engine, draws } = engineWithRng(fake, () => bad);
      await settle();
      send(engine, [shot('player')]);
      expect(draws()).toBe(2);
      const plan = fake.plans[0]!;
      for (const l of plan.layers) expect(Number.isFinite(l.startHz + l.endHz + l.beginS + l.peak)).toBe(true);
    }
  });
});

describe('a port that returns a voice id twice (SDD-AU-8, T-AU-165)', () => {
  it('the duplicate is a failure on the play slot and is never committed', async () => {
    const fake = makeFake();
    fake.port.play = (plan) => {
      fake.log.push('play');
      fake.plans.push(plan);
      return 1;
    };
    const engine = await running(fake);
    send(engine, [shot('player'), shot('player'), shot('player')]);
    expect(count(fake, 'play')).toBe(3);
    expect(engine.status()).toMatchObject({ activeVoices: 1, voicesStarted: 1, portFailures: 2 });
  });
});

describe('playUi (T-AU-175)', () => {
  it('only menu-click is accepted, with priority 3 at now + 0.005 s', async () => {
    const fake = makeFake();
    fake.clock.now = 30;
    const engine = await running(fake);
    for (const other of ['fire-rifle', null, 3, undefined, {}]) engine.playUi(other as unknown as 'menu-click');
    expect(fake.log).toEqual([]);
    engine.playUi('menu-click');
    expect(fake.plans[0]?.sound).toBe('menu-click');
    expect(fake.plans[0]?.layers[0]?.beginS).toBeCloseTo(30.005, 12);
  });

  it('while not running it only counts notRunning', () => {
    const fake = makeFake();
    const engine = engineOn(fake);
    engine.playUi('menu-click');
    expect(fake.log).toEqual([]);
    expect(engine.status().dropped.notRunning).toBe(1);
  });
});

describe('status and dispose (BR-AU-TOT-06, T-AU-117, T-AU-173)', () => {
  it('status is a fresh deep-frozen snapshot with no hardware field', async () => {
    const engine = await running(makeFake());
    const a = engine.status();
    const b = engine.status();
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    for (const o of [a, a.volumes, a.dropped, a.missing]) expect(Object.isFrozen(o)).toBe(true);
    expect(Object.keys(a).sort()).toEqual(
      ['activeVoices', 'dropped', 'missing', 'portFailures', 'reason', 'state', 'unlockAttempts', 'voicesStarted', 'volumes'].sort(),
    );
  });

  it('reason is null after dispose from every state (T-AU-173)', async () => {
    const states: (() => Promise<AudioEngine>)[] = [
      async () => engineOn(makeFake()),
      async () => {
        const e = engineOn(makeFake());
        e.unlockOnGesture();
        return e;
      },
      async () => running(makeFake()),
      async () => {
        const fake = makeFake();
        fake.script.start = async () => 'unavailable';
        const e = engineOn(fake);
        e.unlockOnGesture();
        fake.gesture?.();
        await settle();
        return e;
      },
    ];
    for (const make of states) {
      const engine = await make();
      engine.dispose();
      expect(engine.status()).toMatchObject({ state: 'disposed', reason: null });
      expect(engine.status()).not.toBe(engine.status());
    }
  });

  it('dispose from idle closes the port once and later calls do nothing (BR-AU-TOT-06)', () => {
    const fake = makeFake();
    const engine = engineOn(fake);
    engine.dispose();
    engine.dispose();
    send(engine, [shot('player')]);
    expect(fake.log).toEqual(['close']);
  });

  it('a voice list is counted: activeVoices follows commit and expiry (BR-AU-POOL-06)', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    send(engine, [shot('player'), shot('player')]);
    expect(engine.status().activeVoices).toBe(2);
    fake.clock.now = 11;
    send(engine, [shot('player', 'pistol', 9)]);
    expect(engine.status().activeVoices).toBe(1);
  });
});

describe('the factory is total and deterministic (T-AU-170, SEC-AU-15)', () => {
  it('bad options give an engine with no recipes, silent but alive', () => {
    for (const options of [undefined, null, 5, 'x', {}, { recipes: 5 }]) {
      const engine = createAudioEngineCore(makeFake().port, options as unknown as AudioEngineOptions);
      expect(engine.status().missing).toHaveLength(11);
      expect(engine.status().state).toBe('idle');
    }
  });

  it('the same events, clock and seed give the same plans and call log', async () => {
    const runOnce = async (): Promise<{ log: string[]; plans: VoicePlan[] }> => {
      const fake = makeFake();
      const engine = await running(fake);
      send(engine, [shot('player', 'pistol', 3), shot('bot-01', 'assault-rifle', 4, 12), step('bot-02', 5), hit('bot-01', 6)]);
      return { log: fake.log, plans: fake.plans };
    };
    expect(await runOnce()).toEqual(await runOnce());
  });
});

describe('no ES2022 built-in is needed (T-AUX-2, AM-NFR-AUX-2)', () => {
  it('with Object.hasOwn deleted a player shot still plays and no event is dropped', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    const saved = Object.getOwnPropertyDescriptor(Object, 'hasOwn');
    expect(saved).not.toBeUndefined();
    let thrown: unknown = null;
    let playsDuring = -1;
    let hasOwnWasGone = false;
    try {
      Reflect.deleteProperty(Object, 'hasOwn');
      hasOwnWasGone = (Object as { hasOwn?: unknown }).hasOwn === undefined;
      send(engine, [shot('player')]);
      playsDuring = count(fake, 'play');
    } catch (error) {
      thrown = error;
    } finally {
      // restore first, assert afterwards: the assertion library may call Object.hasOwn itself
      if (saved !== undefined) Object.defineProperty(Object, 'hasOwn', saved);
    }
    expect(typeof Object.hasOwn).toBe('function');
    expect(hasOwnWasGone).toBe(true);
    expect(thrown).toBeNull();
    expect(playsDuring).toBe(1);
    expect(engine.status().dropped.badEvent).toBe(0);
    expect(engine.status().voicesStarted).toBe(1);
  });
});

describe('every mapped cue is accounted for exactly once (T-AUX-3, AM-NFR-AUX-3)', () => {
  const total = (s: ReturnType<AudioEngine['status']>): number =>
    s.voicesStarted + s.dropped.voiceCap + s.dropped.inaudible + s.dropped.muted + s.dropped.noRecipe + s.dropped.badListener;

  it('voicesStarted plus the six drop counters equal the cues mapped over a seeded corpus', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    const rng = createRng(0xacc0);
    let mapped = 0;
    for (let batch = 0; batch < 40; batch++) {
      const events: unknown[] = [];
      const size = 1 + rng.nextInt(12);
      for (let i = 0; i < size; i++) {
        const tick = 5 + batch;
        // Every kind below maps to exactly one cue: a known weapon, any hit, a kill of a roster
        // bot, a footstep, and a player reload.
        switch (rng.nextInt(5)) {
          case 0:
            events.push(shot(rng.nextInt(2) === 0 ? 'player' : 'bot-02', 'assault-rifle', tick, rng.nextInt(161) - 80));
            break;
          case 1:
            events.push(hit(rng.nextInt(2) === 0 ? 'player' : 'bot-02', tick));
            break;
          case 2:
            events.push(kill('bot-01', tick));
            break;
          case 3:
            events.push(step(rng.nextInt(2) === 0 ? 'player' : 'bot-02', tick));
            break;
          default:
            events.push({ type: 'WeaponEvent', tick, entityId: 'player', kind: 'reload-start' });
        }
        mapped += 1;
      }
      send(engine, events);
    }
    const s = engine.status();
    expect(s.dropped.badEvent).toBe(0);
    expect(s.portFailures).toBe(0);
    expect(s.voicesStarted).toBeGreaterThan(0);
    expect(s.dropped.inaudible).toBeGreaterThan(0);
    expect(s.dropped.voiceCap).toBeGreaterThan(0);
    expect(total(s)).toBe(mapped);
  });

  it('a muted batch is counted as muted, one for one', async () => {
    const fake = makeFake();
    const engine = await running(fake);
    engine.setVolumes(0, 1);
    send(engine, [shot('player'), hit('bot-02'), step('player')]);
    const s = engine.status();
    expect(s.dropped.muted).toBe(3);
    expect(total(s)).toBe(3);
    expect(s.voicesStarted).toBe(0);
  });
});
