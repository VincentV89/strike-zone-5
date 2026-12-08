import { describe, expect, it } from 'vitest';
import { aabb, boxAt } from '../../src/physics/aabb';
import { CollisionWorld } from '../../src/physics/collisionWorld';
import { computeHitboxes, samplePoints } from '../../src/combat/hitboxes';
import { resolveHitscan } from '../../src/combat/hitscan';
import { canHear, canSee, inVisionCone } from '../../src/ai/perception';
import { DIFFICULTY_PARAMS } from '../../src/ai/difficulty';

const wallWorld = () =>
  new CollisionWorld(
    [{ id: 0, ...boxAt(0, 5, 6, 0.5, 0, 3), material: 'stone' }],
    aabb(-30, 0, -30, 30, 10, 30),
  );

describe('hitscan', () => {
  const target = (x: number, z: number) => ({
    id: 'bot-1',
    alive: true,
    hitboxes: computeHitboxes({ x, y: 0, z }, 1.8),
  });

  it('walls block shots; impact is on the wall', () => {
    const r = resolveHitscan(wallWorld(), { x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 1 }, 100, [
      target(0, 10),
    ]);
    expect(r.kind).toBe('world');
    if (r.kind === 'world') expect(r.point.z).toBeCloseTo(4.75);
  });

  it('a clear shot hits the body; a shot through head and body resolves once as head', () => {
    const w = new CollisionWorld([], aabb(-30, 0, -30, 30, 10, 30));
    const body = resolveHitscan(w, { x: 0, y: 1.0, z: 0 }, { x: 0, y: 0, z: 1 }, 100, [
      target(0, 10),
    ]);
    expect(body).toMatchObject({ kind: 'target', part: 'body', targetId: 'bot-1' });
    // Steep downward ray entering the head first, then the body.
    const d = { x: 0, y: -0.6, z: 0.8 };
    const head = resolveHitscan(w, { x: 0, y: 1.7 + 0.75 * 9.84, z: 0.15 }, d, 100, [
      target(0, 10),
    ]);
    expect(head.kind).toBe('target');
    if (head.kind === 'target') expect(head.part).toBe('head');
  });

  it('ignores dead targets and the shooter, and reports misses', () => {
    const w = new CollisionWorld([], aabb(-30, 0, -30, 30, 10, 30));
    const dead = { ...target(0, 10), alive: false };
    expect(resolveHitscan(w, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }, 50, [dead]).kind).toBe(
      'miss',
    );
    expect(
      resolveHitscan(w, { x: 0, y: 1, z: 10 }, { x: 0, y: 0, z: 1 }, 50, [target(0, 10)], 'bot-1')
        .kind,
    ).toBe('miss');
  });
});

describe('perception', () => {
  const q = (targetZ: number, yaw: number, world = wallWorld()) =>
    canSee(world, {
      eye: { x: 0, y: 1.62, z: 0 },
      yaw,
      fovDeg: 110,
      range: 50,
      targetFeet: { x: 0, y: 0, z: targetZ },
      targetHeight: 1.8,
    });

  it('cannot see through a solid wall', () => {
    expect(q(8, Math.PI)).toBe(false);
  });

  it('sees a target in the cone with clear line of sight', () => {
    expect(q(-8, 0)).toBe(true);
  });

  it('does not see targets behind it (outside the 110° cone) or beyond range', () => {
    expect(q(-8, Math.PI)).toBe(false);
    expect(
      inVisionCone({
        eye: { x: 0, y: 1.6, z: 0 },
        yaw: 0,
        fovDeg: 110,
        range: 50,
        targetFeet: { x: 0, y: 0, z: -60 },
        targetHeight: 1.8,
      }),
    ).toBe(false);
  });

  it('hearing is distance-based', () => {
    expect(canHear({ x: 0, y: 0, z: 0 }, { x: 39, y: 0, z: 0 }, 40)).toBe(true);
    expect(canHear({ x: 0, y: 0, z: 0 }, { x: 41, y: 0, z: 0 }, 40)).toBe(false);
  });

  it('provides head, chest and feet sample points', () => {
    const pts = samplePoints({ x: 0, y: 0, z: 0 }, 1.8);
    expect(pts).toHaveLength(3);
    expect(pts[0]?.y).toBeGreaterThan(pts[1]?.y ?? 0);
  });
});

describe('difficulty parameters', () => {
  it('order Easy < Normal < Hard for effectiveness and never change health', () => {
    const { easy, normal, hard } = DIFFICULTY_PARAMS;
    expect(easy.reactionMin).toBeGreaterThan(normal.reactionMax);
    expect(normal.reactionMin).toBeGreaterThan(hard.reactionMax);
    expect(easy.aimErrorDeg).toBeGreaterThan(normal.aimErrorDeg);
    expect(normal.aimErrorDeg).toBeGreaterThan(hard.aimErrorDeg);
    expect(hard.aimErrorDeg).toBeGreaterThan(0);
    expect(easy.turnRateDeg).toBeLessThan(hard.turnRateDeg);
    expect(easy.flankChance).toBe(0);
    expect(easy.squadCallouts).toBe(false);
    for (const p of [easy, normal, hard]) expect(Object.keys(p)).not.toContain('health');
  });
});
