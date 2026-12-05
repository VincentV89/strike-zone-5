// The ActorScene aggregate (BR-AV-01 to BR-AV-10, BR-AV-36 to BR-AV-53, BR-AV-60, BR-AV-66,
// BR-AV-67, BR-AV-70; AM-SDD-AV-2, AM-SDD-AV-3, AM-SDD-AV-5; T-AV-04 to T-AV-10, T-AV-32 to
// T-AV-54, T-AV-63 to T-AV-84, T-AV-100, T-AV-104, T-AV-111, T-AV-121, T-AV-123, T-AV-126,
// T-AV-133, T-AV-135).

import { describe, expect, it } from 'vitest';
import { ACTOR_CONFIG } from './actor-config';
import type { ActorFrame } from './actor-config';
import { ActorScene } from './actor-scene';

const MAP = 'desert-compound';
const v3 = (x: number, y: number, z: number): { x: number; y: number; z: number } => ({ x, y, z });

interface BotSpec {
  readonly id: string;
  readonly x?: number;
  readonly z?: number;
  readonly alive?: boolean;
  readonly state?: string;
}

function bots(specs: readonly BotSpec[]): Record<string, unknown>[] {
  return specs.map((b) => ({
    id: b.id,
    pos: v3(b.x ?? 0, 0, b.z ?? -10),
    facing: v3(0, 0, 1),
    state: b.state ?? 'Patrol',
    health: 100,
    alive: b.alive ?? true,
  }));
}

function viewOf(
  tick: number,
  specs: readonly BotSpec[] = [{ id: 'bot-01' }],
  extra: Record<string, unknown> = {},
  playerExtra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    tick,
    phase: 'Combat',
    mapId: MAP,
    player: {
      id: 'player',
      pos: v3(0, 0, 0),
      eye: v3(0, 1.65, 0),
      velocity: v3(0, 0, 0),
      yawDeg: 0,
      pitchDeg: 0,
      alive: true,
      scoped: false,
      grounded: true,
      activeSlot: 1,
      weapons: [
        { id: 'assault-rifle', phase: 'ready' },
        { id: 'pistol', phase: 'ready' },
        { id: 'sniper', phase: 'ready' },
      ],
      ...playerExtra,
    },
    bots: bots(specs),
    ...extra,
  };
}

const HIGH = { effectDensity: 1, advancedEffects: true };
const LOW = { effectDensity: 0.35, advancedEffects: false };

function scene(profile: unknown = HIGH, reduced = false): ActorScene {
  return new ActorScene(MAP, profile, reduced);
}

function fired(tick: number, shotId: number, shooterId: string, weaponId = 'assault-rifle'): Record<string, unknown> {
  return { type: 'ShotFired', tick, shotId, shooterId, weaponId, origin: v3(0, 1, 0), dir: v3(0, 0, -1) };
}
function hit(tick: number, shotId: number, targetId: string, zone = 'body'): Record<string, unknown> {
  return { type: 'ShotHit', tick, shotId, targetId, zone, damage: 22, absorbed: 0 };
}
function impact(tick: number, shotId: number, point = v3(1, 2, 3), normal = v3(0, 1, 0)): Record<string, unknown> {
  return { type: 'ShotImpact', tick, shotId, point, normal };
}
function killed(tick: number, targetId: string): Record<string, unknown> {
  return { type: 'EntityKilled', tick, targetId, killerId: 'player', headshot: false };
}

function walk(s: ActorScene, from: number, to: number, specs?: readonly BotSpec[]): ActorFrame | null {
  let last: ActorFrame | null = null;
  for (let t = from; t <= to; t += 1) {
    last = s.advance(viewOf(t - 1, specs), viewOf(t, specs), 1, undefined);
  }
  return last;
}

function allNumbers(f: ActorFrame): number[] {
  const out: number[] = [f.seq, f.camera.yawRad, f.camera.pitchRad, f.marks.count, f.marks.version, f.particles.count];
  for (const b of f.bots) out.push(b.x, b.y, b.z, b.yawRad, b.fallRad, b.bobM, b.rollRad, b.gunPitchRad, b.shade);
  const vm = f.viewModel;
  out.push(vm.slot, vm.x, vm.y, vm.z, vm.pitchRad, vm.rollRad, vm.flash.scale, vm.flash.spinRad);
  for (const q of f.botFlashes) out.push(q.x, q.y, q.z, q.scale, q.spinRad);
  for (let i = 0; i < f.marks.count * 16; i += 1) out.push(f.marks.matrices[i] ?? Number.NaN);
  for (let i = 0; i < f.particles.count * 16; i += 1) out.push(f.particles.matrices[i] ?? Number.NaN);
  for (let i = 0; i < f.particles.count * 3; i += 1) out.push(f.particles.colors[i] ?? Number.NaN);
  return out;
}

