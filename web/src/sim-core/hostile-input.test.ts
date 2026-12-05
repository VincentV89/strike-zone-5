// Hostile and legitimate producers of input frames (ST-3, requirement SEC-SC-04, amendment AM-3).
//
// normalizeSimInput reads each of its 13 fields through own data property descriptors only. These
// tests pin what that means for prototype pollution, accessors, class instances, Object.create
// and exotic objects.

import { describe, expect, it } from 'vitest';
import { NEUTRAL_INPUT, continuationInput, normalizeSimInput } from './sim-input';
import type { SimInput } from './sim-input';

const FIELD_NAMES: readonly string[] = [
  'moveForward',
  'moveRight',
  'lookDeltaX',
  'lookDeltaY',
  'fireHeld',
  'firePressed',
  'scopeHeld',
  'reloadPressed',
  'jumpPressed',
  'sprintHeld',
  'crouchHeld',
  'selectSlot',
  'pointerLocked',
];

const VALID_FRAME: SimInput = {
  moveForward: 1,
  moveRight: -1,
  lookDeltaX: 3,
  lookDeltaY: -3,
  fireHeld: true,
  firePressed: false,
  scopeHeld: true,
  reloadPressed: false,
  jumpPressed: true,
  sprintHeld: false,
  crouchHeld: true,
  selectSlot: 2,
  pointerLocked: true,
};

describe('prototype pollution (ST-3 case 1)', () => {
  it('inherited fields on Object.prototype are never seen', () => {
    const protoPollution: Record<string, unknown> = {
      fireHeld: true,
      moveForward: 9,
      selectSlot: 3,
      pointerLocked: true,
    };
    try {
      for (const key of Object.keys(protoPollution)) {
        Object.defineProperty(Object.prototype, key, {
          value: protoPollution[key],
          configurable: true,
          writable: true,
          enumerable: false,
        });
      }
      expect(normalizeSimInput({})).toEqual(NEUTRAL_INPUT);
      expect(normalizeSimInput(Object.create(null))).toEqual(NEUTRAL_INPUT);
      expect(normalizeSimInput({ fireHeld: false })).toEqual(NEUTRAL_INPUT);
    } finally {
      for (const key of Object.keys(protoPollution)) {
        delete (Object.prototype as unknown as Record<string, unknown>)[key];
      }
    }
    expect(Object.keys(Object.prototype)).toEqual([]);
  });
});

