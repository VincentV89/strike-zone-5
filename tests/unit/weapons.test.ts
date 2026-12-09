import { describe, expect, it } from 'vitest';
import { WEAPONS } from '../../src/weapons/weaponDefs';
import {
  WeaponSystem,
  cycleWeapon,
  type WeaponEvent,
  type WeaponInput,
} from '../../src/weapons/weaponSystem';

const DT = 1 / 60;
const idle: WeaponInput = {
  fireHeld: false,
  aimHeld: false,
  reloadPressed: false,
  switchTo: null,
  moveSpeed: 0,
  airborne: false,
};

function run(ws: WeaponSystem, seconds: number, input: Partial<WeaponInput> = {}): WeaponEvent[] {
  const out: WeaponEvent[] = [];
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) out.push(...ws.update(DT, { ...idle, ...input }));
  return out;
}
const fires = (ev: WeaponEvent[]) => ev.filter((e) => e.type === 'fire').length;

function ready(id: 'rifle' | 'pistol' | 'sniper'): WeaponSystem {
  const ws = new WeaponSystem(() => 0.5);
  if (id !== 'rifle') {
    ws.update(DT, { ...idle, switchTo: id });
    run(ws, 1);
  }
  return ws;
}

describe('assault rifle', () => {
  it('fires 10 ± 1 rounds when held for 1 s', () => {
    const ws = ready('rifle');
    const n = fires(run(ws, 1.0, { fireHeld: true }));
    expect(n).toBeGreaterThanOrEqual(9);
    expect(n).toBeLessThanOrEqual(11);
    expect(ws.ammo.rifle.mag).toBe(30 - n);
  });

  it('reload from empty moves 30 rounds in 2.5 s', () => {
    const ws = ready('rifle');
    ws.ammo.rifle.mag = 0;
    const ev = run(ws, 1 / 60, { reloadPressed: true });
    expect(ev.some((e) => e.type === 'reloadStart')).toBe(true);
    run(ws, 2.4);
    expect(ws.ammo.rifle.mag).toBe(0);
    run(ws, 0.15);
    expect(ws.ammo.rifle).toEqual({ mag: 30, reserve: 60 });
  });

  it('recoil and spread grow under sustained fire and recover afterwards', () => {
    const ws = ready('rifle');
    const base = ws.currentSpread(0, false);
    run(ws, 0.8, { fireHeld: true });
    const recoil = ws.recoilOffset;
    expect(recoil).toBeGreaterThan(2);
    expect(ws.currentSpread(0, false)).toBeGreaterThan(base + 1);
    run(ws, 2);
    expect(ws.recoilOffset).toBeLessThan(recoil * 0.1);
    expect(ws.currentSpread(0, false)).toBeCloseTo(base);
  });

  it('movement and airborne inaccuracy increase spread', () => {
    const ws = ready('rifle');
    expect(ws.currentSpread(5, false)).toBeGreaterThan(ws.currentSpread(0, false));
    expect(ws.currentSpread(0, true)).toBeGreaterThan(ws.currentSpread(5, false));
  });
});

describe('pistol', () => {
  it('holding fire for 2 s fires exactly one shot', () => {
    const ws = ready('pistol');
    expect(fires(run(ws, 2, { fireHeld: true }))).toBe(1);
  });

  it('two clicks 50 ms apart fire only once', () => {
    const ws = ready('pistol');
    const ev = [
      ...run(ws, 0.02, { fireHeld: true }),
      ...run(ws, 0.03),
      ...run(ws, 0.3, { fireHeld: true }),
    ];
    expect(fires(ev)).toBe(1);
  });

  it('is ready to fire within 0.3 s of switching', () => {
    const ws = ready('rifle');
    ws.update(DT, { ...idle, switchTo: 'pistol' });
    run(ws, 0.3);
    expect(ws.state).toBe('ready');
    expect(WEAPONS.pistol.drawTime).toBeLessThanOrEqual(0.3);
  });
});