describe('frame record (PD-AV-3, T-AV-111, T-AV-126)', () => {
  it('returns the same record and the same typed arrays over 1,000 advances', () => {
    const s = scene();
    const first = s.advance(viewOf(0), viewOf(1), 0.5, undefined);
    expect(first).not.toBeNull();
    for (let t = 2; t < 1002; t += 1) {
      const f = s.advance(viewOf(t - 1), viewOf(t), 0.5, undefined);
      expect(f).toBe(first);
      expect(f?.marks.matrices).toBe(first?.marks.matrices);
      expect(f?.particles.matrices).toBe(first?.particles.matrices);
    }
  });

  it('an unusable curr gives null, counts one skip and leaves the pending queue and the last frame alone', () => {
    const s = scene();
    const good = s.advance(viewOf(0), viewOf(1), 1, undefined);
    s.queue([fired(1, 1, 'bot-01')]);
    const snapshot = good === null ? [] : allNumbers(good);
    const before = s.stats();
    const bad: readonly unknown[] = [null, 'x', {}, viewOf(1, [], { bots: 5 }), viewOf(1, [], { mapId: 'other' }), viewOf(-1)];
    for (const b of bad) expect(s.advance(viewOf(0), b, 1, undefined)).toBeNull();
    expect(s.stats().framesSkipped).toBe(before.framesSkipped + bad.length);
    expect(s.pendingCount()).toBe(1);
    expect(good === null ? [] : allNumbers(good)).toEqual(snapshot);
  });

  it('an unusable prev is replaced by curr', () => {
    const s = scene();
    expect(s.advance(null, viewOf(5), 0.5, undefined)).not.toBeNull();
    expect(s.advance('nope', viewOf(6), 0.5, undefined)).not.toBeNull();
    expect(s.stats().framesSkipped).toBe(0);
  });

  it('the camera follows the interpolated yaw and pitch of the player view', () => {
    const s = scene();
    const f = s.advance(viewOf(0, [], {}, { yawDeg: 10, pitchDeg: 0 }), viewOf(1, [], {}, { yawDeg: 20, pitchDeg: 10 }), 0.5, undefined);
    expect(f?.camera.yawRad).toBeCloseTo((15 * Math.PI) / 180, 9);
    expect(f?.camera.pitchRad).toBeCloseTo((5 * Math.PI) / 180, 9);
  });
});

