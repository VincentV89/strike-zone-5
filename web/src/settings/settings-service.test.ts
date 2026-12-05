import { describe, expect, it } from 'vitest';
import { ConfigInvariantError, StorageError } from './settings-errors';
import { DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY, STORED_VALUE_MAX_UNITS } from './settings-schema';
import type { Settings } from './settings-schema';
import { MAX_DELIVERY_PASSES, SettingsService } from './settings-service';
import type { SettingsServiceOptions, StorageStatus } from './settings-service';
import { serializeSettings } from './settings-normalize';
import { createStorageStore } from './settings-store';
import type { SettingsStore, StorageLike } from './settings-store';

// A store fake that records every call and can be told to fail.
class FakeStore implements SettingsStore {
  text: unknown;
  reads = 0;
  writeAttempts = 0;
  readonly writes: string[] = [];
  failRead = false;
  failWrite = false;

  constructor(initial: unknown = null) {
    this.text = initial;
  }

  read(): string | null {
    this.reads += 1;
    if (this.failRead) throw new StorageError('read-failed');
    return this.text as string | null;
  }

  write(text: string): void {
    this.writeAttempts += 1;
    if (this.failWrite) throw new StorageError('write-failed');
    this.writes.push(text);
    this.text = text;
  }
}

function start(
  store: SettingsStore | null,
  options?: SettingsServiceOptions,
): { service: SettingsService; status: StorageStatus; settings: Settings } {
  const service = new SettingsService(store, options);
  const result = service.init();
  return { service, status: result.storage, settings: result.settings };
}

const STORED = (patch: Record<string, unknown>): string =>
  JSON.stringify({ ...DEFAULT_SETTINGS, ...patch });

// Notice rule of BR-ST-19. The notice itself belongs to app-flow, so the test defines the helper.
const showsNotice = (status: StorageStatus): boolean => status === 'blocked';

describe('init (W1, BR-ST-12 to BR-ST-15)', () => {
  it('T-ST-14 a null store gives defaults and blocked, with no throw', () => {
    const { status, settings } = start(null);
    expect(status).toBe('blocked');
    expect(settings).toEqual(DEFAULT_SETTINGS);
  });

  it('T-ST-14 a throwing read gives defaults and blocked', () => {
    const store = new FakeStore();
    store.failRead = true;
    const { status, settings } = start(store);
    expect(status).toBe('blocked');
    expect(settings).toEqual(DEFAULT_SETTINGS);
  });

  it('T-ST-15 and T-ST-19 an empty store gives defaults, ok and zero writes', () => {
    const store = new FakeStore(null);
    const { status, settings } = start(store);
    expect(status).toBe('ok');
    expect(settings).toEqual(DEFAULT_SETTINGS);
    expect(store.writeAttempts).toBe(0);
  });

  it('T-ST-15 a valid saved object restores its values', () => {
    const saved = STORED({ fieldOfView: 90, graphicsQuality: 'high', roundDurationSec: 300 });
    const { status, settings } = start(new FakeStore(saved));
    expect(status).toBe('ok');
    expect(settings).toEqual({
      ...DEFAULT_SETTINGS,
      fieldOfView: 90,
      graphicsQuality: 'high',
      roundDurationSec: 300,
    });
  });

  it('T-ST-15 repairs fields one by one and stays ok (BS-7)', () => {
    const saved = JSON.stringify({ fieldOfView: 400, graphicsQuality: 'ultra', masterVolume: 0.5 });
    const { status, settings } = start(new FakeStore(saved));
    expect(status).toBe('ok');
    expect(settings).toEqual({ ...DEFAULT_SETTINGS, fieldOfView: 100, masterVolume: 0.5 });
  });

  it('T-ST-16 corrupt JSON, a non-object root and an oversize value give corrupt-reset', () => {
    const oversize = ' '.repeat(STORED_VALUE_MAX_UNITS + 1);
    const raws: unknown[] = ['{', 'not json', '5', 'null', '[]', '"x"', 'true', oversize, 5, {}, ''];
    for (const raw of raws) {
      const store = new FakeStore(raw);
      const { status, settings } = start(store);
      expect(status, String(raw).slice(0, 12)).toBe('corrupt-reset');
      expect(settings).toEqual(DEFAULT_SETTINGS);
      expect(store.writeAttempts).toBe(0);
    }
  });

  it('T-ST-13 init is idempotent: a second call reads nothing and returns the same state', () => {
    const store = new FakeStore(STORED({ fieldOfView: 90 }));
    const service = new SettingsService(store);
    const first = service.init();
    store.text = STORED({ fieldOfView: 60 });
    const second = service.init();
    expect(store.reads).toBe(1);
    expect(second).toEqual(first);
    expect(service.get().fieldOfView).toBe(90);
  });

  it('T-ST-13 update before init throws ConfigInvariantError and writes nothing', () => {
    const store = new FakeStore(STORED({ fieldOfView: 90 }));
    const service = new SettingsService(store);
    expect(() => service.update({ fieldOfView: 70 })).toThrow(ConfigInvariantError);
    expect(store.writeAttempts).toBe(0);
    try {
      service.update({ fieldOfView: 70 });
    } catch (e) {
      expect((e as ConfigInvariantError).code).toBe('update-before-init');
    }
  });

  it('init notifies nobody', () => {
    const service = new SettingsService(new FakeStore(STORED({ fieldOfView: 90 })));
    const calls: unknown[] = [];
    service.subscribe((s) => calls.push(s));
    service.subscribeStorage((s) => calls.push(s));
    service.init();
    expect(calls).toEqual([]);
  });
});

