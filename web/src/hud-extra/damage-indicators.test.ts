// Damage indicators and number text (T-HX-28 to T-HX-43, T-HX-103b, T-HX-104b, T-HX-106,
// T-HX-109b, T-HX-124, T-HX-126, T-HX-130; criterion 1 of story-hud-extra; AM-NFR-HX-3,
// AM-NFR-HX-5, AM-NFR-HX-7, AM-NFR-HX-8, AM-SDD-HX-4, AM-SDD-HX-5, AM-SDD-HX-9, AM-SDD-HX-10).
// Yaw 0 faces -Z: +X is right, -Z is ahead, +Z is behind. Fixtures live in this file. This file has
// no regular-expression literal (T-HX-130).

import { describe, expect, it } from 'vitest';
import { createRng } from '../sim-core/index';
import { HUD_EXTRA_CONFIG } from './hud-extra-config';
import {
  createIndicatorState,
  damageIndicators,
  formatDegrees,
  formatOpacity,
  formatUnit,
  projectIndicators,
  reduceIndicators,
} from './damage-indicators';
import type { IndicatorState } from './damage-indicators';

const SAFE = 9007199254740991;

function aimed(yawDeg: number): { x: number; y: number; z: number } {
  const rad = (yawDeg * Math.PI) / 180;
  return { x: -Math.sin(rad), y: 0, z: -Math.cos(rad) };
}

function view(
  tick: number,
  over: { readonly yaw?: number; readonly pos?: unknown; readonly phase?: unknown },
): Record<string, unknown> {
  return {
    tick,
    phase: 'phase' in over ? over.phase : 'Combat',
    player: {
      id: 'player',
      pos: 'pos' in over ? over.pos : { x: 0, y: 0, z: 0 },
      dir: aimed(over.yaw ?? 0),
    },
    bots: [],
  };
}

function fired(shotId: number, shooter: string, x: number, z: number): Record<string, unknown> {
  return {
    type: 'ShotFired',
    tick: 1,
    shotId,
    shooterId: shooter,
    weaponId: 'assault-rifle',
    origin: { x, y: 1.6, z },
    dir: { x: 0, y: 0, z: 1 },
  };
}

function hit(tick: number, shotId: number, target = 'player'): Record<string, unknown> {
  return { type: 'ShotHit', tick, shotId, targetId: target, zone: 'body', damage: 20, absorbed: 0 };
}

/** A shot from `shooter` at (x, z) that hits `target`, as one ShotFired and one ShotHit. */
function shot(
  tick: number,
  shotId: number,
  shooter: string,
  x: number,
  z: number,
  target = 'player',
): Record<string, unknown>[] {
  return [fired(shotId, shooter, x, z), hit(tick, shotId, target)];
}

function keys(state: IndicatorState): string[] {
  return state.active.map((a) => a.key);
}

describe('createIndicatorState', () => {
  it('is an empty frozen state with both counters at 0', () => {
    const state = createIndicatorState();
    expect(state).toEqual({ active: [], lastTick: 0, unattributed: 0, droppedEvents: 0 });
    expect(Object.isFrozen(state)).toBe(true);
    expect(Object.isFrozen(state.active)).toBe(true);
    expect(createIndicatorState()).not.toBe(state);
  });
});

