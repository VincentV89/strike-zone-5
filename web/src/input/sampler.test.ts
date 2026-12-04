import { describe, expect, it } from 'vitest';
import { InvariantError, NEUTRAL_INPUT, continuationInput, createRng, normalizeSimInput } from '../sim-core/index';
import type { SimInput } from '../sim-core/index';
import { BINDINGS } from './bindings';
import type { PointerLockPort } from './pointer-lock';
import { createSampler } from './sampler';
import type { Sampler } from './sampler';

const FRAME_KEYS = [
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

const CLOSED_MESSAGES = [
  'input handler failed: keydown',
  'input handler failed: keyup',
  'input handler failed: mousedown',
  'input handler failed: mouseup',
  'input handler failed: mousemove',
  'input handler failed: contextmenu',
  'input handler failed: is-locked',
  'input handler failed: dispose',
];

// A lock port with a settable state, a subscriber count and switchable failures.
class FakeLock implements PointerLockPort {
  locked = false;
  isLockedThrows = false;
  onChangeThrows = false;
  readonly subscribers = new Set<(locked: boolean) => void>();
  subscribeCalls = 0;

  request(): Promise<'granted' | 'refused'> {
    return Promise.resolve('granted');
  }

  release(): void {
    this.locked = false;
  }

  isLocked(): boolean {
    if (this.isLockedThrows) throw new Error('isLocked');
    return this.locked;
  }

  onChange(fn: (locked: boolean) => void): () => void {
    this.subscribeCalls += 1;
    if (this.onChangeThrows) throw new Error('onChange');
    this.subscribers.add(fn);
    return () => {
      this.subscribers.delete(fn);
    };
  }

  set(locked: boolean): void {
    this.locked = locked;
    for (const fn of [...this.subscribers]) fn(locked);
  }
}

// An event target that records every add and remove and can fail on the k-th add. Events are fired
// by hand so a test can hand any value to a handler.
class RecordingTarget {
  readonly adds: string[] = [];
  readonly removes: string[] = [];
  readonly handlers = new Map<string, Set<(event: Event) => void>>();
  failOnAdd = 0;
  failOnRemove = false;

  addEventListener(type: string, listener: (event: Event) => void): void {
    if (this.failOnAdd > 0 && this.adds.length + 1 === this.failOnAdd) {
      this.failOnAdd = -1;
      throw new Error('add');
    }
    this.adds.push(type);
    const set = this.handlers.get(type) ?? new Set<(event: Event) => void>();
    set.add(listener);
    this.handlers.set(type, set);
  }

  removeEventListener(type: string, listener: (event: Event) => void): void {
    if (this.failOnRemove) throw new Error('remove');
    this.removes.push(type);
    this.handlers.get(type)?.delete(listener);
  }

  dispatchEvent(): boolean {
    return true;
  }

  active(): number {
    let count = 0;
    for (const set of this.handlers.values()) count += set.size;
    return count;
  }

  fire(type: string, event: unknown): void {
    for (const handler of [...(this.handlers.get(type) ?? [])]) handler(event as Event);
  }

  asTarget(): EventTarget {
    return this as unknown as EventTarget;
  }
}

interface Probe {
  readonly target: RecordingTarget;
  readonly lock: FakeLock;
  readonly errors: Error[];
  readonly sampler: Sampler;
  prevented: number;
}

function setup(lockedAtStart = true): Probe {
  const target = new RecordingTarget();
  const lock = new FakeLock();
  lock.locked = lockedAtStart;
  const errors: Error[] = [];
  const sampler = createSampler(target.asTarget(), lock, {
    onError: (error) => {
      errors.push(error instanceof Error ? error : new Error('not an Error'));
    },
  });
  return { target, lock, errors, sampler, prevented: 0 };
}

// A plain event with own data fields and a counting preventDefault.
function plain(probe: Probe, fields: Record<string, unknown>): Record<string, unknown> {
  return {
    ...fields,
    preventDefault: () => {
      probe.prevented += 1;
    },
  };
}

const key = (probe: Probe, type: 'keydown' | 'keyup', code: unknown): void => {
  probe.target.fire(type, plain(probe, { code }));
};
const mouse = (probe: Probe, type: 'mousedown' | 'mouseup', button: unknown): void => {
  probe.target.fire(type, plain(probe, { button }));
};
const move = (probe: Probe, dx: unknown, dy: unknown): void => {
  probe.target.fire('mousemove', plain(probe, { movementX: dx, movementY: dy }));
};

describe('createSampler', () => {
  it('T-IP-5: a bound key down shows up in the next frame', () => {
    const probe = setup();
    key(probe, 'keydown', 'KeyW');
    key(probe, 'keydown', 'ShiftLeft');
    const frame = probe.sampler.sample();
    expect(frame.moveForward).toBe(1);
    expect(frame.sprintHeld).toBe(true);
    expect(frame.pointerLocked).toBe(true);
    expect(probe.errors).toEqual([]);
  });

  it('T-IP-6: mouse buttons and movement reach the frame', () => {
    const probe = setup();
    mouse(probe, 'mousedown', 0);
    mouse(probe, 'mousedown', 2);
    move(probe, 4, -3);
    move(probe, 1, 1);
    const frame = probe.sampler.sample();
    expect(frame.firePressed).toBe(true);
    expect(frame.fireHeld).toBe(true);
    expect(frame.scopeHeld).toBe(true);
    expect(frame.lookDeltaX).toBe(5);
    expect(frame.lookDeltaY).toBe(-2);
    mouse(probe, 'mouseup', 0);
    mouse(probe, 'mouseup', 2);
    const after = probe.sampler.sample();
    expect(after.fireHeld).toBe(false);
    expect(after.scopeHeld).toBe(false);
  });

  it('T-IP-12: while unlocked no key or button event changes state', () => {
    const probe = setup(false);
    key(probe, 'keydown', 'Space');
    key(probe, 'keydown', 'KeyW');
    mouse(probe, 'mousedown', 0);
    move(probe, 5, 5);
    probe.lock.locked = true;
    const frame = probe.sampler.sample();
    expect(frame.jumpPressed).toBe(false);
    expect(frame.moveForward).toBe(0);
    expect(frame.firePressed).toBe(false);
    expect(frame.lookDeltaX).toBe(0);
  });

  it('T-IP-13: a lock change in either direction clears holds, edges and look sums', () => {
    for (const direction of [true, false]) {
      const probe = setup(true);
      key(probe, 'keydown', 'KeyW');
      key(probe, 'keydown', 'Space');
      mouse(probe, 'mousedown', 0);
      move(probe, 9, 9);
      probe.lock.set(direction);
      probe.lock.locked = true;
      const frame = probe.sampler.sample();
      expect(frame).toEqual({ ...NEUTRAL_INPUT, pointerLocked: true });
    }
  });

  it('T-IP-14: sample while unlocked gives the shared neutral frame and clears state', () => {
    const probe = setup(true);
    key(probe, 'keydown', 'KeyW');
    probe.lock.locked = false;
    expect(probe.sampler.sample()).toBe(NEUTRAL_INPUT);
    probe.lock.locked = true;
    expect(probe.sampler.sample().moveForward).toBe(0);
  });

  it('T-IP-15: a throwing preventDefault is reported and the state is kept', () => {
    const probe = setup();
    probe.target.fire('keydown', {
      code: 'KeyW',
      preventDefault: () => {
        throw new Error('nope');
      },
    });
    expect(probe.errors.map((error) => error.message)).toEqual(['input handler failed: keydown']);
    expect(probe.sampler.sample().moveForward).toBe(1);
  });

  it('T-IP-15: a throwing field getter is reported and changes nothing', () => {
    const probe = setup();
    class Hostile extends Event {
      get code(): string {
        throw new Error('getter secret');
      }
    }
    probe.target.fire('keydown', new Hostile('keydown'));
    expect(probe.errors.length).toBe(1);
    expect(probe.errors[0]?.message).toBe('input handler failed: keydown');
    expect(probe.sampler.sample().moveForward).toBe(0);
  });

  it('T-IP-16: while locked a bound keydown and contextmenu are prevented', () => {
    const probe = setup();
    key(probe, 'keydown', 'KeyW');
    expect(probe.prevented).toBe(1);
    probe.target.fire('contextmenu', plain(probe, {}));
    expect(probe.prevented).toBe(2);
    for (const row of BINDINGS) {
      if (row.source === 'key') key(probe, 'keydown', row.code);
    }
    expect(probe.prevented).toBe(2 + 11);
  });

  it('T-IP-16, T-IP-31: never for Esc, unbound keys, keyup, mouse events or while unlocked', () => {
    const probe = setup();
    key(probe, 'keydown', 'Escape');
    key(probe, 'keydown', 'KeyQ');
    key(probe, 'keydown', 'F5');
    key(probe, 'keyup', 'KeyW');
    mouse(probe, 'mousedown', 0);
    mouse(probe, 'mouseup', 0);
    move(probe, 1, 1);
    expect(probe.prevented).toBe(0);
    expect(probe.sampler.sample().moveForward).toBe(0);
    probe.lock.locked = false;
    key(probe, 'keydown', 'KeyW');
    probe.target.fire('contextmenu', plain(probe, {}));
    expect(probe.prevented).toBe(0);
  });

  it('T-IP-17, T-IP-18: after a take edges and sums are gone and holds remain', () => {
    const probe = setup();
    key(probe, 'keydown', 'KeyW');
    key(probe, 'keydown', 'Space');
    mouse(probe, 'mousedown', 0);
    move(probe, 3, 3);
    const first = probe.sampler.sample();
    expect(first.jumpPressed).toBe(true);
    const second = probe.sampler.sample();
    expect(second).toEqual(continuationInput(first));
    expect(second.moveForward).toBe(1);
    expect(second.fireHeld).toBe(true);
  });

  it('T-IP-18: zero calls leave edges intact for the next frame that runs a tick', () => {
    const probe = setup();
    key(probe, 'keydown', 'Space');
    move(probe, 2, 2);
    key(probe, 'keydown', 'KeyR');
    const frame = probe.sampler.sample();
    expect(frame.jumpPressed).toBe(true);
    expect(frame.reloadPressed).toBe(true);
    expect(frame.lookDeltaX).toBe(2);
  });

  it('T-IP-30, T-IP-53: locked frames are fresh frozen plain objects that pass normalizeSimInput', () => {
    const probe = setup();
    key(probe, 'keydown', 'KeyD');
    const a = probe.sampler.sample();
    const b = probe.sampler.sample();
    expect(a).not.toBe(b);
    for (const frame of [a, b]) {
      expect(Object.keys(frame)).toEqual(FRAME_KEYS);
      expect(Object.getPrototypeOf(frame)).toBe(Object.prototype);
      expect(Object.isFrozen(frame)).toBe(true);
      expect(normalizeSimInput(frame)).toEqual(frame);
    }
  });

  it('T-IP-31: Esc changes nothing in the frame and is not prevented', () => {
    const probe = setup();
    key(probe, 'keydown', 'Escape');
    key(probe, 'keyup', 'Escape');
    expect(probe.sampler.sample()).toEqual({ ...NEUTRAL_INPUT, pointerLocked: true });
    expect(probe.prevented).toBe(0);
  });

  it('T-IP-37: events with prototype getters read like own-property events', () => {
    class GetterKey extends Event {
      private readonly value: string;
      constructor(type: string, value: string) {
        super(type, { cancelable: true });
        this.value = value;
      }
      get code(): string {
        return this.value;
      }
    }
    class GetterMove extends Event {
      get movementX(): number {
        return 7;
      }
      get movementY(): number {
        return -2;
      }
    }
    class GetterButton extends Event {
      get button(): number {
        return 0;
      }
    }
    const target = new EventTarget();
    const lock = new FakeLock();
    lock.locked = true;
    const errors: unknown[] = [];
    const sampler = createSampler(target, lock, { onError: (error) => errors.push(error) });
    target.dispatchEvent(new GetterKey('keydown', 'KeyW'));
    target.dispatchEvent(new GetterMove('mousemove'));
    target.dispatchEvent(new GetterButton('mousedown'));
    const frame = sampler.sample();
    expect(frame.moveForward).toBe(1);
    expect(frame.lookDeltaX).toBe(7);
    expect(frame.lookDeltaY).toBe(-2);
    expect(frame.firePressed).toBe(true);
    expect(errors).toEqual([]);
    sampler.dispose();
  });

  it('T-IP-37: an own-property event on a real EventTarget works the same way', () => {
    const target = new EventTarget();
    const lock = new FakeLock();
    lock.locked = true;
    const errors: unknown[] = [];
    const sampler = createSampler(target, lock, { onError: (error) => errors.push(error) });
    const event = new Event('keydown', { cancelable: true });
    Object.defineProperty(event, 'code', { value: 'Space' });
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(sampler.sample().jumpPressed).toBe(true);
    expect(errors).toEqual([]);
    sampler.dispose();
  });

  it('T-IP-55: prototype, inherited and own events read alike and a revoked proxy is isolated', () => {
    class ProtoKey extends Event {
      get code(): string {
        return 'KeyW';
      }
    }
    const probe = setup();
    const proto = new ProtoKey('keydown');
    probe.target.fire('keydown', proto);
    expect(probe.sampler.sample().moveForward).toBe(1);
    probe.sampler.reset();
    const inherited = Object.create(proto, { preventDefault: { value: () => undefined } }) as unknown;
    probe.target.fire('keydown', inherited);
    expect(probe.sampler.sample().moveForward).toBe(1);
    probe.sampler.reset();
    probe.target.fire('keydown', plain(probe, { code: 'KeyW' }));
    expect(probe.sampler.sample().moveForward).toBe(1);
    expect(probe.errors).toEqual([]);

    probe.sampler.reset();
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    probe.target.fire('keydown', proxy);
    expect(probe.errors.map((error) => error.message)).toEqual(['input handler failed: keydown']);
    expect(probe.sampler.sample().moveForward).toBe(0);
  });

  it('T-IP-11, T-IP-36: hostile field values change nothing and do not throw', () => {
    const probe = setup();
    const values: unknown[] = [undefined, null, '5', {}, [], '__proto__', 'constructor', NaN, '', Symbol('s')];
    for (const value of values) {
      key(probe, 'keydown', value);
      key(probe, 'keyup', value);
      mouse(probe, 'mousedown', value);
      mouse(probe, 'mouseup', value);
      move(probe, value, value);
    }
    expect(probe.errors).toEqual([]);
    expect(probe.prevented).toBe(0);
    expect(probe.sampler.sample()).toEqual({ ...NEUTRAL_INPUT, pointerLocked: true });
  });

  it('T-IP-52: a lock whose isLocked throws gives a neutral sample and one report per event', () => {
    const probe = setup();
    probe.lock.isLockedThrows = true;
    key(probe, 'keydown', 'KeyW');
    mouse(probe, 'mousedown', 0);
    expect(probe.errors.map((error) => error.message)).toEqual([
      'input handler failed: is-locked',
      'input handler failed: is-locked',
    ]);
    expect(probe.sampler.sample()).toBe(NEUTRAL_INPUT);
    expect(probe.errors.length).toBe(3);
    probe.lock.isLockedThrows = false;
    expect(probe.sampler.sample().moveForward).toBe(0);
  });

  it('reset releases every key and button and drops edges', () => {
    const probe = setup();
    key(probe, 'keydown', 'KeyW');
    key(probe, 'keydown', 'Space');
    mouse(probe, 'mousedown', 0);
    probe.sampler.reset();
    expect(probe.sampler.sample()).toEqual({ ...NEUTRAL_INPUT, pointerLocked: true });
  });
});

describe('createSampler lifecycle', () => {
  it('T-IP-39: six listeners and one lock subscription, all removed by dispose', () => {
    const probe = setup();
    expect(probe.target.adds.length).toBe(6);
    expect(probe.target.active()).toBe(6);
    expect(probe.lock.subscribers.size).toBe(1);
    probe.sampler.dispose();
    expect(probe.target.removes.length).toBe(6);
    expect(probe.target.active()).toBe(0);
    expect(probe.lock.subscribers.size).toBe(0);
    expect([...probe.target.removes].sort()).toEqual([...probe.target.adds].sort());
  });

  it('T-IP-39: 100 create and dispose cycles leave nothing behind', () => {
    const target = new RecordingTarget();
    const lock = new FakeLock();
    for (let i = 0; i < 100; i += 1) createSampler(target.asTarget(), lock).dispose();
    expect(target.adds.length).toBe(600);
    expect(target.removes.length).toBe(600);
    expect(target.active()).toBe(0);
    expect(lock.subscribers.size).toBe(0);
  });

  it('T-IP-44, T-IP-17: after dispose sample is the shared neutral frame in every order', () => {
    const orders: ((s: Sampler) => void)[][] = [
      [(s) => s.dispose(), (s) => s.reset(), (s) => s.dispose()],
      [(s) => s.reset(), (s) => s.dispose(), (s) => s.dispose()],
      [(s) => s.dispose(), (s) => s.dispose(), (s) => s.reset()],
    ];
    for (const order of orders) {
      const probe = setup();
      key(probe, 'keydown', 'KeyW');
      for (const step of order) step(probe.sampler);
      expect(probe.sampler.sample()).toBe(NEUTRAL_INPUT);
    }
  });

  it('T-IP-44: a handler called after dispose does nothing', () => {
    const probe = setup();
    const keydown = [...(probe.target.handlers.get('keydown') ?? [])][0];
    probe.sampler.dispose();
    keydown?.(plain(probe, { code: 'KeyW' }) as unknown as Event);
    expect(probe.prevented).toBe(0);
    expect(probe.sampler.sample()).toBe(NEUTRAL_INPUT);
    expect(probe.errors).toEqual([]);
  });

  it('T-IP-44: a lock change after dispose does nothing', () => {
    const probe = setup();
    const subscriber = [...probe.lock.subscribers][0];
    probe.sampler.dispose();
    expect(() => subscriber?.(true)).not.toThrow();
  });

  it('T-IP-49: dispose from inside a lock callback is safe', () => {
    const target = new RecordingTarget();
    const lock = new FakeLock();
    const sampler = createSampler(target.asTarget(), lock);
    lock.subscribers.add(() => sampler.dispose());
    expect(() => lock.set(true)).not.toThrow();
    expect(target.active()).toBe(0);
    expect(sampler.sample()).toBe(NEUTRAL_INPUT);
  });

  it('T-IP-50: a registration that fails at any step leaves nothing registered', () => {
    for (let k = 1; k <= 6; k += 1) {
      const target = new RecordingTarget();
      target.failOnAdd = k;
      const lock = new FakeLock();
      let thrown: unknown;
      try {
        createSampler(target.asTarget(), lock);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(InvariantError);
      expect((thrown as Error).message).toBe('createSampler: could not register listeners');
      expect(target.adds.length).toBe(k - 1);
      expect(target.removes.length).toBe(target.adds.length);
      expect(target.active()).toBe(0);
      expect(lock.subscribers.size).toBe(0);
    }
  });

  it('T-IP-50: a lock that throws on subscribe rolls back the six listeners', () => {
    const target = new RecordingTarget();
    const lock = new FakeLock();
    lock.onChangeThrows = true;
    expect(() => createSampler(target.asTarget(), lock)).toThrow('createSampler: could not register listeners');
    expect(target.adds.length).toBe(6);
    expect(target.removes.length).toBe(6);
    expect(target.active()).toBe(0);
  });

  it('T-IP-50: a rollback removal that throws does not hide the construction error', () => {
    const target = new RecordingTarget();
    target.failOnRemove = true;
    const lock = new FakeLock();
    lock.onChangeThrows = true;
    expect(() => createSampler(target.asTarget(), lock)).toThrow(InvariantError);
  });

  it('T-IP-32: a bad source or lock is an InvariantError with a constant message', () => {
    const lock = new FakeLock();
    const target = new RecordingTarget().asTarget();
    const bad: [unknown, unknown][] = [
      [null, lock],
      [undefined, lock],
      [{}, lock],
      [{ addEventListener: () => undefined }, lock],
      [Object.assign(Object.create(null), { addEventListener: 1, removeEventListener: 2 }), lock],
      [target, null],
      [target, {}],
      [target, { isLocked: () => true }],
    ];
    for (const [source, port] of bad) {
      let thrown: unknown;
      try {
        createSampler(source as EventTarget, port as PointerLockPort);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(InvariantError);
      expect((thrown as Error).message).toBe('createSampler: source or lock is not usable');
    }
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    expect(() => createSampler(proxy as unknown as EventTarget, lock)).toThrow(InvariantError);
  });

  it('T-IP-50: dispose reports a removal that throws and still removes the rest', () => {
    const probe = setup();
    probe.target.failOnRemove = true;
    probe.sampler.dispose();
    expect(probe.errors.length).toBe(6);
    expect(probe.errors.every((error) => error.message === 'input handler failed: dispose')).toBe(true);
    expect(probe.lock.subscribers.size).toBe(0);
  });
});

describe('error reporting', () => {
  it('T-IP-51: messages come from the closed list, have no cause and hold no event value', () => {
    const probe = setup();
    const hostile = ['__proto__', 'KeyW', 'secret'].join('|');
    probe.target.fire('keydown', {
      get code(): string {
        throw new Error(hostile);
      },
    });
    probe.target.fire('mousemove', {
      get movementX(): number {
        throw new Error(hostile);
      },
    });
    expect(probe.errors.length).toBe(2);
    for (const error of probe.errors) {
      expect(CLOSED_MESSAGES).toContain(error.message);
      expect(error.cause).toBeUndefined();
      expect(String(error)).not.toContain(hostile);
    }
  });

  it('T-IP-51: a throwing onError does not escape and input still works afterwards', () => {
    const target = new RecordingTarget();
    const lock = new FakeLock();
    lock.locked = true;
    const sampler = createSampler(target.asTarget(), lock, {
      onError: () => {
        throw new Error('sink');
      },
    });
    expect(() =>
      target.fire('keydown', {
        get code(): string {
          throw new Error('x');
        },
      }),
    ).not.toThrow();
    target.fire('keydown', { code: 'KeyW', preventDefault: () => undefined });
    expect(sampler.sample().moveForward).toBe(1);
  });

  it('a handler failure without onError is dropped', () => {
    const target = new RecordingTarget();
    const lock = new FakeLock();
    lock.locked = true;
    const sampler = createSampler(target.asTarget(), lock);
    expect(() =>
      target.fire('keydown', {
        get code(): string {
          throw new Error('x');
        },
      }),
    ).not.toThrow();
    lock.isLockedThrows = true;
    expect(sampler.sample()).toBe(NEUTRAL_INPUT);
  });
});

describe('seeded fuzz', () => {
  it('T-IP-36: 2,000 sequences of 50 operations keep every frame invariant', () => {
    const rng = createRng(777);
    const codes: unknown[] = [
      'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyR', 'Digit1', 'Digit2', 'Digit3', 'Space', 'ShiftLeft',
      'ControlLeft', 'Escape', 'KeyQ', 'F5', '', '__proto__', 'constructor', 7, null, undefined, {},
    ];
    const buttons: unknown[] = [0, 1, 2, 3, 4, -1, 1.5, '0', NaN, null, {}];
    const moves: unknown[] = [0, -0, 1.5, -2, NaN, Infinity, -Infinity, 1e308, 10000, 10001, '5', null];
    const pick = (list: readonly unknown[]): unknown => list[rng.nextInt(list.length)];
    let operations = 0;
    for (let sequence = 0; sequence < 2000; sequence += 1) {
      const probe = setup(true);
      for (let step = 0; step < 50; step += 1) {
        operations += 1;
        switch (rng.nextInt(7)) {
          case 0:
            key(probe, 'keydown', pick(codes));
            break;
          case 1:
            key(probe, 'keyup', pick(codes));
            break;
          case 2:
            mouse(probe, rng.nextInt(2) === 0 ? 'mousedown' : 'mouseup', pick(buttons));
            break;
          case 3:
            move(probe, pick(moves), pick(moves));
            break;
          case 4:
            probe.lock.set(rng.nextInt(2) === 0);
            break;
          case 5:
            probe.sampler.reset();
            break;
          default: {
            const frame: SimInput = probe.sampler.sample();
            expect(normalizeSimInput(frame)).toEqual(frame);
            expect(Object.keys(frame)).toEqual(FRAME_KEYS);
            for (const field of ['lookDeltaX', 'lookDeltaY', 'moveForward', 'moveRight'] as const) {
              expect(Object.is(frame[field], -0)).toBe(false);
              expect(Number.isFinite(frame[field])).toBe(true);
            }
          }
        }
      }
      expect(probe.errors).toEqual([]);
      probe.sampler.dispose();
      expect(probe.target.active()).toBe(0);
    }
    expect(operations).toBe(100_000);
  });

  it(
    'T-IP-43: hang guard, 100,000 events through the sampler inside 2 seconds',
    () => {
      const probe = setup();
      for (let i = 0; i < 100_000; i += 1) {
        if (i % 2 === 0) key(probe, 'keydown', 'KeyW');
        else key(probe, 'keyup', 'KeyW');
      }
      expect(probe.sampler.sample().moveForward).toBe(0);
    },
    2000,
  );
});
