/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import { LOCK_REQUEST_TIMEOUT_MS, createPointerLockPort } from './pointer-lock';
import type { PointerLockHost, PointerLockOptions } from './pointer-lock';

interface Timer {
  readonly fn: () => void;
  readonly ms: number;
  cancelled: boolean;
}

// A fake browser seam. It records every call in order and counts live subscriptions and timers.
class FakeHost implements PointerLockHost {
  locked = false;
  readonly log: string[] = [];
  readonly changeListeners = new Set<() => void>();
  readonly errorListeners = new Set<() => void>();
  readonly timers: Timer[] = [];
  lockCalls = 0;
  isLockedThrows = false;
  requestLockImpl: () => Promise<void> | void = () => undefined;
  scheduleThrows = false;
  onLockChangeThrows = false;
  onLockErrorThrows = false;
  exitThrows = false;

  isLocked(): boolean {
    if (this.isLockedThrows) throw new Error('isLocked');
    return this.locked;
  }

  requestLock(): Promise<void> | void {
    this.lockCalls += 1;
    this.log.push('requestLock');
    return this.requestLockImpl();
  }

  exitLock(): void {
    this.log.push('exitLock');
    if (this.exitThrows) throw new Error('exit');
    this.locked = false;
  }

  onLockChange(fn: () => void): () => void {
    this.log.push('onLockChange');
    if (this.onLockChangeThrows) throw new Error('onLockChange');
    this.changeListeners.add(fn);
    return () => {
      this.changeListeners.delete(fn);
    };
  }

  onLockError(fn: () => void): () => void {
    this.log.push('onLockError');
    if (this.onLockErrorThrows) throw new Error('onLockError');
    this.errorListeners.add(fn);
    return () => {
      this.errorListeners.delete(fn);
    };
  }

  schedule(fn: () => void, ms: number): () => void {
    this.log.push('schedule');
    if (this.scheduleThrows) throw new Error('schedule');
    const timer: Timer = { fn, ms, cancelled: false };
    this.timers.push(timer);
    return () => {
      timer.cancelled = true;
    };
  }

  /** The browser grants or drops the lock and tells every change listener. */
  setLocked(value: boolean): void {
    this.locked = value;
    for (const fn of [...this.changeListeners]) fn();
  }

  fireError(): void {
    for (const fn of [...this.errorListeners]) fn();
  }

  liveTimers(): number {
    return this.timers.filter((timer) => !timer.cancelled).length;
  }

  fireLiveTimers(): void {
    for (const timer of this.timers) if (!timer.cancelled) timer.fn();
  }

  subscriptions(): number {
    return this.changeListeners.size + this.errorListeners.size;
  }
}

function recorder(): { errors: Error[]; options: PointerLockOptions } {
  const errors: Error[] = [];
  return {
    errors,
    options: {
      onError: (error) => {
        errors.push(error instanceof Error ? error : new Error('not an Error'));
      },
    },
  };
}

