// Browser-bound shim (excluded from coverage by suffix). Real behaviour is manual script MS-SC-1.
// Reading the `localStorage` property can itself throw (blocked site data), so it sits in try.
import { createStorageStore } from './settings-store';
import type { SettingsStore, StorageLike } from './settings-store';

export function createLocalStorageStore(storage?: StorageLike): SettingsStore | null {
  if (storage !== undefined) return createStorageStore(storage);
  try {
    return createStorageStore(window.localStorage);
  } catch {
    return null;
  }
}