describe('sniper', () => {
  it('scopes with right mouse and unscopes on release and when cycling the bolt', () => {
    const ws = ready('sniper');
    run(ws, 0.05, { aimHeld: true });
    expect(ws.scoped).toBe(true);
    expect(WEAPONS.sniper.scopeFov).toBeLessThanOrEqual(30);
    run(ws, 0.05);
    expect(ws.scoped).toBe(false);
    run(ws, 0.05, { aimHeld: true });
    const ev = run(ws, 0.05, { aimHeld: true, fireHeld: true });
    expect(fires(ev)).toBe(1);
    expect(ws.scoped).toBe(false);
    run(ws, 1.6, { aimHeld: true });
    expect(ws.scoped).toBe(true);
  });

  it('scoped spread ≤ 0.1° and unscoped ≥ 3°', () => {
    const ws = ready('sniper');
    expect(ws.currentSpread(0, false)).toBeGreaterThanOrEqual(3);
    run(ws, 0.05, { aimHeld: true });
    expect(ws.currentSpread(0, false)).toBeLessThanOrEqual(0.1);
  });

  it('two fire inputs 0.5 s apart fire only the first', () => {
    const ws = ready('sniper');
    const ev = [
      ...run(ws, 0.05, { fireHeld: true }),
      ...run(ws, 0.45),
      ...run(ws, 0.05, { fireHeld: true }),
    ];
    expect(fires(ev)).toBe(1);
  });
});

describe('shared weapon rules', () => {
  it('dry-fires with no ammo and does not shoot', () => {
    const ws = ready('rifle');
    ws.ammo.rifle.mag = 0;
    ws.ammo.rifle.reserve = 0;
    const ev = run(ws, 0.5, { fireHeld: true });
    expect(fires(ev)).toBe(0);
    expect(ev.filter((e) => e.type === 'dryFire')).toHaveLength(1);
  });

  it('auto-reloads when firing on an empty magazine with reserve left', () => {
    const ws = ready('rifle');
    ws.ammo.rifle.mag = 0;
    const ev = run(ws, 0.05, { fireHeld: true });
    expect(ev.map((e) => e.type)).toEqual(expect.arrayContaining(['dryFire', 'reloadStart']));
  });

  it('switching cancels a reload without losing ammo', () => {
    const ws = ready('rifle');
    ws.ammo.rifle.mag = 10;
    run(ws, 0.05, { reloadPressed: true });
    expect(ws.state).toBe('reloading');
    const ev = run(ws, 0.05, { switchTo: 'pistol' });
    expect(ev.some((e) => e.type === 'reloadCancel')).toBe(true);
    expect(ws.ammo.rifle).toEqual({ mag: 10, reserve: 90 });
  });

  it('R does nothing with a full magazine or empty reserve', () => {
    const ws = ready('rifle');
    expect(run(ws, 0.05, { reloadPressed: true }).some((e) => e.type === 'reloadStart')).toBe(
      false,
    );
    ws.ammo.rifle.mag = 5;
    ws.ammo.rifle.reserve = 0;
    expect(run(ws, 0.05, { reloadPressed: true }).some((e) => e.type === 'reloadStart')).toBe(
      false,
    );
  });

  it('reload transfers min(mag space, reserve)', () => {
    const ws = ready('rifle');
    ws.ammo.rifle.mag = 20;
    ws.ammo.rifle.reserve = 4;
    run(ws, 3, { reloadPressed: true });
    expect(ws.ammo.rifle).toEqual({ mag: 24, reserve: 0 });
  });

  it('draw time blocks fire', () => {
    const ws = ready('rifle');
    ws.update(DT, { ...idle, switchTo: 'sniper' });
    expect(fires(run(ws, 0.3, { fireHeld: true }))).toBe(0);
  });

  it('cycles weapons with the wheel and resets to full ammo', () => {
    expect(cycleWeapon('rifle', 1)).toBe('pistol');
    expect(cycleWeapon('rifle', -1)).toBe('sniper');
    const ws = ready('rifle');
    run(ws, 1, { fireHeld: true });
    ws.reset();
    expect(ws.ammoSnapshot()).toEqual({
      rifle: { mag: 30, reserve: 90 },
      pistol: { mag: 15, reserve: 45 },
      sniper: { mag: 5, reserve: 15 },
    });
  });
});