describe('update (W2, BR-ST-11)', () => {
  it('T-ST-04 get() returns the same frozen reference until a change happens', () => {
    const { service } = start(new FakeStore());
    const before = service.get();
    expect(Object.isFrozen(before)).toBe(true);
    service.update({});
    service.update({ fieldOfView: 75 });
    expect(service.get()).toBe(before);
    service.update({ fieldOfView: 80 });
    expect(service.get()).not.toBe(before);
    expect(Object.isFrozen(service.get())).toBe(true);
  });

  it('T-ST-11 saves before notifying, notifies in subscription order, and only on a change', () => {
    const store = new FakeStore();
    const { service } = start(store);
    const log: string[] = [];
    service.subscribe((s) => {
      log.push(`a:${s.fieldOfView}:${store.text === serializeSettings(s) ? 'saved' : 'unsaved'}`);
    });
    service.subscribe((s) => {
      log.push(`b:${s.fieldOfView}`);
    });
    service.update({ fieldOfView: 90 });
    service.update({ fieldOfView: 90 });
    service.update({});
    service.update({ fieldOfView: 'wide' } as never);
    expect(log).toEqual(['a:90:saved', 'b:90']);
    expect(store.writes).toHaveLength(1);
  });

  it('T-ST-11 clamps and snaps a patch, ignores an invalid field and unknown keys', () => {
    const { service } = start(new FakeStore());
    service.update({ fieldOfView: 400, mouseSensitivity: 0.15 });
    expect(service.get()).toEqual({ ...DEFAULT_SETTINGS, fieldOfView: 100, mouseSensitivity: 0.2 });
    service.update({ fieldOfView: Number.NaN, extra: 1 } as never);
    expect(service.get().fieldOfView).toBe(100);
    expect(service.update(null as never)).toBe(service.get());
  });

  it('T-ST-18 writes only the one key, and the stored text round-trips', () => {
    const items = new Map<string, string>();
    const port: StorageLike = {
      getItem: (name) => items.get(name) ?? null,
      setItem: (name, value) => {
        items.set(name, value);
      },
    };
    const { service } = start(createStorageStore(port));
    service.update({ fieldOfView: 90 });
    service.update({ graphicsQuality: 'low', masterVolume: 0.25 });
    expect([...items.keys()]).toEqual([SETTINGS_STORAGE_KEY]);
    const reloaded = start(createStorageStore(port));
    expect(reloaded.status).toBe('ok');
    expect(reloaded.settings).toEqual(service.get());
  });

  it('W5 unsubscribe removes only that registration and is idempotent', () => {
    const { service } = start(new FakeStore());
    const calls: string[] = [];
    const listener = (): void => {
      calls.push('x');
    };
    const offFirst = service.subscribe(listener);
    service.subscribe(listener);
    service.update({ fieldOfView: 80 });
    expect(calls).toHaveLength(2);
    offFirst();
    offFirst();
    service.update({ fieldOfView: 85 });
    expect(calls).toHaveLength(3);
  });

  it('W5 a subscriber that subscribes inside its callback affects later deliveries only', () => {
    const { service } = start(new FakeStore());
    const late: number[] = [];
    let added = false;
    service.subscribe(() => {
      if (!added) {
        added = true;
        service.subscribe((s) => late.push(s.fieldOfView));
      }
    });
    service.update({ fieldOfView: 80 });
    expect(late).toEqual([]);
    service.update({ fieldOfView: 85 });
    expect(late).toEqual([85]);
  });
});

