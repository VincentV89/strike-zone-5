// Damage application (T-WC-60 part, T-WC-80, T-WC-85 to T-WC-92, T-WC-106 part, T-WC-107,
// T-WC-120, T-WC-122; rules BR-WC-70 to BR-WC-77; decisions SDD-WC-12, SDD-WC-13).

import { describe, expect, it } from 'vitest';
import type { SimEvent, Vec3 } from '../sim-core/index';
import { EventLog, InvariantError, isSimEvent } from '../sim-core/index';
import { applyShot } from './apply';
import { COMBAT_CONFIG } from './combat-config';
import type { DamageTarget, HitVolumes, ShooterKind } from './damage-target';
import { DamageLedger } from './ledger';
import { resolveShot } from './resolve';
import type { ShotResolution } from './resolve';
import { createCollisionWorld } from '../world-collision/index';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const INERT = { applied: false, killed: false };

class Dummy implements DamageTarget {
  id: string;
  kind: ShooterKind;
  health = 100;
  armor = 0;
  alive = true;
  applied: Array<readonly [number, number]> = [];
  constructor(id: string, kind: ShooterKind = 'bot') {
    this.id = id;
    this.kind = kind;
  }
  volumes(): HitVolumes {
    return { body: { pos: v(0, 0, -10), radius: 0.5, height: 2 }, head: { center: v(0, 1.7, -10), radius: 0.25 } };
  }
  applyDamage(healthLost: number, armorLost: number): void {
    this.applied.push([healthLost, armorLost]);
    this.health = Math.max(0, this.health - healthLost);
    this.armor = Math.max(0, this.armor - armorLost);
    if (this.health <= 0) this.alive = false;
  }
}

function target(over: Record<string, unknown> = {}): ShotResolution {
  return {
    kind: 'target',
    shotId: 1,
    shooter: { id: 'player', kind: 'player' },
    bodyDamage: 22,
    targetId: 'b1',
    zone: 'body',
    distance: 5,
    point: v(0, 1.6, -5),
    ...over,
  } as ShotResolution;
}

function solid(over: Record<string, unknown> = {}): ShotResolution {
  return { kind: 'solid', shotId: 4, distance: 5, point: v(1, 2, 3), normal: v(0, 0, 1), solidIndex: 2, ...over } as ShotResolution;
}

interface Rig {
  readonly log: EventLog;
  readonly ledger: DamageLedger;
  readonly bots: Dummy[];
}
const rig = (...bots: Dummy[]): Rig => ({ log: new EventLog({ retainAll: true }), ledger: new DamageLedger(), bots });
const run = (r: Rig, res: ShotResolution, tick = 7) => applyShot(res, r.bots, r.ledger, r.log, tick);
const types = (r: Rig): string[] => r.log.all.map((e) => e.type);

describe('worked examples through applyShot (T-WC-80)', () => {
  it('rifle body with armor 100: health 89 and armor 89', () => {
    const b = Object.assign(new Dummy('b1'), { armor: 100 });
    const r = rig(b);
    expect(run(r, target())).toEqual({ applied: true, killed: false });
    expect([b.health, b.armor]).toEqual([89, 89]);
    expect(r.log.all).toEqual([{ type: 'ShotHit', tick: 7, shotId: 1, targetId: 'b1', zone: 'body', damage: 22, absorbed: 11 }]);
  });

  it('a hit of 20 against armor 4: armor 0, health 84', () => {
    const b = Object.assign(new Dummy('b1'), { armor: 4 });
    run(rig(b), target({ bodyDamage: 20 }));
    expect([b.health, b.armor]).toEqual([84, 0]);
  });

  it('sniper body with armor 0: health 10', () => {
    const b = new Dummy('b1');
    run(rig(b), target({ bodyDamage: 90 }));
    expect([b.health, b.armor]).toEqual([10, 0]);
  });

  it('rifle head with armor 100: health 72.5 and armor 72.5', () => {
    const b = Object.assign(new Dummy('b1'), { armor: 100 });
    run(rig(b), target({ zone: 'head' }));
    expect([b.health, b.armor]).toEqual([72.5, 72.5]);
  });

  it('passes finite numbers at or above 0 to applyDamage, once per hit (T-WC-92)', () => {
    const b = Object.assign(new Dummy('b1'), { armor: 3 });
    run(rig(b), target());
    expect(b.applied).toEqual([[19, 3]]);
  });
});

