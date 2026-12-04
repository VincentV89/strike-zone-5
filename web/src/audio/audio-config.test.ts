// Tests of audio-config.ts: the total readers, the counter, the accept forms and the closed
// lists (T-AU-109, T-AU-169; rules SEC-AU-03, SEC-AU-04, SEC-AU-05, SD-AU-3, SD-AU-4, SD-AU-8).

import { describe, expect, it } from 'vitest';
import {
  AUDIO_CONFIG,
  AUDIO_SOUND_IDS,
  callPort,
  isFiniteNumber,
  isId,
  isList,
  isTick,
  isUnit,
  priorityFor,
  readIndex,
  readList,
  readProp,
  readVec3,
  saturatingAdd,
  soundAt,
  soundSlotOf,
} from './audio-config';

function revoked(target: object): object {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}

describe('readProp and isList never throw', () => {
  it('reads own, inherited and prototype-getter values once', () => {
    class Holder {
      get shown(): number {
        return 7;
      }
    }
    expect(readProp({ a: 1 }, 'a')).toBe(1);
    expect(readProp(new Holder(), 'shown')).toBe(7);
    expect(readProp(Object.create({ inherited: 3 }), 'inherited')).toBe(3);
  });

  it('gives undefined for primitives, null, functions and hostile objects', () => {
    const hostile = {
      get boom(): number {
        throw new Error('no');
      },
    };
    for (const v of [undefined, null, 5, 'text', true, 5n, Symbol('s'), () => 1]) {
      expect(readProp(v, 'x')).toBeUndefined();
    }
    expect(readProp(hostile, 'boom')).toBeUndefined();
    expect(readProp(revoked({ a: 1 }), 'a')).toBeUndefined();
  });

  it('isList is false for a revoked proxy and true for arrays', () => {
    expect(isList([])).toBe(true);
    expect(isList({ length: 0 })).toBe(false);
    expect(isList(revoked([]))).toBe(false);
  });

  it('readIndex is readProp with a string key', () => {
    expect(readIndex(['a', 'b'], 1)).toBe('b');
    expect(readIndex(['a'], 5)).toBeUndefined();
    expect(readIndex(null, 0)).toBeUndefined();
  });
});

describe('readList caps before it reads any element', () => {
  it('reports count and over for a real list', () => {
    expect(readList([1, 2, 3], 2)).toEqual({ kind: 'ok', count: 2, over: 1 });
    expect(readList([], 5)).toEqual({ kind: 'ok', count: 0, over: 0 });
  });

  it('is bad for non-lists, a revoked proxy and a lookalike object', () => {
    for (const v of [undefined, null, 5, 'abc', {}, { length: 3 }, revoked([])]) {
      expect(readList(v, 10).kind).toBe('bad');
    }
  });

  it('a proxy over [] with length 1e9 gives over 1e9 - cap and at most cap element reads (T-AU-103)', () => {
    let reads = 0;
    const big = new Proxy([] as unknown[], {
      get(target, key, receiver) {
        if (key === 'length') return 1e9;
        reads += 1;
        return Reflect.get(target, key, receiver);
      },
    });
    const list = readList(big, 256);
    expect(list).toEqual({ kind: 'ok', count: 256, over: 1e9 - 256 });
    expect(reads).toBe(0);
  });

  it('a sparse array of length 4294967295 is capped without a loop over it (T-AU-104)', () => {
    const sparse = new Array<number>(4294967295);
    expect(readList(sparse, 256)).toEqual({ kind: 'ok', count: 256, over: 4294967295 - 256 });
  });

  it('a result is a frozen literal', () => {
    expect(Object.isFrozen(readList([1], 4))).toBe(true);
    expect(Object.isFrozen(readList(1, 4))).toBe(true);
  });
});

describe('callPort', () => {
  it('returns the value of a call that returns', () => {
    expect(callPort(() => 5)).toEqual({ ok: true, value: 5 });
  });

  it('turns any throw into a failure and never reads the thrown value', () => {
    for (const thrown of [new Error('x'), null, undefined, 5, 'text', { toString: 1 }]) {
      expect(
        callPort(() => {
          throw thrown;
        }),
      ).toEqual({ ok: false, value: undefined });
    }
  });
});

