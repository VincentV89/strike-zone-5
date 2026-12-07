import { describe, expect, it } from 'vitest';
import { type BrainContext, decideState, LOST_SIGHT_GRACE } from '../../src/ai/brain';
import { DIFFICULTY_PROFILES } from '../../src/ai/difficulty';
import { canHear, canSee, inViewCone } from '../../src/ai/perception';
import { findCover, isHiddenFrom } from '../../src/ai/coverFinder';
import { aabb } from '../../src/physics/aabb';
import { CollisionWorld } from '../../src/physics/collisionWorld';
import { NavGrid } from '../../src/navigation/navGrid';
import { BOT_HEALTH } from '../../src/config/gameConfig';

function ctx(patch: Partial<BrainContext> = {}): BrainContext {
  return {
    state: 'patrol',
    alive: true,
    health: 100,
    retreatHealth: 30,
    canRetreat: true,
    canSeeTarget: false,
    hasLastKnown: false,
    timeSinceSeen: Infinity,
    heardNoise: false,
    wantsCover: false,
    wantsFlank: false,
    arrived: false,
    destinationFailed: false,
    timeInState: 0,
    holdTime: 2,
    searchDone: false,
    ...patch,
  };
}

describe('bot brain (FSM transitions)', () => {
  it('dead is terminal', () => {
    expect(decideState(ctx({ alive: false }))).toBe('dead');
    expect(decideState(ctx({ state: 'dead', canSeeTarget: true }))).toBe('dead');
  });

  it('patrols when nothing is perceived and investigates noises', () => {
    expect(decideState(ctx())).toBe('patrol');
    expect(decideState(ctx({ heardNoise: true }))).toBe('investigate');
  });

  it('engages a visible target, or seeks cover when it decided to', () => {
    expect(decideState(ctx({ canSeeTarget: true }))).toBe('engage');
    expect(decideState(ctx({ state: 'engage', canSeeTarget: true, wantsCover: true }))).toBe('takeCover');
  });

  it('retreats when health is low and retreat is allowed', () => {
    expect(decideState(ctx({ state: 'engage', canSeeTarget: true, health: 20 }))).toBe('retreat');
    expect(decideState(ctx({ state: 'engage', canSeeTarget: true, health: 20, canRetreat: false }))).toBe('engage');
  });

  it('holds cover until arrived and the hold time elapsed', () => {
    expect(decideState(ctx({ state: 'takeCover', canSeeTarget: true, arrived: false, timeInState: 1 }))).toBe('takeCover');
    expect(decideState(ctx({ state: 'takeCover', canSeeTarget: true, arrived: true, timeInState: 3 }))).toBe('engage');
    expect(decideState(ctx({ state: 'takeCover', arrived: true, timeInState: 3, hasLastKnown: true }))).toBe('investigate');
    expect(decideState(ctx({ state: 'retreat', destinationFailed: true }))).toBe('patrol');
  });

  it('after losing sight it keeps engaging briefly, then flanks or investigates', () => {
    expect(decideState(ctx({ state: 'engage', timeSinceSeen: LOST_SIGHT_GRACE / 2, hasLastKnown: true }))).toBe('engage');
    expect(decideState(ctx({ state: 'engage', timeSinceSeen: 2, hasLastKnown: true, wantsFlank: true }))).toBe('flank');
    expect(decideState(ctx({ state: 'engage', timeSinceSeen: 2, hasLastKnown: true }))).toBe('investigate');
  });

  it('flank ends in investigate; investigate returns to patrol when the search is done', () => {
    expect(decideState(ctx({ state: 'flank', arrived: true, hasLastKnown: true }))).toBe('investigate');
    expect(decideState(ctx({ state: 'flank', timeInState: 3 }))).toBe('flank');
    expect(decideState(ctx({ state: 'investigate', searchDone: true }))).toBe('patrol');
    expect(decideState(ctx({ state: 'investigate' }))).toBe('investigate');
  });
});

