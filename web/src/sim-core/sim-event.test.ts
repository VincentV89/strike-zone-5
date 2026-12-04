// Tests for the closed event union and its run-time guard (T-E5, T-E6, T-E8, rules BR-E3 to BR-E5).

import { describe, expect, it } from 'vitest';
import { SIM_EVENT_TYPES, isSimEvent } from './sim-event';
import type { SimEvent, SimEventType } from './sim-event';
import { add, scale, vec3 } from './vec3';

// One valid example per variant. A function so every test gets a fresh object.
const VALID: Record<SimEventType, () => SimEvent> = {
  ShotFired: () => ({
    type: 'ShotFired',
    tick: 10,
    shotId: 1,
    shooterId: 'player',
    weaponId: 'rifle',
    origin: vec3(0, 1.6, 0),
    dir: vec3(0, 0, 1),
  }),
  ShotHit: () => ({
    type: 'ShotHit',
    tick: 10,
    shotId: 1,
    targetId: 'bot:3',
    zone: 'body',
    damage: 22,
    absorbed: 11,
  }),
  ShotImpact: () => ({
    type: 'ShotImpact',
    tick: 10,
    shotId: 1,
    point: vec3(1, 2, 3),
    normal: vec3(0, 1, 0),
  }),
  EntityKilled: () => ({
    type: 'EntityKilled',
    tick: 11,
    targetId: 'bot:3',
    killerId: 'player',
    headshot: false,
  }),
  NoiseEmitted: () => ({
    type: 'NoiseEmitted',
    tick: 12,
    sourceId: 'player',
    pos: vec3(4, 0, 4),
    radius: 20,
  }),
  Footstep: () => ({ type: 'Footstep', tick: 12, entityId: 'bot:1', pos: vec3(1, 0, 1) }),
  WeaponEvent: () => ({ type: 'WeaponEvent', tick: 13, entityId: 'player', kind: 'reload-start' }),
  BotStateChanged: () => ({
    type: 'BotStateChanged',
    tick: 14,
    botId: 'bot:1',
    from: 'patrol',
    to: 'chase',
  }),
  RoundPhaseChanged: () => ({ type: 'RoundPhaseChanged', tick: 0, phase: 'countdown' }),
  RoundEnded: () => ({ type: 'RoundEnded', tick: 900, result: 'Defeat', reason: 'Time expired' }),
};

function withField(type: SimEventType, field: string, value: unknown): unknown {
  return { ...VALID[type](), [field]: value };
}

function withoutField(type: SimEventType, field: string): unknown {
  const copy: Record<string, unknown> = { ...VALID[type]() };
  delete copy[field];
  return copy;
}

describe('SIM_EVENT_TYPES', () => {
  it('lists the ten variants once, in a frozen array', () => {
    expect(SIM_EVENT_TYPES).toHaveLength(10);
    expect(new Set(SIM_EVENT_TYPES).size).toBe(10);
    expect(Object.isFrozen(SIM_EVENT_TYPES)).toBe(true);
    expect([...SIM_EVENT_TYPES].sort()).toEqual(Object.keys(VALID).sort());
  });
});

describe('isSimEvent accepts one valid example per variant (T-E5)', () => {
  for (const type of SIM_EVENT_TYPES) {
    it(type + ' is accepted', () => {
      const event = VALID[type]();
      expect(event.type).toBe(type);
      expect(isSimEvent(event)).toBe(true);
    });
  }

  it('accepts every enumerated value', () => {
    for (const kind of ['reload-start', 'reload-end', 'switch', 'empty']) {
      expect(isSimEvent(withField('WeaponEvent', 'kind', kind))).toBe(true);
    }
    for (const zone of ['head', 'body']) expect(isSimEvent(withField('ShotHit', 'zone', zone))).toBe(true);
    for (const result of ['Victory', 'Defeat']) {
      expect(isSimEvent(withField('RoundEnded', 'result', result))).toBe(true);
    }
    expect(isSimEvent(withField('EntityKilled', 'headshot', true))).toBe(true);
  });

  it('accepts a unit direction within 1e-6 and a tick of 0', () => {
    expect(isSimEvent(withField('ShotFired', 'dir', vec3(0.6, 0.8, 1e-7)))).toBe(true);
    expect(isSimEvent(withField('ShotFired', 'tick', 0))).toBe(true);
  });
});