describe('bearing of a hit (criterion 1; T-HX-28, T-HX-29, T-HX-102)', () => {
  const bearingFor = (x: number, z: number): number | undefined =>
    damageIndicators(view(10, {}), shot(10, 1, 'bot-01', x, z))[0]?.bearingDeg;

  it('from the right gives 90, ahead 0, left -90 and behind exactly 180', () => {
    expect(bearingFor(10, 0)).toBeCloseTo(90, 9);
    expect(bearingFor(0, -10)).toBe(0);
    expect(bearingFor(-10, 0)).toBeCloseTo(-90, 9);
    expect(bearingFor(0, 10)).toBe(180);
    expect(bearingFor(-0, 10)).toBe(180);
  });

  it('a shooter a hair to the left of directly behind gives 180, not -180', () => {
    expect(bearingFor(-1e-300, 10)).toBe(180);
    expect(bearingFor(-1e-17, 10)).toBeGreaterThan(179.99999);
  });

  it('follows the yaw of the player at the time of the call', () => {
    for (let yaw = -360; yaw <= 360; yaw += 15) {
      const rad = (yaw * Math.PI) / 180;
      const x = 7;
      const z = -3;
      const right = x * Math.cos(rad) - z * Math.sin(rad);
      const forward = -x * Math.sin(rad) - z * Math.cos(rad);
      let expected = (Math.atan2(right, forward) * 180) / Math.PI;
      if (expected <= -180) expected += 360;
      const got = damageIndicators(view(10, { yaw }), shot(10, 1, 'bot-01', x, z))[0]?.bearingDeg;
      expect(Math.abs((got ?? 999) - expected), 'yaw ' + yaw).toBeLessThan(1e-9);
    }
  });

  it('is relative to the player position', () => {
    const out = damageIndicators(view(10, { pos: { x: 100, y: 0, z: 50 } }), shot(10, 1, 'bot-01', 110, 50));
    expect(out[0]?.bearingDeg).toBeCloseTo(90, 9);
  });
});