describe('exactly 13 own keys (ST-3 case 2)', () => {
  it('own __proto__, constructor, prototype and 50 unknown keys do not leak into the result', () => {
    const raw: Record<string, unknown> = { moveForward: 1 };
    Object.defineProperty(raw, '__proto__', {
      value: { fireHeld: true },
      enumerable: true,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(raw, 'constructor', {
      value: 'x',
      enumerable: true,
      configurable: true,
      writable: true,
    });
    raw.prototype = 'y';
    for (let i = 0; i < 50; i += 1) raw['unknown' + i] = i;
    const result = normalizeSimInput(raw);
    expect(Object.keys(result).sort()).toEqual([...FIELD_NAMES].sort());
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect(result.moveForward).toBe(1);
    expect(result.fireHeld).toBe(false);
  });

  it('a JSON-style own __proto__ key does not change the result prototype', () => {
    const raw = JSON.parse('{"__proto__": {"fireHeld": true}, "moveRight": 1}') as unknown;
    const result = normalizeSimInput(raw);
    expect(result.fireHeld).toBe(false);
    expect(result.moveRight).toBe(1);
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
  });
});

describe('documented consequences for producers (ST-3 case 3, OB-8)', () => {
  it('an instance whose fields are prototype getters reads as neutral input', () => {
    class GetterFrame {
      get moveForward(): number {
        return 1;
      }
      get fireHeld(): boolean {
        return true;
      }
    }
    expect(normalizeSimInput(new GetterFrame())).toEqual(NEUTRAL_INPUT);
  });

  it('Object.create(validFrame) reads as neutral input', () => {
    expect(normalizeSimInput(Object.create(VALID_FRAME))).toEqual(NEUTRAL_INPUT);
  });

  it('a class instance with own data fields works', () => {
    class OwnFrame {
      moveForward = 1;
      jumpPressed = true;
    }
    const result = normalizeSimInput(new OwnFrame());
    expect(result.moveForward).toBe(1);
    expect(result.jumpPressed).toBe(true);
  });
});

describe('legitimate producers (ST-3 cases 4 and 5)', () => {
  it('a plain literal with all 13 fields round-trips to an equal object', () => {
    expect(normalizeSimInput(VALID_FRAME)).toEqual(VALID_FRAME);
  });

  it('a spread of the neutral input with one change is read correctly', () => {
    const frame = { ...NEUTRAL_INPUT, moveForward: 1 };
    expect(normalizeSimInput(frame)).toEqual({ ...NEUTRAL_INPUT, moveForward: 1 });
  });

  it('a frozen frame and a null-prototype frame are read correctly', () => {
    expect(normalizeSimInput(Object.freeze({ ...VALID_FRAME }))).toEqual(VALID_FRAME);
    const bare = Object.assign(Object.create(null) as object, VALID_FRAME);
    expect(normalizeSimInput(bare)).toEqual(VALID_FRAME);
  });
});

describe('accessors and exotic objects (ST-3 case 6)', () => {
  it('an own accessor is never invoked and the field keeps its default', () => {
    let calls = 0;
    const raw = { jumpPressed: true };
    Object.defineProperty(raw, 'moveForward', {
      enumerable: true,
      configurable: true,
      get() {
        calls += 1;
        throw new Error('getter was invoked');
      },
    });
    const result = normalizeSimInput(raw);
    expect(calls).toBe(0);
    expect(result.moveForward).toBe(0);
    expect(result.jumpPressed).toBe(true);
  });

  it('a revoked Proxy gives neutral input and does not throw', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    expect(normalizeSimInput(revoked.proxy)).toEqual(NEUTRAL_INPUT);
  });

  it('a Proxy whose descriptor trap throws gives neutral input and does not throw', () => {
    const hostile = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error('trap');
        },
        get() {
          throw new Error('get trap');
        },
      },
    );
    expect(normalizeSimInput(hostile)).toEqual(NEUTRAL_INPUT);
  });

  it('a function with own properties reads as missing', () => {
    const fn = Object.assign(() => 1, { moveForward: 1, firePressed: true });
    expect(normalizeSimInput(fn)).toEqual(NEUTRAL_INPUT);
  });
});

describe('fresh results (ST-3 case 7)', () => {
  it('never returns the raw object or the shared constant, and results are independent', () => {
    const raw = { ...VALID_FRAME };
    const a = normalizeSimInput(raw);
    const b = normalizeSimInput(raw);
    expect(a).not.toBe(raw);
    expect(a).not.toBe(NEUTRAL_INPUT);
    expect(a).not.toBe(b);
    (a as { moveForward: number }).moveForward = -1;
    expect(b.moveForward).toBe(1);
    expect(normalizeSimInput(raw).moveForward).toBe(1);
    expect(NEUTRAL_INPUT.moveForward).toBe(0);
  });

  it('continuationInput also returns a new object each time', () => {
    const a = continuationInput(VALID_FRAME);
    expect(a).not.toBe(continuationInput(VALID_FRAME));
    expect(a).not.toBe(VALID_FRAME);
  });
});

describe('each key is read once (design property)', () => {
  it('a data property changed by a trap between reads cannot be seen twice', () => {
    let reads = 0;
    const hostile = new Proxy(
      {},
      {
        getOwnPropertyDescriptor(_target, key) {
          if (key === 'firePressed') reads += 1;
          return { value: true, writable: true, enumerable: true, configurable: true };
        },
      },
    );
    const result = normalizeSimInput(hostile);
    expect(reads).toBe(1);
    expect(result.firePressed).toBe(true);
    expect(result.fireHeld).toBe(true);
  });
});