describe('persistence failures (BR-ST-13, BR-ST-14)', () => {
  it('T-ST-14 a failed write keeps the value, reports blocked and stops all later store calls', () => {
    const store = new FakeStore();
    const { service } = start(store);
    store.failWrite = true;
    service.update({ fieldOfView: 90 });
    expect(service.get().fieldOfView).toBe(90);
    expect(service.storageStatus()).toBe('blocked');
    expect(store.writeAttempts).toBe(1);
    store.failWrite = false;
    service.update({ fieldOfView: 95 });
    expect(service.get().fieldOfView).toBe(95);
    expect(store.writeAttempts).toBe(1);
    expect(service.storageStatus()).toBe('blocked');
  });

  it('T-ST-16 blocked at init is sticky and makes no store call on update', () => {
    const store = new FakeStore();
    store.failRead = true;
    const { service } = start(store);
    service.update({ fieldOfView: 90 });
    expect(service.get().fieldOfView).toBe(90);
    expect(store.writeAttempts).toBe(0);
    expect(service.storageStatus()).toBe('blocked');
    const none = start(null);
    none.service.update({ fieldOfView: 90 });
    expect(none.service.get().fieldOfView).toBe(90);
  });

  it('T-ST-17 corrupt-reset becomes ok after the next successful write', () => {
    const store = new FakeStore('{bad');
    const { service, status } = start(store);
    expect(status).toBe('corrupt-reset');
    service.update({ fieldOfView: 90 });
    expect(service.storageStatus()).toBe('ok');
    expect(store.text).toBe(serializeSettings(service.get()));
  });

  it('T-ST-17 corrupt-reset becomes blocked when that write fails', () => {
    const store = new FakeStore('{bad');
    store.failWrite = true;
    const { service } = start(store);
    service.update({ fieldOfView: 90 });
    expect(service.storageStatus()).toBe('blocked');
  });
});

describe('storage subscribers (BR-ST-18, BR-ST-19)', () => {
  it('T-ST-21 delivers blocked exactly once after a failed write, after the settings subscribers', () => {
    const store = new FakeStore();
    const { service } = start(store);
    const order: string[] = [];
    service.subscribeStorage((s) => order.push(`storage:${s}`));
    service.subscribe(() => order.push('settings'));
    store.failWrite = true;
    service.update({ fieldOfView: 90 });
    service.update({ fieldOfView: 95 });
    expect(order).toEqual(['settings', 'storage:blocked', 'settings']);
  });

  it('T-ST-22 delivers ok once when corrupt-reset recovers, and nothing when unchanged', () => {
    const { service } = start(new FakeStore('{bad'));
    const seen: StorageStatus[] = [];
    service.subscribeStorage((s) => seen.push(s));
    service.update({ fieldOfView: 90 });
    service.update({ fieldOfView: 95 });
    service.update({});
    expect(seen).toEqual(['ok']);
  });

  it('T-ST-22 never delivers at init, and unsubscribe stops delivery', () => {
    const store = new FakeStore();
    store.failRead = true;
    const service = new SettingsService(store);
    const seen: StorageStatus[] = [];
    service.subscribeStorage((s) => seen.push(s));
    expect(service.init().storage).toBe('blocked');
    service.update({ fieldOfView: 90 });
    expect(seen).toEqual([]);

    const other = start(new FakeStore('{bad'));
    const later: StorageStatus[] = [];
    const off = other.service.subscribeStorage((s) => later.push(s));
    off();
    off();
    other.service.update({ fieldOfView: 90 });
    expect(other.service.storageStatus()).toBe('ok');
    expect(later).toEqual([]);
  });

  it('T-ST-23 only blocked is a notice trigger and it fires once', () => {
    const store = new FakeStore();
    const { service } = start(store);
    const notices: number[] = [];
    service.subscribeStorage((s) => {
      if (showsNotice(s)) notices.push(1);
    });
    store.failWrite = true;
    service.update({ fieldOfView: 90 });
    service.update({ fieldOfView: 91 });
    service.update({ fieldOfView: 92 });
    expect(notices).toHaveLength(1);
    expect(showsNotice('ok')).toBe(false);
    expect(showsNotice('corrupt-reset')).toBe(false);
  });
});