describe('extraction and the join (T-HX-31, T-HX-32, T-HX-36, T-HX-37, T-HX-38)', () => {
  it('a burst of 10 shots from one bot gives one indicator with the newest tick', () => {
    const batch: Record<string, unknown>[] = [];
    for (let i = 0; i < 10; i += 1) batch.push(...shot(100 + i, i + 1, 'bot-01', 10, 0));
    const out = damageIndicators(view(110, {}), batch);
    expect(out).toHaveLength(1);
    expect(out[0]?.tick).toBe(109);
    const state = reduceIndicators(createIndicatorState(), view(110, {}), batch);
    expect(state.active).toHaveLength(1);
    expect(state.active[0]?.tick).toBe(109);
  });

  it('two shooters give two indicators with distinct keys, oldest first', () => {
    const out = damageIndicators(view(10, {}), [
      ...shot(10, 1, 'bot-01', 10, 0),
      ...shot(10, 2, 'bot-02', -10, 0),
    ]);
    expect(out.map((i) => i.key)).toEqual(['bot-01', 'bot-02']);
  });

  it('the hit and the fire may come in either order inside the batch', () => {
    const out = damageIndicators(view(10, {}), [hit(10, 1), fired(1, 'bot-01', 10, 0)]);
    expect(out).toHaveLength(1);
  });

  it('a hit with no ShotFired in the batch makes no indicator and counts 1 unattributed', () => {
    const state = reduceIndicators(createIndicatorState(), view(10, {}), [hit(10, 1)]);
    expect(state.active).toEqual([]);
    expect(state.unattributed).toBe(1);
    expect(damageIndicators(view(10, {}), [hit(10, 1)])).toEqual([]);
  });

  it('a batch split between a ShotFired and its ShotHit gives unattributed 1 (T-HX-114)', () => {
    const first = reduceIndicators(createIndicatorState(), view(10, {}), [fired(1, 'bot-01', 10, 0)]);
    const second = reduceIndicators(first, view(10, {}), [hit(10, 1)]);
    expect(second.active).toEqual([]);
    expect(second.unattributed).toBe(1);
    const whole = reduceIndicators(createIndicatorState(), view(10, {}), [fired(1, 'bot-01', 10, 0), hit(10, 1)]);
    expect(keys(whole)).toEqual(['bot-01']);
    expect(whole.unattributed).toBe(0);
  });

  it('shots of the player and hits on bots are ignored', () => {
    const state = reduceIndicators(createIndicatorState(), view(10, {}), [
      ...shot(10, 1, 'player', 10, 0, 'bot-01'),
      ...shot(10, 2, 'bot-01', 10, 0, 'bot-02'),
      fired(3, 'bot-04', 10, 0),
    ]);
    expect(state.active).toEqual([]);
    expect(state.unattributed).toBe(0);
  });

  it('a hit whose ShotFired names the player as shooter is not attributed', () => {
    const state = reduceIndicators(createIndicatorState(), view(10, {}), [
      fired(1, 'player', 10, 0),
      hit(10, 1),
    ]);
    expect(state.active).toEqual([]);
    expect(state.unattributed).toBe(1);
  });

  it('a shooter within 0.1 m is skipped and counted; at 0.11 m it is drawn', () => {
    const near = reduceIndicators(createIndicatorState(), view(10, {}), shot(10, 1, 'bot-01', 0.05, 0));
    expect(near.active).toEqual([]);
    expect(near.unattributed).toBe(1);
    const far = reduceIndicators(createIndicatorState(), view(10, {}), shot(10, 1, 'bot-01', 0.11, 0));
    expect(far.active).toHaveLength(1);
    expect(far.unattributed).toBe(0);
  });

  it('a shooter at a coordinate that overflows the distance is not attributed', () => {
    const state = reduceIndicators(createIndicatorState(), view(10, {}), shot(10, 1, 'bot-01', 1e200, 0));
    expect(state.active).toEqual([]);
    expect(state.unattributed).toBe(1);
  });

  it('joins by the newest ShotFired with the same shotId', () => {
    const out = damageIndicators(view(10, {}), [
      fired(5, 'bot-01', 10, 0),
      fired(5, 'bot-02', -10, 0),
      hit(10, 5),
    ]);
    expect(out.map((i) => i.key)).toEqual(['bot-02']);
  });

  it('only the newest 64 ShotFired entries are kept for the join (T-HX-111, both sides)', () => {
    const make = (n: number): unknown[] => {
      const batch: unknown[] = [];
      for (let i = 0; i < n; i += 1) batch.push(fired(i, 'bot-' + String(i % 20 + 1).padStart(2, '0'), 10, i + 1));
      batch.push(hit(10, 0));
      return batch;
    };
    expect(damageIndicators(view(10, {}), make(64))).toHaveLength(1);
    expect(damageIndicators(view(10, {}), make(65))).toHaveLength(0);
    expect(reduceIndicators(createIndicatorState(), view(10, {}), make(65)).unattributed).toBe(1);
  });

  it('a malformed event never stops the batch', () => {
    const batch: unknown[] = [
      null,
      7,
      { type: 'ShotFired' },
      { type: 'ShotFired', shotId: -1, shooterId: 'bot-01', origin: { x: 1, z: 1 } },
      { type: 'ShotFired', shotId: 1, shooterId: '', origin: { x: 1, z: 1 } },
      { type: 'ShotFired', shotId: 1, shooterId: 'bot-01', origin: { x: NaN, z: 1 } },
      { type: 'ShotHit', tick: -1, shotId: 1, targetId: 'player' },
      ...shot(10, 9, 'bot-03', 10, 0),
    ];
    expect(damageIndicators(view(10, {}), batch).map((i) => i.key)).toEqual(['bot-03']);
  });

  it('events beyond the 4,096 cap are not read', () => {
    const batch: unknown[] = new Array(4094).fill({ type: 'Footstep' });
    batch.push(...shot(10, 1, 'bot-01', 10, 0));
    expect(damageIndicators(view(10, {}), batch)).toHaveLength(1);
    const late: unknown[] = new Array(4095).fill({ type: 'Footstep' });
    late.push(...shot(10, 1, 'bot-01', 10, 0));
    expect(damageIndicators(view(10, {}), late)).toHaveLength(0);
  });
});