describe('player flash and kick (BR-AV-33, BR-AV-36, BR-AV-53; AM-SDD-AV-3)', () => {
  it('every player shot shows a flash in the first frame window of the shot, in both modes', () => {
    for (const reduced of [false, true]) {
      const s = scene(HIGH, reduced);
      let shown = 0;
      for (let shot = 0; shot < 10; shot += 1) {
        const t = 10 + shot * 6;
        s.queue([fired(t, shot, 'player')]);
        // The real engine: the step t emits tick t and builds the view with tick t + 1.
        const f = s.advance(viewOf(t), viewOf(t + 1), 0.4, undefined);
        expect(f?.viewModel.flash.visible).toBe(true);
        if (f?.viewModel.flash.visible === true) shown += 1;
        s.confirm(f?.seq ?? -1);
      }
      expect(shown).toBe(10);
    }
  });

  it('reduced motion draws the player flash at half size with no spin, normal mode jitters 0.85 to 1.15', () => {
    const rm = scene(HIGH, true);
    rm.queue([fired(10, 1, 'player')]);
    const a = rm.advance(viewOf(10), viewOf(11), 0.5, undefined);
    expect(a?.viewModel.flash.scale).toBe(ACTOR_CONFIG.FLASH_SIZE_RM_M);
    expect(a?.viewModel.flash.spinRad).toBe(0);
    const normal = scene();
    normal.queue([fired(10, 1, 'player')]);
    const b = normal.advance(viewOf(10), viewOf(11), 0.5, undefined);
    const scale = b?.viewModel.flash.scale ?? 0;
    expect(scale).toBeGreaterThanOrEqual(ACTOR_CONFIG.FLASH_SIZE_M * 0.85);
    expect(scale).toBeLessThanOrEqual(ACTOR_CONFIG.FLASH_SIZE_M * 1.15);
    expect(ACTOR_CONFIG.FLASH_SIZE_RM_M).toBeLessThan(ACTOR_CONFIG.FLASH_SIZE_M);
  });

  it('the flash ends after 3 ticks once confirmed', () => {
    const s = scene();
    s.queue([fired(10, 1, 'player')]);
    const f1 = s.advance(viewOf(10), viewOf(11), 1, undefined);
    expect(f1?.viewModel.flash.visible).toBe(true);
    s.confirm(f1?.seq ?? -1);
    const f2 = s.advance(viewOf(11), viewOf(12), 1, undefined);
    expect(f2?.viewModel.flash.visible).toBe(true);
    const f3 = s.advance(viewOf(12), viewOf(13), 1, undefined);
    expect(f3?.viewModel.flash.visible).toBe(false);
  });

  it('a slow frame still draws a flash older than 3 ticks once, and a missing confirm keeps it until age 12 (T-AV-76, T-AV-77, T-AV-133)', () => {
    const s = scene();
    s.queue([fired(10, 1, 'player')]);
    // A catch-up frame: the view jumped 5 steps; display lands at curr.tick, age 5 at the shot.
    const f = s.advance(viewOf(10), viewOf(15), 1, undefined);
    expect(f?.viewModel.flash.visible).toBe(true);
    // The adapter threw before confirming: the next frame still carries it.
    const g = s.advance(viewOf(15), viewOf(16), 1, undefined);
    expect(g?.viewModel.flash.visible).toBe(true);
    s.confirm(g?.seq ?? -1);
    const h = s.advance(viewOf(16), viewOf(17), 1, undefined);
    expect(h?.viewModel.flash.visible).toBe(false);
    // Hard cap: never confirmed, gone at age 12.
    const t = scene();
    t.queue([fired(10, 1, 'player')]);
    t.advance(viewOf(10), viewOf(11), 1, undefined);
    const late = t.advance(viewOf(20), viewOf(21), 1, undefined);
    expect(late?.viewModel.flash.visible).toBe(true);
    const gone = t.advance(viewOf(21), viewOf(22), 1, undefined);
    expect(gone?.viewModel.flash.visible).toBe(false);
  });

  it('confirm accepts only the latest seq', () => {
    const s = scene();
    s.queue([fired(10, 1, 'player')]);
    const first = s.advance(viewOf(10), viewOf(11), 1, undefined);
    const firstSeq = first?.seq ?? -1;
    s.advance(viewOf(10), viewOf(11), 1, undefined);
    s.confirm(firstSeq);
    const after = s.advance(viewOf(14), viewOf(15), 1, undefined);
    expect(after?.viewModel.flash.visible).toBe(true);
    s.confirm(after?.seq ?? -1);
    s.confirm(Number.NaN);
    s.confirm(-5);
  });

  it('no flash while scoped or dead, and the first-person weapon is hidden then (BR-AV-30)', () => {
    const s = scene();
    s.queue([fired(10, 1, 'player')]);
    const scoped = s.advance(viewOf(10, [], {}, { scoped: true }), viewOf(11, [], {}, { scoped: true }), 1, undefined);
    expect(scoped?.viewModel.visible).toBe(false);
    expect(scoped?.viewModel.flash.visible).toBe(false);
    const dead = s.advance(viewOf(10, [], {}, { alive: false }), viewOf(11, [], {}, { alive: false }), 1, undefined);
    expect(dead?.viewModel.visible).toBe(false);
  });

  it('a player ShotFired kicks the weapon and a dry fire twitches it', () => {
    const s = scene();
    s.queue([fired(10, 1, 'player')]);
    const f = s.advance(viewOf(10), viewOf(11), 0, undefined);
    const rest = ACTOR_CONFIG.WEAPONS[0]?.rest.z ?? 0;
    expect(f?.viewModel.z).toBeGreaterThan(rest);
    const t = scene();
    t.queue([{ type: 'WeaponEvent', tick: 10, entityId: 'player', kind: 'empty' }]);
    const g = t.advance(viewOf(10), viewOf(11), 0, undefined);
    expect(g?.viewModel.z).toBeGreaterThan(rest);
  });

  it('a bot WeaponEvent empty does not twitch the player weapon', () => {
    const s = scene();
    s.queue([{ type: 'WeaponEvent', tick: 10, entityId: 'bot-01', kind: 'empty' }]);
    const g = s.advance(viewOf(10), viewOf(11), 0, undefined);
    expect(g?.viewModel.z).toBe(ACTOR_CONFIG.WEAPONS[0]?.rest.z);
  });
});