describe('once per shot and target, kills (T-WC-85, T-WC-86, T-WC-87)', () => {
  it('applies a repeated result once: one hit event, one applyDamage', () => {
    const b = new Dummy('b1');
    const r = rig(b);
    expect(run(r, target())).toEqual({ applied: true, killed: false });
    expect(run(r, target())).toEqual(INERT);
    expect(b.applied.length).toBe(1);
    expect(types(r)).toEqual(['ShotHit']);
    expect(r.ledger.size).toBe(1);
  });

  it('applies another shot id and another target', () => {
    const a = new Dummy('b1');
    const c = new Dummy('b2');
    const r = rig(a, c);
    run(r, target({ shotId: 1 }));
    run(r, target({ shotId: 2 }));
    run(r, target({ shotId: 1, targetId: 'b2' }));
    expect([a.applied.length, c.applied.length]).toEqual([2, 1]);
  });

  it('emits ShotHit before one EntityKilled with the killer and the headshot flag, once per target', () => {
    const b = Object.assign(new Dummy('b1'), { health: 22 });
    const r = rig(b);
    expect(run(r, target())).toEqual({ applied: true, killed: true });
    expect(types(r)).toEqual(['ShotHit', 'EntityKilled']);
    expect(r.log.all[1]).toEqual({ type: 'EntityKilled', tick: 7, targetId: 'b1', killerId: 'player', headshot: false });
    expect(run(r, target({ shotId: 2 }))).toEqual(INERT);
    expect(run(r, target({ shotId: 3 }))).toEqual(INERT);
    expect(types(r)).toEqual(['ShotHit', 'EntityKilled']);
    expect(b.applied.length).toBe(1);
  });

  it('flags a headshot kill', () => {
    const b = Object.assign(new Dummy('b1'), { health: 50 });
    const r = rig(b);
    run(r, target({ zone: 'head' }));
    expect(r.log.all[1]).toMatchObject({ type: 'EntityKilled', headshot: true });
  });

  it('two results for one target in one tick give one kill', () => {
    const b = Object.assign(new Dummy('b1'), { health: 30 });
    const r = rig(b);
    run(r, target({ shotId: 1 }));
    run(r, target({ shotId: 2 }));
    expect(types(r).filter((t) => t === 'EntityKilled').length).toBe(1);
  });

  it('keeps the gross damage on overkill: 225 against a bot with health 10, absorbed 0', () => {
    const b = Object.assign(new Dummy('b1'), { health: 10 });
    const r = rig(b);
    run(r, target({ bodyDamage: 90, zone: 'head' }));
    expect(r.log.all[0]).toMatchObject({ type: 'ShotHit', damage: 225, absorbed: 0 });
    expect(b.health).toBe(0);
  });

  it('counts a target whose alive is anything but true after the hit as dead', () => {
    const b = new Dummy('b1');
    b.applyDamage = (): void => {
      (b as { alive: unknown }).alive = undefined;
    };
    const r = rig(b);
    expect(run(r, target())).toEqual({ applied: true, killed: true });
  });
});

