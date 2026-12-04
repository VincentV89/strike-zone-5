// The player as a DamageTarget against the real combat code (T-PL-53 to T-PL-56, T-PL-111,
// T-PL-123; rules BR-PL-72 to BR-PL-79; decisions SD-PL-8, SDD-PL-11; story-damage-model,
// story-hitscan-occlusion). resolveShot, applyShot and computeDamage are the real functions: a
// renamed port field would compile and silently make the player immortal, so this file hits it.

import { describe, expect, it } from 'vitest';
import type { Aabb, SimEvent, Vec3 } from '../sim-core/index';
import { EventLog, isSimEvent } from '../sim-core/index';
import { DEFAULT_SETTINGS } from '../settings/index';
import { DamageLedger, applyShot, computeDamage, resolveShot } from '../combat/index';
import type { ShotRequest } from '../combat/index';
import { WEAPON_SPECS } from '../weapons/index';
import { createCollisionWorld } from '../world-collision/index';
import { PLAYER_CONFIG } from './player-config';
import { createPlayer } from './player-state';
import type { MutablePlayer, PlayerState } from './player-state';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: v(a, b, c),
  max: v(d, e, f),
});
const world = createCollisionWorld([box(-30, -1, -30, 30, 0, 30)], box(-30, -1, -30, 30, 10, 30));
const player = (): PlayerState =>
  createPlayer({ pos: v(0, 0, 0), facing: v(0, 0, -1) }, DEFAULT_SETTINGS);
const writable = (p: PlayerState): MutablePlayer => p as MutablePlayer;

function request(shotId: number, origin: Vec3, target: Vec3, bodyDamage = 22): ShotRequest {
  const d = { x: target.x - origin.x, y: target.y - origin.y, z: target.z - origin.z };
  const len = Math.hypot(d.x, d.y, d.z);
  return {
    shotId,
    weaponId: 'assault-rifle',
    origin,
    dir: v(d.x / len, d.y / len, d.z / len),
    bodyDamage,
    noiseRadius: 35,
    spreadDeg: 0,
  };
}

function botShot(p: PlayerState, shot: ShotRequest, ledger: DamageLedger, log: EventLog, tick = 0) {
  const res = resolveShot(world, [p], shot, { id: 'bot-1', kind: 'bot' });
  return { res, outcome: applyShot(res, [p], ledger, log, tick) };
}

describe('the damage model through combat (story-damage-model; T-PL-53 to T-PL-56)', () => {
  const hit = (p: PlayerState, base: number, zone: 'head' | 'body'): void => {
    const d = computeDamage(base, zone, p.armor);
    p.applyDamage(d.healthLost, d.armorLost);
  };

  it('armor 100 and a rifle body hit of 22 leave armor 89 and health 89', () => {
    const p = player();
    hit(p, WEAPON_SPECS['assault-rifle'].bodyDamage, 'body');
    expect([p.health, p.armor]).toEqual([89, 89]);
  });

  it('armor 4 and a hit of 20 leave armor 0 and health 84', () => {
    const p = player();
    writable(p).armor = 4;
    hit(p, 20, 'body');
    expect([p.health, p.armor]).toEqual([84, 0]);
  });

  it('armor 0 and a sniper body hit of 90 leave health 10', () => {
    const p = player();
    writable(p).armor = 0;
    hit(p, WEAPON_SPECS.sniper.bodyDamage, 'body');
    expect([p.health, p.armor, p.alive]).toEqual([10, 0, true]);
  });

  it('a pistol head hit of 45 with armor 100 leaves armor 77.5 and health 77.5', () => {
    const p = player();
    hit(p, WEAPON_SPECS.pistol.bodyDamage, 'head');
    expect([p.health, p.armor]).toEqual([77.5, 77.5]);
  });

  it('a head hit costs 2.5 times a body hit for equal armor 0', () => {
    const a = player();
    const b = player();
    writable(a).armor = 0;
    writable(b).armor = 0;
    hit(a, 18, 'body');
    hit(b, 18, 'head');
    expect(100 - b.health).toBe(2.5 * (100 - a.health));
  });

  it('a lethal hit kills at exactly 0 health and the player stays dead', () => {
    const p = player();
    writable(p).armor = 0;
    hit(p, 90, 'body');
    hit(p, 90, 'body');
    expect([p.health, p.alive]).toEqual([0, false]);
    hit(p, 90, 'body');
    expect([p.health, p.armor, p.alive]).toEqual([0, 0, false]);
  });
});