describe('reduceIndicators: lifetime, cap and merge (T-HX-33, T-HX-39, T-HX-40, T-HX-41)', () => {
  it('keeps at most 4 attackers, newest last (both sides of the cap)', () => {
    const make = (n: number): IndicatorState => {
      const batch: Record<string, unknown>[] = [];
      for (let i = 0; i < n; i += 1) batch.push(...shot(10, i + 1, 'bot-0' + (i + 1), 10, 0));
      return reduceIndicators(createIndicatorState(), view(10, {}), batch);
    };
    expect(keys(make(4))).toEqual(['bot-01', 'bot-02', 'bot-03', 'bot-04']);
    expect(keys(make(5))).toEqual(['bot-02', 'bot-03', 'bot-04', 'bot-05']);
    expect(keys(make(6))).toEqual(['bot-03', 'bot-04', 'bot-05', 'bot-06']);
  });

  it('a new hit of an attacker replaces its earlier indicator and moves it to the end', () => {
    const first = reduceIndicators(createIndicatorState(), view(10, {}), [
      ...shot(10, 1, 'bot-01', 10, 0),
      ...shot(10, 2, 'bot-02', -10, 0),
    ]);
    const second = reduceIndicators(first, view(20, {}), shot(20, 3, 'bot-01', 0, -10));
    expect(keys(second)).toEqual(['bot-02', 'bot-01']);
    expect(second.active[1]?.tick).toBe(20);
    expect(second.active[1]?.bearingDeg).toBe(0);
  });

  it('the cap is applied after the merge: a returning attacker keeps its place (AM-SDD-HX-4)', () => {
    let state = createIndicatorState();
    for (const [i, name] of ['bot-01', 'bot-02', 'bot-03', 'bot-04'].entries()) {
      state = reduceIndicators(state, view(10, {}), shot(10, i + 1, name, 10, 0));
    }
    const out = reduceIndicators(state, view(10, {}), shot(10, 9, 'bot-01', 10, 0));
    expect(keys(out)).toEqual(['bot-02', 'bot-03', 'bot-04', 'bot-01']);
  });

  it('a hit already 90 ticks old on arrival is not added; 89 is', () => {
    const stale = reduceIndicators(createIndicatorState(), view(100, {}), shot(10, 1, 'bot-01', 10, 0));
    expect(stale.active).toEqual([]);
    expect(stale.unattributed).toBe(0);
    const young = reduceIndicators(createIndicatorState(), view(100, {}), shot(11, 1, 'bot-01', 10, 0));
    expect(keys(young)).toEqual(['bot-01']);
  });

  it('expires an indicator at age 90 and not at 89', () => {
    const state = reduceIndicators(createIndicatorState(), view(10, {}), shot(10, 1, 'bot-01', 10, 0));
    expect(keys(reduceIndicators(state, view(99, {}), []))).toEqual(['bot-01']);
    expect(keys(reduceIndicators(state, view(100, {}), []))).toEqual([]);
  });

  it('with a constant tick (a pause) nothing expires', () => {
    const state = reduceIndicators(createIndicatorState(), view(10, {}), shot(10, 1, 'bot-01', 10, 0));
    for (let i = 0; i < 5; i += 1) expect(keys(reduceIndicators(state, view(10, {}), []))).toEqual(['bot-01']);
  });

  it('a lower view tick clears the state, counters included (a new round)', () => {
    const state = reduceIndicators(createIndicatorState(), view(500, {}), [
      ...shot(500, 1, 'bot-01', 10, 0),
      hit(500, 77),
    ]);
    expect(state.unattributed).toBe(1);
    const rewound = reduceIndicators(state, view(10, {}), []);
    expect(rewound).toEqual({ active: [], lastTick: 10, unattributed: 0, droppedEvents: 0 });
  });

  it('an unusable view returns a rebuilt copy of the state', () => {
    const state = reduceIndicators(createIndicatorState(), view(10, {}), shot(10, 1, 'bot-01', 10, 0));
    for (const bad of [null, undefined, {}, view(10, { pos: { x: NaN, y: 0, z: 0 } })]) {
      const out = reduceIndicators(state, bad, shot(10, 2, 'bot-02', 1, 1));
      expect(out).toEqual(state);
      expect(out).not.toBe(state);
      expect(out.active).not.toBe(state.active);
    }
  });

  it('the reducers run in every phase (T-HX-115) and the lastTick follows the view', () => {
    for (const phase of ['Countdown', 'AwaitingLock', 'Ended']) {
      const out = reduceIndicators(createIndicatorState(), view(40, { phase }), shot(40, 1, 'bot-01', 10, 0));
      expect(keys(out), phase).toEqual(['bot-01']);
      expect(out.lastTick).toBe(40);
    }
  });
});

