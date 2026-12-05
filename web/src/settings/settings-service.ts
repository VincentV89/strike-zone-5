// SettingsService: the single owner of the current settings, their persistence and the
// notification of subscribers (W1, W2, W5, BR-ST-10 to BR-ST-19, SDD-SC-5, SDD-SC-6).
//
// Order inside `update` is fixed: commit the new value, persist it, then notify. A subscriber
// therefore always sees the state `get()` returns, even when the write failed or an earlier
// subscriber threw. Delivery is a non-recursive flush with live reads and a pass cap, so a
// subscriber that calls `update` cannot overflow the stack or see an older value after a newer one.

import { ConfigInvariantError } from './settings-errors';
import {
  inspectSettings,
  mergeSettingsPatch,
  parseStoredSettings,
  serializeSettings,
} from './settings-normalize';
import { DEFAULT_SETTINGS } from './settings-schema';
import type { Settings } from './settings-schema';
import type { SettingsStore } from './settings-store';

export type StorageStatus = 'ok' | 'blocked' | 'corrupt-reset';

export type SettingsListener = (settings: Settings) => void;
export type StorageListener = (status: StorageStatus) => void;

export interface SettingsServiceOptions {
  /**
   * Receives the wrapped error when a subscriber throws. When it is set, `update` returns normally.
   * When it is not set (tests), `update` rethrows after delivery. A throwing handler is dropped.
   */
  readonly onError?: (error: ConfigInvariantError) => void;
}

export interface InitResult {
  readonly settings: Settings;
  readonly storage: StorageStatus;
}

/** A subscriber that keeps changing a setting is stopped after this many delivery passes. */
export const MAX_DELIVERY_PASSES = 8;

interface Subscription<F> {
  readonly fn: F;
}

function removeEntry<T>(list: T[], entry: T): void {
  const index = list.indexOf(entry);
  if (index !== -1) list.splice(index, 1);
}

export class SettingsService {
  readonly #store: SettingsStore | null;
  readonly #onError: ((error: ConfigInvariantError) => void) | undefined;
  readonly #settingsSubs: Subscription<SettingsListener>[] = [];
  readonly #storageSubs: Subscription<StorageListener>[] = [];
  #current: Settings = DEFAULT_SETTINGS;
  #status: StorageStatus = 'ok';
  #notifiedStatus: StorageStatus = 'ok';
  #initialised = false;
  #dirty = false;
  #flushing = false;

  /** No I/O happens here. The store may be null (storage unavailable), which means `blocked`. */
  constructor(store: SettingsStore | null, options?: SettingsServiceOptions) {
    this.#store = store;
    this.#onError = options?.onError;
  }

  /**
   * Read the saved settings once. Idempotent, never throws, never writes, notifies nobody: the
   * status is in the return value (BR-ST-12, BR-ST-15, BR-ST-18).
   */
  init(): InitResult {
    if (!this.#initialised) this.#load();
    return Object.freeze({ settings: this.#current, storage: this.#status });
  }

  /** The frozen current settings. The same reference until a change happens (BR-ST-04). */
  get(): Settings {
    return this.#current;
  }

  /** The storage status after the latest call. */
  storageStatus(): StorageStatus {
    return this.#status;
  }

  /**
   * Apply a partial change (W2). Throws ConfigInvariantError before `init`. An invalid field keeps
   * the current value. Nothing is written or notified when no value changes. When a subscriber
   * throws, the new settings are already committed and saved, and the error goes to `onError` or
   * is rethrown when there is none.
   */
  update(patch: Partial<Settings>): Settings {
    if (!this.#initialised) throw new ConfigInvariantError('update-before-init');
    const next = mergeSettingsPatch(this.#current, patch);
    if (next === this.#current) return this.#current;
    this.#current = next;
    this.#persist();
    this.#dirty = true;
    this.#flush();
    return this.#current;
  }

  /** Subscribe to settings changes. The returned function removes only this registration. */
  subscribe(fn: SettingsListener): () => void {
    const entry: Subscription<SettingsListener> = { fn };
    this.#settingsSubs.push(entry);
    return () => {
      removeEntry(this.#settingsSubs, entry);
    };
  }

  /** Subscribe to storage status changes after `init`. Only `blocked` is a notice trigger. */
  subscribeStorage(fn: StorageListener): () => void {
    const entry: Subscription<StorageListener> = { fn };
    this.#storageSubs.push(entry);
    return () => {
      removeEntry(this.#storageSubs, entry);
    };
  }

  #load(): void {
    let settings: Settings = DEFAULT_SETTINGS;
    let status: StorageStatus = 'ok';
    const store = this.#store;
    if (store === null) {
      status = 'blocked';
    } else {
      let raw: unknown = null;
      let readFailed = false;
      try {
        raw = store.read();
      } catch {
        readFailed = true;
      }
      if (readFailed) {
        status = 'blocked';
      } else if (raw !== null) {
        const parsed = parseStoredSettings(raw);
        const report = parsed.kind === 'parsed' ? inspectSettings(parsed.value) : null;
        if (report === null || report.rootInvalid) status = 'corrupt-reset';
        else settings = report.settings;
      }
    }
    this.#current = settings;
    this.#status = status;
    this.#notifiedStatus = status; // init notifies nobody
    this.#initialised = true;
  }

  #persist(): void {
    const store = this.#store;
    if (store === null || this.#status === 'blocked') return; // blocked is sticky: no store call
    try {
      store.write(serializeSettings(this.#current));
      if (this.#status === 'corrupt-reset') this.#status = 'ok';
    } catch {
      this.#status = 'blocked';
    }
  }

  #flush(): void {
    if (this.#flushing) return; // a re-entrant update: the running flush picks it up
    this.#flushing = true;
    const errors: unknown[] = [];
    try {
      let pass = 0;
      while (this.#dirty || this.#status !== this.#notifiedStatus) {
        if (pass === MAX_DELIVERY_PASSES) {
          this.#dirty = false;
          this.#notifiedStatus = this.#status;
          errors.push(new ConfigInvariantError('delivery-passes-exceeded'));
          break;
        }
        pass += 1;
        if (this.#dirty) {
          this.#dirty = false;
          for (const entry of this.#settingsSubs.slice()) {
            try {
              entry.fn(this.#current); // live read: never a stale snapshot
            } catch (e) {
              errors.push(e);
            }
          }
        }
        if (this.#status !== this.#notifiedStatus) {
          this.#notifiedStatus = this.#status;
          for (const entry of this.#storageSubs.slice()) {
            try {
              entry.fn(this.#status);
            } catch (e) {
              errors.push(e);
            }
          }
        }
      }
    } finally {
      this.#flushing = false; // a stuck flag would silence every later notification
    }
    if (errors.length > 0) {
      this.#route(new ConfigInvariantError('subscriber-failed', { cause: errors[0] }));
    }
  }

  #route(error: ConfigInvariantError): void {
    const handler = this.#onError;
    if (handler === undefined) throw error; // tests and tools without a handler
    try {
      handler(error);
    } catch {
      // Contained: a faulty handler must not reach a UI event handler.
    }
  }
}