describe('real resolveShot and applyShot against [player] (SD-PL-8; T-PL-111, T-PL-123)', () => {
  it('a bot shot at a standing and at a crouched player hits the body and costs health and armor', () => {
    for (const height of [1.8, 1.2]) {
      const p = player();
      writable(p).capsuleHeight = height;
      const log = new EventLog({ retainAll: true });
      const aim = v(0, height / 2, 0);
      const { res, outcome } = botShot(p, request(1, v(0, 1.6, -10), aim), new DamageLedger(), log);
      expect(res.kind, 'height ' + height).toBe('target');
      expect(outcome).toEqual({ applied: true, killed: false });
      expect([p.health, p.armor]).toEqual([89, 89]);
      const hits = log.all.filter((e): e is Extract<SimEvent, { type: 'ShotHit' }> => e.type === 'ShotHit');
      expect(hits).toHaveLength(1);
      expect(hits[0]).toMatchObject({ targetId: 'player', zone: 'body', damage: 22, absorbed: 11 });
      for (const e of log.all) expect(isSimEvent(e)).toBe(true);
    }
  });

  it('a shot aimed at the head position of a standing player still hits the body zone', () => {
    const p = player();
    const log = new EventLog({ retainAll: true });
    const headHeight = 1.8 - PLAYER_CONFIG.EYE_BELOW_TOP;
    const { res } = botShot(p, request(1, v(0, headHeight, -10), v(0, headHeight, 0)), new DamageLedger(), log);
    expect(res.kind).toBe('target');
    if (res.kind === 'target') expect(res.zone).toBe('body');
  });

  it('applies the same shot id to the player once', () => {
    const p = player();
    const ledger = new DamageLedger();
    const log = new EventLog({ retainAll: true });
    const shot = request(7, v(0, 1.6, -10), v(0, 0.9, 0));
    expect(botShot(p, shot, ledger, log).outcome.applied).toBe(true);
    expect(botShot(p, shot, ledger, log).outcome.applied).toBe(false);
    expect([p.health, p.armor]).toEqual([89, 89]);
    expect(botShot(p, request(8, v(0, 1.6, -10), v(0, 0.9, 0)), ledger, log).outcome.applied).toBe(true);
    expect([p.health, p.armor]).toEqual([78, 78]);
  });

  it('kills the player with one EntityKilled event and ignores later shots (T-PL-123)', () => {
    const p = player();
    writable(p).armor = 0;
    writable(p).health = 20;
    const ledger = new DamageLedger();
    const log = new EventLog({ retainAll: true });
    const first = botShot(p, request(1, v(0, 1.6, -10), v(0, 0.9, 0), 90), ledger, log);
    expect(first.outcome).toEqual({ applied: true, killed: true });
    expect([p.health, p.alive]).toEqual([0, false]);
    const second = botShot(p, request(2, v(0, 1.6, -10), v(0, 0.9, 0), 90), ledger, log);
    expect(second.outcome).toEqual({ applied: false, killed: false });
    expect(log.all.filter((e) => e.type === 'EntityKilled')).toHaveLength(1);
    expect(log.all.filter((e) => e.type === 'ShotHit')).toHaveLength(1);
    p.applyDamage(5, 5);
    expect([p.health, p.armor, p.alive]).toEqual([0, 0, false]);
  });

  it('is hit through its volumes at the feet position and not elsewhere', () => {
    const p = createPlayer({ pos: v(5, 0, 5), facing: v(0, 0, -1) }, DEFAULT_SETTINGS);
    const log = new EventLog();
    const near = botShot(p, request(1, v(5, 1.6, -5), v(5, 0.9, 5)), new DamageLedger(), log);
    expect(near.res.kind).toBe('target');
    const miss = botShot(p, request(2, v(0, 1.6, -5), v(0, 0.9, 5)), new DamageLedger(), log);
    expect(miss.res.kind).not.toBe('target');
  });
});
