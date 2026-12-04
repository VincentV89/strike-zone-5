import { describe, expect, it } from 'vitest';
import { StorageError } from './settings-errors';
import { SETTINGS_STORAGE_KEY } from './settings-schema';
import { createStorageStore } from './settings-store';
import type { StorageLike } from './settings-store';

interface Call {
  readonly method: string;
  readonly args: readonly unknown[];
}

// A recording fake that behaves like a real Storage: its methods need `this`.
class RecordingStorage implements StorageLike {
  readonly calls: Call[] = [];
  readonly #items = new Map<string, string>();

  getItem(name: string): string | null {
    this.calls.push({ method: 'getItem', args: [name] });
    return this.#items.get(name) ?? null;
  }

  setItem(name: string, value: string): void {
    this.calls.push({ method: 'setItem', args: [name, value] });
    this.#items.set(name, value);
  }

  clear(): void {
    this.calls.push({ method: 'clear', args: [] });
  }

  removeItem(name: string): void {
    this.calls.push({ method: 'removeItem', args: [name] });
  }
}

const domException = (name: string): Error => {
  const error = new Error('storage failure');
  error.name = name;
  return error;
};

describe('createStorageStore (SDD-SC-7, SDD-SC-8)', () => {
  it('T-ND-13 returns a frozen object with exactly the own keys read and write', () => {
    const store = createStorageStore(new RecordingStorage());
    expect(store).not.toBeNull();
    expect(Object.keys(store ?? {}).sort()).toEqual(['read', 'write']);
    expect(Object.isFrozen(store)).toBe(true);
  });

  it('T-ND-13 calls only getItem and setItem, on the one key, with the port as receiver', () => {
    const port = new RecordingStorage();
    const store = createStorageStore(port);
    expect(store?.read()).toBeNull();
    store?.write('{"a":1}');
    expect(store?.read()).toBe('{"a":1}');
    expect(port.calls).toEqual([
      { method: 'getItem', args: [SETTINGS_STORAGE_KEY] },
      { method: 'setItem', args: [SETTINGS_STORAGE_KEY, '{"a":1}'] },
      { method: 'getItem', args: [SETTINGS_STORAGE_KEY] },
    ]);
    expect(SETTINGS_STORAGE_KEY).toBe('strikezone.settings.v1');
  });

  it('T-ND-13 yields null for a missing, null or wrongly shaped port', () => {
    const bad: unknown[] = [
      undefined,
      null,
      5,
      'storage',
      [],
      {},
      { getItem: () => null },
      { setItem: () => undefined },
      { getItem: 'x', setItem: 'y' },
      { getItem: () => null, setItem: 1 },
    ];
    for (const port of bad) expect(createStorageStore(port)).toBeNull();
  });

  it('T-ND-13 yields null when reading a method of the port throws', () => {
    const port = Object.defineProperty({}, 'getItem', {
      get(): never {
        throw new Error('blocked');
      },
    });
    expect(createStorageStore(port)).toBeNull();
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    expect(createStorageStore(revoked.proxy)).toBeNull();
  });

  it('T-ND-13 turns a failing getItem or setItem into a StorageError with a fixed message', () => {
    const port: StorageLike = {
      getItem: () => {
        throw domException('SecurityError');
      },
      setItem: () => {
        throw domException('QuotaExceededError');
      },
    };
    const store = createStorageStore(port);
    let readError: unknown;
    let writeError: unknown;
    try {
      store?.read();
    } catch (e) {
      readError = e;
    }
    try {
      store?.write('x');
    } catch (e) {
      writeError = e;
    }
    expect(readError).toBeInstanceOf(StorageError);
    expect(writeError).toBeInstanceOf(StorageError);
    expect((readError as StorageError).code).toBe('read-failed');
    expect((writeError as StorageError).code).toBe('write-failed');
    expect((readError as StorageError).message).not.toContain('storage failure');
    expect(((writeError as StorageError).cause as Error).name).toBe('QuotaExceededError');
  });

  it('never exposes the port or its other methods through the store', () => {
    const port = new RecordingStorage();
    const store = createStorageStore(port) as unknown as Record<string, unknown>;
    for (const name of ['clear', 'removeItem', 'key', 'length', 'port', 'target', 'storage']) {
      expect(store[name]).toBeUndefined();
    }
    expect(port.calls.filter((c) => c.method === 'clear' || c.method === 'removeItem')).toEqual([]);
  });
});