describe('bot flashes and routing (BR-AV-40, BR-AV-41, BR-AV-67; SD-AV-7; T-AV-36 to T-AV-39, T-AV-123)', () => {
  const two: readonly BotSpec[] = [{ id: 'bot-01', x: 0 }, { id: 'bot-02', x: 3 }];

  it('a bot shot shows a flash at the rig muzzle of the bound bot', () => {
    const s = scene();
    s.queue([fired(10, 1, 'bot-02')]);
    const f = s.advance(viewOf(10, two), viewOf(11, two), 1, undefined);
    const flash = f?.botFlashes.find((q) => q.visible);
    expect(flash).toBeDefined();
    const rig = f?.bots[1];
    expect(Math.abs((flash?.x ?? 0) - (rig?.x ?? 0))).toBeLessThan(0.7);
    expect(flash?.y).toBeCloseTo(1.05, 9);
  });

  it('no flash for a dead or hidden bot, none for an unknown shooter (counted unbound)', () => {
    const s = scene();
    s.queue([fired(10, 1, 'stranger'), fired(10, 2, 'bot-01')]);
    const dead: readonly BotSpec[] = [{ id: 'bot-01', alive: false }];
    const f = s.advance(viewOf(10, dead), viewOf(11, dead), 1, undefined);
    expect(f?.botFlashes.some((q) => q.visible)).toBe(false);
    expect(s.stats().eventsUnbound).toBe(1);
  });

  it('reduced motion starts at most one flash per 20 ticks per bot; normal mode flashes every shot', () => {
    const rm = scene(HIGH, true);
    const normal = scene(HIGH, false);
    const batch: Record<string, unknown>[] = [];
    for (let i = 0; i < 6; i += 1) batch.push(fired(10 + i, i, 'bot-01'));
    rm.queue(batch);
    normal.queue(batch);
    const a = rm.advance(viewOf(10), viewOf(16), 1, undefined);
    const b = normal.advance(viewOf(10), viewOf(16), 1, undefined);
    expect(a?.botFlashes.filter((q) => q.visible).length).toBe(1);
    expect(b?.botFlashes.filter((q) => q.visible).length).toBeGreaterThan(1);
    rm.queue([fired(30, 9, 'bot-01')]);
    const c = rm.advance(viewOf(30), viewOf(31), 1, undefined);
    expect(c?.botFlashes.some((q) => q.visible)).toBe(true);
  });

  it('a shooter id equal to the player id is the player even if a bot carries the same id', () => {
    const s = scene();
    const clash: readonly BotSpec[] = [{ id: 'player' }];
    s.queue([fired(10, 1, 'player')]);
    const f = s.advance(viewOf(10, clash), viewOf(11, clash), 1, undefined);
    expect(f?.viewModel.flash.visible).toBe(true);
    expect(f?.botFlashes.some((q) => q.visible)).toBe(false);
  });

  it('duplicate roster ids route to the first and are counted, unusable ids are counted and unbound', () => {
    const s = scene();
    const dup: readonly BotSpec[] = [{ id: 'a' }, { id: 'a' }, { id: '' }];
    s.queue([fired(10, 1, 'a')]);
    const f = s.advance(viewOf(10, dup), viewOf(11, dup), 1, undefined);
    expect(s.stats().rosterDuplicates).toBe(1);
    expect(s.stats().idsUnusable).toBe(1);
    expect(f?.botFlashes.filter((q) => q.visible).length).toBe(1);
  });

  it('hostile ids that look like inherited names route by === only', () => {
    const s = scene();
    const names = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf'];
    const specs: BotSpec[] = names.map((id) => ({ id }));
    s.queue([fired(10, 1, 'constructor'), fired(10, 2, '__proto__')]);
    const f = s.advance(viewOf(10, specs), viewOf(11, specs), 1, undefined);
    expect(f?.botFlashes.filter((q) => q.visible).length).toBe(2);
    expect(s.stats().eventsUnbound).toBe(0);
  });

  it('21 bots draw 20 and count the extra one', () => {
    const s = scene();
    const many: BotSpec[] = [];
    for (let k = 0; k < 21; k += 1) many.push({ id: 'b' + String(k), x: k });
    const f = s.advance(viewOf(0, many), viewOf(1, many), 1, undefined);
    expect(f?.bots.filter((b) => b.visible).length).toBe(20);
    expect(s.stats().botsOverCap).toBe(1);
  });

  it('a bot with a bad position is hidden and counted while the others draw', () => {
    const s = scene();
    const mixed: Record<string, unknown>[] = bots([{ id: 'a' }, { id: 'b', x: 2 }]);
    mixed[0] = { ...mixed[0], pos: v3(Number.NaN, 0, 0) };
    const f = s.advance(viewOf(0, [], { bots: mixed }), viewOf(1, [], { bots: mixed }), 1, undefined);
    expect(f?.bots[0]?.visible).toBe(false);
    expect(f?.bots[1]?.visible).toBe(true);
    expect(s.stats().botsUnusable).toBeGreaterThan(0);
  });
});

