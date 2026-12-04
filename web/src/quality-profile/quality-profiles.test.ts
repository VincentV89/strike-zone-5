import { describe, expect, it } from 'vitest';
import { SETTINGS_SCHEMA } from '../settings/index';
import { QUALITY_PROFILES, getQualityProfile } from './quality-profiles';
import type { QualityProfile } from './quality-profiles';

const IDS = ['low', 'medium', 'high'] as const;
const NUMERIC_FIELDS = [
  'shadowMapSize',
  'renderScale',
  'effectDensity',
  'aiPerceptionHz',
  'aiReplanHz',
] as const;

// Reaction times of RD-8, in seconds (Easy, Normal, Hard).
const REACTION = { easy: 0.9, normal: 0.5, hard: 0.25 } as const;

describe('quality profile table (BR-QP-01 to BR-QP-08)', () => {
  it('T-QP-01 has exactly the keys low, medium and high, equal to the graphicsQuality enum', () => {
    expect(Object.keys(QUALITY_PROFILES)).toEqual([...IDS]);
    expect(Object.keys(QUALITY_PROFILES)).toEqual([...SETTINGS_SCHEMA.graphicsQuality.values]);
    for (const id of IDS) {
      const profile = QUALITY_PROFILES[id];
      expect(profile.id).toBe(id);
      expect(Object.keys(profile).sort()).toEqual(
        [
          'advancedEffects',
          'aiPerceptionHz',
          'aiReplanHz',
          'effectDensity',
          'id',
          'renderScale',
          'shadowMapSize',
        ].sort(),
      );
      expect(typeof profile.advancedEffects).toBe('boolean');
    }
  });

  it('T-QP-02 rises strictly from Low to High in every numeric field, Medium between', () => {
    const { low, medium, high } = QUALITY_PROFILES;
    for (const field of NUMERIC_FIELDS) {
      expect(low[field], field).toBeLessThan(medium[field]);
      expect(medium[field], field).toBeLessThan(high[field]);
    }
    expect(low.advancedEffects).toBe(false);
  });

  it('T-QP-02 gives Low and High a different shadow size and render scale (BR-QP-03)', () => {
    expect(QUALITY_PROFILES.low.shadowMapSize).not.toBe(QUALITY_PROFILES.high.shadowMapSize);
    expect(QUALITY_PROFILES.low.renderScale).not.toBe(QUALITY_PROFILES.high.renderScale);
  });

  it('T-QP-02 keeps every value in a sensible range', () => {
    for (const id of IDS) {
      const profile = QUALITY_PROFILES[id];
      expect(Number.isInteger(profile.shadowMapSize)).toBe(true);
      expect(profile.renderScale).toBeGreaterThan(0);
      expect(profile.renderScale).toBeLessThanOrEqual(1);
      expect(profile.effectDensity).toBeGreaterThan(0);
      expect(profile.effectDensity).toBeLessThanOrEqual(1);
    }
  });

  it('T-QP-03 divides 60 into whole ticks for every perception and replan rate', () => {
    for (const id of IDS) {
      const profile = QUALITY_PROFILES[id];
      expect(Number.isInteger(60 / profile.aiPerceptionHz), `${id} perception`).toBe(true);
      expect(Number.isInteger(60 / profile.aiReplanHz), `${id} replan`).toBe(true);
    }
  });

  it('T-QP-04 uses 10 Hz perception for High and replans of at most 2 Hz everywhere', () => {
    expect(QUALITY_PROFILES.high.aiPerceptionHz).toBe(10);
    for (const id of IDS) expect(QUALITY_PROFILES[id].aiReplanHz).toBeLessThanOrEqual(2);
  });

  it('T-QP-05 returns Medium for anything that is not exactly low, medium or high', () => {
    expect(getQualityProfile('low')).toBe(QUALITY_PROFILES.low);
    expect(getQualityProfile('medium')).toBe(QUALITY_PROFILES.medium);
    expect(getQualityProfile('high')).toBe(QUALITY_PROFILES.high);
    const bad: unknown[] = [
      '__proto__',
      'constructor',
      'toString',
      'hasOwnProperty',
      'valueOf',
      'High',
      ' high',
      'high\0',
      'ultra',
      '',
      undefined,
      null,
      0,
      {},
      [],
      Symbol('high'),
    ];
    for (const id of bad) expect(getQualityProfile(id)).toBe(QUALITY_PROFILES.medium);
  });

  it('T-QP-06 freezes the table and every profile, and returns the same object each call', () => {
    expect(Object.isFrozen(QUALITY_PROFILES)).toBe(true);
    for (const id of IDS) {
      expect(Object.isFrozen(QUALITY_PROFILES[id])).toBe(true);
      expect(getQualityProfile(id)).toBe(getQualityProfile(id));
    }
    const profile: QualityProfile = QUALITY_PROFILES.low;
    expect(() => {
      (profile as { shadowMapSize: number }).shadowMapSize = 1;
    }).toThrow(TypeError);
  });

  it('T-QP-08 keeps Easy, Normal, Hard in order on every preset for the worst perception delay', () => {
    for (const id of IDS) {
      const interval = 1 / QUALITY_PROFILES[id].aiPerceptionHz;
      expect(REACTION.hard + interval, `${id} hard worst`).toBeLessThan(REACTION.normal);
      expect(REACTION.normal + interval, `${id} normal worst`).toBeLessThan(REACTION.easy);
    }
  });
});
