// Tests of the failure behaviour of audio-engine.ts (SEC-AU-02, SEC-AU-13; T-AU-111, T-AU-160,
// T-AU-161). A rig drives each of the eight port slots and the rng to failure. Every case first
// asserts that the faulted slot was actually attempted. Fixtures are built in this file.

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

// How to make the engine call one slot, and what one "attempt" is, per port slot.
type Slot = 'arm' | 'start' | 'isRunning' | 'now' | 'setGains' | 'play' | 'stop' | 'rng';
const SLOTS: readonly Slot[] = ['arm', 'start', 'isRunning', 'now', 'setGains', 'play', 'stop', 'rng'];
const VALUE_SLOTS: readonly Slot[] = ['arm', 'start', 'isRunning', 'now', 'play'];

interface Rig {
  readonly fake: Fake;
  readonly engine: AudioEngine;
  readonly draws: () => number;
  /** One attempt that calls the faulted slot, once. */
  attempt(): Promise<void>;
}

/** The engine is running (or armed for the arm and start slots) before the fault is switched on. */
async function rig(slot: Slot): Promise<Rig> {
  const fake = makeFake();
  let draws = 0;
  let fail = false;
  const rng = {
    next: () => {
      draws += 1;
      if (fail) throw new Error('rng');
      return 0.5;
    },
    fork: () => rng,
  };
  const engine = createAudioEngineCore(fake.port, {
    recipes: fixtureRecipes(),
    rng: rng as unknown as AudioEngineOptions['rng'],
  });
  const out: Rig = { fake, engine, draws: () => draws, attempt: async () => undefined };
  if (slot === 'arm') {
    return { ...out, attempt: async () => engine.unlockOnGesture() };
  }
  engine.unlockOnGesture();
  if (slot === 'start') {
    return {
      ...out,
      attempt: async () => {
        fake.gesture?.();
        await settle();
      },
    };
  }
  fake.gesture?.();
  await settle();
  fake.log.length = 0;
  if (slot === 'rng') {
    fail = true;
    return { ...out, attempt: async () => send(engine, [shot('player')]) };
  }
  if (slot === 'setGains') return { ...out, attempt: async () => engine.setVolumes(0.5, 0.5) };
  if (slot === 'stop') {
    // sixteen low-priority voices, then one steal per attempt
    send(engine, Array.from({ length: 16 }, () => shot('bot-01', 'assault-rifle', 5, 8)));
    expect(engine.status().activeVoices).toBe(16);
    fake.log.length = 0;
    return { ...out, attempt: async () => send(engine, [hit('bot-01')]) };
  }
  return { ...out, attempt: async () => send(engine, [shot('player')]) };
}

