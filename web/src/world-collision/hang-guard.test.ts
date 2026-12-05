// Hang guards (T-WN-41, rule BR-WN-C2). These are not performance evidence: each test only shows
// that a realistic batch of calls finishes inside a generous per-test timeout. A synchronous
// infinite loop is not interrupted by the test timeout and is caught by the row deadline of
// verify, which fails a local row (never not-run). Budgets for the design numbers (moveCapsule
// 0.05 ms, raycast 0.02 ms at 300 solids) are hypotheses until the manual script MS-WN-1 records a run.

import { describe, expect, it } from 'vitest';
import type { Aabb, Capsule, Vec3 } from '../sim-core/index';
import { createRng } from '../sim-core/index';
import { COLLISION_CONFIG } from './collision-config';
import { moveCapsule } from './move';
import { hasLineOfSight, raycast } from './raycast';
import { groundHeight } from './ground';
import { isCapsuleClear, sweepCapsule } from './sweep';
import { createCollisionWorld } from './world';

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const SHAPE: Capsule = { radius: 0.35, height: 1.8 };
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

function denseWorld(): ReturnType<typeof createCollisionWorld> {
  const rng = createRng(8);
  const solids: Aabb[] = [box(-60, -1, -60, 60, 0, 60)];
  for (let i = 0; i < 299; i += 1) {
    const x = rng.next() * 110 - 55;
    const z = rng.next() * 110 - 55;
    solids.push(box(x, 0, z, x + 0.5 + rng.next() * 3, 0.5 + rng.next() * 3, z + 0.5 + rng.next() * 3));
  }
  return createCollisionWorld(solids, box(-60, -1, -60, 60, 20, 60));
}

describe('hang guards at 300 solids', () => {
  const world = denseWorld();
  const opts = { stepHeight: COLLISION_CONFIG.STEP_HEIGHT };

  it('finishes 3,000 moveCapsule calls with extreme velocities in the timeout', () => {
    const rng = createRng(1);
    let pos = v(0, 0, 0);
    let finite = 0;
    for (let i = 0; i < 3000; i += 1) {
      const speed = i % 50 === 0 ? 1e300 : 8;
      const r = moveCapsule(world, pos, v((rng.next() - 0.5) * speed, (rng.next() - 0.7) * 10, (rng.next() - 0.5) * speed), SHAPE, 1 / 60, opts);
      pos = r.pos;
      if (Number.isFinite(pos.x + pos.y + pos.z)) finite += 1;
    }
    expect(finite).toBe(3000);
  }, 20000);

  it('finishes 5,000 raycast, 5,000 hasLineOfSight, 1,000 sweepCapsule, 1,000 groundHeight and 5,000 isCapsuleClear calls', () => {
    const rng = createRng(2);
    let work = 0;
    for (let i = 0; i < 5000; i += 1) {
      const o = v(rng.next() * 100 - 50, 1.65, rng.next() * 100 - 50);
      const t = v(rng.next() * 100 - 50, 1.65, rng.next() * 100 - 50);
      if (raycast(world, o, v(t.x - o.x, 0.001, t.z - o.z), 60) !== null) work += 1;
      if (hasLineOfSight(world, o, t)) work += 1;
      if (isCapsuleClear(world, v(o.x, 0, o.z), SHAPE)) work += 1;
      if (i < 1000) {
        if (sweepCapsule(world, v(o.x, 0, o.z), v(t.x, 0, t.z), SHAPE) !== null) work += 1;
        if (groundHeight(world, v(o.x, 0.3, o.z), SHAPE, 0.4, 0.4) !== null) work += 1;
      }
    }
    expect(work).toBeGreaterThan(1000);
  }, 30000);

  it('rejects a 400 m sweep at once instead of sampling it', () => {
    expect(() => sweepCapsule(world, v(-50, 0, 0), v(50, 0, 0), SHAPE)).not.toThrow();
    expect(() => sweepCapsule(world, v(-1000, 0, 0), v(1000, 0, 0), SHAPE)).toThrow();
  }, 5000);
});