describe('marks (BR-AV-42 to BR-AV-44, BR-AV-52; T-AV-40 to T-AV-44, T-AV-74, T-AV-75, T-AV-84)', () => {
  it('a ShotImpact adds a mark and raises the version; the frame carries the store buffer', () => {
    const s = scene();
    const first = s.advance(viewOf(0), viewOf(1), 1, undefined);
    const v0 = first?.marks.version ?? -1;
    s.queue([impact(1, 7)]);
    const f = s.advance(viewOf(1), viewOf(2), 1, undefined);
    expect(f?.marks.count).toBe(1);
    expect(f?.marks.version).toBe(v0 + 1);
    expect(f?.marks.matrices[13]).toBeCloseTo(2.012, 5);
    const g = s.advance(viewOf(2), viewOf(3), 1, undefined);
    expect(g?.marks.version).toBe(v0 + 1);
  });

  it('a bad normal adds no mark and is counted as ignored (BR-AV-43)', () => {
    const s = scene();
    s.queue([impact(1, 7, v3(0, 0, 0), v3(0, 0, 0)), impact(1, 8, v3(0, 0, 0), v3(0, Number.NaN, 0))]);
    const f = s.advance(viewOf(1), viewOf(2), 1, undefined);
    expect(f?.marks.count).toBe(0);
    expect(s.stats().marksIgnored).toBe(2);
    expect(s.stats().eventsIgnored).toBe(2);
  });

  it('an impact that shares a shot id with a hit of the same consume is suppressed (BR-AV-52)', () => {
    const s = scene();
    s.queue([hit(1, 5, 'bot-01'), impact(1, 5), impact(1, 6)]);
    const f = s.advance(viewOf(1), viewOf(2), 1, undefined);
    expect(f?.marks.count).toBe(1);
    expect(s.stats().marksSuppressed).toBe(1);
  });

  it('a pair separated by more than 16 hits is the documented miss', () => {
    const s = scene();
    const batch: Record<string, unknown>[] = [hit(1, 500, 'bot-01')];
    for (let i = 0; i < 17; i += 1) batch.push(hit(1, 600 + i, 'bot-01'));
    batch.push(impact(1, 500));
    s.queue(batch);
    const f = s.advance(viewOf(1), viewOf(2), 1, undefined);
    expect(f?.marks.count).toBe(1);
    expect(s.stats().marksSuppressed).toBe(0);
  });

  it('a hostile batch of 4,096 alternating hit and impact events is suppressed pairwise inside the hang guard', { timeout: 2000 }, () => {
    const s = scene();
    const batch: Record<string, unknown>[] = [];
    for (let i = 0; i < 2048; i += 1) {
      batch.push(hit(1, i, 'bot-01'));
      batch.push(impact(1, i));
    }
    s.queue(batch);
    s.advance(viewOf(1), viewOf(2), 1, undefined);
    expect(s.stats().marksSuppressed).toBe(2048);
    expect(s.stats().marksLive).toBe(0);
  });

  it('the ring keeps the newest 64 marks and a density change shrinks it keeping the newest (BR-AV-44, BR-AV-46)', () => {
    const s = scene();
    const batch: Record<string, unknown>[] = [];
    for (let i = 0; i < 70; i += 1) batch.push(impact(1, 100 + i, v3(i, 0, 0)));
    s.queue(batch);
    const f = s.advance(viewOf(1), viewOf(2), 1, undefined);
    expect(f?.marks.count).toBe(64);
    s.applyQuality({ effectDensity: 0.35, advancedEffects: true });
    const g = s.advance(viewOf(2), viewOf(3), 1, undefined);
    expect(g?.marks.count).toBe(22);
    expect(g?.marks.matrices[21 * 16 + 12]).toBeCloseTo(69, 5);
    s.applyQuality({ effectDensity: 0, advancedEffects: false });
    expect(s.advance(viewOf(3), viewOf(4), 1, undefined)?.marks.count).toBe(8);
  });
});

describe('admission window and queue (BR-AV-49 to BR-AV-51; T-AV-52 to T-AV-54, T-AV-70 to T-AV-73)', () => {
  it('admits tick - 8 to tick - 1 and counts the rest as future or stale', () => {
    const s = scene();
    s.queue([impact(100, 1), impact(99, 2), impact(92, 3), impact(91, 4), impact(101, 5)]);
    const f = s.advance(viewOf(99), viewOf(100), 1, undefined);
    expect(f?.marks.count).toBe(2);
    const stats = s.stats();
    expect(stats.eventsFuture).toBe(2);
    expect(stats.eventsStale).toBe(1);
    expect(stats.eventsApplied).toBe(2);
    expect(s.pendingCount()).toBe(0);
  });

  it('known unused types are skipped without a count, unknown and malformed events are counted', () => {
    const s = scene();
    s.queue([
      { type: 'Footstep', tick: 1, entityId: 'x', pos: v3(0, 0, 0) },
      { type: 'RoundEnded', tick: 1 },
      { type: 'Mystery' },
      null,
      fired(-1, 1, 'bot-01'),
    ]);
    expect(s.stats().eventsIgnored).toBe(3);
    expect(s.pendingCount()).toBe(0);
  });

  it('a non-list batch is ignored once and counted; a revoked proxy never throws', () => {
    const s = scene();
    s.queue(5);
    s.queue(null);
    const revoked = Proxy.revocable([], {});
    revoked.revoke();
    s.queue(revoked.proxy);
    expect(s.stats().eventsIgnored).toBe(3);
  });

  it('the pending queue is bounded at 4,096: the oldest are dropped and counted, the over-long batch reads the newest 4,096', () => {
    const s = scene();
    const batch: Record<string, unknown>[] = [];
    for (let i = 0; i < 5000; i += 1) batch.push(fired(10, i, 'bot-01'));
    s.queue(batch);
    expect(s.pendingCount()).toBe(4096);
    expect(s.stats().eventsOverCap).toBe(904);
    s.queue([fired(10, 1, 'bot-01'), fired(10, 2, 'bot-01')]);
    expect(s.pendingCount()).toBe(4096);
    expect(s.stats().eventsDropped).toBe(2);
  });

  it('a sparse proxy that reports a huge length reads at most 4,096 elements', { timeout: 2000 }, () => {
    const s = scene();
    let reads = 0;
    const huge = new Proxy([], {
      get(target, key) {
        if (key === 'length') return 1e9;
        reads += 1;
        return Reflect.get(target, key);
      },
    });
    s.queue(huge);
    expect(reads).toBeLessThanOrEqual(4096);
    expect(s.stats().eventsOverCap).toBe(1e9 - 4096);
  });

  it('onEvents only queues; effects appear in advance, and a skipped frame keeps the queue (BR-AV-51)', () => {
    const s = scene();
    s.queue([impact(5, 1)]);
    expect(s.stats().marksLive).toBe(0);
    s.advance(null, null, 1, undefined);
    expect(s.pendingCount()).toBe(1);
    expect(s.advance(viewOf(5), viewOf(6), 1, undefined)?.marks.count).toBe(1);
  });
});