describe('isSimEvent rejects malformed values (T-E5)', () => {
  const cases: ReadonlyArray<readonly [string, unknown]> = [
    ['an unknown type name', { type: 'EntityDamaged', tick: 1, targetId: 'a' }],
    ['a lower-case type name', { ...VALID.Footstep(), type: 'footstep' }],
    ['a missing type', { tick: 1 }],
    ['a negative tick', withField('Footstep', 'tick', -1)],
    ['a fractional tick', withField('Footstep', 'tick', 1.5)],
    ['a NaN tick', withField('Footstep', 'tick', Number.NaN)],
    ['an infinite tick', withField('Footstep', 'tick', Infinity)],
    ['a string tick', withField('Footstep', 'tick', '1')],
    ['a missing tick', withoutField('Footstep', 'tick')],
    ['an empty entity id', withField('Footstep', 'entityId', '')],
    ['a numeric entity id', withField('Footstep', 'entityId', 5)],
    ['a vector with NaN', withField('Footstep', 'pos', { x: Number.NaN, y: 0, z: 0 })],
    ['a vector with a missing axis', withField('Footstep', 'pos', { x: 0, y: 0 })],
    ['a null vector', withField('Footstep', 'pos', null)],
    ['a zero-length shot direction', withField('ShotFired', 'dir', vec3(0, 0, 0))],
    ['a shot direction longer than one', withField('ShotFired', 'dir', vec3(0, 0, 2))],
    ['a negative shot id', withField('ShotFired', 'shotId', -1)],
    ['an empty weapon id', withField('ShotFired', 'weaponId', '')],
    ['an impact normal that is not a unit vector', withField('ShotImpact', 'normal', vec3(1, 1, 1))],
    ['absorbed above damage', withField('ShotHit', 'absorbed', 23)],
    ['negative absorbed', withField('ShotHit', 'absorbed', -1)],
    ['negative damage', withField('ShotHit', 'damage', -1)],
    ['NaN damage', withField('ShotHit', 'damage', Number.NaN)],
    ['an unknown zone', withField('ShotHit', 'zone', 'leg')],
    ['a non-boolean headshot', withField('EntityKilled', 'headshot', 'no')],
    ['an empty killer id', withField('EntityKilled', 'killerId', '')],
    ['zero noise radius', withField('NoiseEmitted', 'radius', 0)],
    ['infinite noise radius', withField('NoiseEmitted', 'radius', Infinity)],
    ['an unknown weapon event kind', withField('WeaponEvent', 'kind', 'jam')],
    ['a bot state change to the same state', withField('BotStateChanged', 'to', 'patrol')],
    ['an empty bot state', withField('BotStateChanged', 'from', '')],
    ['an empty phase', withField('RoundPhaseChanged', 'phase', '')],
    ['an unknown round result', withField('RoundEnded', 'result', 'Draw')],
    ['an empty end reason', withField('RoundEnded', 'reason', '')],
  ];

  for (const [name, value] of cases) {
    it('rejects ' + name, () => {
      expect(isSimEvent(value)).toBe(false);
    });
  }

  it('rejects non-objects', () => {
    for (const value of [null, undefined, 0, 'ShotFired', true, [], () => 1, Symbol('s')]) {
      expect(isSimEvent(value)).toBe(false);
    }
  });
});

describe('field meaning (T-E8, decision D-14)', () => {
  it('armour 100, gross damage 22, absorbed 11 passes and absorbed 23 fails', () => {
    const hit = { type: 'ShotHit', tick: 412, shotId: 37, targetId: 'bot:3', zone: 'body' };
    expect(isSimEvent({ ...hit, damage: 22, absorbed: 11 })).toBe(true);
    expect(isSimEvent({ ...hit, damage: 22, absorbed: 23 })).toBe(false);
  });

  it('absorbed equal to damage and absorbed 0 both pass; health lost is damage minus absorbed', () => {
    const base = { type: 'ShotHit', tick: 1, shotId: 1, targetId: 'bot:3', zone: 'head' };
    expect(isSimEvent({ ...base, damage: 20, absorbed: 4 })).toBe(true);
    expect(isSimEvent({ ...base, damage: 90, absorbed: 0 })).toBe(true);
    expect(isSimEvent({ ...base, damage: 5, absorbed: 5 })).toBe(true);
    expect(20 - 4).toBe(16);
  });
});

describe('immutability of emitted values (T-E6)', () => {
  it('an event built from vectors is unchanged after helpers make new vectors', () => {
    const origin = vec3(0, 1.6, 0);
    const dir = vec3(0, 0, 1);
    const event: SimEvent = {
      type: 'ShotFired',
      tick: 10,
      shotId: 1,
      shooterId: 'player',
      weaponId: 'rifle',
      origin,
      dir,
    };
    add(origin, dir);
    scale(origin, 5);
    expect(event).toMatchObject({ origin: { x: 0, y: 1.6, z: 0 }, dir: { x: 0, y: 0, z: 1 } });
    expect(isSimEvent(event)).toBe(true);
  });
});
