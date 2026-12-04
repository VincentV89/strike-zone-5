// A scripted duel through the public barrels: weapons, combat and a real collision world
// (T-WC-95, T-WC-96, T-WC-89, T-WC-91; rules BR-WC-80, BR-WC-86; story-deterministic-simulation).
//
// The test plays the part of player, bot-ai and round-engine: it owns the shot id counter, the
// ledger and the log, emits ShotFired before it resolves a shot, and calls applyShot after
// resolveShot. The fixtures hold their own sizes (test data, not product constants).

import { describe, expect, it, vi } from 'vitest';
import type { SimEvent, Vec3 } from '../sim-core/index';
import { EventLog, createRng, isSimEvent, normalize, sub } from '../sim-core/index';
import { activeWeapon, createLoadout, createWeapon, stepWeapon } from '../weapons/index';
import type { ShotRequest, WeaponCommand } from '../weapons/index';
import { createCollisionWorld } from '../world-collision/index';
import { DamageLedger, applyShot, resolveShot } from './index';
import type { DamageTarget, HitVolumes, ShooterKind } from './index';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

class Actor implements DamageTarget {
  id: string;
  kind: ShooterKind;
  health = 100;
  armor: number;
  alive = true;
  feet: Vec3;
  constructor(id: string, kind: ShooterKind, feet: Vec3, armor: number) {
    this.id = id;
    this.kind = kind;
    this.feet = feet;
    this.armor = armor;
  }
  volumes(): HitVolumes {
    return {
      body: { pos: this.feet, radius: 0.35, height: 1.8 },
      head: this.kind === 'bot' ? { center: v(this.feet.x, this.feet.y + 1.65, this.feet.z), radius: 0.15 } : null,
    };
  }
  applyDamage(healthLost: number, armorLost: number): void {
    this.health = Math.max(0, this.health - healthLost);
    this.armor = Math.max(0, this.armor - armorLost);
    if (this.health <= 0) this.alive = false;
  }
}

interface Outcome {
  readonly events: readonly SimEvent[];
  readonly player: Actor;
  readonly bot: Actor;
  readonly ledger: DamageLedger;
  readonly playerShots: number;
  readonly botShots: number;
  readonly rifleAmmo: number;
}

function duel(seed: number, wall: boolean): Outcome {
  const solids = [{ min: v(-30, -1, -30), max: v(30, 0, 30) }];
  if (wall) solids.push({ min: v(-3, 0, -5.5), max: v(3, 3, -5) });
  const world = createCollisionWorld(solids, { min: v(-30, -1, -30), max: v(30, 10, 30) });
  const log = new EventLog({ retainAll: true });
  const ledger = new DamageLedger();
  const player = new Actor('player', 'player', v(0, 0, 0), 100);
  const bot = new Actor('bot-1', 'bot', v(0, 0, -10), 0);
  const loadout = createLoadout();
  const botWeapon = createWeapon('assault-rifle');
  const root = createRng(seed);
  const playerRng = root.fork('player');
  const botRng = root.fork('bot-1');
  let nextShot = 0;
  const nextShotId = (): number => nextShot++;
  let playerShots = 0;
  let botShots = 0;

  const command = (from: Vec3, to: Vec3): WeaponCommand => ({
    triggerHeld: true,
    triggerPressed: true,
    reload: false,
    scope: false,
    aimOrigin: from,
    aimDir: normalize(sub(to, from)),
  });
  const fireOne = (shot: ShotRequest, shooterId: string, kind: ShooterKind, targets: readonly DamageTarget[], tick: number): void => {
    log.emit({ type: 'ShotFired', tick, shotId: shot.shotId, shooterId, weaponId: shot.weaponId, origin: shot.origin, dir: shot.dir });
    const res = resolveShot(world, targets, shot, { id: shooterId, kind });
    applyShot(res, targets, ledger, log, tick);
  };

  for (let tick = 0; tick < 240; tick += 1) {
    // A dead actor does not shoot.
    if (player.alive) {
      const stepP = stepWeapon(activeWeapon(loadout), command(v(0, 1.6, 0), v(0, 1.0, -10)), playerRng, nextShotId);
      for (const shot of stepP.shots) {
        playerShots += 1;
        fireOne(shot, 'player', 'player', [bot], tick);
      }
    }
    if (bot.alive) {
      const stepB = stepWeapon(botWeapon, command(v(0, 1.6, -10), v(0, 1.0, 0)), botRng, nextShotId);
      for (const shot of stepB.shots) {
        botShots += 1;
        fireOne(shot, 'bot-1', 'bot', [player], tick);
      }
    }
  }
  const rifle = loadout.weapons[0];
  return { events: log.all, player, bot, ledger, playerShots, botShots, rifleAmmo: rifle.magazine + rifle.reserve };
}