describe('error routing (BR-ST-11, SDD-SC-5, SDD-SC-6)', () => {
  it('T-ST-12 and T-ST-24 without onError, update rethrows after delivery and state is committed', () => {
    const store = new FakeStore();
    const { service } = start(store);
    const reached: number[] = [];
    service.subscribe(() => {
      throw new Error('first subscriber fails');
    });
    service.subscribe((s) => reached.push(s.fieldOfView));
    let thrown: unknown;
    try {
      service.update({ fieldOfView: 90 });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(ConfigInvariantError);
    expect((thrown as ConfigInvariantError).code).toBe('subscriber-failed');
    expect(((thrown as ConfigInvariantError).cause as Error).message).toBe('first subscriber fails');
    expect(reached).toEqual([90]);
    expect(service.get().fieldOfView).toBe(90);
    expect(store.writes).toHaveLength(1);
  });

  it('T-ST-24 with onError, the error goes to the handler and update returns the new settings', () => {
    const errors: ConfigInvariantError[] = [];
    const { service } = start(new FakeStore(), { onError: (e) => errors.push(e) });
    service.subscribe(() => {
      throw new Error('boom');
    });
    service.subscribeStorage(() => {
      throw new Error('storage boom');
    });
    const result = service.update({ fieldOfView: 90 });
    expect(result.fieldOfView).toBe(90);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(ConfigInvariantError);
  });

  it('T-ND-03 a throwing onError is contained, and update still returns', () => {
    const { service } = start(new FakeStore(), {
      onError: () => {
        throw new Error('handler fails');
      },
    });
    service.subscribe(() => {
      throw new Error('boom');
    });
    expect(() => service.update({ fieldOfView: 90 })).not.toThrow();
    expect(service.get().fieldOfView).toBe(90);
  });

  it('T-ND-04 a throwing subscriber does not stick the flag: the next update notifies everyone', () => {
    const { service } = start(new FakeStore(), { onError: () => undefined });
    const seen: number[] = [];
    let failOnce = true;
    service.subscribe(() => {
      if (failOnce) {
        failOnce = false;
        throw new Error('once');
      }
    });
    service.subscribe((s) => seen.push(s.fieldOfView));
    service.update({ fieldOfView: 80 });
    service.update({ fieldOfView: 85 });
    expect(seen).toEqual([80, 85]);
  });

  it('T-ND-14 never copies a received value into an error message', () => {
    const marker = ['SEC', 'RET', '-MARKER-', '31337'].join('');
    const errors: ConfigInvariantError[] = [];
    const store = new FakeStore(JSON.stringify({ graphicsQuality: marker, fieldOfView: marker }));
    const { service } = start(store, { onError: (e) => errors.push(e) });
    service.subscribe(() => {
      throw new Error(marker);
    });
    service.update({ graphicsQuality: marker, fieldOfView: 80 } as never);
    expect(errors).toHaveLength(1);
    const error = errors[0] ?? new Error('missing');
    expect(error.message).not.toContain(marker);
    for (const name of Object.keys(error)) {
      expect(String(Reflect.get(error, name))).not.toContain(marker);
    }
    expect(store.text).not.toContain(marker);
  });
});

describe('re-entrant updates and the pass cap (SDD-SC-5)', () => {
  it('T-ND-01 no subscriber sees an older settings object after a newer one', () => {
    const { service } = start(new FakeStore());
    const first: number[] = [];
    const second: number[] = [];
    const third: number[] = [];
    let nested = false;
    service.subscribe((s) => {
      first.push(s.fieldOfView);
      if (!nested) {
        nested = true;
        service.update({ fieldOfView: 90 });
      }
    });
    service.subscribe((s) => second.push(s.fieldOfView));
    service.subscribe((s) => third.push(s.fieldOfView));
    service.update({ fieldOfView: 80 });
    for (const seen of [first, second, third]) {
      for (let i = 1; i < seen.length; i += 1) {
        expect(seen[i] ?? 0).toBeGreaterThanOrEqual(seen[i - 1] ?? 0);
      }
      expect(seen[seen.length - 1]).toBe(service.get().fieldOfView);
    }
    expect(service.get().fieldOfView).toBe(90);
    expect(first[0]).toBe(80);
  });

  it('T-ND-02 a subscriber that always changes a setting is stopped at the pass cap', () => {
    const errors: ConfigInvariantError[] = [];
    const { service } = start(new FakeStore(), { onError: (e) => errors.push(e) });
    let calls = 0;
    const stop = service.subscribe((s) => {
      calls += 1;
      service.update({ fieldOfView: s.fieldOfView === 70 ? 71 : 70 });
    });
    service.update({ fieldOfView: 80 });
    expect(calls).toBe(MAX_DELIVERY_PASSES);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.code).toBe('subscriber-failed');
    expect((errors[0]?.cause as ConfigInvariantError).code).toBe('delivery-passes-exceeded');
    stop();
    const later: number[] = [];
    service.subscribe((s) => later.push(s.fieldOfView));
    service.update({ fieldOfView: 99 });
    expect(later).toEqual([99]);
  });

  it('T-SDD-SC-01 pins the pass-cap residual: an earlier subscriber ends stale', () => {
    // Accepted residual (F-SDD-SC-1, OB-SDD-SC-2). B is registered first and records every value;
    // A toggles FOV on every call. After MAX_DELIVERY_PASSES passes the service stops, so B's last
    // value differs from get(). A deliberate change of this behaviour must update this test and
    // the consumer rule: on cause delivery-passes-exceeded, re-apply get() to every dependent.
    const errors: ConfigInvariantError[] = [];
    const { service } = start(new FakeStore(), { onError: (e) => errors.push(e) });
    const seenByB: number[] = [];
    service.subscribe((s) => seenByB.push(s.fieldOfView));
    service.subscribe((s) => {
      service.update({ fieldOfView: s.fieldOfView === 70 ? 71 : 70 });
    });
    service.update({ fieldOfView: 80 });
    expect(seenByB).toHaveLength(MAX_DELIVERY_PASSES);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.code).toBe('subscriber-failed');
    expect((errors[0]?.cause as ConfigInvariantError).code).toBe('delivery-passes-exceeded');
    // Observed values (Bun stand-in, 2026-12-05): B's last value is 70 and get() is 71. The
    // design text said 71 and 70; the point is the difference, so assert it.
    const last = seenByB[seenByB.length - 1];
    expect(last).not.toBe(service.get().fieldOfView);
    expect([last, service.get().fieldOfView]).toEqual([70, 71]);
  });

  it('T-SDD-SC-02 a store that returns undefined, a number, an object or true gives corrupt-reset', () => {
    const odd: unknown[] = [undefined, 5, {}, true];
    for (const value of odd) {
      const store = new FakeStore();
      store.text = value;
      const { service, status, settings } = start(store);
      expect(status, String(value)).toBe('corrupt-reset');
      expect(settings).toEqual(DEFAULT_SETTINGS);
      expect(service.get()).toEqual(DEFAULT_SETTINGS);
    }
    expect(odd).toHaveLength(4);
  });

  it('T-SDD-SC-05 after a failed write the value still reaches an earlier subscriber and the store is called once', () => {
    const store = new FakeStore();
    const { service } = start(store);
    const seen: number[] = [];
    service.subscribe((s) => seen.push(s.fieldOfView));
    store.failWrite = true;
    service.update({ fieldOfView: 90 });
    expect(seen).toEqual([90]);
    expect(store.writeAttempts).toBe(1);
    service.update({ fieldOfView: 95 });
    expect(seen).toEqual([90, 95]);
    expect(store.writeAttempts, 'a blocked store is not called again').toBe(1);
  });

  it('T-NFR-SC-05 pins the two-tab lost update: the second writer overwrites the first (RR-SC-1)', () => {
    // Accepted residual: the whole object is written, with no cross-tab merge. A deliberate change
    // (a storage event or a read-merge-write) must update this test.
    const store = new FakeStore();
    const a = start(store).service;
    const b = start(store).service;
    a.update({ fieldOfView: 90 });
    b.update({ masterVolume: 0.5 });
    expect(store.writes).toHaveLength(2);
    const stored = JSON.parse(store.text as string) as Settings;
    expect(stored.masterVolume).toBe(0.5);
    expect(stored.fieldOfView).toBe(DEFAULT_SETTINGS.fieldOfView);
    expect(stored.fieldOfView).toBe(75);
  });

  it('a re-entrant update returns the new settings to its caller', () => {
    const { service } = start(new FakeStore());
    let inner: Settings | undefined;
    service.subscribe((s) => {
      if (s.fieldOfView === 80) inner = service.update({ fieldOfView: 90 });
    });
    service.update({ fieldOfView: 80 });
    expect(inner?.fieldOfView).toBe(90);
  });
});