describe('resets (BR-AV-03, BR-AV-70; T-AV-04, T-AV-05, T-AV-83)', () => {
  it('reset() clears state and the queue and is not a frame', () => {
    const s = scene();
    s.queue([impact(5, 1)]);
    s.advance(viewOf(5), viewOf(6), 1, undefined);
    s.queue([impact(6, 2)]);
    s.reset();
    expect(s.pendingCount()).toBe(0);
    expect(s.stats().marksLive).toBe(0);
    expect(s.stats().resets).toBe(1);
    expect(s.stats().framesApplied).toBe(1);
  });

  it('a tick regress is a backstop reset that keeps the pending queue; old-round events are rejected as future', () => {
    const s = scene();
    walk(s, 500, 505);
    s.queue([impact(499, 1)]);
    s.queue([impact(2, 9)]);
    const f = s.advance(viewOf(2), viewOf(3), 1, undefined);
    expect(s.stats().resets).toBe(1);
    expect(f?.marks.count).toBe(1);
    expect(s.stats().eventsFuture).toBe(1);
  });

  it('a roster id or length change is a new round', () => {
    const s = scene();
    walk(s, 1, 3, [{ id: 'a' }]);
    s.advance(viewOf(3, [{ id: 'a' }]), viewOf(4, [{ id: 'b' }]), 1, undefined);
    expect(s.stats().resets).toBe(1);
    s.advance(viewOf(4, [{ id: 'b' }]), viewOf(5, [{ id: 'b' }, { id: 'c' }]), 1, undefined);
    expect(s.stats().resets).toBe(2);
  });

  it('prev after curr is a reset and draws curr', () => {
    const s = scene();
    walk(s, 1, 3);
    const f = s.advance(viewOf(50), viewOf(4), 1, undefined);
    expect(f).not.toBeNull();
    expect(s.stats().resets).toBe(1);
  });

  it('a reset snaps every pose: no walk bob and no fall left over', () => {
    const s = scene();
    const alive: readonly BotSpec[] = [{ id: 'a', alive: true }];
    const dead: readonly BotSpec[] = [{ id: 'a', alive: false }];
    walk(s, 1, 3, alive);
    s.queue([killed(3, 'a')]);
    walk(s, 4, 20, dead);
    s.reset();
    const f = s.advance(viewOf(0, alive), viewOf(1, alive), 1, undefined);
    expect(f?.bots[0]?.fallRad).toBe(0);
  });
});

describe('deaths and the Ended phase (BR-AV-08, BR-AV-16 to BR-AV-19; T-AV-63 to T-AV-66, T-AV-121)', () => {
  const alive: readonly BotSpec[] = [{ id: 'a' }];
  const dead: readonly BotSpec[] = [{ id: 'a', alive: false }];

  it('an EntityKilled starts the fall at the event tick and spawns death dust when advanced effects are on', () => {
    const s = scene();
    walk(s, 1, 9, alive);
    s.queue([killed(9, 'a')]);
    const f = s.advance(viewOf(9, dead), viewOf(10, dead), 1, undefined);
    expect(f?.bots[0]?.fallRad).toBeGreaterThan(0);
    expect(f?.particles.count).toBe(ACTOR_CONFIG.DEATH_DUST_COUNT);
  });

  it('no particles unless advancedEffects is exactly true (BR-AV-47)', () => {
    for (const flag of [false, 'true', 1, null, undefined]) {
      const s = scene({ effectDensity: 1, advancedEffects: flag });
      walk(s, 1, 9, alive);
      s.queue([killed(9, 'a'), impact(9, 3)]);
      const f = s.advance(viewOf(9, dead), viewOf(10, dead), 1, undefined);
      expect(f?.particles.count).toBe(0);
    }
  });

  it('turning advanced effects off clears live particles on the next frame, also while paused (BR-AV-46)', () => {
    const s = scene();
    walk(s, 1, 9, alive);
    s.queue([killed(9, 'a')]);
    const f = s.advance(viewOf(9, dead), viewOf(10, dead), 1, undefined);
    expect(f?.particles.count).toBeGreaterThan(0);
    s.applyQuality({ effectDensity: 1, advancedEffects: false });
    const g = s.advance(viewOf(9, dead), viewOf(10, dead), 1, undefined);
    expect(g?.particles.count).toBe(0);
  });

  it('in Ended the display keeps advancing so the decisive fall completes and a flash expires (D-AV-16)', () => {
    const s = scene();
    walk(s, 1, 9, alive);
    s.queue([killed(9, 'a'), fired(9, 4, 'player')]);
    const ended = (t: number): Record<string, unknown> => viewOf(t, dead, { phase: 'Ended' });
    let f = s.advance(ended(9), ended(10), 1, 16);
    s.confirm(f?.seq ?? -1);
    let shown = f?.bots[0]?.fallRad ?? 0;
    for (let i = 0; i < 80; i += 1) {
      f = s.advance(ended(10), ended(10), 1, 16);
      s.confirm(f?.seq ?? -1);
      expect(f?.bots[0]?.fallRad ?? 0).toBeGreaterThanOrEqual(shown);
      shown = f?.bots[0]?.fallRad ?? 0;
    }
    expect(shown).toBeCloseTo(Math.PI / 2, 9);
    expect(f?.viewModel.flash.visible).toBe(false);
  });

  it('after 120 presented ticks no effect is alive and two further syncs return equal frames (T-AV-121)', () => {
    const s = scene();
    walk(s, 1, 9, alive);
    s.queue([killed(9, 'a'), impact(9, 6)]);
    const ended = (t: number): Record<string, unknown> => viewOf(t, dead, { phase: 'Ended' });
    s.advance(ended(9), ended(10), 1, 100);
    for (let i = 0; i < 40; i += 1) s.advance(ended(10), ended(10), 1, 100);
    const a = s.advance(ended(10), ended(10), 1, 100);
    const first = a === null ? [] : allNumbers(a).slice(2);
    const b = s.advance(ended(10), ended(10), 1, 100);
    expect(b === null ? [] : allNumbers(b).slice(2)).toEqual(first);
    expect(b?.particles.count).toBe(0);
  });

  it('a missing presentationDtMs advances one tick per call in Ended', () => {
    const s = scene();
    const ended = (t: number): Record<string, unknown> => viewOf(t, dead, { phase: 'Ended' });
    walk(s, 1, 9, alive);
    s.queue([killed(9, 'a')]);
    s.advance(ended(9), ended(10), 1, undefined);
    let fall = 0;
    for (let i = 0; i < 30; i += 1) fall = s.advance(ended(10), ended(10), 1, undefined)?.bots[0]?.fallRad ?? 0;
    expect(fall).toBeGreaterThan(0);
  });
});