describe('reduceIndicators: idempotence and counters (T-HX-39, T-HX-103b, T-HX-104b)', () => {
  it('reducing the same batch twice leaves active and lastTick as reducing it once; counters may grow', () => {
    const batch = [...shot(10, 1, 'bot-01', 10, 0), hit(10, 99)];
    const once = reduceIndicators(createIndicatorState(), view(10, {}), batch);
    const twice = reduceIndicators(once, view(10, {}), batch);
    expect(twice.active).toEqual(once.active);
    expect(twice.lastTick).toBe(once.lastTick);
    expect(once.unattributed).toBe(1);
    expect(twice.unattributed).toBe(2);
  });

  it('a batch of 4,096 events drops 0, of 4,097 drops 1; a non-array drops 0', () => {
    const filler = { type: 'Footstep' };
    expect(reduceIndicators(createIndicatorState(), view(1, {}), new Array(4096).fill(filler)).droppedEvents).toBe(0);
    expect(reduceIndicators(createIndicatorState(), view(1, {}), new Array(4097).fill(filler)).droppedEvents).toBe(1);
    const none = reduceIndicators(createIndicatorState(), view(1, {}), { length: 9000 });
    expect(none.droppedEvents).toBe(0);
    expect(none.lastTick).toBe(1);
  });

  it('counters saturate at the largest safe integer', () => {
    const full: IndicatorState = { active: [], lastTick: 0, unattributed: SAFE, droppedEvents: SAFE };
    const out = reduceIndicators(full, view(1, {}), [...new Array(4097).fill({ type: 'Footstep' }), hit(1, 3)]);
    expect(out.unattributed).toBe(SAFE);
    expect(out.droppedEvents).toBe(SAFE);
  });

  it('equal inputs give deep-equal outputs (T-HX-43)', () => {
    const batch = [...shot(10, 1, 'bot-01', 10, 0), ...shot(10, 2, 'bot-02', -3, -9)];
    const a = reduceIndicators(createIndicatorState(), view(10, { yaw: 33 }), batch);
    const b = reduceIndicators(createIndicatorState(), view(10, { yaw: 33 }), batch);
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    expect(a.active).not.toBe(b.active);
  });
});

describe('projectIndicators (T-HX-30, T-HX-34, T-HX-35, T-HX-124; AM-SDD-HX-9)', () => {
  const stateAt = (tick: number): IndicatorState =>
    reduceIndicators(createIndicatorState(), view(tick, {}), shot(tick, 1, 'bot-01', 0, -10));

  it('recomputes the bearing against the current view: a 90 degree right turn gives -90', () => {
    const state = stateAt(100);
    expect(projectIndicators(state, view(100, {}), false)[0]?.bearingDeg).toBe(0);
    const turned = projectIndicators(state, view(101, { yaw: -90 }), false)[0]?.bearingDeg ?? 999;
    expect(turned).toBeCloseTo(-90, 9);
    const left = projectIndicators(state, view(101, { yaw: 90 }), false)[0]?.bearingDeg ?? 999;
    expect(left).toBeCloseTo(90, 9);
  });

  it('opacity is 1 at age 59, 1 at 60, 0.5 at 75, 1/30 at 89 and the entry is absent at 90', () => {
    const state = stateAt(100);
    const at = (age: number): number | undefined =>
      projectIndicators(state, view(100 + age, {}), false)[0]?.opacity;
    expect(at(0)).toBe(1);
    expect(at(59)).toBe(1);
    expect(at(60)).toBe(1);
    expect(at(75)).toBe(0.5);
    expect(at(89)).toBeCloseTo(1 / 30, 12);
    expect(at(90)).toBeUndefined();
    expect(at(500)).toBeUndefined();
  });

  it('reduced motion keeps opacity 1 until removal', () => {
    const state = stateAt(100);
    for (let age = 0; age < 90; age += 1) {
      expect(projectIndicators(state, view(100 + age, {}), true)[0]?.opacity, String(age)).toBe(1);
    }
    expect(projectIndicators(state, view(190, {}), true)).toEqual([]);
  });

  it('opacity stays in (0, 1] for every age', () => {
    const state = stateAt(100);
    for (let age = 0; age < 90; age += 1) {
      const opacity = projectIndicators(state, view(100 + age, {}), false)[0]?.opacity ?? 0;
      expect(opacity).toBeGreaterThan(0);
      expect(opacity).toBeLessThanOrEqual(1);
    }
  });

  it('a tick below the stored tick counts as age 0', () => {
    const state = stateAt(100);
    expect(projectIndicators(state, view(50, {}), false)[0]?.opacity).toBe(1);
  });

  it('uses the stored bearing when the source is now degenerate', () => {
    const state = stateAt(100);
    const out = projectIndicators(state, view(101, { pos: { x: 0, y: 0, z: -10 } }), false);
    expect(out[0]?.bearingDeg).toBe(0);
  });

  it('returns the shared empty list outside Combat and for an unusable view or state', () => {
    const state = stateAt(100);
    const empty = projectIndicators(state, view(100, { phase: 'Ended' }), false);
    expect(empty).toEqual([]);
    expect(projectIndicators(state, null, false)).toBe(empty);
    expect(projectIndicators(null, view(100, {}), false)).toBe(empty);
    expect(projectIndicators({ ...state, lastTick: -1 }, view(100, {}), false)).toBe(empty);
    expect(Object.isFrozen(empty)).toBe(true);
  });

  it('returns frozen views in state order', () => {
    const state = reduceIndicators(createIndicatorState(), view(10, {}), [
      ...shot(10, 1, 'bot-01', 10, 0),
      ...shot(10, 2, 'bot-02', -10, 0),
    ]);
    const out = projectIndicators(state, view(10, {}), false);
    expect(out.map((v) => v.key)).toEqual(['bot-01', 'bot-02']);
    expect(Object.isFrozen(out)).toBe(true);
    expect(Object.isFrozen(out[0])).toBe(true);
  });
});