describe('solid results and inert inputs (T-WC-88)', () => {
  it('emits exactly one ShotImpact for a solid result and never a hit', () => {
    const r = rig(new Dummy('b1'));
    const res = solid();
    expect(run(r, res)).toEqual(INERT);
    expect(r.log.all).toEqual([{ type: 'ShotImpact', tick: 7, shotId: 4, point: v(1, 2, 3), normal: v(0, 0, 1) }]);
    const event = r.log.all[0];
    expect(event?.type === 'ShotImpact' && event.point).not.toBe(res.kind === 'solid' ? res.point : null);
    expect(r.ledger.size).toBe(0);
  });

  it('emits nothing for none, invalid, a bad tick and a result of another kind', () => {
    const r = rig(new Dummy('b1'));
    for (const res of [{ kind: 'none', shotId: 1 }, { kind: 'invalid' }, { kind: 'bogus' }, null, undefined, 5, 'target']) {
      expect(run(r, res as ShotResolution)).toEqual(INERT);
    }
    for (const tick of [-1, 1.5, NaN, Infinity, 2 ** 53, '7', null, undefined]) {
      // A default parameter would swallow an explicit undefined, so call applyShot directly.
      expect(applyShot(target(), r.bots, r.ledger, r.log, tick as number)).toEqual(INERT);
      expect(applyShot(solid(), r.bots, r.ledger, r.log, tick as number)).toEqual(INERT);
    }
    expect(r.log.all.length).toBe(0);
    expect(r.bots[0]?.applied.length).toBe(0);
  });

  it('accepts tick 0', () => {
    const r = rig(new Dummy('b1'));
    run(r, target(), 0);
    expect(r.log.all[0]?.tick).toBe(0);
  });

  it('is inert for a missing, dead or unlisted target and for a roster that is not an array', () => {
    const dead = Object.assign(new Dummy('b1'), { alive: false });
    const r = rig(dead);
    expect(run(r, target())).toEqual(INERT);
    expect(run(r, target({ targetId: 'nobody' }))).toEqual(INERT);
    const live = new Dummy('b1');
    const revoked = Proxy.revocable([], {});
    revoked.revoke();
    for (const roster of [null, undefined, 5, { length: 1, 0: live }, revoked.proxy, new Array<DamageTarget>(257).fill(live)]) {
      const r2 = rig();
      expect(applyShot(target(), roster as DamageTarget[], r2.ledger, r2.log, 1)).toEqual(INERT);
      expect(live.applied.length).toBe(0);
    }
    expect(r.log.all.length).toBe(0);
  });

  it('skips non-objects in the roster and finds the first element with the id', () => {
    const b = new Dummy('b1');
    const r = rig();
    const roster = [null, 5, undefined, b, new Dummy('b1')] as unknown as DamageTarget[];
    expect(applyShot(target(), roster, r.ledger, r.log, 1)).toEqual({ applied: true, killed: false });
    expect(b.applied.length).toBe(1);
  });
});

describe('hostile resolutions (T-WC-122)', () => {
  const hostile: ReadonlyArray<readonly [string, ShotResolution]> = [
    ['zone x', target({ zone: 'x' })],
    ['zone object', target({ zone: {} })],
    ['65 unit target id', target({ targetId: 'x'.repeat(65) })],
    ['empty target id', target({ targetId: '' })],
    ['numeric target id', target({ targetId: 5 })],
    ['negative shot id', target({ shotId: -1 })],
    ['fractional shot id', target({ shotId: 1.5 })],
    ['string shot id', target({ shotId: '1' })],
    ['damage 1001', target({ bodyDamage: 1001 })],
    ['damage 0', target({ bodyDamage: 0 })],
    ['damage NaN', target({ bodyDamage: NaN })],
    ['no shooter', target({ shooter: undefined })],
    ['empty shooter id', target({ shooter: { id: '', kind: 'player' } })],
    ['NaN impact point', solid({ point: v(NaN, 0, 0) })],
    ['impact normal of length 2', solid({ normal: v(0, 0, 2) })],
    ['impact normal zero', solid({ normal: v(0, 0, 0) })],
    ['missing impact point', solid({ point: undefined })],
    ['negative impact shot id', solid({ shotId: -1 })],
  ];

  it('gives the inert outcome, no event, no applyDamage and an unchanged ledger for each', () => {
    for (const [label, res] of hostile) {
      const b = new Dummy('b1');
      const r = rig(b);
      expect(run(r, res), label).toEqual(INERT);
      expect(r.log.all.length, label).toBe(0);
      expect(b.applied.length, label).toBe(0);
      expect(r.ledger.size, label).toBe(0);
    }
  });

  it('counts armor that is not a finite number above 0 as 0', () => {
    for (const armor of [NaN, -5, Infinity, -Infinity, '9', null, undefined]) {
      const b = Object.assign(new Dummy('b1'), { armor });
      const r = rig(b);
      run(r, target());
      expect(b.applied).toEqual([[22, 0]]);
    }
  });

  it('reads a malformed result through a throwing getter as inert', () => {
    const res = {
      get kind(): string {
        throw new Error('boom');
      },
    } as unknown as ShotResolution;
    const r = rig(new Dummy('b1'));
    expect(run(r, res)).toEqual(INERT);
  });
});