describe('scripted duel in the open (T-WC-96, T-WC-89, T-WC-91)', () => {
  const open = duel(77, false);

  it('kills the bot, hurts the player in the body only, and keeps the ammunition books', () => {
    expect(open.playerShots).toBeGreaterThan(2);
    expect(open.botShots).toBeGreaterThan(2);
    expect(open.bot.alive).toBe(false);
    expect(open.bot.health).toBe(0);
    expect(open.player.health + open.player.armor).toBeLessThan(200);
    expect(open.rifleAmmo).toBe(120 - open.playerShots);
    const hits = open.events.filter((e) => e.type === 'ShotHit');
    expect(hits.length).toBeGreaterThan(5);
    for (const e of hits) if (e.type === 'ShotHit' && e.targetId === 'player') expect(e.zone).toBe('body');
  });

  it('emits one kill of the bot, after its last hit, with the player as killer', () => {
    const kills = open.events.filter((e) => e.type === 'EntityKilled');
    expect(kills.length).toBe(1);
    const index = open.events.findIndex((e) => e.type === 'EntityKilled');
    expect(open.events[index - 1]?.type).toBe('ShotHit');
    expect(kills[0]).toMatchObject({ targetId: 'bot-1', killerId: 'player' });
    expect(open.events.slice(index + 1).some((e) => e.type === 'ShotHit' && e.targetId === 'bot-1')).toBe(false);
  });

  it('keeps every event valid, puts ShotFired before the hit or impact of its shot, and applies a shot to a target once', () => {
    const fired = new Set<number>();
    const seen = new Set<string>();
    for (const e of open.events) {
      expect(isSimEvent(e)).toBe(true);
      if (e.type === 'ShotFired') fired.add(e.shotId);
      if (e.type === 'ShotHit' || e.type === 'ShotImpact') expect(fired.has(e.shotId)).toBe(true);
      if (e.type === 'ShotHit') {
        const key = e.shotId + ':' + e.targetId;
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
    }
    expect(open.ledger.size).toBe(seen.size);
  });

  it('gives equal logs for equal seeds, different logs for different seeds, and never reads the clock', () => {
    const now = vi.spyOn(Date, 'now');
    const perf = vi.spyOn(performance, 'now');
    const again = duel(77, false);
    const other = duel(78, false);
    expect(again.events).toEqual(open.events);
    expect(other.events).not.toEqual(open.events);
    expect(now).not.toHaveBeenCalled();
    expect(perf).not.toHaveBeenCalled();
    now.mockRestore();
    perf.mockRestore();
  });
});

describe('scripted duel behind a wall (T-WC-60, T-WC-61, T-WC-96)', () => {
  const walled = duel(77, true);

  it('gives impacts only: no hit, no kill, no damage to either side', () => {
    expect(walled.playerShots).toBeGreaterThan(5);
    expect(walled.events.some((e) => e.type === 'ShotHit' || e.type === 'EntityKilled')).toBe(false);
    expect(walled.events.filter((e) => e.type === 'ShotImpact').length).toBe(walled.playerShots + walled.botShots);
    expect([walled.player.health, walled.player.armor, walled.bot.health]).toEqual([100, 100, 100]);
    expect(walled.ledger.size).toBe(0);
  });

  it('puts every impact point on a wall face of the world (z of about -5 or about -5.5)', () => {
    for (const e of walled.events) {
      if (e.type !== 'ShotImpact') continue;
      expect(Math.abs(e.point.z + 5) < 1e-6 || Math.abs(e.point.z + 5.5) < 1e-6).toBe(true);
    }
  });
});
