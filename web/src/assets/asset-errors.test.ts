// Error types, the label vocabulary and the throw helper (T-PA-18, T-PA-19, T-PA-105, T-PA-121;
// BR-PA-18, BR-PA-19, SEC-PA-05, AM-SDD-PA-3).

import { describe, expect, it } from 'vitest';
import { MATERIAL_IDS } from '../maps/index';
import { ASSET_LABELS, AssetConfigError, AssetLoadError, fail, isAssetLabel } from './asset-errors';
import type { AssetLabel } from './asset-errors';

const j = (...parts: string[]): string => parts.join('');

describe('T-PA-121: the label vocabulary', () => {
  it('has the five fixed labels, then one texture label per material id in order (20)', () => {
    const expected: string[] = ['map', 'materials', 'geometry', 'audio-recipes', 'progress-callback'];
    for (const id of MATERIAL_IDS) expected.push('texture:' + id);
    expect(expected.length).toBe(20);
    expect([...ASSET_LABELS]).toEqual(expected);
    expect(new Set(ASSET_LABELS).size).toBe(20);
    expect(Object.isFrozen(ASSET_LABELS)).toBe(true);
  });

  it('every label is at most 24 UTF-16 units and the longest message is at most 46', () => {
    let longest = 0;
    for (const label of ASSET_LABELS) {
      expect(label.length).toBeLessThanOrEqual(24);
      longest = Math.max(longest, new AssetLoadError(label).message.length);
    }
    expect(longest).toBeLessThanOrEqual(46);
  });

  it('isAssetLabel is true for exactly the 20 labels and false for a hostile corpus', () => {
    for (const label of ASSET_LABELS) expect(isAssetLabel(label), label).toBe(true);
    const nullProto = Object.create(null) as object;
    const boxed = new String('map');
    const hostile: unknown[] = [
      Symbol('map'),
      boxed,
      { toString: () => 'map' },
      '__proto__',
      'constructor',
      'toString',
      'x'.repeat(10000),
      nullProto,
      null,
      undefined,
      5,
      true,
      'texture:',
      'texture:unknown',
      'MAP',
      ' map',
      'map ',
      'start',
      [],
    ];
    expect(hostile.length).toBeGreaterThanOrEqual(10);
    for (const value of hostile) expect(isAssetLabel(value)).toBe(false);
  });
});

describe('T-PA-19 and T-PA-105: AssetLoadError', () => {
  it('has the name, a literal message, the label and the cause', () => {
    const cause = new Error('inner');
    const error = new AssetLoadError('texture:crate-wood', cause);
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(AssetLoadError);
    expect(error.name).toBe('AssetLoadError');
    expect(error.assetLabel).toBe('texture:crate-wood');
    expect(error.message).toBe('Asset failed to load: texture:crate-wood');
    expect(error.cause).toBe(cause);
  });

  it('keeps a string, an object and undefined as an own cause property', () => {
    expect(new AssetLoadError('map', 'text').cause).toBe('text');
    const thing = { a: 1 };
    expect(new AssetLoadError('map', thing).cause).toBe(thing);
    const plain = new AssetLoadError('map', undefined);
    expect(Object.hasOwn(plain, 'cause')).toBe(true);
    expect(plain.cause).toBeUndefined();
    const omitted = new AssetLoadError('map');
    expect(Object.hasOwn(omitted, 'cause')).toBe(true);
  });

  it('constructs without throwing for any label and reports the word unknown', () => {
    const thrower = {
      toString: (): string => {
        throw new Error('toString must not be called');
      },
    };
    const labels: unknown[] = [Symbol('x'), thrower, Object.create(null), 7, undefined, null, 'x'.repeat(10000), '__proto__', new String('map')];
    expect(labels.length).toBe(9);
    for (const label of labels) {
      const error = new AssetLoadError(label as AssetLabel);
      expect(error.assetLabel).toBe('unknown');
      expect(error.message).toBe('Asset failed to load: unknown');
      expect(error.name).toBe('AssetLoadError');
    }
  });

  it('the message never holds the text of the cause', () => {
    const secret = j('dist', 'inct-', 'cause-text');
    const error = new AssetLoadError('geometry', new Error(secret));
    expect(error.message).not.toContain(secret);
    expect(JSON.stringify(error.assetLabel)).not.toContain(secret);
  });
});

describe('AssetConfigError and fail', () => {
  it('AssetConfigError has its own name and keeps the literal message', () => {
    const error = new AssetConfigError('a literal');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('AssetConfigError');
    expect(error.message).toBe('a literal');
  });

  it('fail throws an AssetConfigError with exactly its argument', () => {
    expect(() => fail('stop here')).toThrow(AssetConfigError);
    try {
      fail('stop here');
    } catch (caught) {
      expect((caught as Error).message).toBe('stop here');
    }
  });
});