describe('ports (T-WC-106, T-WC-107, T-WC-108)', () => {
  it('propagates the cap error of the ledger without touching the target or the log', () => {
    const b = new Dummy('b1');
    const r = rig(b);
    for (let i = 0; i < COMBAT_CONFIG.MAX_LEDGER_ENTRIES; i += 1) r.ledger.tryApply(100000 + i, 'other');
    expect(() => run(r, target({ shotId: 1 }))).toThrow(InvariantError);
    expect(b.applied.length).toBe(0);
    expect(r.log.all.length).toBe(0);
  });

  it('propagates an applyDamage failure after the ledger key was stored, with no event (documented residual risk)', () => {
    const b = new Dummy('b1');
    b.applyDamage = (): void => {
      throw new RangeError('apply failed');
    };
    const r = rig(b);
    expect(() => run(r, target())).toThrow('apply failed');
    expect(r.ledger.size).toBe(1);
    expect(r.log.all.length).toBe(0);
  });

  it('propagates a throwing member getter of the target', () => {
    const b = new Dummy('b1');
    Object.defineProperty(b, 'armor', { get: () => { throw new RangeError('armor failed'); } });
    expect(() => run(rig(b), target())).toThrow('armor failed');
  });
});

describe('events are valid, ordered and sealed (T-WC-89, T-WC-120)', () => {
  it('passes isSimEvent for every event, keeps absorbed at or below damage and puts each hit before its kill', () => {
    const r = rig(Object.assign(new Dummy('b1'), { armor: 30, health: 100 }));
    for (let shot = 0; shot < 12; shot += 1) {
      run(r, target({ shotId: shot, zone: shot % 3 === 0 ? 'head' : 'body', bodyDamage: 22 }), shot);
      if (shot === 4) run(r, solid({ shotId: 100 }), shot);
    }
    expect(r.log.all.length).toBeGreaterThan(5);
    for (const e of r.log.all) {
      expect(isSimEvent(e)).toBe(true);
      if (e.type === 'ShotHit') expect(e.absorbed).toBeLessThanOrEqual(e.damage);
    }
    const kinds = r.log.all.map((e) => e.type);
    for (let i = 0; i < kinds.length; i += 1) {
      if (kinds[i] === 'EntityKilled') expect(kinds[i - 1]).toBe('ShotHit');
    }
    expect(new Set(kinds)).toEqual(new Set(['ShotHit', 'ShotImpact', 'EntityKilled']));
  });

  it('freezes every event and every nested vector, and rejects a write', () => {
    const r = rig(new Dummy('b1'));
    run(r, solid());
    run(r, target());
    for (const e of r.log.all) {
      expect(Object.isFrozen(e)).toBe(true);
      if (e.type === 'ShotImpact') {
        expect(Object.isFrozen(e.point) && Object.isFrozen(e.normal)).toBe(true);
        expect(() => { (e.point as { x: number }).x = 99; }).toThrow();
      }
    }
  });

  it('returns three shared frozen outcome objects', () => {
    const r = rig(new Dummy('a'), Object.assign(new Dummy('b'), { health: 1 }));
    const inert = run(r, target({ targetId: 'missing' }));
    const applied = run(r, target({ targetId: 'a' }));
    const killed = run(r, target({ targetId: 'b' }));
    expect(inert).toBe(run(r, target({ targetId: 'missing', shotId: 9 })));
    expect([inert, applied, killed].every((o) => Object.isFrozen(o))).toBe(true);
    expect(applied).not.toBe(killed);
  });
});

