// Stance: the capsule height state and the stand-up rule (T-PL-20 to T-PL-26, T-PL-106; rules
// BR-PL-10 to BR-PL-15; decisions D-PL-6, D-PL-7; SD-PL-10).

import { describe, expect, it } from 'vitest';
import type { Aabb, Vec3 } from '../sim-core/index';
import { createRng } from '../sim-core/index';
import type { CollisionWorld } from '../world-collision/index';
import { createCollisionWorld } from '../world-collision/index';
import { PLAYER_CONFIG } from './player-config';
import { stepStance } from './stance';

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const FLOOR = box(-50, -1, -50, 50, 0, 50);
const BOUNDS = box(-50, -1, -50, 50, 20, 50);
const open = (): CollisionWorld => createCollisionWorld([FLOOR], BOUNDS);
// A ceiling slab whose underside is at the given height, over the whole floor.
const ceiling = (underside: number): CollisionWorld =>
  createCollisionWorld([FLOOR, box(-50, underside, -50, 50, underside + 1, 50)], BOUNDS);
const AT: Vec3 = { x: 0, y: 0, z: 0 };
const STAND = PLAYER_CONFIG.STAND_HEIGHT;
const CROUCH = PLAYER_CONFIG.CROUCH_HEIGHT;
const STEP = (STAND - CROUCH) / PLAYER_CONFIG.STANCE_TICKS;

function run(
  start: number,
  ticks: number,
  crouch: (t: number) => boolean,
  world: CollisionWorld,
): number[] {
  const heights: number[] = [];
  let h = start;
  for (let t = 0; t < ticks; t += 1) {
    h = stepStance(h, crouch(t), world, AT);
    heights.push(h);
  }
  return heights;
}

// A world that fails on any read: proves that a branch never touches the world (BR-PL-15).
const forbidden = (): CollisionWorld =>
  ({
    get solids(): never {
      throw new Error('the world must not be read');
    },
    get bounds(): never {
      throw new Error('the world must not be read');
    },
  }) as unknown as CollisionWorld;

describe('lowering (BR-PL-11; T-PL-20, T-PL-21, T-PL-25)', () => {
  it('takes nine ticks from 1.8 to exactly 1.2 and never goes below', () => {
    const heights = run(STAND, 12, () => true, open());
    expect(heights[7]).toBeGreaterThan(CROUCH);
    expect(heights[8]).toBe(CROUCH);
    expect(heights.slice(8).every((h) => h === CROUCH)).toBe(true);
    for (let i = 1; i < 8; i += 1) {
      expect((heights[i - 1] ?? 0) - (heights[i] ?? 0)).toBeCloseTo(STEP, 12);
    }
  });

  it('does not read the world while crouch is held, so a low ceiling never blocks it (T-PL-25)', () => {
    expect(run(STAND, 9, () => true, forbidden()).at(-1)).toBe(CROUCH);
    expect(run(STAND, 9, () => true, ceiling(1.3)).at(-1)).toBe(CROUCH);
  });

  it('keeps the eye 0.15 below the top at every tick (T-PL-20, T-PL-26)', () => {
    const heights = [STAND, ...run(STAND, 9, () => true, open())];
    for (const h of heights) {
      const eye = h - PLAYER_CONFIG.EYE_BELOW_TOP;
      expect(eye).toBeLessThan(h);
      expect(h - eye).toBeCloseTo(0.15, 12);
    }
    expect(STAND - PLAYER_CONFIG.EYE_BELOW_TOP).toBeCloseTo(1.65, 12);
    expect(CROUCH - PLAYER_CONFIG.EYE_BELOW_TOP).toBeCloseTo(1.05, 12);
  });
});

describe('standing up (BR-PL-12, BR-PL-13; T-PL-22, T-PL-23)', () => {
  it('takes nine ticks from 1.2 to exactly 1.8 when the standing capsule is clear', () => {
    const heights = run(CROUCH, 12, () => false, open());
    expect(heights[7]).toBeLessThan(STAND);
    expect(heights[8]).toBe(STAND);
    expect(heights.slice(8).every((h) => h === STAND)).toBe(true);
  });

  it('stays crouched under a ceiling lower than 1.8 m for 200 ticks and rises when it is gone', () => {
    const low = ceiling(1.5);
    expect(run(CROUCH, 200, () => false, low).every((h) => h === CROUCH)).toBe(true);
    const after = run(CROUCH, 9, () => false, open());
    expect(after.at(-1)).toBe(STAND);
  });

  it('holds a partial height while blocked', () => {
    const partial = run(CROUCH, 4, () => false, open()).at(-1) ?? 0;
    expect(partial).toBeGreaterThan(CROUCH);
    expect(partial).toBeLessThan(STAND);
    expect(stepStance(partial, false, ceiling(1.5), AT)).toBe(partial);
  });

  it('does not read the world when already standing (BR-PL-15)', () => {
    expect(stepStance(STAND, false, forbidden(), AT)).toBe(STAND);
  });

  it('allows the full height under a ceiling exactly at 1.8 m', () => {
    expect(run(CROUCH, 9, () => false, ceiling(1.8)).at(-1)).toBe(STAND);
  });
});

describe('range and exactness (T-PL-21, T-PL-106)', () => {
  it('never leaves [1.2, 1.8] over 5,000 seeded toggles under a 1.5 m ceiling, ends exact', () => {
    const rng = createRng(11);
    const world = ceiling(1.5);
    let h = STAND;
    let held = false;
    for (let t = 0; t < 5000; t += 1) {
      if (rng.next() < 0.1) held = !held;
      h = stepStance(h, held, world, AT);
      expect(h >= CROUCH && h <= STAND).toBe(true);
    }
    // Nine crouch ticks always end exactly on 1.2, and nine clear stand-up ticks exactly on 1.8.
    const down = run(h, 9, () => true, world).at(-1);
    expect(down).toBe(CROUCH);
    expect(run(CROUCH, 9, () => false, open()).at(-1)).toBe(STAND);
  });

  it('snaps a value within 1e-9 of an end and leaves other values alone', () => {
    expect(stepStance(CROUCH + 0.05, true, open(), AT)).toBe(CROUCH);
    expect(stepStance(CROUCH + STEP + 5e-10, true, open(), AT)).toBe(CROUCH);
    expect(stepStance(STAND - STEP - 5e-10, false, open(), AT)).toBe(STAND);
    const mid = stepStance(1.5, true, open(), AT);
    expect(mid).toBeCloseTo(1.5 - STEP, 12);
  });

  it('keeps the feet position the caller gives: a crouch in the air is just a lower height (T-PL-24)', () => {
    const air: Vec3 = { x: 0, y: 5, z: 0 };
    expect(stepStance(STAND, true, open(), air)).toBeCloseTo(STAND - STEP, 12);
  });
});