describe('quality and reduced motion (BR-AV-46, BR-AV-47; T-AV-47 to T-AV-50)', () => {
  it('an invalid density counts as 1 and a non-boolean reduced-motion value counts as false', () => {
    const s = scene({ effectDensity: Number.NaN, advancedEffects: true });
    const batch: Record<string, unknown>[] = [];
    for (let i = 0; i < 70; i += 1) batch.push(impact(1, i));
    s.queue(batch);
    expect(s.advance(viewOf(1), viewOf(2), 1, undefined)?.marks.count).toBe(64);
    s.setReducedMotion('true');
    s.queue([fired(10, 1, 'player')]);
    const f = s.advance(viewOf(10), viewOf(11), 1, undefined);
    expect(f?.viewModel.flash.scale).toBeGreaterThan(ACTOR_CONFIG.FLASH_SIZE_RM_M);
    s.setReducedMotion(true);
    s.queue([fired(14, 2, 'player')]);
    const g = s.advance(viewOf(14), viewOf(15), 1, undefined);
    expect(g?.viewModel.flash.scale).toBe(ACTOR_CONFIG.FLASH_SIZE_RM_M);
  });

  it('the Low profile keeps the player flash and the weapon (the player is never shed)', () => {
    const s = scene(LOW);
    s.queue([fired(10, 1, 'player')]);
    const f = s.advance(viewOf(10), viewOf(11), 1, undefined);
    expect(f?.viewModel.visible).toBe(true);
    expect(f?.viewModel.flash.visible).toBe(true);
  });
});

describe('stats and lifetime (SDD-AV-3, GT-AV-12; T-AV-9, T-AV-135)', () => {
  it('stats returns a fresh record of the 20 pinned numbers and writing to it changes nothing', () => {
    const s = scene();
    const names = [
      'framesApplied', 'framesSkipped', 'resets', 'eventsApplied', 'eventsIgnored', 'eventsFuture',
      'eventsStale', 'eventsDropped', 'eventsOverCap', 'eventsUnbound', 'marksIgnored',
      'marksSuppressed', 'botsOverCap', 'botsUnusable', 'idsUnusable', 'rosterDuplicates',
      'disposeFaults', 'marksLive', 'flashesLive', 'particlesLive',
    ];
    const a = s.stats();
    expect(Object.keys(a).sort()).toEqual([...names].sort());
    for (const name of names) expect(Number.isInteger((a as unknown as Record<string, number>)[name])).toBe(true);
    (a as unknown as Record<string, number>)['framesApplied'] = 99;
    expect(s.stats().framesApplied).toBe(0);
    expect(s.stats()).not.toBe(s.stats());
  });

  it('after dispose every method is a no-op and counters do not change', () => {
    const s = scene();
    s.advance(viewOf(0), viewOf(1), 1, undefined);
    s.dispose();
    const before = s.stats();
    s.queue([impact(1, 1)]);
    s.reset();
    s.applyQuality(LOW);
    s.setReducedMotion(true);
    s.confirm(1);
    expect(s.advance(viewOf(1), viewOf(2), 1, undefined)).toBeNull();
    expect(s.stats()).toEqual(before);
    s.dispose();
  });

  it('noteDisposeFaults adds to the counter', () => {
    const s = scene();
    s.noteDisposeFaults(3);
    expect(s.stats().disposeFaults).toBe(3);
  });
});