describe('readOwn shapes (T-SCD-1, SEC-SC-04)', () => {
  function cooperatingProxy(): object {
    return new Proxy(
      {},
      {
        getOwnPropertyDescriptor: () => ({
          value: 1,
          writable: true,
          enumerable: true,
          configurable: true,
        }),
      },
    );
  }

  function revokedProxy(): object {
    const handle = Proxy.revocable({ moveForward: 1 }, {});
    handle.revoke();
    return handle.proxy;
  }

  function throwingTrap(): object {
    return new Proxy(
      { moveForward: 1 },
      {
        getOwnPropertyDescriptor: () => {
          throw new Error('trap');
        },
      },
    );
  }

  class WithPrototypeGetter {
    get moveForward(): number {
      return 1;
    }
  }

  it('reads 1 for the two data shapes and 0 for the seven others (count 9)', () => {
    let accessorCalls = 0;
    const ownAccessor = {};
    Object.defineProperty(ownAccessor, 'moveForward', {
      enumerable: true,
      get: () => {
        accessorCalls += 1;
        return 1;
      },
    });
    const table: ReadonlyArray<readonly [string, unknown, number]> = [
      ['own data property', { moveForward: 1 }, 1],
      ['cooperating proxy', cooperatingProxy(), 1],
      ['missing key', {}, 0],
      ['inherited value', Object.create({ moveForward: 1 }), 0],
      ['prototype getter', new WithPrototypeGetter(), 0],
      ['own accessor', ownAccessor, 0],
      ['revoked proxy', revokedProxy(), 0],
      ['throwing trap', throwingTrap(), 0],
      ['not an object', 'moveForward', 0],
    ];
    expect(table.length).toBe(9);
    for (const [name, value, expected] of table) {
      expect(normalizeSimInput(value).moveForward, name).toBe(expected);
    }
    expect(accessorCalls).toBe(0);
  });
});

describe('an engine without Object.hasOwn (T-NFR-SC-1, SEC-SC-13)', () => {
  // The old readOwn form, kept as a control: it swallows the TypeError and reads every field as
  // absent, which is the silent input death the replacement prevents.
  function oldFormRead(raw: object, key: string): unknown {
    try {
      const descriptor = Object.getOwnPropertyDescriptor(raw, key);
      if (descriptor === undefined) return undefined;
      if (Object.hasOwn(descriptor, 'value')) return descriptor.value;
      return undefined;
    } catch {
      return undefined;
    }
  }

  it('still reads a positive frame, and the old form would have read nothing', () => {
    // No expect call may run while the built-in is deleted: the assertion library may use it.
    const saved = Object.getOwnPropertyDescriptor(Object, 'hasOwn');
    let frame: SimInput | undefined;
    let oldFormResult: unknown = 'not read';
    let directCallThrew = false;
    try {
      Reflect.deleteProperty(Object, 'hasOwn');
      frame = normalizeSimInput({ moveForward: 1, fireHeld: true });
      oldFormResult = oldFormRead({ moveForward: 1 }, 'moveForward');
      try {
        Object.hasOwn({}, 'x');
      } catch {
        directCallThrew = true;
      }
    } finally {
      if (saved !== undefined) Object.defineProperty(Object, 'hasOwn', saved);
    }
    expect(saved).toBeDefined();
    expect(Object.getOwnPropertyDescriptor(Object, 'hasOwn')).toEqual(saved);
    expect(directCallThrew).toBe(true);
    expect(oldFormResult).toBeUndefined();
    expect(frame?.moveForward).toBe(1);
    expect(frame?.fireHeld).toBe(true);
  });
});
