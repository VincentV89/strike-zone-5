// Ray tests against the body cylinder and the head sphere (T-WC-69 to T-WC-71; rule BR-WC-67).

import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../sim-core/index';
import { createRng, normalize } from '../sim-core/index';
import type { BodyVolume, HeadVolume } from './damage-target';
import { rayVsCylinder, rayVsSphere } from './volumes';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const BODY: BodyVolume = { pos: v(0, 0, -10), radius: 0.5, height: 2 };
const HEAD: HeadVolume = { center: v(0, 1.7, -10), radius: 0.25 };

describe('rayVsCylinder closed forms (T-WC-69, T-WC-71)', () => {
  it('hits the side at the entry distance', () => {
    expect(rayVsCylinder(v(0, 1, 0), v(0, 0, -1), BODY)).toBe(9.5);
    expect(rayVsCylinder(v(0, 1, -20), v(0, 0, 1), BODY)).toBe(9.5);
    expect(rayVsCylinder(v(10, 1, -10), v(-1, 0, 0), BODY)).toBe(9.5);
  });

  it('misses to the side, behind the origin and above or below the cylinder', () => {
    expect(rayVsCylinder(v(0.6, 1, 0), v(0, 0, -1), BODY)).toBeNull();
    expect(rayVsCylinder(v(0, 1, 0), v(0, 0, 1), BODY)).toBeNull();
    expect(rayVsCylinder(v(0, 2.01, 0), v(0, 0, -1), BODY)).toBeNull();
    expect(rayVsCylinder(v(0, -0.01, 0), v(0, 0, -1), BODY)).toBeNull();
  });

  it('grazes along a tangent: touching counts as a hit, a hair outside does not', () => {
    expect(rayVsCylinder(v(0.5, 1, 0), v(0, 0, -1), BODY)).toBe(10);
    expect(rayVsCylinder(v(0.5000001, 1, 0), v(0, 0, -1), BODY)).toBeNull();
  });

  it('handles a horizontal ray at exactly the bottom and top cap heights', () => {
    expect(rayVsCylinder(v(0, 0, 0), v(0, 0, -1), BODY)).toBe(9.5);
    expect(rayVsCylinder(v(0, 2, 0), v(0, 0, -1), BODY)).toBe(9.5);
    expect(rayVsCylinder(v(0, 2.000001, 0), v(0, 0, -1), BODY)).toBeNull();
  });

  it('gives 0 when the origin is inside', () => {
    expect(rayVsCylinder(v(0, 1, -10), v(0, 0, -1), BODY)).toBe(0);
    expect(rayVsCylinder(v(0.1, 1, -10.1), normalize(v(1, 1, 1)), BODY)).toBe(0);
  });

  it('handles vertical shots: down through the cylinder, beside it, and up from below', () => {
    expect(rayVsCylinder(v(0, 5, -10), v(0, -1, 0), BODY)).toBe(3);
    expect(rayVsCylinder(v(0.4, 5, -10), v(0, -1, 0), BODY)).toBe(3);
    expect(rayVsCylinder(v(0.6, 5, -10), v(0, -1, 0), BODY)).toBeNull();
    expect(rayVsCylinder(v(0, -3, -10), v(0, 1, 0), BODY)).toBe(3);
    expect(rayVsCylinder(v(0, 5, -10), v(0, 1, 0), BODY)).toBeNull();
  });

  it('hits the top cap on a downward diagonal and gives the cap distance', () => {
    const dir = normalize(v(0, -1, -1));
    const t = rayVsCylinder(v(0, 3, -9), dir, BODY);
    expect(t).not.toBeNull();
    expect(Math.abs((t ?? 0) * dir.y + 3 - 2)).toBeLessThan(1e-12);
  });
});

describe('rayVsSphere closed forms (T-WC-69, T-WC-71)', () => {
  it('hits at the entry distance and misses beside the sphere', () => {
    expect(rayVsSphere(v(0, 1.7, 0), v(0, 0, -1), HEAD)).toBe(9.75);
    expect(rayVsSphere(v(0.3, 1.7, 0), v(0, 0, -1), HEAD)).toBeNull();
    expect(rayVsSphere(v(0, 1.7, 0), v(0, 0, 1), HEAD)).toBeNull();
  });

  it('gives 0 when the origin is inside and not the exit distance', () => {
    expect(rayVsSphere(v(0, 1.7, -10), v(0, 0, -1), HEAD)).toBe(0);
    expect(rayVsSphere(v(0.1, 1.7, -10), v(0, 1, 0), HEAD)).toBe(0);
  });

  it('shoots vertically down through the head', () => {
    expect(rayVsSphere(v(0, 5, -10), v(0, -1, 0), HEAD)).toBe(3.05);
  });
});

