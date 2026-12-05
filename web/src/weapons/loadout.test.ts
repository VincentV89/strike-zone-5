// Loadout and switching (T-WC-14, T-WC-27, T-WC-30 to T-WC-34, T-WC-42; rules BR-WC-16, BR-WC-27,
// BR-WC-30 to BR-WC-35, BR-WC-42).

import { describe, expect, it } from 'vitest';
import type { Rng, Vec3 } from '../sim-core/index';
import { createRng } from '../sim-core/index';
import { activeWeapon, createLoadout, switchWeapon } from './loadout';
import type { Loadout } from './loadout';
import { SPREAD_RESET_TICKS, WEAPON_IDS, WEAPON_SPECS, WEAPON_TICKS } from './weapon-specs';
import type { Slot } from './weapon-specs';
import { stepWeapon } from './weapon-state';
import type { MutableWeaponState, WeaponCommand, WeaponState } from './weapon-state';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

function cmd(over: Record<string, unknown> = {}): WeaponCommand {
  return {
    triggerHeld: false,
    triggerPressed: false,
    reload: false,
    scope: false,
    aimOrigin: v(0, 1.6, 0),
    aimDir: v(0, 0, -1),
    ...over,
  } as WeaponCommand;
}
const IDLE = cmd();
const PRESS = cmd({ triggerHeld: true, triggerPressed: true });
const mut = (w: WeaponState): MutableWeaponState => w as MutableWeaponState;
const weaponOf = (l: Loadout, slot: Slot): WeaponState => l.weapons[slot - 1] as WeaponState;

// Steps the active weapon for the given ticks and returns the ticks (relative to the first) with a shot.
function shotTicks(l: Loadout, ticks: number, input: (t: number) => WeaponCommand, rng: Rng = createRng(1)): number[] {
  const out: number[] = [];
  let next = 0;
  for (let t = 0; t < ticks; t += 1) {
    if (stepWeapon(activeWeapon(l), input(t), rng, () => next++).shots.length > 0) out.push(t);
  }
  return out;
}

describe('createLoadout (T-WC-30)', () => {
  it('builds three full weapons in slots 1, 2, 3 with slot 1 active and ready', () => {
    const l = createLoadout();
    expect(l.weapons.map((w) => w.spec.id)).toEqual(['assault-rifle', 'pistol', 'sniper']);
    expect(l.weapons.map((w) => [w.magazine, w.reserve])).toEqual([[30, 90], [15, 60], [5, 20]]);
    expect(l.weapons.every((w) => w.phase === 'ready' && w.phaseTicks === 0)).toBe(true);
    expect(l.activeSlot).toBe(1);
    expect(activeWeapon(l)).toBe(l.weapons[0]);
  });

  it('gives each call fresh weapons and a frozen weapon list', () => {
    const a = createLoadout();
    const b = createLoadout();
    expect(a).not.toBe(b);
    expect(a.weapons[0]).not.toBe(b.weapons[0]);
    expect(Object.isFrozen(a.weapons)).toBe(true);
  });

  it('activeWeapon follows the active slot', () => {
    const l = createLoadout();
    for (const slot of [2, 3, 1] as const) {
      switchWeapon(l, slot);
      expect(activeWeapon(l)).toBe(weaponOf(l, slot));
    }
  });
});

describe('switchWeapon (T-WC-31)', () => {
  it('switches for slots 1, 2, 3 that differ from the active slot', () => {
    for (const from of [1, 2, 3] as const) {
      for (const to of [1, 2, 3] as const) {
        const l = createLoadout();
        switchWeapon(l, from);
        const result = switchWeapon(l, to);
        expect(result).toBe(from !== to);
        expect(l.activeSlot).toBe(to);
      }
    }
  });

  it('returns false and changes nothing for the active slot and for every other value', () => {
    const bad: unknown[] = [1, 0, 4, -1, NaN, Infinity, 1.5, '2', '1', null, undefined, true, {}, [2], 2n];
    for (const slot of bad) {
      const l = createLoadout();
      const before = JSON.stringify(l);
      expect(switchWeapon(l, slot as number), String(slot)).toBe(false);
      expect(JSON.stringify(l)).toBe(before);
      expect(l.activeSlot).toBe(1);
    }
  });
});