describe('request', () => {
  it('T-IP-19: calls the host once, in the same task, and resolves granted on a change event', async () => {
    const host = new FakeHost();
    const { errors, options } = recorder();
    const port = createPointerLockPort(host, options);
    const result = port.request();
    expect(host.lockCalls).toBe(1);
    host.setLocked(true);
    await expect(result).resolves.toBe('granted');
    expect(port.isLocked()).toBe(true);
    expect(errors).toEqual([]);
  });

  it('T-IP-46: the synchronous order is onLockChange, onLockError, requestLock, schedule', () => {
    const host = new FakeHost();
    const port = createPointerLockPort(host);
    void port.request();
    expect(host.log).toEqual(['onLockChange', 'onLockError', 'requestLock', 'schedule']);
  });

  it('T-IP-20: a host throw, a rejected promise and an error event each resolve refused', async () => {
    const throwing = new FakeHost();
    throwing.requestLockImpl = () => {
      throw new Error('denied');
    };
    await expect(createPointerLockPort(throwing).request()).resolves.toBe('refused');

    const rejecting = new FakeHost();
    rejecting.requestLockImpl = () => Promise.reject(new Error('denied'));
    await expect(createPointerLockPort(rejecting).request()).resolves.toBe('refused');

    const erroring = new FakeHost();
    const port = createPointerLockPort(erroring);
    const result = port.request();
    erroring.fireError();
    await expect(result).resolves.toBe('refused');
  });

  it('T-IP-20: a promise that resolves while not locked keeps waiting for an event', async () => {
    const host = new FakeHost();
    host.requestLockImpl = () => Promise.resolve();
    const port = createPointerLockPort(host);
    const result = port.request();
    await Promise.resolve();
    await Promise.resolve();
    expect(host.liveTimers()).toBe(1);
    host.setLocked(true);
    await expect(result).resolves.toBe('granted');
  });

  it('T-IP-20: a promise that resolves while already locked settles granted', async () => {
    const host = new FakeHost();
    host.requestLockImpl = () => {
      host.locked = true;
      return Promise.resolve();
    };
    const result = createPointerLockPort(host).request();
    await expect(result).resolves.toBe('granted');
    expect(host.subscriptions()).toBe(0);
    expect(host.liveTimers()).toBe(0);
  });

  it('T-IP-40: both handlers are attached to the host answer, so a rejection is handled', async () => {
    // Bun's test runner swallows the unhandledRejection event, so this structural check does not
    // depend on that event: a thenable shows which handlers it was given.
    const host = new FakeHost();
    const seen: string[] = [];
    host.requestLockImpl = () =>
      ({
        then: (onFulfilled: unknown, onRejected: unknown) => {
          seen.push(typeof onFulfilled, typeof onRejected);
        },
      }) as unknown as Promise<void>;
    const result = createPointerLockPort(host).request();
    await Promise.resolve();
    await Promise.resolve();
    expect(seen).toEqual(['function', 'function']);
    host.fireLiveTimers();
    await expect(result).resolves.toBe('refused');
  });

  it('T-IP-47: a cleanup registered after the request settled runs at once', async () => {
    const host = new FakeHost();
    const original = host.onLockChange.bind(host);
    // The change event arrives while the port is still subscribing, so the request settles first.
    host.onLockChange = (fn) => {
      const off = original(fn);
      host.locked = true;
      fn();
      return off;
    };
    const result = createPointerLockPort(host).request();
    await expect(result).resolves.toBe('granted');
    expect(host.subscriptions()).toBe(0);
    expect(host.liveTimers()).toBe(0);
  });

  it('T-IP-47: a late cleanup that throws does not escape', async () => {
    const host = new FakeHost();
    host.onLockChange = (fn) => {
      host.locked = true;
      fn();
      return () => {
        throw new Error('late cleanup');
      };
    };
    await expect(createPointerLockPort(host).request()).resolves.toBe('granted');
  });

  it('T-IP-21: already locked resolves without a host call', async () => {
    const host = new FakeHost();
    host.locked = true;
    const port = createPointerLockPort(host);
    await expect(port.request()).resolves.toBe('granted');
    expect(host.lockCalls).toBe(0);
  });

  it('T-IP-21: two requests share one promise and one host call', async () => {
    const host = new FakeHost();
    const port = createPointerLockPort(host);
    const first = port.request();
    const second = port.request();
    expect(second).toBe(first);
    expect(host.lockCalls).toBe(1);
    host.setLocked(true);
    await expect(first).resolves.toBe('granted');
  });

  it('T-IP-21: a synchronous refusal leaves no stale in-flight promise', async () => {
    const host = new FakeHost();
    host.requestLockImpl = () => {
      host.fireError();
    };
    const port = createPointerLockPort(host);
    const first = port.request();
    await expect(first).resolves.toBe('refused');
    expect(host.subscriptions()).toBe(0);
    expect(host.liveTimers()).toBe(0);
    host.requestLockImpl = () => undefined;
    const second = port.request();
    expect(second).not.toBe(first);
    expect(host.lockCalls).toBe(2);
    host.setLocked(true);
    await expect(second).resolves.toBe('granted');
  });

  it('T-IP-21: listeners and timer are removed after the request settles', async () => {
    const host = new FakeHost();
    const port = createPointerLockPort(host);
    const result = port.request();
    expect(host.subscriptions()).toBe(2);
    expect(host.liveTimers()).toBe(1);
    host.setLocked(true);
    await result;
    expect(host.subscriptions()).toBe(0);
    expect(host.liveTimers()).toBe(0);
  });

  it('T-IP-21: a change event while not locked is ignored and the request keeps waiting', async () => {
    const host = new FakeHost();
    const port = createPointerLockPort(host);
    const result = port.request();
    host.setLocked(false);
    expect(host.subscriptions()).toBe(2);
    host.setLocked(true);
    await expect(result).resolves.toBe('granted');
  });

  it('T-IP-23: the timer settles by isLocked, refused first and granted second', async () => {
    const host = new FakeHost();
    const port = createPointerLockPort(host);
    const refused = port.request();
    expect(host.timers[0]?.ms).toBe(LOCK_REQUEST_TIMEOUT_MS);
    expect(LOCK_REQUEST_TIMEOUT_MS).toBe(1500);
    host.fireLiveTimers();
    await expect(refused).resolves.toBe('refused');
    expect(host.subscriptions()).toBe(0);

    const grantedHost = new FakeHost();
    const grantedPort = createPointerLockPort(grantedHost);
    const granted = grantedPort.request();
    grantedHost.locked = true;
    grantedHost.fireLiveTimers();
    await expect(granted).resolves.toBe('granted');
  });

  it('T-IP-23: timeoutMs is used only from 1 to 60000, anything else gives 1500', () => {
    const accepted: [unknown, number][] = [
      [1, 1],
      [60000, 60000],
      [5000, 5000],
      [0, 1500],
      [-1, 1500],
      [60001, 1500],
      [NaN, 1500],
      [Infinity, 1500],
      ['10', 1500],
      [undefined, 1500],
      [null, 1500],
    ];
    for (const [value, expected] of accepted) {
      const host = new FakeHost();
      const options = { timeoutMs: value } as unknown as PointerLockOptions;
      void createPointerLockPort(host, options).request();
      expect(host.timers[0]?.ms).toBe(expected);
    }
  });

  it('T-IP-41: a schedule that throws settles at once from isLocked and leaves nothing behind', async () => {
    const host = new FakeHost();
    host.scheduleThrows = true;
    const port = createPointerLockPort(host);
    await expect(port.request()).resolves.toBe('refused');
    expect(host.subscriptions()).toBe(0);
    expect(host.log).toEqual(['onLockChange', 'onLockError', 'requestLock', 'schedule']);

    const lockedHost = new FakeHost();
    lockedHost.scheduleThrows = true;
    lockedHost.requestLockImpl = () => {
      lockedHost.locked = true;
    };
    await expect(createPointerLockPort(lockedHost).request()).resolves.toBe('granted');
  });

  it('T-IP-47: a settle during setup leaves no subscription or timer and the next call is new', async () => {
    const thrown = new FakeHost();
    thrown.requestLockImpl = () => {
      throw new Error('x');
    };
    const portA = createPointerLockPort(thrown);
    const a = portA.request();
    await expect(a).resolves.toBe('refused');
    expect(thrown.subscriptions()).toBe(0);
    expect(thrown.liveTimers()).toBe(0);
    expect(portA.request()).not.toBe(a);
    expect(thrown.lockCalls).toBe(2);

    const flipped = new FakeHost();
    flipped.requestLockImpl = () => {
      flipped.locked = true;
      throw new Error('locked then threw');
    };
    await expect(createPointerLockPort(flipped).request()).resolves.toBe('granted');
    expect(flipped.subscriptions()).toBe(0);

    const subscribeThrows = new FakeHost();
    subscribeThrows.onLockErrorThrows = true;
    const portC = createPointerLockPort(subscribeThrows);
    await expect(portC.request()).resolves.toBe('refused');
    expect(subscribeThrows.subscriptions()).toBe(0);
    expect(subscribeThrows.lockCalls).toBe(0);
    expect(subscribeThrows.liveTimers()).toBe(0);
  });

  it('T-IP-40: no unhandled rejection from a rejected promise, a rejected thenable or a late rejection', async () => {
    const unhandled: unknown[] = [];
    const listener = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', listener);
    try {
      for (let i = 0; i < 100; i += 1) {
        const rejected = new FakeHost();
        rejected.requestLockImpl = () => Promise.reject(new Error('r'));
        await createPointerLockPort(rejected).request();

        const thenable = new FakeHost();
        thenable.requestLockImpl = () =>
          ({
            then: (_resolve: unknown, reject: (reason: unknown) => void) => reject(new Error('t')),
          }) as unknown as Promise<void>;
        await createPointerLockPort(thenable).request();

        const throwingThenable = new FakeHost();
        throwingThenable.requestLockImpl = () =>
          ({
            then: () => {
              throw new Error('then');
            },
          }) as unknown as Promise<void>;
        await createPointerLockPort(throwingThenable).request();

        const late = new FakeHost();
        let rejectLate: (reason: unknown) => void = () => undefined;
        late.requestLockImpl = () =>
          new Promise<void>((_resolve, reject) => {
            rejectLate = reject;
          });
        const result = createPointerLockPort(late).request();
        late.fireLiveTimers();
        await result;
        rejectLate(new Error('late'));
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
    } finally {
      process.off('unhandledRejection', listener);
    }
    expect(unhandled).toEqual([]);
  });
});

describe('onChange', () => {
  it('T-IP-22: reports real changes only, in subscription order', () => {
    const host = new FakeHost();
    const port = createPointerLockPort(host);
    const seen: string[] = [];
    port.onChange((locked) => seen.push(`a:${locked}`));
    port.onChange((locked) => seen.push(`b:${locked}`));
    host.setLocked(false);
    expect(seen).toEqual([]);
    host.setLocked(true);
    host.setLocked(true);
    host.setLocked(false);
    expect(seen).toEqual(['a:true', 'b:true', 'a:false', 'b:false']);
  });

  it('T-IP-22: the first comparison is against the state at subscription time', () => {
    const host = new FakeHost();
    host.locked = true;
    const port = createPointerLockPort(host);
    const seen: boolean[] = [];
    port.onChange((locked) => seen.push(locked));
    host.setLocked(true);
    expect(seen).toEqual([]);
    host.setLocked(false);
    expect(seen).toEqual([false]);
  });

  it('T-IP-22: a throwing subscriber is isolated and later ones still run', () => {
    const host = new FakeHost();
    const { errors, options } = recorder();
    const port = createPointerLockPort(host, options);
    const seen: boolean[] = [];
    port.onChange(() => {
      throw new Error('subscriber secret');
    });
    port.onChange((locked) => seen.push(locked));
    host.setLocked(true);
    expect(seen).toEqual([true]);
    expect(errors.length).toBe(1);
    expect(errors[0]?.message).toBe('pointer lock port failed');
    expect(String(errors[0])).not.toContain('secret');
  });

  it('T-IP-22: a subscriber error without onError is dropped', () => {
    const host = new FakeHost();
    const port = createPointerLockPort(host);
    port.onChange(() => {
      throw new Error('x');
    });
    expect(() => host.setLocked(true)).not.toThrow();
  });

  it('T-IP-22: unsubscribing is idempotent', () => {
    const host = new FakeHost();
    const port = createPointerLockPort(host);
    const seen: boolean[] = [];
    const off = port.onChange((locked) => seen.push(locked));
    off();
    off();
    host.setLocked(true);
    expect(seen).toEqual([]);
  });

  it('T-IP-48: the host listener count is 0, then 1, then 0, and a double unsubscribe is safe', () => {
    const host = new FakeHost();
    const port = createPointerLockPort(host);
    expect(host.changeListeners.size).toBe(0);
    const offs = [1, 2, 3, 4].map(() => port.onChange(() => undefined));
    expect(host.changeListeners.size).toBe(1);
    for (const off of offs) {
      off();
      off();
    }
    expect(host.changeListeners.size).toBe(0);
    const again = port.onChange(() => undefined);
    expect(host.changeListeners.size).toBe(1);
    again();
    expect(host.changeListeners.size).toBe(0);
  });

  it('T-IP-48: a host that throws on subscribe gives a no-op unsubscribe and one onError', () => {
    const host = new FakeHost();
    host.onLockChangeThrows = true;
    const { errors, options } = recorder();
    const port = createPointerLockPort(host, options);
    const off = port.onChange(() => undefined);
    expect(errors.length).toBe(1);
    expect(() => off()).not.toThrow();
    expect(host.changeListeners.size).toBe(0);
  });

  it('T-IP-48: a host unsubscribe that throws is reported once and does not escape', () => {
    const host = new FakeHost();
    const { errors, options } = recorder();
    host.onLockChange = () => () => {
      throw new Error('off');
    };
    const port = createPointerLockPort(host, options);
    const off = port.onChange(() => undefined);
    expect(() => off()).not.toThrow();
    expect(errors.length).toBe(1);
  });

  it('T-IP-49: re-entrancy, a subscriber removes a later one and the later one is skipped', () => {
    const host = new FakeHost();
    const port = createPointerLockPort(host);
    const seen: string[] = [];
    let offB: () => void = () => undefined;
    port.onChange(() => {
      seen.push('a');
      offB();
    });
    offB = port.onChange(() => seen.push('b'));
    port.onChange(() => seen.push('c'));
    host.setLocked(true);
    expect(seen).toEqual(['a', 'c']);
  });

  it('T-IP-49: a subscriber may unsubscribe itself, call request, release and isLocked', () => {
    const host = new FakeHost();
    const port = createPointerLockPort(host);
    const seen: string[] = [];
    const off = port.onChange((locked) => {
      seen.push(`first:${locked}`);
      off();
      expect(port.isLocked()).toBe(locked);
      port.release();
      void port.request();
    });
    port.onChange((locked) => seen.push(`second:${locked}`));
    host.setLocked(true);
    expect(seen).toEqual(['first:true', 'second:true']);
    expect(host.log).toContain('exitLock');
  });

  it('T-IP-49: notification does not grow the stack with repeated changes', () => {
    const host = new FakeHost();
    const port = createPointerLockPort(host);
    let count = 0;
    port.onChange(() => {
      count += 1;
    });
    for (let i = 0; i < 1000; i += 1) host.setLocked(i % 2 === 0);
    expect(count).toBe(1000);
  });
});

describe('release and isLocked', () => {
  it('T-IP-22: isLocked is false when the host throws, true only for exactly true', () => {
    const host = new FakeHost();
    const port = createPointerLockPort(host);
    expect(port.isLocked()).toBe(false);
    host.locked = true;
    expect(port.isLocked()).toBe(true);
    host.isLockedThrows = true;
    expect(port.isLocked()).toBe(false);
    const truthy: PointerLockHost = {
      isLocked: () => 1 as unknown as boolean,
      requestLock: () => undefined,
      exitLock: () => undefined,
      onLockChange: () => () => undefined,
      onLockError: () => () => undefined,
      schedule: () => () => undefined,
    };
    expect(createPointerLockPort(truthy).isLocked()).toBe(false);
  });

  it('T-IP-22: release calls exitLock and never throws', () => {
    const host = new FakeHost();
    host.locked = true;
    const port = createPointerLockPort(host);
    port.release();
    expect(host.log).toEqual(['exitLock']);
    host.exitThrows = true;
    expect(() => port.release()).not.toThrow();
  });

  it('release does not settle an in-flight request, the timer or an event decides', async () => {
    const host = new FakeHost();
    const port = createPointerLockPort(host);
    const result = port.request();
    port.release();
    host.fireLiveTimers();
    await expect(result).resolves.toBe('refused');
  });
});

describe('hostile hosts and error hygiene', () => {
  it('T-IP-50: a port built on a host with missing functions never throws', async () => {
    const empty = {} as unknown as PointerLockHost;
    const port = createPointerLockPort(empty);
    expect(port.isLocked()).toBe(false);
    await expect(port.request()).resolves.toBe('refused');
    expect(() => port.release()).not.toThrow();
    const off = port.onChange(() => undefined);
    expect(() => off()).not.toThrow();
    const nothing = createPointerLockPort(null as unknown as PointerLockHost);
    expect(nothing.isLocked()).toBe(false);
    await expect(nothing.request()).resolves.toBe('refused');
  });

  it('T-IP-51: errors are fresh Error objects with a closed message and no cause', () => {
    const host = new FakeHost();
    const { errors, options } = recorder();
    const port = createPointerLockPort(host, options);
    const hostile = ['__proto__', 'constructor', 'KeyW'].join('|');
    port.onChange(() => {
      throw new Error(hostile);
    });
    host.setLocked(true);
    expect(errors.length).toBe(1);
    const error = errors[0];
    expect(error?.message).toBe('pointer lock port failed');
    expect(error?.cause).toBeUndefined();
    expect(String(error)).not.toContain(hostile);
  });

  it('T-IP-51: a throwing onError does not escape and the port still works afterwards', () => {
    const host = new FakeHost();
    const port = createPointerLockPort(host, {
      onError: () => {
        throw new Error('sink');
      },
    });
    const seen: boolean[] = [];
    port.onChange(() => {
      throw new Error('x');
    });
    port.onChange((locked) => seen.push(locked));
    expect(() => host.setLocked(true)).not.toThrow();
    host.setLocked(false);
    expect(seen).toEqual([true, false]);
  });

  it('T-IP-43: hang guard, 20,000 requests and notifications inside 2 seconds', () => {
    const host = new FakeHost();
    const port = createPointerLockPort(host);
    let count = 0;
    port.onChange(() => {
      count += 1;
    });
    for (let i = 0; i < 20000; i += 1) {
      void port.request();
      host.setLocked(true);
      host.setLocked(false);
    }
    expect(count).toBe(40000);
  }, 2000);
});
