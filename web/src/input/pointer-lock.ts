// The pointer-lock port (rules BR-IP-26 to BR-IP-31, decisions SDD-IP-7, SDD-IP-8, SDD-IP-9).
//
// The port wraps a PointerLockHost, the browser seam. It never throws and request() never
// rejects. This file imports nothing, reads no real time and uses no timer: the 1,500 ms bound
// comes from host.schedule. There is no async or await, so "no earlier await" before the browser
// call is structural (BR-IP-26, scan rule ST-IP-11).

export type LockRequestResult = 'granted' | 'refused';

export interface PointerLockPort {
  request(): Promise<LockRequestResult>;
  release(): void;
  isLocked(): boolean;
  onChange(fn: (locked: boolean) => void): () => void;
}

export interface PointerLockHost {
  isLocked(): boolean;
  /** May throw or reject. */
  requestLock(): Promise<void> | void;
  exitLock(): void;
  onLockChange(fn: () => void): () => void;
  onLockError(fn: () => void): () => void;
  /** Runs fn after ms of timer time and returns a cancel function. */
  schedule(fn: () => void, ms: number): () => void;
}

export interface PointerLockOptions {
  readonly onError?: (error: unknown) => void;
  readonly timeoutMs?: number;
}

/** Judgement constant (OQ-IP-4): a request settles within this much timer time. */
export const LOCK_REQUEST_TIMEOUT_MS = 1500;

const MIN_TIMEOUT_MS = 1;
const MAX_TIMEOUT_MS = 60000;

interface Subscriber {
  readonly fn: (locked: boolean) => void;
  last: boolean;
  active: boolean;
}

function boundedTimeout(value: unknown): number {
  const usable =
    typeof value === 'number' && Number.isFinite(value) && value >= MIN_TIMEOUT_MS && value <= MAX_TIMEOUT_MS;
  return usable ? value : LOCK_REQUEST_TIMEOUT_MS;
}

/**
 * Builds the port. It never throws: a host that is missing functions degrades every call
 * (isLocked false, request 'refused', onChange a no-op). A subscriber error reaches options.onError
 * as a fresh Error with a constant message, never as the caught value (SEC-IP-15).
 */
export function createPointerLockPort(host: PointerLockHost, options?: PointerLockOptions): PointerLockPort {
  const sink = options?.onError;
  const timeoutMs = boundedTimeout(options?.timeoutMs);
  const subscribers: Subscriber[] = [];
  let pending: Promise<LockRequestResult> | null = null;
  let hostOff: (() => void) | null = null;

  const report = (): void => {
    if (sink === undefined) return;
    try {
      sink(new Error('pointer lock port failed'));
    } catch {
      // A throwing sink is dropped, so a hostile or buggy handler cannot break the port.
    }
  };

  const locked = (): boolean => {
    try {
      return host.isLocked() === true;
    } catch {
      return false;
    }
  };

  const decide = (): LockRequestResult => (locked() ? 'granted' : 'refused');

  const notify = (): void => {
    const now = locked();
    for (const subscriber of subscribers.slice()) {
      if (!subscriber.active || subscriber.last === now) continue;
      subscriber.last = now;
      try {
        subscriber.fn(now);
      } catch {
        report();
      }
    }
  };

  const startRequest = (): Promise<LockRequestResult> => {
    let settled = false;
    let resolveRequest: ((result: LockRequestResult) => void) | undefined;
    const cleanups: (() => void)[] = [];
    const promise = new Promise<LockRequestResult>((resolve) => {
      resolveRequest = resolve;
    });
    // A cleanup registered after the request settled runs at once, so nothing outlives it.
    const register = (off: () => void): void => {
      if (settled) {
        try {
          off();
        } catch {
          // The cleanup of a settled request is best effort.
        }
        return;
      }
      cleanups.push(off);
    };
    const settle = (result: LockRequestResult): void => {
      if (settled) return;
      settled = true;
      for (const off of cleanups.splice(0)) {
        try {
          off();
        } catch {
          // A cleanup that throws must not keep the others from running.
        }
      }
      if (pending === promise) pending = null;
      resolveRequest?.(result);
    };
    // Assign before any host work: a request that settles inside the setup clears itself.
    pending = promise;
    try {
      register(
        host.onLockChange(() => {
          if (locked()) settle('granted');
        }),
      );
      register(host.onLockError(() => settle('refused')));
      const answer = host.requestLock();
      void Promise.resolve(answer).then(
        () => {
          if (locked()) settle('granted');
        },
        () => settle('refused'),
      );
    } catch {
      settle(decide());
      return promise;
    }
    if (!settled) {
      try {
        register(host.schedule(() => settle(decide()), timeoutMs));
      } catch {
        settle(decide());
      }
    }
    return promise;
  };

  return {
    request(): Promise<LockRequestResult> {
      if (locked()) return Promise.resolve('granted');
      if (pending !== null) return pending;
      return startRequest();
    },
    release(): void {
      try {
        host.exitLock();
      } catch {
        // Releasing a lock that is already gone is not an error.
      }
    },
    isLocked(): boolean {
      return locked();
    },
    onChange(fn: (locked: boolean) => void): () => void {
      const subscriber: Subscriber = { fn, last: locked(), active: true };
      if (subscribers.length === 0 && hostOff === null) {
        try {
          hostOff = host.onLockChange(notify);
        } catch {
          report();
          return () => undefined;
        }
      }
      subscribers.push(subscriber);
      return () => {
        subscriber.active = false;
        const index = subscribers.indexOf(subscriber);
        if (index >= 0) subscribers.splice(index, 1);
        if (subscribers.length === 0 && hostOff !== null) {
          const off = hostOff;
          hostOff = null;
          try {
            off();
          } catch {
            report();
          }
        }
      };
    },
  };
}