describe('switch effects (T-WC-14, T-WC-32, T-WC-42)', () => {
  it('cancels a reload without losing or creating ammunition and never emits reload-end (T-WC-14)', () => {
    const l = createLoadout();
    switchWeapon(l, 2);
    const pistol = weaponOf(l, 2);
    mut(pistol).magazine = 3;
    const rng = createRng(1);
    const events: string[] = [];
    const total = pistol.magazine + pistol.reserve;
    // Finish the draw, start a reload, then switch away in the middle of it.
    for (let t = 0; t < WEAPON_TICKS.pistol.drawTicks; t += 1) stepWeapon(pistol, IDLE, rng, () => 0);
    stepWeapon(pistol, cmd({ reload: true }), rng, () => 0).events.forEach((e) => events.push(e));
    for (let t = 0; t < 20; t += 1) stepWeapon(pistol, IDLE, rng, () => 0).events.forEach((e) => events.push(e));
    expect(pistol.phase).toBe('reloading');
    expect(switchWeapon(l, 1)).toBe(true);
    expect(pistol.phase).toBe('ready');
    expect(pistol.phaseTicks).toBe(0);
    expect(pistol.magazine + pistol.reserve).toBe(total);
    expect(events).toEqual(['reload-start']);
    // Switch back: the reload does not resume and no rounds were moved.
    switchWeapon(l, 2);
    for (let t = 0; t < 200; t += 1) stepWeapon(pistol, IDLE, rng, () => 0).events.forEach((e) => events.push(e));
    expect(events).toEqual(['reload-start']);
    expect(pistol.magazine).toBe(3);
  });

  it('closes the scope of the outgoing weapon at once and in the next step (T-WC-42)', () => {
    const l = createLoadout();
    switchWeapon(l, 3);
    const sniper = weaponOf(l, 3);
    const rng = createRng(1);
    for (let t = 0; t < WEAPON_TICKS.sniper.drawTicks + 1; t += 1) {
      stepWeapon(sniper, cmd({ scope: true }), rng, () => 0);
    }
    expect(sniper.scoped).toBe(true);
    switchWeapon(l, 1);
    expect(sniper.scoped).toBe(false);
    expect(stepWeapon(activeWeapon(l), cmd({ scope: true }), rng, () => 0).scoped).toBe(false);
  });

  it('puts the incoming weapon in draw, not scoped, with its own cooldown and ammunition kept', () => {
    const l = createLoadout();
    mut(weaponOf(l, 3)).cooldownTicks = 50;
    mut(weaponOf(l, 3)).magazine = 2;
    switchWeapon(l, 3);
    const sniper = weaponOf(l, 3);
    expect(sniper.phase).toBe('drawing');
    expect(sniper.phaseTicks).toBe(WEAPON_TICKS.sniper.drawTicks);
    expect(sniper.scoped).toBe(false);
    expect(sniper.cooldownTicks).toBe(50);
    expect(sniper.magazine).toBe(2);
    expect(sniper.burstShots).toBe(0);
    expect(sniper.idleTicks).toBe(SPREAD_RESET_TICKS);
  });

  it('never shortens the sniper cooldown by switching away and back (T-WC-32)', () => {
    const l = createLoadout();
    switchWeapon(l, 3);
    const rng = createRng(1);
    let next = 0;
    const sniper = weaponOf(l, 3);
    for (let t = 0; t < WEAPON_TICKS.sniper.drawTicks; t += 1) stepWeapon(sniper, IDLE, rng, () => next++);
    expect(stepWeapon(sniper, PRESS, rng, () => next++).shots.length).toBe(1);
    const cooldownAfterShot = sniper.cooldownTicks;
    expect(cooldownAfterShot).toBe(WEAPON_TICKS.sniper.fireIntervalTicks - 1);
    // Away for a while: the pistol is stepped, the sniper is not.
    switchWeapon(l, 2);
    for (let t = 0; t < 120; t += 1) stepWeapon(activeWeapon(l), IDLE, rng, () => next++);
    expect(sniper.cooldownTicks).toBe(cooldownAfterShot);
    // Back: the draw (42 ticks) runs and the remaining cooldown (89) runs with it, so the first
    // shot is possible at the later of the two, which is the cooldown.
    switchWeapon(l, 3);
    const ticks = shotTicks(l, 200, () => PRESS);
    expect(ticks[0]).toBe(cooldownAfterShot);
    expect(ticks[0] ?? 0).toBeGreaterThan(WEAPON_TICKS.sniper.drawTicks);
  });

  it('resets spread growth on switch-in (T-WC-33)', () => {
    const l = createLoadout();
    const rng = createRng(1);
    let next = 0;
    const rifle = weaponOf(l, 1);
    const spreads: number[] = [];
    for (let t = 0; t < 24; t += 1) {
      stepWeapon(rifle, cmd({ triggerHeld: true }), rng, () => next++).shots.forEach((s) => spreads.push(s.spreadDeg));
    }
    expect(spreads).toEqual([1, 1.25, 1.5, 1.75]);
    switchWeapon(l, 2);
    switchWeapon(l, 1);
    expect(rifle.burstShots).toBe(0);
    for (let t = 0; t < WEAPON_TICKS['assault-rifle'].drawTicks; t += 1) stepWeapon(rifle, IDLE, rng, () => next++);
    const first = stepWeapon(rifle, cmd({ triggerHeld: true }), rng, () => next++);
    expect(first.shots[0]?.spreadDeg).toBe(1);
  });
});

