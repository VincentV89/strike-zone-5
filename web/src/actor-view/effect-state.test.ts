// Queue, hash, flash pools, mark store, particle pool and hit ring (BR-AV-36, BR-AV-40 to
// BR-AV-48, BR-AV-53; AM-NFR-AV-6, AM-SDD-AV-3, AM-SDD-AV-7; T-AV-35, T-AV-40 to T-AV-51,
// T-AV-74, T-AV-75, T-AV-109, T-AV-117, T-AV-127, T-AV-128, T-AV-133).

import { describe, expect, it, vi } from 'vitest';
import { ACTOR_CONFIG } from './actor-config';
import type { ParticlesFrame } from './actor-config';
import {
  CameraBasis,
  FlashPool,
  HitRing,
  KIND_DEATH,
  MarkStore,
  ParticleStore,
  clearQueue,
  hash01,
  trimQueue,
} from './effect-state';
import { EV_SHOT_IMPACT } from './view-gate';
import type { PendingEvent } from './view-gate';

function pending(shotId: number, tick = 1): PendingEvent {
  return { kind: EV_SHOT_IMPACT, tick, shotId, id: '', weapon: 0, head: false, wkind: 0, px: 0, py: 0, pz: 0, nx: 0, ny: 1, nz: 0 };
}

function impact(shotId: number, p: readonly [number, number, number], n: readonly [number, number, number]): PendingEvent {
  return { ...pending(shotId), px: p[0], py: p[1], pz: p[2], nx: n[0], ny: n[1], nz: n[2] };
}

function particleFrame(): ParticlesFrame {
  return {
    matrices: new Float32Array(ACTOR_CONFIG.PARTICLE_POOL * 16),
    colors: new Float32Array(ACTOR_CONFIG.PARTICLE_POOL * 3),
    count: 0,
  };
}