describe('what is read of an event (T-HX-109b)', () => {
  it('only type, tick, shotId, shooterId, targetId and origin x and z are read', () => {
    const guard = (event: Record<string, unknown>, allowed: readonly string[]): Record<string, unknown> => {
      const out: Record<string, unknown> = {};
      for (const name of Object.keys(event)) {
        if (allowed.includes(name)) out[name] = event[name];
        else {
          Object.defineProperty(out, name, {
            enumerable: true,
            get(): never {
              throw new Error('must not read ' + name);
            },
          });
        }
      }
      return out;
    };
    const f = guard(fired(1, 'bot-01', 10, 0), ['type', 'shotId', 'shooterId', 'origin']);
    const h = guard(hit(10, 1), ['type', 'tick', 'shotId', 'targetId']);
    const state = reduceIndicators(createIndicatorState(), view(10, {}), [f, h]);
    expect(keys(state)).toEqual(['bot-01']);
  });
});

describe('merge against a reference model (T-HX-126, AM-SDD-HX-4)', () => {
  it('20,000 seeded batches give the same active keys and ticks as a model that trims only at the end', () => {
    const rng = createRng(0x4d4f4445);
    const ttl = HUD_EXTRA_CONFIG.INDICATOR_TTL_TICKS;
    const cap = HUD_EXTRA_CONFIG.MAX_INDICATORS;
    let state = createIndicatorState();
    let model: { key: string; tick: number }[] = [];
    let nowTick = 1000;
    let replaced = 0;
    let trimmed = 0;
    let shotId = 0;
    for (let round = 0; round < 20000; round += 1) {
      nowTick += rng.nextInt(40);
      const count = rng.nextInt(31);
      const batch: unknown[] = [];
      let hitTick = nowTick - rng.nextInt(120);
      const hits: { key: string; tick: number }[] = [];
      for (let i = 0; i < count; i += 1) {
        hitTick = Math.min(nowTick, hitTick + rng.nextInt(30));
        const key = 'bot-0' + (1 + rng.nextInt(7));
        shotId += 1;
        batch.push(fired(shotId, key, 5 + shotId % 11, -4 - (shotId % 5)), hit(hitTick, shotId));
        hits.push({ key, tick: hitTick });
      }
      state = reduceIndicators(state, view(nowTick, {}), batch);
      for (const h of hits) {
        if (nowTick - h.tick >= ttl) continue;
        if (model.some((m) => m.key === h.key)) replaced += 1;
        model = [...model.filter((m) => m.key !== h.key), h];
      }
      model = model.filter((m) => nowTick - m.tick < ttl);
      if (model.length > cap) trimmed += 1;
      model = model.slice(-cap);
      expect(state.active.map((a) => [a.key, a.tick]), 'round ' + round).toEqual(
        model.map((m) => [m.key, m.tick]),
      );
    }
    expect(replaced).toBeGreaterThan(1000);
    expect(trimmed).toBeGreaterThan(1000);
  });
});