describe('saturatingAdd (T-AU-109, T-AU-169)', () => {
  it('adds amounts', () => {
    expect(saturatingAdd(0, 1)).toBe(1);
    expect(saturatingAdd(10, 4294967039)).toBe(4294967049);
  });

  it('saturates at the literal 9007199254740991', () => {
    expect(saturatingAdd(9007199254740990, 1)).toBe(9007199254740991);
    expect(saturatingAdd(9007199254740991, 1)).toBe(9007199254740991);
    expect(saturatingAdd(9007199254740990, 5)).toBe(9007199254740991);
    expect(saturatingAdd(5, 9007199254740991)).toBe(9007199254740991);
    expect(AUDIO_CONFIG.SATURATION).toBe(9007199254740991);
  });

  it('an invalid amount or current leaves the counter alone', () => {
    for (const by of [0, -1, 1.5, NaN, Infinity, '1', null, undefined, 2 ** 60]) {
      expect(saturatingAdd(7, by as number)).toBe(7);
    }
    expect(saturatingAdd(1.5, 1)).toBe(1.5);
    expect(saturatingAdd(-1, 1)).toBe(-1);
    expect(saturatingAdd(NaN, 1)).toBeNaN();
  });
});

describe('accept forms', () => {
  it('isId needs a string of 1 to 64 units', () => {
    expect(isId('a')).toBe(true);
    expect(isId('x'.repeat(64))).toBe(true);
    for (const v of ['', 'x'.repeat(65), 1, null, undefined, {}, ['a']]) expect(isId(v)).toBe(false);
  });

  it('isFiniteNumber and isTick and isUnit', () => {
    expect(isFiniteNumber(0)).toBe(true);
    for (const v of [NaN, Infinity, -Infinity, '1', null, 1n]) expect(isFiniteNumber(v)).toBe(false);
    expect(isTick(0)).toBe(true);
    for (const v of [-1, 1.5, 2 ** 53, NaN, '1']) expect(isTick(v)).toBe(false);
    expect(isUnit(0)).toBe(true);
    expect(isUnit(1 - 2 ** -53)).toBe(true);
    for (const v of [1, -0.1, NaN, undefined, null, 1n, '0.5', Symbol('s')]) expect(isUnit(v)).toBe(false);
  });

  it('readVec3 reads each component once and rejects anything not finite', () => {
    let reads = 0;
    const counted = {
      get x(): number {
        reads += 1;
        return 1;
      },
      y: 2,
      z: 3,
    };
    expect(readVec3(counted)).toEqual({ x: 1, y: 2, z: 3 });
    expect(reads).toBe(1);
    expect(Object.isFrozen(readVec3({ x: 0, y: 0, z: 0 }))).toBe(true);
    for (const v of [null, {}, { x: 1, y: 2 }, { x: NaN, y: 0, z: 0 }, { x: '1', y: 0, z: 0 }]) {
      expect(readVec3(v)).toBeNull();
    }
  });
});

describe('the closed sound list', () => {
  it('has eleven ids and soundSlotOf finds each by ===', () => {
    expect(AUDIO_SOUND_IDS).toHaveLength(11);
    for (let i = 0; i < AUDIO_SOUND_IDS.length; i++) {
      expect(soundSlotOf(AUDIO_SOUND_IDS[i])).toBe(i);
      expect(soundAt(i)).toBe(AUDIO_SOUND_IDS[i]);
    }
  });

  it('never indexes by an untrusted key', () => {
    for (const v of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'length', 0, null, {}]) {
      expect(soundSlotOf(v)).toBe(-1);
    }
    expect(soundAt(-1)).toBeNull();
    expect(soundAt(11)).toBeNull();
  });

  it('priorities follow D-AU-13 (BR-AU-POOL-04)', () => {
    expect(priorityFor('player-damage', true)).toBe(3);
    expect(priorityFor('menu-click', true)).toBe(3);
    expect(priorityFor('victory', true)).toBe(3);
    expect(priorityFor('defeat', true)).toBe(3);
    expect(priorityFor('fire-rifle', true)).toBe(2);
    expect(priorityFor('fire-pistol', false)).toBe(1);
    expect(priorityFor('fire-sniper', false)).toBe(1);
    expect(priorityFor('hit-confirm', true)).toBe(2);
    expect(priorityFor('reload', true)).toBe(1);
    expect(priorityFor('enemy-death', false)).toBe(1);
    expect(priorityFor('footstep', false)).toBe(0);
  });

  it('the config table is frozen and the judgement values are the designed ones', () => {
    expect(Object.isFrozen(AUDIO_CONFIG)).toBe(true);
    expect(Object.isFrozen(AUDIO_SOUND_IDS)).toBe(true);
    expect(AUDIO_CONFIG.MAX_VOICES).toBe(16);
    expect(AUDIO_CONFIG.MAX_EVENTS_PER_CALL).toBe(256);
    expect(AUDIO_CONFIG.MAX_DISTANCE_M).toBe(60);
    expect(AUDIO_CONFIG.MIN_AUDIBLE_GAIN).toBe(0.01);
    expect(AUDIO_CONFIG.MAX_PORT_FAILURES).toBe(5);
    expect(AUDIO_CONFIG.MAX_UNLOCK_ATTEMPTS).toBe(5);
    expect(AUDIO_CONFIG.RNG_SEED).toBe(0x41554449);
  });
});
