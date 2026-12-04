// The storage seam (SEC-SC-05, SEC-SC-06, SDD-SC-7, SDD-SC-8). This core file holds all the
// error handling and is tested in Node with a recording fake. The browser-bound shim that reaches
// window.localStorage is settings-store.dom.ts.
//
// Only `getItem` and `setItem` on SETTINGS_STORAGE_KEY are ever called. The port is captured in a
// closure and is not a property of the returned store, so no consumer can reach clear, removeItem
// or any other method. Methods are called on the port object, never cached unbound.

import { StorageError } from './settings-errors';
import { SETTINGS_STORAGE_KEY } from './settings-schema';

/** The two Storage methods this unit uses. */
export interface StorageLike {
  getItem(name: string): string | null;
  setItem(name: string, value: string): void;
}

/** The port SettingsService uses. `write` throws StorageError. */
export interface SettingsStore {
  read(): string | null;
  write(text: string): void;
}

interface PortView {
  readonly getItem?: unknown;
  readonly setItem?: unknown;
}

function isStorageLike(port: unknown): port is StorageLike {
  try {
    if (typeof port !== 'object' || port === null) return false;
    const view: PortView = port;
    return typeof view.getItem === 'function' && typeof view.setItem === 'function';
  } catch {
    return false; // a throwing getter or Proxy trap on the port itself
  }
}

/**
 * Wrap a Storage-like port. Returns null for a missing, null or wrongly shaped port, which the
 * service reports as `blocked`.
 */
export function createStorageStore(port: unknown): SettingsStore | null {
  if (!isStorageLike(port)) return null;
  const target: StorageLike = port;
  return Object.freeze({
    read: (): string | null => {
      try {
        return target.getItem(SETTINGS_STORAGE_KEY);
      } catch (e) {
        throw new StorageError('read-failed', { cause: e });
      }
    },
    write: (text: string): void => {
      try {
        target.setItem(SETTINGS_STORAGE_KEY, text);
      } catch (e) {
        throw new StorageError('write-failed', { cause: e });
      }
    },
  });
}