describe('number text (T-HX-106, T-HX-130; AM-SDD-HX-5, AM-SDD-HX-10)', () => {
  const isClean = (text: string): boolean => {
    if (text.length === 0) return false;
    let points = 0;
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      if (code === 46) points += 1;
      else if (code === 45) {
        if (i !== 0) return false;
      } else if (code < 48 || code > 57) return false;
    }
    if (points > 1 || text === '-0' || text === '-') return false;
    if (points === 1 && (text.charCodeAt(text.length - 1) === 46 || text.charCodeAt(text.length - 1) === 48)) {
      return false;
    }
    return true;
  };

  it('formatDegrees: one decimal at most, trailing zeros cut, never -0, clamped to [-180, 180]', () => {
    const table: readonly [unknown, string][] = [
      [90, '90'],
      [90.04, '90'],
      [90.05, '90.1'],
      [-0.04, '0'],
      [-0, '0'],
      [0.04, '0'],
      [179.96, '180'],
      [180, '180'],
      [-180, '-180'],
      [1e21, '180'],
      [-1e21, '-180'],
      [1e-300, '0'],
      [12.5, '12.5'],
      [NaN, '0'],
      [Infinity, '0'],
      [-Infinity, '0'],
      ['90', '0'],
      [null, '0'],
      [undefined, '0'],
      [90n, '0'],
    ];
    for (const [input, expected] of table) expect(formatDegrees(input), String(input)).toBe(expected);
  });

  it('formatOpacity: two decimals at most, clamped to [0, 1]', () => {
    const table: readonly [unknown, string][] = [
      [1, '1'],
      [0, '0'],
      [0.5, '0.5'],
      [1 / 30, '0.03'],
      [0.97, '0.97'],
      [2, '1'],
      [-1, '0'],
      [NaN, '0'],
      [0.004, '0'],
      [0.995, '1'],
    ];
    for (const [input, expected] of table) expect(formatOpacity(input), String(input)).toBe(expected);
  });

  it('formatUnit: three decimals at most, clamped to [-1.1, 1.1]', () => {
    const table: readonly [unknown, string][] = [
      [0, '0'],
      [-0, '0'],
      [0.5, '0.5'],
      [-1, '-1'],
      [1.0000000000000004, '1'],
      [3.2e-17, '0'],
      [-3.2e-17, '0'],
      [0.12345, '0.123'],
      [5, '1.1'],
      [-5, '-1.1'],
      [Infinity, '0'],
      [NaN, '0'],
      [{}, '0'],
    ];
    for (const [input, expected] of table) expect(formatUnit(input), String(input)).toBe(expected);
  });

  it('a 10,000-case seeded sweep gives clean text for all three formatters', () => {
    const rng = createRng(0x464d54);
    const formatters = [formatDegrees, formatOpacity, formatUnit];
    let evaluated = 0;
    for (let i = 0; i < 10000; i += 1) {
      const magnitude = [1, 1e-3, 1e-12, 1e3, 1e9, 1e21, 1e300][i % 7] ?? 1;
      const value = (rng.next() - 0.5) * 2 * magnitude;
      for (const format of formatters) {
        const text = format(value);
        expect(isClean(text), format.name + ' ' + value + ' -> ' + text).toBe(true);
        evaluated += 1;
      }
    }
    expect(evaluated).toBe(30000);
  });

  it('every formatter output of an edge value stays clean', () => {
    const edges = [0, -0, 1, -1, 0.5, 1e-7, -1e-7, 179.99, -179.99, 180.01, 1e21, -1e21, 5e-324, Number.MAX_VALUE];
    for (const value of edges) {
      for (const format of [formatDegrees, formatOpacity, formatUnit]) {
        expect(isClean(format(value)), format.name + ' ' + value).toBe(true);
      }
    }
  });
});