describe('totality and output finiteness (SEC-AV-01, SEC-AV-04; T-AV-100, T-AV-104)', () => {
  function rng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
      return a / 4294967296;
    };
  }

  const NUMBERS: readonly unknown[] = [0, -0, 1, -1, 0.5, 1e-320, 1e308, -1e308, Infinity, -Infinity, Number.NaN, 999.9, 1000, 1000.1, 2 ** 53, '5', null, undefined, true, {}];

  it('20,000 seeded hostile calls never throw and every number of every frame is finite and within 1,000 m', () => {
    const next = rng(20260604);
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T;
    const s = scene();
    let frames = 0;
    let evaluated = 0;
    for (let i = 0; i < 20000; i += 1) {
      const specs: BotSpec[] = [];
      const n = Math.floor(next() * 4);
      for (let k = 0; k < n; k += 1) specs.push({ id: pick(['a', 'b', '', '__proto__', 'x'.repeat(65)]), alive: next() < 0.8, state: pick(['Patrol', 'Engage', 'Dead', 'X']) });
      const mk = (t: number): Record<string, unknown> => {
        const view = viewOf(t, specs, { phase: pick(['Combat', 'Ended', 'Countdown', 'Bad']) });
        const list = view['bots'] as Record<string, unknown>[];
        for (const b of list) {
          if (next() < 0.2) b['pos'] = v3(pick(NUMBERS) as number, pick(NUMBERS) as number, pick(NUMBERS) as number);
          if (next() < 0.2) b['facing'] = v3(pick(NUMBERS) as number, 0, pick(NUMBERS) as number);
        }
        const p = view['player'] as Record<string, unknown>;
        if (next() < 0.2) p['yawDeg'] = pick(NUMBERS);
        if (next() < 0.2) p['eye'] = v3(pick(NUMBERS) as number, 1, 0);
        if (next() < 0.1) p['activeSlot'] = pick(NUMBERS);
        return view;
      };
      const tick = Math.floor(next() * 40);
      const events: unknown[] = [];
      const m = Math.floor(next() * 5);
      for (let k = 0; k < m; k += 1) {
        const kind = Math.floor(next() * 6);
        const t = tick - Math.floor(next() * 10);
        if (kind === 0) events.push(fired(t, Math.floor(next() * 50), pick(['player', 'a', 'b', 'zz'])));
        else if (kind === 1) events.push(hit(t, Math.floor(next() * 50), pick(['player', 'a'])));
        else if (kind === 2) events.push(impact(t, Math.floor(next() * 50), v3(pick(NUMBERS) as number, 0, 0), v3(0, pick(NUMBERS) as number, 0)));
        else if (kind === 3) events.push(killed(t, pick(['a', 'b'])));
        else if (kind === 4) events.push({ type: pick(['WeaponEvent', 'Footstep', 5, null]), tick: t, entityId: 'player', kind: 'empty' });
        else events.push(pick([null, 5, 'x', {}]));
      }
      expect(() => s.queue(events)).not.toThrow();
      let frame: ActorFrame | null = null;
      expect(() => {
        frame = s.advance(mk(Math.max(0, tick - 1)), mk(tick), pick(NUMBERS), pick(NUMBERS));
      }).not.toThrow();
      if (next() < 0.05) s.reset();
      if (next() < 0.05) s.applyQuality({ effectDensity: pick(NUMBERS), advancedEffects: pick([true, false, 1]) });
      if (frame !== null) {
        const f: ActorFrame = frame;
        for (const value of allNumbers(f)) {
          expect(Number.isFinite(value)).toBe(true);
          evaluated += 1;
        }
        for (const b of f.bots) if (b.visible) expect(Math.abs(b.x) <= ACTOR_CONFIG.MAX_COORD_M + 1 && Math.abs(b.z) <= ACTOR_CONFIG.MAX_COORD_M + 1).toBe(true);
        s.confirm(f.seq);
        frames += 1;
      }
    }
    expect(frames).toBeGreaterThan(5000);
    expect(evaluated).toBeGreaterThan(500000);
    const stats = s.stats();
    for (const value of Object.values(stats)) expect(Number.isInteger(value) && value >= 0).toBe(true);
  }, 30000);

  it('hang guard: 2,000 advance calls of a full 20-bot scene with every pool busy', { timeout: 2000 }, () => {
    const s = scene();
    const specs: BotSpec[] = [];
    for (let k = 0; k < 20; k += 1) specs.push({ id: 'b' + String(k), x: k, state: k % 2 === 0 ? 'Engage' : 'Patrol' });
    for (let t = 1; t <= 2000; t += 1) {
      s.queue([fired(t - 1, t, 'b' + String(t % 20)), impact(t - 1, t + 100000), killed(t - 1, 'b' + String((t + 3) % 20))]);
      s.advance(viewOf(t - 1, specs), viewOf(t, specs), 0.5, 16);
    }
    expect(s.stats().framesApplied).toBe(2000);
  });
});