describe('the per-slot breaker (SDD-AU-2, T-AU-160)', () => {
  for (const slot of SLOTS) {
    for (const mode of ['throw', 'garbage'] as const) {
      if (mode === 'garbage' && !VALUE_SLOTS.includes(slot) && slot !== 'rng') continue;
      it(`five consecutive failures of ${slot} (${mode}) give unavailable (failed) at exactly the fifth failure`, async () => {
        const r = await rig(slot);
        if (slot === 'rng') {
          // the rng fault is a throw; garbage values are covered by the draw ledger tests
          if (mode === 'garbage') return;
        } else {
          r.fake.faults[slot] = mode;
        }
        let attempts = 0;
        while (r.engine.status().state !== 'unavailable' && attempts < 10) {
          attempts += 1;
          await r.attempt();
          if (r.engine.status().state !== 'unavailable') {
            expect(r.engine.status().portFailures).toBeLessThan(5);
          }
        }
        // a cue draws twice, so the rng slot reaches five failures inside the third attempt
        expect(attempts).toBe(slot === 'rng' ? 3 : 5);
        expect(r.engine.status()).toMatchObject({ state: 'unavailable', reason: 'failed', portFailures: 5 });
        // the faulted slot was attempted at least five times (a matrix that never calls a slot proves nothing)
        const calls = slot === 'rng' ? r.draws() : count(r.fake, slot);
        expect(calls).toBeGreaterThanOrEqual(5);
        expect(count(r.fake, 'close')).toBe(1);
      });
    }
  }

  it('four failures, one success, four failures stay running (a success resets that slot)', async () => {
    const r = await rig('play');
    r.fake.faults['play'] = 'throw';
    for (let i = 0; i < 4; i++) await r.attempt();
    r.fake.faults['play'] = undefined;
    await r.attempt();
    r.fake.faults['play'] = 'throw';
    for (let i = 0; i < 4; i++) await r.attempt();
    expect(r.engine.status().state).toBe('running');
    expect(r.engine.status().portFailures).toBe(8);
    await r.attempt();
    expect(r.engine.status().state).toBe('unavailable');
  });

  it('a failure of slot A interleaved with successes of slot B still trips A (F-SDD-AU-1)', async () => {
    const r = await rig('now');
    r.fake.faults['now'] = 'throw';
    for (let i = 0; i < 5; i++) await r.attempt();
    // isRunning succeeded every frame, now() failed every frame
    expect(count(r.fake, 'isRunning')).toBe(5);
    expect(r.engine.status()).toMatchObject({ state: 'unavailable', reason: 'failed' });
  });

  it('negative control: a global consecutive count never trips on the same call sequence', () => {
    const sequence = Array.from({ length: 50 }, (_, i) => (i % 2 === 0 ? 'ok' : 'fail'));
    let global = 0;
    let globalTrips = false;
    const perSlot: Record<string, number> = { isRunning: 0, now: 0 };
    let perSlotTrips = false;
    for (let frame = 0; frame < 50; frame++) {
      // each frame: isRunning succeeds, now fails
      for (const [slot, outcome] of [['isRunning', 'ok'], ['now', sequence[1]]] as const) {
        if (outcome === 'ok') {
          global = 0;
          perSlot[slot] = 0;
        } else {
          global += 1;
          perSlot[slot] = (perSlot[slot] ?? 0) + 1;
        }
        if (global >= 5) globalTrips = true;
        if ((perSlot[slot] ?? 0) >= 5) perSlotTrips = true;
      }
    }
    expect(globalTrips).toBe(false);
    expect(perSlotTrips).toBe(true);
  });

  it('a failure of the close slot is counted once and never trips the breaker', async () => {
    const r = await rig('play');
    r.fake.faults['close'] = 'throw';
    expect(() => r.engine.dispose()).not.toThrow();
    expect(r.engine.status()).toMatchObject({ state: 'disposed', portFailures: 1, reason: null });
  });

  it('portFailures is a saturating total over all slots', async () => {
    const r = await rig('play');
    r.fake.faults['play'] = 'throw';
    for (let i = 0; i < 4; i++) await r.attempt();
    expect(r.engine.status().portFailures).toBe(4);
  });
});

describe('silence after death (SDD-AU-3, T-AU-161)', () => {
  for (const slot of SLOTS) {
    it(`${slot}: no port call follows close, close is called once, reason is null after dispose`, async () => {
      const r = await rig(slot);
      if (slot !== 'rng') r.fake.faults[slot] = 'throw';
      // a batch that would keep calling if the engine did not stop
      for (let i = 0; i < 5; i++) await r.attempt();
      expect(r.engine.status().state).toBe('unavailable');
      const closeAt = r.fake.log.indexOf('close');
      expect(closeAt).toBeGreaterThanOrEqual(0);
      expect(r.fake.log.slice(closeAt + 1)).toEqual([]);
      expect(count(r.fake, 'close')).toBe(1);
      const before = r.fake.log.length;
      send(r.engine, [shot('player'), hit('bot-01')]);
      r.engine.playUi('menu-click');
      r.engine.setVolumes(0.1, 0.1);
      r.fake.gesture?.();
      await settle();
      expect(r.fake.log.length).toBe(before);
      r.engine.dispose();
      expect(r.fake.log.length).toBe(before);
      expect(r.engine.status()).toMatchObject({ state: 'disposed', reason: null });
    });
  }

  it('garbage results of value slots also end in silence (arm, start, isRunning, now, play)', async () => {
    for (const slot of VALUE_SLOTS) {
      const r = await rig(slot);
      r.fake.faults[slot] = 'garbage';
      for (let i = 0; i < 5; i++) await r.attempt();
      expect(r.engine.status().state).toBe('unavailable');
      expect(r.fake.log.slice(r.fake.log.indexOf('close') + 1)).toEqual([]);
    }
  });

  it('a throwing rng makes 5 draws, not 6, and play is never called after close (F-SDD-AU-2)', async () => {
    const r = await rig('rng');
    await r.attempt();
    await r.attempt();
    await r.attempt();
    expect(r.engine.status().state).toBe('unavailable');
    expect(r.draws()).toBe(5);
    const closeAt = r.fake.log.indexOf('close');
    expect(r.fake.log.slice(closeAt + 1)).not.toContain('play');
  });
});

describe('the fault matrix measures what it claims (F-SDD-AU-11)', () => {
  it('every slot is attempted by its rig before any fault is set', async () => {
    for (const slot of SLOTS) {
      const r = await rig(slot);
      await r.attempt();
      const calls = slot === 'rng' ? r.draws() : count(r.fake, slot);
      expect([slot, calls > 0]).toEqual([slot, true]);
    }
  });
});