describe('draw time (T-WC-27)', () => {
  it('allows the first shot at switch tick + draw ticks and none earlier, for each weapon', () => {
    for (const [from, to] of [[2, 1], [1, 2], [1, 3]] as const) {
      const l = createLoadout();
      switchWeapon(l, from);
      // Let the first draw finish, then switch at tick 0 of the measured run.
      for (let t = 0; t < 60; t += 1) stepWeapon(activeWeapon(l), IDLE, createRng(1), () => 0);
      expect(switchWeapon(l, to)).toBe(true);
      const id = weaponOf(l, to).spec.id;
      const ticks = shotTicks(l, 100, () => PRESS);
      expect(ticks[0], id).toBe(WEAPON_TICKS[id].drawTicks);
    }
  });

  it('blocks a manual reload during the draw', () => {
    const l = createLoadout();
    switchWeapon(l, 2);
    const pistol = weaponOf(l, 2);
    mut(pistol).magazine = 3;
    const events: string[] = [];
    for (let t = 0; t < WEAPON_TICKS.pistol.drawTicks; t += 1) {
      stepWeapon(pistol, cmd({ reload: true }), createRng(1), () => 0).events.forEach((e) => events.push(e));
    }
    // The reload input of the last draw tick sees phase drawing (counter 1) and is dropped too.
    expect(events).toEqual([]);
  });

  it('allows scoping during the draw (no rule forbids it, OI-WC-11)', () => {
    const l = createLoadout();
    switchWeapon(l, 3);
    expect(stepWeapon(activeWeapon(l), cmd({ scope: true }), createRng(1), () => 0).scoped).toBe(true);
  });
});

describe('only the active weapon is stepped (T-WC-34)', () => {
  it('keeps the counters of inactive weapons constant over 1,000 ticks', () => {
    const l = createLoadout();
    const rng = createRng(3);
    let next = 0;
    for (const w of l.weapons) mut(w).cooldownTicks = 7;
    mut(weaponOf(l, 2)).phase = 'reloading';
    mut(weaponOf(l, 2)).phaseTicks = 40;
    const before = [l.weapons[1], l.weapons[2]].map((w) => ({ ...w }));
    for (let t = 0; t < 1000; t += 1) {
      stepWeapon(activeWeapon(l), cmd({ triggerHeld: true, triggerPressed: t % 3 === 0, reload: t % 50 === 0 }), rng, () => next++);
    }
    expect([l.weapons[1], l.weapons[2]].map((w) => ({ ...w }))).toEqual(before);
    expect(WEAPON_IDS.length).toBe(3);
    expect(WEAPON_SPECS.sniper.scopeFovDeg).toBe(20);
  });
});

// T-WCN-8 (b) and T-WCD-3 (findings F-WCD-2, SEC-WC-18; amendment AM-DSN-WC-2). Never freeze a loadout.
describe('first sniper shot tick and frozen loadout (T-WCN-8, T-WCD-3)', () => {
  it('T-WCN-8 (b): after switchWeapon(l, 3) with the trigger pressed every tick the first shot is on tick 42', () => {
    const l = createLoadout();
    expect(switchWeapon(l, 3)).toBe(true);
    const sniper = weaponOf(l, 3);
    const seen: Array<readonly [number, string, number]> = [];
    const firstShot = shotTicks(
      l,
      60,
      (t) => {
        seen.push([t, sniper.phase, sniper.phaseTicks]);
        return PRESS;
      },
    );
    expect(firstShot[0]).toBe(WEAPON_TICKS.sniper.drawTicks);
    expect(firstShot[0]).toBe(42);
    // Before that step the phase is still drawing and the counter is already 0: a predicate on phase
    // alone is one tick late. Both facts are evaluated at tick 42 itself.
    expect(seen[42]).toEqual([42, 'drawing', 0]);
    expect(seen[41]?.[2]).toBe(1);
  });

  it('T-WCD-3: a frozen loadout makes switchWeapon throw after both weapons changed; the slot stays', () => {
    const l = Object.freeze(createLoadout());
    expect(() => switchWeapon(l, 2)).toThrow(TypeError);
    expect(l.activeSlot).toBe(1);
    expect(weaponOf(l, 1).phase).toBe('ready');
    expect(weaponOf(l, 2).phase).toBe('drawing');
    expect(weaponOf(l, 2).phaseTicks).toBe(WEAPON_TICKS.pistol.drawTicks);

    // Control: nothing frozen returns true and slot 2.
    const free = createLoadout();
    expect(switchWeapon(free, 2)).toBe(true);
    expect(free.activeSlot).toBe(2);
  });

  it('T-WCD-3: a frozen incoming weapon makes switchWeapon throw and leaves the slot unchanged', () => {
    const l = createLoadout();
    Object.freeze(weaponOf(l, 2));
    expect(() => switchWeapon(l, 2)).toThrow(TypeError);
    expect(l.activeSlot).toBe(1);
    expect(weaponOf(l, 2).phase).toBe('ready');
  });
});