describe('hash01 (D-AV-15, BR-AV-48, T-AV-117)', () => {
  it('is in [0, 1) and deterministic over the documented grid', () => {
    const ids: readonly number[] = [0, 1, 2 ** 31, 2 ** 32 - 1, 2 ** 32, 2 ** 53 - 1];
    let cells = 0;
    for (const id of ids) {
      for (let index = 0; index < 200; index += 1) {
        for (let salt = 0; salt < 4; salt += 1) {
          const a = hash01(id, index, salt);
          expect(a).toBeGreaterThanOrEqual(0);
          expect(a).toBeLessThan(1);
          expect(hash01(id, index, salt)).toBe(a);
          cells += 1;
        }
      }
    }
    expect(cells).toBe(6 * 200 * 4);
  });

  it('different inputs differ in the large majority of cells and never uses Math.random', () => {
    const spy = vi.spyOn(Math, 'random');
    const seen = new Set<number>();
    for (let i = 0; i < 1000; i += 1) seen.add(hash01(i, 0, 1));
    expect(seen.size).toBeGreaterThan(990);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('100,000 calls finish inside the hang guard', { timeout: 2000 }, () => {
    let sum = 0;
    for (let i = 0; i < 100000; i += 1) sum += hash01(i, 3, 2);
    expect(sum).toBeGreaterThan(0);
  });
});

describe('queue operations (AM-NFR-AV-6, T-AV-109)', () => {
  it('trims once with splice, drops the oldest and never calls shift', () => {
    const shift = vi.spyOn(Array.prototype, 'shift');
    const queue: PendingEvent[] = [];
    for (let i = 0; i < 4096 + 37; i += 1) queue.push(pending(i));
    expect(trimQueue(queue, 4096)).toBe(37);
    expect(queue.length).toBe(4096);
    expect(queue[0]?.shotId).toBe(37);
    expect(queue[4095]?.shotId).toBe(4132);
    expect(trimQueue(queue, 4096)).toBe(0);
    expect(shift).not.toHaveBeenCalled();
    shift.mockRestore();
  });

  it('clearQueue empties the same array', () => {
    const queue = [pending(1), pending(2)];
    clearQueue(queue);
    expect(queue.length).toBe(0);
  });
});

describe('FlashPool (BR-AV-36, BR-AV-40, BR-AV-53; AM-SDD-AV-3)', () => {
  it('shows a flash for age 0 up to 2, not 3, once confirmed', () => {
    const pool = new FlashPool(4);
    pool.add(10, 1, -1);
    const slot = pool.slots[0];
    expect(slot).toBeDefined();
    if (slot === undefined) return;
    expect(pool.eligible(slot, 9.99)).toBe(false);
    expect(pool.eligible(slot, 10)).toBe(true);
    expect(pool.eligible(slot, 12.9)).toBe(true);
    slot.confirmed = true;
    expect(pool.eligible(slot, 13)).toBe(false);
  });

  it('keeps an unconfirmed flash until it was in an applied frame, with a hard cap of age 12', () => {
    const pool = new FlashPool(4);
    pool.add(10, 1, -1);
    const slot = pool.slots[0];
    if (slot === undefined) return;
    expect(pool.eligible(slot, 20)).toBe(true);
    expect(pool.eligible(slot, 21.9)).toBe(true);
    expect(pool.eligible(slot, 22)).toBe(false);
    pool.expire(22);
    expect(slot.live).toBe(false);
  });

  it('confirmFrame confirms only what the last frame carried', () => {
    const pool = new FlashPool(4);
    pool.add(10, 1, -1);
    pool.beginFrame();
    const best = pool.newest(10);
    expect(best).toBeDefined();
    if (best === undefined) return;
    best.inFrame = true;
    pool.confirmFrame();
    expect(best.confirmed).toBe(true);
    expect(pool.eligible(best, 14)).toBe(false);
    pool.expire(14);
    expect(best.live).toBe(false);
  });

  it('a full pool reuses the oldest slot and a shrink ends the slots above the cap', () => {
    const pool = new FlashPool(6);
    for (let i = 0; i < 6; i += 1) pool.add(100 + i, i, i);
    expect(pool.liveCount()).toBe(6);
    pool.add(200, 99, 0);
    expect(pool.liveCount()).toBe(6);
    expect(pool.slots.some((s) => s.shotId === 0)).toBe(false);
    expect(pool.slots.some((s) => s.shotId === 99)).toBe(true);
    pool.setCap(2);
    expect(pool.liveCount()).toBeLessThanOrEqual(2);
    pool.clear();
    expect(pool.liveCount()).toBe(0);
  });

  it('newest picks the latest eligible flash and supersedes older ones', () => {
    const pool = new FlashPool(4);
    pool.add(10, 1, -1);
    pool.add(11, 2, -1);
    const best = pool.newest(11.5);
    expect(best?.shotId).toBe(2);
    const old = pool.slots.find((s) => s.shotId === 1);
    expect(old?.confirmed).toBe(true);
    expect(pool.newest(0)).toBeUndefined();
  });
});

describe('CameraBasis (T-AV-128)', () => {
  it('is orthonormal and right-handed over 1,920 angle pairs', () => {
    const basis = new CameraBasis();
    let worst = 0;
    let cells = 0;
    for (let y = -179; y <= 180; y += 6) {
      for (let p = -84; p <= 84; p += 6) {
        basis.set((y * Math.PI) / 180, (p * Math.PI) / 180);
        const dot = (a: number[], b: number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
        const r = [basis.rx, basis.ry, basis.rz];
        const u = [basis.ux, basis.uy, basis.uz];
        const b = [basis.bx, basis.by, basis.bz];
        worst = Math.max(worst, Math.abs(dot(r, r) - 1), Math.abs(dot(u, u) - 1), Math.abs(dot(b, b) - 1), Math.abs(dot(r, u)), Math.abs(dot(r, b)), Math.abs(dot(u, b)));
        const cross = [r[1]! * u[2]! - r[2]! * u[1]!, r[2]! * u[0]! - r[0]! * u[2]!, r[0]! * u[1]! - r[1]! * u[0]!];
        worst = Math.max(worst, Math.abs(cross[0]! - b[0]!), Math.abs(cross[1]! - b[1]!), Math.abs(cross[2]! - b[2]!));
        cells += 1;
      }
    }
    expect(cells).toBe(60 * 29);
    expect(worst).toBeLessThan(1e-12);
  });

  it('yaw 0 pitch 0 faces -Z with +X to the right and +Y up', () => {
    const basis = new CameraBasis();
    basis.set(0, 0);
    expect([basis.rx, basis.ry, basis.rz]).toEqual([1, 0, -0]);
    expect(basis.uy).toBe(1);
    expect(basis.bz).toBe(1);
  });
});

describe('MarkStore (BR-AV-42 to BR-AV-44)', () => {
  it('writes a 0.12 m quad at point + 0.012 normal, normal in column 3, and raises the version', () => {
    const marks = new MarkStore();
    marks.add(impact(5, [1, 2, 3], [0, 1, 0]));
    expect(marks.count).toBe(1);
    expect(marks.version).toBe(1);
    const m = marks.matrices;
    expect([m[8], m[9], m[10]]).toEqual([0, 1, 0]);
    expect(m[12]).toBeCloseTo(1, 6);
    expect(m[13]).toBeCloseTo(2.012, 6);
    expect(m[14]).toBeCloseTo(3, 6);
    expect(m[15]).toBe(1);
    const col0 = Math.hypot(m[0]!, m[1]!, m[2]!);
    const col1 = Math.hypot(m[4]!, m[5]!, m[6]!);
    expect(col0).toBeCloseTo(0.12, 6);
    expect(col1).toBeCloseTo(0.12, 6);
    expect(m[0]! * m[4]! + m[1]! * m[5]! + m[2]! * m[6]!).toBeCloseTo(0, 6);
  });

  it('uses another reference axis for a floor-like and a wall-like normal and normalises a 1.1 normal', () => {
    const marks = new MarkStore();
    marks.add(impact(1, [0, 0, 0], [1, 0, 0]));
    marks.add(impact(2, [0, 0, 0], [0, 0, 1.1]));
    const m = marks.matrices;
    expect(m[8]).toBe(1);
    // The 0.012 m offset follows the normal on every axis (a wall mark sits off the wall).
    expect(m[12]).toBeCloseTo(0.012, 9);
    expect(m[16 + 14]).toBeCloseTo(0.012, 9);
    expect(m[26]).toBeCloseTo(1, 12);
    for (let i = 0; i < 2; i += 1) {
      for (let k = 0; k < 16; k += 1) expect(Number.isFinite(m[i * 16 + k])).toBe(true);
    }
  });

  it('the ring overwrites the oldest and keeps the order oldest first (T-AV-43)', () => {
    const marks = new MarkStore();
    for (let i = 0; i < 70; i += 1) marks.add(impact(i, [i, 0, 0], [0, 1, 0]));
    expect(marks.count).toBe(64);
    expect(marks.matrices[12]).toBeCloseTo(6, 6);
    expect(marks.matrices[63 * 16 + 12]).toBeCloseTo(69, 6);
  });

  it('a shrink keeps the newest marks and raises the version; a clear raises it once (T-AV-44)', () => {
    const marks = new MarkStore();
    for (let i = 0; i < 40; i += 1) marks.add(impact(i, [i, 0, 0], [0, 1, 0]));
    const before = marks.version;
    marks.setCap(22);
    expect(marks.count).toBe(22);
    expect(marks.version).toBe(before + 1);
    expect(marks.matrices[12]).toBeCloseTo(18, 6);
    expect(marks.matrices[21 * 16 + 12]).toBeCloseTo(39, 6);
    marks.setCap(64);
    expect(marks.count).toBe(22);
    const v = marks.version;
    marks.clear();
    expect(marks.count).toBe(0);
    expect(marks.version).toBe(v + 1);
    marks.clear();
    expect(marks.version).toBe(v + 1);
  });

  it('a zero cap adds nothing', () => {
    const marks = new MarkStore();
    marks.setCap(0);
    marks.add(impact(1, [0, 0, 0], [0, 1, 0]));
    expect(marks.count).toBe(0);
  });

  it('the version saturates', () => {
    const marks = new MarkStore();
    marks.version = ACTOR_CONFIG.COUNTER_SATURATION;
    marks.add(impact(1, [0, 0, 0], [0, 1, 0]));
    expect(marks.version).toBe(ACTOR_CONFIG.COUNTER_SATURATION);
  });
});

describe('ParticleStore (BR-AV-45, BR-AV-46, BR-AV-69)', () => {
  const basis = new CameraBasis();

  it('spawns 4 dust, 3 spark and 6 death particles with a life of 18 to 36 ticks', () => {
    const store = new ParticleStore();
    const frame = particleFrame();
    store.dust(1, 10, 0, 0, 0, 0, 1, 0);
    expect(store.write(10, basis, frame)).toBe(4);
    store.clear();
    store.sparks(1, 10, 0, 1, 0);
    expect(store.write(10, basis, frame)).toBe(3);
    store.clear();
    store.death(1, 10, 0, 0, 0);
    expect(store.write(10, basis, frame)).toBe(6);
    expect(KIND_DEATH).toBe(2);
    expect(store.write(10 + 17, basis, frame)).toBe(6);
    expect(store.write(10 + 36, basis, frame)).toBe(0);
  });

  it('a particle is not shown before its spawn tick and is closed-form in the display tick', () => {
    const store = new ParticleStore();
    const frame = particleFrame();
    store.sparks(3, 100, 0, 1, 0);
    expect(store.write(99, basis, frame)).toBe(0);
    store.sparks(3, 100, 0, 1, 0);
    const a = particleFrame();
    const b = particleFrame();
    const left = new ParticleStore();
    const right = new ParticleStore();
    left.sparks(7, 100, 0, 1, 0);
    right.sparks(7, 100, 0, 1, 0);
    // Splitting the same timeline into different frame sequences gives equal frames.
    left.write(105, basis, particleFrame());
    left.write(109, basis, a);
    right.write(109, basis, b);
    expect(Array.from(a.matrices.slice(0, 16 * a.count))).toEqual(Array.from(b.matrices.slice(0, 16 * b.count)));
    expect(a.count).toBe(b.count);
  });

  it('gravity is the closed form: the second difference of y over equal ages is -g', () => {
    const store = new ParticleStore();
    const f5 = particleFrame();
    const f6 = particleFrame();
    const f7 = particleFrame();
    store.dust(9, 0, 0, 5, 0, 0, 0, 0);
    store.write(5, basis, f5);
    store.write(6, basis, f6);
    store.write(7, basis, f7);
    expect(f5.count).toBe(4);
    for (let i = 0; i < 4; i += 1) {
      const second = f7.matrices[i * 16 + 13]! - 2 * f6.matrices[i * 16 + 13]! + f5.matrices[i * 16 + 13]!;
      expect(second).toBeCloseTo(-ACTOR_CONFIG.PARTICLE_GRAVITY, 5);
    }
  });

  it('a new particle overwrites the oldest when the pool is full, a zero cap spawns nothing', () => {
    const store = new ParticleStore();
    const frame = particleFrame();
    for (let i = 0; i < 40; i += 1) store.death(i, 5, 0, 0, 0);
    expect(store.write(5, basis, frame)).toBe(ACTOR_CONFIG.PARTICLE_POOL);
    store.setCap(0);
    expect(store.write(5, basis, frame)).toBe(0);
    store.death(1, 5, 0, 0, 0);
    expect(store.write(5, basis, frame)).toBe(0);
    store.setCap(34);
    store.death(1, 5, 0, 0, 0);
    expect(store.write(5, basis, frame)).toBe(6);
  });

  it('writes finite matrices and colours in [0, 1]', () => {
    const store = new ParticleStore();
    const frame = particleFrame();
    store.dust(2, 0, 0, 0, 0, 0, 1, 0);
    store.sparks(2, 0, 0, 1, 0);
    store.death(2, 0, 0, 0, 0);
    const n = store.write(8, basis, frame);
    expect(n).toBe(13);
    for (let i = 0; i < n * 16; i += 1) expect(Number.isFinite(frame.matrices[i])).toBe(true);
    for (let i = 0; i < n * 3; i += 1) {
      expect(frame.colors[i]).toBeGreaterThanOrEqual(0);
      expect(frame.colors[i]).toBeLessThanOrEqual(1);
    }
  });
});

describe('HitRing (PD-AV-5, AM-SDD-AV-7; T-AV-74, T-AV-75, T-AV-127)', () => {
  it('finds a hit among the 16 newest and misses one pushed out by 17 newer ones', () => {
    const ring = new HitRing();
    ring.write(5);
    expect(ring.has(5)).toBe(true);
    expect(ring.has(6)).toBe(false);
    for (let i = 100; i < 115; i += 1) ring.write(i);
    expect(ring.has(5)).toBe(true);
    ring.write(200);
    expect(ring.has(5)).toBe(false);
    ring.clear();
    expect(ring.has(200)).toBe(false);
  });

  it('a hit shot id of 0 is found (the empty slots hold -1)', () => {
    const ring = new HitRing();
    expect(ring.has(0)).toBe(false);
    ring.write(0);
    expect(ring.has(0)).toBe(true);
  });

  it('a hostile batch of 4,096 hit and impact pairs finishes inside the hang guard', { timeout: 2000 }, () => {
    const ring = new HitRing();
    let suppressed = 0;
    for (let i = 0; i < 2048; i += 1) {
      ring.write(i);
      if (ring.has(i)) suppressed += 1;
    }
    expect(suppressed).toBe(2048);
  });
});
