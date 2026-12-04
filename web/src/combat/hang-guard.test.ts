// Hang guards (T-WC-99, rule BR-WC-85, AM-NFR-WC-11). These are not performance evidence: each
// test only shows that a realistic batch of calls finishes inside a generous per-test timeout. A
// synchronous infinite loop is not interrupted by the test timeout and is caught by the row
// deadline of verify. Counts are sized from the design budget (5,000 resolveShot with 21 targets
// in a world of at most 20 solids, hostile-input calls rejected at a gate).

import { describe, expect, it } from 'vitest';
import type { Aabb, Vec3 } from '../sim-core/index';
import { EventLog, createRng } from '../sim-core/index';
import type { ShotRequest } from '../weapons/index';
import { createCollisionWorld } from '../world-collision/index';
import { DamageLedger, applyShot, resolveShot } from './index';
import type { DamageTarget, HitVolumes } from './index';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({ min: v(a, b, c), max: v(d, e, f) });

function bot(id: string, x: number, z: number): DamageTarget {
  const state = { health: 100, alive: true };
  return {
    id,
    kind: 'bot',
    get health() {
      return state.health;
    },
    armor: 0,
    get alive() {
      return state.alive;
    },
    volumes(): HitVolumes {
      return { body: { pos: v(x, 0, z), radius: 0.35, height: 1.8 }, head: { center: v(x, 1.65, z), radius: 0.15 } };
    },
    applyDamage(): void {},
  };
}

describe('combat hang guards', () => {
  it('finishes 5,000 resolveShot calls with 21 targets in a world of 20 solids, with hits', () => {
    const rng = createRng(4);
    const solids = [box(-60, -1, -60, 60, 0, 60)];
    for (let i = 0; i < 19; i += 1) solids.push(box(i * 5 - 45, 0, -30, i * 5 - 44, 2, -29));
    const world = createCollisionWorld(solids, box(-60, -1, -60, 60, 10, 60));
    const targets: DamageTarget[] = [];
    for (let i = 0; i < 21; i += 1) targets.push(bot('b' + i, i * 4 - 40, -20 - (i % 5)));
    let hits = 0;
    for (let i = 0; i < 5000; i += 1) {
      const dir = v((rng.next() - 0.5) * 2, (rng.next() - 0.5) * 0.1, -1);
      const request = { shotId: i, weaponId: 'assault-rifle', origin: v(0, 1.6, 0), dir, bodyDamage: 22, noiseRadius: 35, spreadDeg: 1 } as ShotRequest;
      if (resolveShot(world, targets, request, { id: 'player', kind: 'player' }).kind === 'target') hits += 1;
    }
    expect(hits).toBeGreaterThan(50);
  }, 2000);

  it('finishes 5,000 calls rejected at the gate and 5,000 applyShot calls', () => {
    const world = createCollisionWorld([box(-60, -1, -60, 60, 0, 60)], box(-60, -1, -60, 60, 10, 60));
    const targets = [bot('b1', 0, -10)];
    const bad = { shotId: -1, weaponId: 'assault-rifle', origin: v(0, 1.6, 0), dir: v(0, 0, -1), bodyDamage: 22, noiseRadius: 35, spreadDeg: 1 } as ShotRequest;
    let invalid = 0;
    for (let i = 0; i < 5000; i += 1) {
      if (resolveShot(world, targets, bad, { id: 'player', kind: 'player' }).kind === 'invalid') invalid += 1;
    }
    expect(invalid).toBe(5000);
    const log = new EventLog();
    const ledger = new DamageLedger();
    let applied = 0;
    for (let i = 0; i < 5000; i += 1) {
      const res = { kind: 'target', shotId: i, shooter: { id: 'player', kind: 'player' }, bodyDamage: 22, targetId: 'b1', zone: 'body', distance: 5, point: v(0, 1, -5) } as const;
      if (applyShot(res, targets, ledger, log, i).applied) applied += 1;
    }
    expect(applied).toBe(5000);
    expect(ledger.size).toBe(5000);
  }, 2000);
});