describe('both ray tests against a marching oracle (T-WC-70)', () => {
  it('agree within 3 mm on at least 99.5 percent of 3,000 seeded rays aimed near the shapes, with positive hit counts', () => {
    const rng = createRng(2024);
    const STEP = 0.002;
    const inCylinder = (p: Vec3): boolean =>
      (p.x - BODY.pos.x) ** 2 + (p.z - BODY.pos.z) ** 2 <= BODY.radius ** 2 && p.y >= BODY.pos.y && p.y <= BODY.pos.y + BODY.height;
    const inSphere = (p: Vec3): boolean =>
      (p.x - HEAD.center.x) ** 2 + (p.y - HEAD.center.y) ** 2 + (p.z - HEAD.center.z) ** 2 <= HEAD.radius ** 2;
    let rays = 0;
    let cylinderHits = 0;
    let sphereHits = 0;
    let disagreements = 0;
    for (let i = 0; i < 3000; i += 1) {
      const origin = v(rng.next() * 8 - 4, rng.next() * 4 - 1, rng.next() * 8 - 14);
      const aim = v(rng.next() * 1.6 - 0.8, rng.next() * 2.4 - 0.2, rng.next() * 1.6 - 10.8);
      const dir = normalize(v(aim.x - origin.x, aim.y - origin.y, aim.z - origin.z));
      rays += 1;
      for (const [shape, inside, analytic] of [
        ['cylinder', inCylinder, rayVsCylinder(origin, dir, BODY)],
        ['sphere', inSphere, rayVsSphere(origin, dir, HEAD)],
      ] as const) {
        let marched: number | null = null;
        for (let t = 0; t <= 20; t += STEP) {
          if (inside(v(origin.x + dir.x * t, origin.y + dir.y * t, origin.z + dir.z * t))) {
            marched = t;
            break;
          }
        }
        if (analytic !== null && shape === 'cylinder') cylinderHits += 1;
        if (analytic !== null && shape === 'sphere') sphereHits += 1;
        const agree = analytic === null ? marched === null : marched !== null && Math.abs(marched - analytic) <= 0.003;
        if (!agree) disagreements += 1;
      }
    }
    expect(cylinderHits).toBeGreaterThan(300);
    expect(sphereHits).toBeGreaterThan(100);
    expect(disagreements / (2 * rays)).toBeLessThan(0.005);
  }, 20000);
});

describe('numerics stay finite and non-negative over extreme in-domain rays', () => {
  it('never returns NaN, a negative number or -0', () => {
    const rng = createRng(31);
    let hits = 0;
    for (let i = 0; i < 20000; i += 1) {
      const scale = i % 3 === 0 ? 1e5 : 10;
      const origin = v((rng.next() * 2 - 1) * scale, (rng.next() * 2 - 1) * scale, (rng.next() * 2 - 1) * scale);
      const dir = normalize(v(rng.next() - 0.5, rng.next() - 0.5, rng.next() - 0.5));
      const body: BodyVolume = { pos: v(origin.x + dir.x * 5, origin.y + dir.y * 5 - 1, origin.z + dir.z * 5), radius: [0.05, 0.35, 100][i % 3] ?? 1, height: [0.1, 1.8, 100][i % 3] ?? 1 };
      const head: HeadVolume = { center: v(body.pos.x, body.pos.y + body.height, body.pos.z), radius: [0.05, 0.15, 100][i % 3] ?? 1 };
      for (const t of [rayVsCylinder(origin, dir, body), rayVsSphere(origin, dir, head)]) {
        if (t === null) continue;
        hits += 1;
        expect(Number.isFinite(t)).toBe(true);
        expect(t).toBeGreaterThanOrEqual(0);
        expect(Object.is(t, -0)).toBe(false);
      }
    }
    expect(hits).toBeGreaterThan(1000);
  });
});