describe('armor and health over repeated hits (T-WC-90)', () => {
  it('depletes armor, never below 0, never regenerates, and health only falls', () => {
    const b = Object.assign(new Dummy('b1'), { armor: 50, health: 100000 });
    const r = rig(b);
    let lastArmor = b.armor;
    let lastHealth = b.health;
    for (let i = 0; i < 1000; i += 1) {
      run(r, target({ shotId: i, bodyDamage: 22 }), i);
      expect(b.armor).toBeLessThanOrEqual(lastArmor);
      expect(b.armor).toBeGreaterThanOrEqual(0);
      expect(b.health).toBeLessThan(lastHealth);
      lastArmor = b.armor;
      lastHealth = b.health;
    }
    expect(b.armor).toBe(0);
  });
});

describe('bot shots hurt only the player (T-WC-91)', () => {
  it('leaves every bot untouched over 1,000 scripted bot shots and damages the player in the body zone', () => {
    const world = createCollisionWorld([{ min: v(-30, -1, -30), max: v(30, 0, 30) }], { min: v(-30, -1, -30), max: v(30, 10, 30) });
    const me = new Dummy('player', 'player');
    const others = [new Dummy('bot-2'), new Dummy('bot-3')];
    const roster = [others[0] as Dummy, me, others[1] as Dummy];
    const r = { log: new EventLog({ retainAll: true }), ledger: new DamageLedger() };
    let shots = 0;
    for (let i = 0; i < 1000; i += 1) {
      me.health = 100;
      me.alive = true;
      const request = { shotId: i, weaponId: 'assault-rifle', origin: v(0, 1.6, 0), dir: v(0, 0, -1), bodyDamage: 22, noiseRadius: 35, spreadDeg: 1 } as const;
      const res = resolveShot(world, roster, request, { id: 'bot-1', kind: 'bot' });
      if (res.kind === 'target') shots += 1;
      applyShot(res, roster, r.ledger, r.log, i);
    }
    expect(shots).toBe(1000);
    expect(others.every((o) => o.applied.length === 0)).toBe(true);
    expect(me.applied.length).toBe(1000);
    expect(r.log.all.every((e: SimEvent) => e.type !== 'ShotHit' || e.zone === 'body')).toBe(true);
  });
});

