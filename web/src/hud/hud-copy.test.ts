// Tests of hud-copy.ts: the closed copy constants and the three switch lookups (BR-HUD-70 to
// BR-HUD-72; T-HUD-70, T-HUD-71, T-HUD-72, T-HUD-101, T-HUD-112, T-HUD-113, T-HUD-124; amendments
// AM-NFR-HN-2 and AM-SDD-HN-7).

import { describe, expect, it } from 'vitest';
import type { WeaponId } from '../round-engine/index';
import { HUD_COPY, announcementText, slotLabel, weaponLabel } from './hud-copy';

const COPY_KEYS: readonly string[] = [
  'region',
  'time',
  'enemies',
  'kills',
  'health',
  'armor',
  'lowHealth',
  'reloading',
  'reloadPrompt',
  'noAmmo',
  'scoped',
  'headshot',
  'noWeapon',
  'weaponAssaultRifle',
  'weaponPistol',
  'weaponSniper',
  'weaponUnknown',
  'slotRifle',
  'slotPistol',
  'slotSniper',
  'announceLowHealth',
  'announceLastEnemy',
  'announceMagazineEmpty',
  'announceNoAmmunition',
];

// Drift guard (AM-SDD-HN-7): a fourth weapon id in the weapons unit makes this literal fail the
// type check because a property is missing. The real ids are not imported (hud has no edge to
// weapons).
const REAL_IDS: Record<WeaponId, true> = {
  'assault-rifle': true,
  pistol: true,
  sniper: true,
};

// The corpus of SEC-HN-05 (project rule untrusted-ids-never-index-plain-objects) plus other shapes.
const HOSTILE: readonly unknown[] = [
  '__proto__',
  'constructor',
  'toString',
  'hasOwnProperty',
  'valueOf',
  '',
  'Assault Rifle',
  'sniper-rifle',
  null,
  undefined,
  0,
  1.5,
  NaN,
  {},
  [],
  true,
];

function isPrintableAscii(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) {
      return false;
    }
  }
  return true;
}

describe('HUD_COPY', () => {
  it('has exactly the closed key set, all scalar non-empty printable ASCII (T-HUD-70, T-HUD-112)', () => {
    expect(Object.keys(HUD_COPY).sort()).toEqual([...COPY_KEYS].sort());
    expect(Object.isFrozen(HUD_COPY)).toBe(true);
    let evaluated = 0;
    for (const key of Object.keys(HUD_COPY)) {
      const value: unknown = Reflect.get(HUD_COPY, key);
      expect(typeof value).toBe('string');
      expect((value as string).length).toBeGreaterThan(0);
      expect(isPrintableAscii(value as string)).toBe(true);
      evaluated += 1;
    }
    expect(evaluated).toBe(COPY_KEYS.length);
  });

  it('holds the approved sentences', () => {
    expect(HUD_COPY.lowHealth).toBe('LOW HEALTH');
    expect(HUD_COPY.reloading).toBe('Reloading');
    expect(HUD_COPY.reloadPrompt).toBe('Reload (R)');
    expect(HUD_COPY.noAmmo).toBe('No ammunition');
    expect(HUD_COPY.scoped).toBe('Scoped');
    expect(HUD_COPY.headshot).toBe('Headshot');
  });

  it('holds no absolute URL (T-HUD-72; the term list is read by the forbidden-terms row)', () => {
    const needle = ['ht', 'tp'].join('');
    for (const key of Object.keys(HUD_COPY)) {
      expect(String(Reflect.get(HUD_COPY, key)).toLowerCase().includes(needle)).toBe(false);
    }
  });
});

describe('weaponLabel', () => {
  it('names the three real ids and none gives the default (T-HUD-71, T-HUD-124)', () => {
    expect(weaponLabel('assault-rifle')).toBe('Assault Rifle');
    expect(weaponLabel('pistol')).toBe('Pistol');
    expect(weaponLabel('sniper')).toBe('Sniper Rifle');
    const ids = Object.keys(REAL_IDS);
    expect(ids.length).toBe(3);
    for (const id of ids) {
      expect(weaponLabel(id)).not.toBe(HUD_COPY.weaponUnknown);
    }
  });

  it('gives the closed default for every hostile id, never a function or object (T-HUD-101, T-HUD-113)', () => {
    let evaluated = 0;
    for (const id of HOSTILE) {
      const label: unknown = weaponLabel(id as string);
      expect(label).toBe(HUD_COPY.weaponUnknown);
      evaluated += 1;
    }
    expect(evaluated).toBe(HOSTILE.length);
  });
});

describe('slotLabel', () => {
  it('names slots 1, 2 and 3', () => {
    expect(slotLabel(1)).toBe('Rifle');
    expect(slotLabel(2)).toBe('Pistol');
    expect(slotLabel(3)).toBe('Sniper');
  });

  it('gives the empty string for any other value', () => {
    for (const slot of [0, 4, -1, 1.5, NaN, Infinity, '1', null, undefined, {}, [], '__proto__']) {
      expect(slotLabel(slot as number)).toBe('');
    }
  });
});

describe('announcementText', () => {
  it('has one sentence per key (T-HUD-71)', () => {
    expect(announcementText('low-health')).toBe('Low health');
    expect(announcementText('last-enemy')).toBe('One enemy left');
    expect(announcementText('magazine-empty')).toBe('Magazine empty');
    expect(announcementText('no-ammunition')).toBe('No ammunition');
  });

  it('gives the empty string for null and every hostile key', () => {
    expect(announcementText(null)).toBe('');
    for (const key of HOSTILE) {
      expect(announcementText(key as string)).toBe('');
    }
  });
});