describe('difficulty profiles', () => {
  const { easy, normal, hard } = DIFFICULTY_PROFILES;

  it('reaction time bounds and ordering', () => {
    expect(easy.reactionTime).toBeGreaterThanOrEqual(0.6);
    expect(normal.reactionTime).toBeGreaterThan(0.3);
    expect(normal.reactionTime).toBeLessThan(0.42);
    expect(hard.reactionTime).toBeGreaterThanOrEqual(0.15);
    expect(easy.reactionTime).toBeGreaterThan(normal.reactionTime);
    expect(normal.reactionTime).toBeGreaterThan(hard.reactionTime);
  });

  it('aim error strictly decreases and never reaches zero', () => {
    expect(easy.aimError).toBeGreaterThan(normal.aimError);
    expect(normal.aimError).toBeGreaterThan(hard.aimError);
    expect(hard.aimError).toBeGreaterThan(0.01);
  });

  it('cover, flank and aggression strictly increase; tempo increases', () => {
    for (const key of ['coverChance', 'flankChance', 'aggression', 'turnSpeed', 'sightRange', 'hearingRadius'] as const) {
      expect(easy[key]).toBeLessThan(normal[key]);
      expect(normal[key]).toBeLessThan(hard[key]);
    }
    expect(easy.burstPause).toBeGreaterThan(normal.burstPause);
    expect(normal.burstPause).toBeGreaterThan(hard.burstPause);
    expect(easy.repositionInterval).toBeGreaterThan(hard.repositionInterval);
  });

  it('health is the same at every difficulty', () => {
    expect(BOT_HEALTH).toBe(100);
    expect(Object.keys(easy)).not.toContain('health');
  });
});

describe('perception', () => {
  const floor = aabb(-30, -1, -30, 30, 0, 30);
  const wall = aabb(-3, 0, -5.5, 3, 3, -5);
  const world = new CollisionWorld([floor, wall]);
  const eye = { x: 0, y: 1.6, z: 0 };
  const query = { eye, yaw: 0, sightRange: 50, fovDegrees: 110 };

  it('sees a target in front with clear line of sight', () => {
    expect(canSee(world, query, [{ x: 8, y: 1.5, z: -10 }])).toBe(true);
  });

  it('does not see through a solid wall even when facing the target', () => {
    expect(canSee(world, query, [{ x: 0, y: 1.5, z: -10 }, { x: 0, y: 1.0, z: -10 }])).toBe(false);
  });

  it('does not see targets outside the field of view or beyond range', () => {
    expect(inViewCone(query, { x: 0, y: 1.5, z: 10 })).toBe(false);
    expect(inViewCone(query, { x: 20, y: 1.5, z: 0.5 })).toBe(false);
    expect(inViewCone({ ...query, sightRange: 5 }, { x: 0, y: 1.5, z: -10 })).toBe(false);
  });

  it('hears gunfire within radius; walls muffle distant sounds', () => {
    expect(canHear(world, eye, { x: 0, y: 1.5, z: 10 }, 40, 30)).toBe(true);
    expect(canHear(world, eye, { x: 0, y: 1.5, z: 40 }, 40, 30)).toBe(false);
    expect(canHear(world, eye, { x: 0, y: 1.5, z: -25 }, 40, 30)).toBe(false);
  });
});

describe('cover finder', () => {
  const boxes = [aabb(-30, -1, -30, 30, 0, 30), aabb(-2, 0, -1, 2, 1.6, 1)];
  const world = new CollisionWorld(boxes);
  const grid = new NavGrid(boxes, { minX: -30, maxX: 30, minZ: -30, maxZ: 30 });

  it('finds a spot hidden from the threat behind an obstacle', () => {
    const threat = { x: 0, y: 0, z: 15 };
    const cover = findCover(world, grid, { from: { x: 4, y: 0, z: 3 }, threat, radius: 10, mode: 'cover', random: () => 0.3 });
    expect(cover).not.toBeNull();
    expect(isHiddenFrom(world, cover!, threat)).toBe(true);
    expect(cover!.z).toBeLessThan(0);
  });

  it('returns null when there is no cover in range', () => {
    const open = new CollisionWorld([aabb(-30, -1, -30, 30, 0, 30)]);
    const openGrid = new NavGrid([aabb(-30, -1, -30, 30, 0, 30)], { minX: -30, maxX: 30, minZ: -30, maxZ: 30 });
    expect(findCover(open, openGrid, { from: { x: 0, y: 0, z: 0 }, threat: { x: 0, y: 0, z: 10 }, radius: 8, mode: 'cover' })).toBeNull();
  });

  it('retreat mode prefers spots further from the threat', () => {
    const threat = { x: 0, y: 0, z: 15 };
    const from = { x: 0, y: 0, z: 5 };
    const retreat = findCover(world, grid, { from, threat, radius: 12, mode: 'retreat', random: () => 0.1 });
    expect(retreat).not.toBeNull();
    expect(Math.hypot(retreat!.x - threat.x, retreat!.z - threat.z)).toBeGreaterThan(Math.hypot(from.x - threat.x, from.z - threat.z));
  });
});