// Hazards pinned as the documented behaviour (T-WCN-1, T-WCN-9, T-WCD-1, T-WCD-4, T-WCD-5; findings
// F-WCN-1, F-WCD-1, SEC-WC-17, RR-WC-4, RR-WC-13). Amendment AM-NFR-WC-12 (forged-resolution
// check) is not applied, so these tests pin what the committed code does today.
describe('hazards pinned for consumers (T-WCN-1, T-WCN-9, T-WCD-1, T-WCD-4, T-WCD-5)', () => {
  const BOUNDS = { min: v(-30, -1, -30), max: v(30, 10, 30) };
  const FLOOR = { min: v(-30, -1, -30), max: v(30, 0, 30) };
  const WORLD = createCollisionWorld([FLOOR], BOUNDS);
  const FROM_PLAYER = { id: 'player', kind: 'player' } as const;

  const body = (id: string, kind: ShooterKind, z = -10): Dummy => {
    const d = new Dummy(id, kind);
    d.volumes = (): HitVolumes => ({
      body: { pos: v(0, 0, z), radius: 0.5, height: 2 },
      head: { center: v(0, 1.7, z), radius: 0.25 },
    });
    return d;
  };
  const shoot = (roster: readonly Dummy[], shotId = 1) =>
    resolveShot(
      WORLD,
      roster,
      {
        shotId,
        weaponId: 'assault-rifle',
        origin: v(0, 1.6, 0),
        dir: v(0, 0, -1),
        bodyDamage: 22,
        noiseRadius: 35,
        spreadDeg: 0,
      },
      FROM_PLAYER,
    );

  it('T-WCN-1: a forged bot-on-bot resolution applies today (no kind check); a genuine one applies too', () => {
    const victim = new Dummy('b2', 'bot');
    const forged = rig(victim);
    const outcome = run(forged, target({ shooter: { id: 'bot-1', kind: 'bot' }, targetId: 'b2' }));
    // Pinned current behaviour (RR-WC-5). If AM-NFR-WC-12 is accepted this expectation flips to INERT.
    expect(outcome).toEqual({ applied: true, killed: false });
    expect(victim.health).toBe(78);

    const genuineVictim = body('b3', 'bot');
    const genuine = rig(genuineVictim);
    const res = shoot([genuineVictim]);
    expect(res.kind).toBe('target');
    expect(run(genuine, res).applied).toBe(true);
    expect(genuineVictim.health).toBeLessThan(100);
  });

  it('T-WCN-9: two shooters, one target, one tick: distinct shot ids both apply', () => {
    const victim = new Dummy('player', 'player');
    const r = rig(victim);
    const a = run(r, target({ shotId: 1, targetId: 'player', shooter: { id: 'bot-1', kind: 'bot' } }));
    const b = run(r, target({ shotId: 2, targetId: 'player', shooter: { id: 'bot-2', kind: 'bot' } }));
    expect([a.applied, b.applied]).toEqual([true, true]);
    expect(types(r)).toEqual(['ShotHit', 'ShotHit']);
  });

  it('T-WCN-9: the same shot id from two shooters (per-actor counters) loses the second hit (SEC-WC-17)', () => {
    const victim = new Dummy('player', 'player');
    const r = rig(victim);
    const first = run(r, target({ shotId: 1, targetId: 'player', shooter: { id: 'bot-1', kind: 'bot' } }));
    const second = run(r, target({ shotId: 1, targetId: 'player', shooter: { id: 'bot-2', kind: 'bot' } }));
    expect(first.applied).toBe(true);
    expect(second).toEqual(INERT);
    expect(types(r)).toEqual(['ShotHit']);
    expect(victim.applied.length).toBe(1);
  });

  it('T-WCD-1 (RR-WC-13): with duplicate ids resolve picks the live element and apply stays inert, silently', () => {
    const dead = body('bot-01', 'bot');
    dead.alive = false;
    const live = body('bot-01', 'bot');
    const roster = [dead, live];
    const res = shoot(roster);
    expect(res.kind === 'target' && res.targetId).toBe('bot-01');
    const r = rig(...roster);
    expect(run(r, res)).toEqual(INERT);
    expect(r.log.all.length).toBe(0);
    expect(live.health).toBe(100);
    expect(r.ledger.size).toBe(0);

    // Control: with unique ids the same shot applies, so the inert case above is not vacuous.
    const only = body('bot-01', 'bot');
    const control = rig(only);
    expect(run(control, shoot([only])).applied).toBe(true);
    expect(only.health).toBeLessThan(100);
  });

  it('T-WCD-4: a re-entrant applyDamage is inert and gives one ShotHit (the key is stored first)', () => {
    const victim = new Dummy('b1');
    const r = rig(victim);
    const inner: Array<{ applied: boolean; killed: boolean }> = [];
    const original = victim.applyDamage.bind(victim);
    victim.applyDamage = (healthLost: number, armorLost: number): void => {
      inner.push(run(r, target()));
      original(healthLost, armorLost);
    };
    expect(run(r, target())).toEqual({ applied: true, killed: false });
    expect(inner).toEqual([INERT]);
    expect(types(r)).toEqual(['ShotHit']);
    expect(victim.health).toBe(78);
  });

  it('T-WCD-5 (RR-WC-4): a throwing sink after the damage leaves it applied, the key stored and a retry inert', () => {
    const victim = new Dummy('b1');
    const r = rig(victim);
    const sink = new EventLog({ retainAll: true });
    sink.emit = (): void => {
      throw new Error('sink failed');
    };
    expect(() => applyShot(target(), r.bots, r.ledger, sink, 7)).toThrow('sink failed');
    expect(victim.applied.length).toBe(1); // positive: the damage landed before the throw
    expect(victim.health).toBe(78);
    expect(r.ledger.size).toBe(1);
    expect(run(r, target())).toEqual(INERT);
    expect(victim.applied.length).toBe(1);
  });
});
