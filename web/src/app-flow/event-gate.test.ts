// The event gate (business-rules-app-flow BR-AF-07 to BR-AF-09; security-requirements-app-flow
// T-AF-103 to T-AF-108, T-AF-139, T-AF-140).

import { describe, expect, it } from 'vitest';
import { MAP_CATALOG } from '../maps/index';
import { resolveSessionConfig } from '../match-setup/index';
import { initialAppState, reduce } from './app-reducer';
import { NO_EFFECTS } from './app-state';
import { EVENT_NAMES, SCREENS } from './app-types';
import type { AppEvent, AppState, Screen } from './app-types';
import { decodeEvent, isEmptyList, isRoundResult, isStorageStatus, readProp } from './event-gate';

const INIT = initialAppState();
const RESULT = Object.freeze({ result: 'Victory', reason: 'All enemies down' });

function stateOn(screen: Screen): AppState {
  const companions: Partial<AppState> =
    screen === 'Settings' || screen === 'Controls' || screen === 'About'
      ? { returnTo: 'MainMenu' }
      : screen === 'Loading'
        ? { loading: Object.freeze({ done: 0, total: 0 }) }
        : screen === 'Paused'
          ? { returnTo: 'Playing', pause: Object.freeze({ reason: 'lock-released', view: 'menu', resuming: false }) }
          : screen === 'Ended'
            ? { result: RESULT as never }
            : screen === 'ErrorLockLost'
              ? { returnTo: 'Playing' }
              : {};
  return Object.freeze({ ...INIT, screen, ...companions });
}

const revoked = ((): object => {
  const r = Proxy.revocable({}, {});
  r.revoke();
  return r.proxy;
})();

/** An object whose reads are counted per key. */
function counting(target: Record<string, unknown>): { proxy: object; reads: Map<string, number> } {
  const reads = new Map<string, number>();
  const proxy = new Proxy(target, {
    get(t, key, receiver) {
      const name = String(key);
      reads.set(name, (reads.get(name) ?? 0) + 1);
      return Reflect.get(t, key, receiver);
    },
  });
  return { proxy, reads };
}

// One valid event of each of the 27 types, with its declared keys.
const VALID: ReadonlyArray<{ readonly event: Record<string, unknown>; readonly keys: readonly string[] }> = [
  { event: { type: 'PlatformReported', supported: true, missing: [], storage: 'ok' }, keys: ['supported', 'missing', 'storage'] },
  { event: { type: 'StorageChanged', status: 'ok' }, keys: ['status'] },
  { event: { type: 'DismissStorageNotice' }, keys: [] },
  { event: { type: 'SetupChanged', patch: { botCount: 8 } }, keys: ['patch'] },
  { event: { type: 'StartGame' }, keys: [] },
  { event: { type: 'OpenSettings' }, keys: [] },
  { event: { type: 'OpenControls' }, keys: [] },
  { event: { type: 'OpenAbout' }, keys: [] },
  { event: { type: 'Back' }, keys: [] },
  { event: { type: 'EscPressed' }, keys: [] },
  { event: { type: 'LoadProgress', done: 1, total: 10 }, keys: ['done', 'total'] },
  { event: { type: 'LoadReady' }, keys: [] },
  { event: { type: 'LoadFailed' }, keys: [] },
  { event: { type: 'EnginePhaseChanged', phase: 'Combat' }, keys: ['phase'] },
  { event: { type: 'PointerLockChanged', locked: false, cause: 'focus-lost' }, keys: ['locked', 'cause'] },
  { event: { type: 'LockRequestRefused' }, keys: [] },
  { event: { type: 'VisibilityChanged', hidden: true }, keys: ['hidden'] },
  { event: { type: 'ResumeClicked' }, keys: [] },
  { event: { type: 'OpenPauseMenu' }, keys: [] },
  { event: { type: 'RestartRequested' }, keys: [] },
  { event: { type: 'ToMainMenu' }, keys: [] },
  { event: { type: 'ConfirmAccepted' }, keys: [] },
  { event: { type: 'Cancelled' }, keys: [] },
  { event: { type: 'RoundEnded', result: RESULT }, keys: ['result'] },
  { event: { type: 'PlayAgain' }, keys: [] },
  { event: { type: 'Retry' }, keys: [] },
  { event: { type: 'RuntimeFault' }, keys: [] },
];

describe('readProp and the small predicates', () => {
  it('reads an object, returns undefined for everything else and never throws', () => {
    expect(readProp({ a: 1 }, 'a')).toBe(1);
    expect(readProp(Object.create({ a: 2 }), 'a')).toBe(2);
    for (const v of [undefined, null, 5, 'abc', true, 10n, Symbol('s'), () => 1]) {
      expect(readProp(v, 'a')).toBeUndefined();
    }
    expect(readProp(revoked, 'a')).toBeUndefined();
    expect(
      readProp(
        {
          get a(): number {
            throw new Error('boom');
          },
        },
        'a',
      ),
    ).toBeUndefined();
    expect(readProp(new Proxy({}, { get: () => { throw new Error('trap'); } }), 'a')).toBeUndefined();
  });

  it('isEmptyList is true only for a readable empty array', () => {
    expect(isEmptyList([])).toBe(true);
    expect(isEmptyList(['x'])).toBe(false);
    for (const v of [undefined, null, 0, '', {}, 'none']) expect(isEmptyList(v)).toBe(false);
    const revokedArray = Proxy.revocable([], {});
    revokedArray.revoke();
    expect(isEmptyList(revokedArray.proxy)).toBe(false);
    expect(isEmptyList(new Proxy([], { get: (t, k) => (k === 'length' ? 1e9 : Reflect.get(t, k)) }))).toBe(false);
    expect(
      isEmptyList(
        new Proxy([], {
          get: (t, k) => {
            if (k === 'length') throw new Error('boom');
            return Reflect.get(t, k);
          },
        }),
      ),
    ).toBe(false);
  });

  it('isStorageStatus accepts three words and isRoundResult reads the own result word once', () => {
    for (const v of ['ok', 'blocked', 'corrupt-reset']) expect(isStorageStatus(v)).toBe(true);
    for (const v of ['OK', '', null, undefined, 5, {}, '__proto__']) expect(isStorageStatus(v)).toBe(false);
    expect(isRoundResult({ result: 'Victory' })).toBe(true);
    expect(isRoundResult({ result: 'Defeat' })).toBe(true);
    for (const v of [null, undefined, 5, 'Victory', {}, { result: 'x' }, revoked, [], () => 1]) {
      expect(isRoundResult(v)).toBe(false);
    }
    const counted = counting({ result: 'Victory' });
    expect(isRoundResult(counted.proxy)).toBe(true);
    expect(counted.reads.get('result')).toBe(1);
  });
});

describe('hostile events (T-AF-07, T-AF-08, T-AF-09, T-AF-104, T-AF-108)', () => {
  const flipping = ((): object => {
    let n = 0;
    return {
      get type(): string {
        n += 1;
        return n === 1 ? 'StartGame' : 'Retry';
      },
    };
  })();
  const throwing = {
    get type(): string {
      throw new Error('boom');
    },
  };
  const HOSTILE: ReadonlyArray<[string, unknown]> = [
    ['undefined', undefined],
    ['null', null],
    ['number', 42],
    ['string', 'StartGame'],
    ['bigint', 10n],
    ['symbol', Symbol('StartGame')],
    ['function', () => 'StartGame'],
    ['array', [{ type: 'StartGame' }]],
    ['boxed string', new String('StartGame')],
    ['throwing getter', throwing],
    ['revoked proxy', revoked],
    ['no type', {}],
    ['numeric type', { type: 5 }],
    ['type object', { type: {} }],
    ['unknown type', { type: 'Nonsense' }],
    ['wrong case', { type: 'startgame' }],
    ['padded type', { type: 'StartGame ' }],
    ['__proto__', { type: '__proto__' }],
    ['constructor', { type: 'constructor' }],
    ['toString', { type: 'toString' }],
    ['hasOwnProperty', { type: 'hasOwnProperty' }],
    ['valueOf', { type: 'valueOf' }],
  ];

  it('T-AF-07 and T-AF-08: a value that is not an event leaves every screen unchanged', () => {
    let cells = 0;
    for (const screen of SCREENS) {
      const s = stateOn(screen);
      for (const [label, value] of HOSTILE) {
        const r = reduce(s, value as AppEvent);
        expect(r.state, screen + ' ' + label).toBe(s);
        expect(r.effects, screen + ' ' + label).toBe(NO_EFFECTS);
        cells += 1;
      }
    }
    expect(cells).toBe(SCREENS.length * HOSTILE.length);
    expect(decodeEvent(flipping)).toEqual({ type: 'StartGame' });
  });

  it('T-AF-09 and T-AF-104: the type is read once, each payload key at most once, undeclared keys never', () => {
    let evaluated = 0;
    for (const { event, keys } of VALID) {
      const spy = counting({ ...event, error: 'e', stack: 's', why: {}, extra: 1 });
      const decoded = decodeEvent(spy.proxy);
      expect(decoded, String(event.type)).not.toBeNull();
      expect(spy.reads.get('type'), String(event.type)).toBe(1);
      for (const key of keys) expect(spy.reads.get(key) ?? 0, event.type + '.' + key).toBeLessThanOrEqual(1);
      for (const undeclared of ['error', 'stack', 'why', 'extra']) {
        expect(spy.reads.get(undeclared) ?? 0, event.type + '.' + undeclared).toBe(0);
      }
      evaluated += 1;
    }
    expect(evaluated).toBe(27);
    expect(VALID.length).toBe(EVENT_NAMES.length);
  });

  it('T-AF-09: a getter that answers differently on a second read gives the first answer', () => {
    let reads = 0;
    const event = {
      type: 'VisibilityChanged',
      get hidden(): boolean {
        reads += 1;
        return reads === 1;
      },
    };
    expect(decodeEvent(event)).toEqual({ type: 'VisibilityChanged', hidden: true });
    expect(reads).toBe(1);
  });

  it('T-AF-108: an inherited type decodes, a boxed string and exotic values do not', () => {
    expect(decodeEvent(Object.create({ type: 'StartGame' }))).toEqual({ type: 'StartGame' });
    expect(decodeEvent({ type: new String('StartGame') })).toBeNull();
    expect(decodeEvent({ type: Symbol('StartGame') })).toBeNull();
    expect(decodeEvent({ type: () => 'StartGame' })).toBeNull();
    class WithGetter {
      get type(): string {
        return 'Retry';
      }
    }
    expect(decodeEvent(new WithGetter())).toEqual({ type: 'Retry' });
    expect(decodeEvent(() => 'StartGame')).toBeNull();
  });
});

describe('decoded shapes (T-AF-103, T-AF-105, T-AF-107)', () => {
  it('T-AF-103: each decoded event is a new frozen object with the declared keys only', () => {
    for (const { event, keys } of VALID) {
      const input = JSON.parse(
        JSON.stringify({ ...event, error: 'e', stack: 's', why: { a: 1 }, nested: { b: 2 } }),
      ) as Record<string, unknown>;
      Object.defineProperty(input, '__proto__', { value: { evil: true }, enumerable: true });
      Object.defineProperty(input, Symbol('k'), { value: 1, enumerable: true });
      if (event.type === 'RoundEnded') input.result = event.result;
      const decoded = decodeEvent(input);
      expect(decoded, String(event.type)).not.toBeNull();
      expect(decoded).not.toBe(input);
      expect(Object.isFrozen(decoded)).toBe(true);
      expect(Object.keys(decoded ?? {}).sort()).toEqual(['type', ...keys].sort());
      if (event.type !== 'RoundEnded') {
        for (const value of Object.values(decoded ?? {})) {
          for (const original of Object.values(input)) {
            if (typeof value === 'object' && value !== null) expect(value).not.toBe(original);
          }
        }
      }
    }
  });

  it('T-AF-103: the plain events keep the type only, and PointerLockChanged keeps cause only when accepted', () => {
    expect(decodeEvent({ type: 'StartGame', anything: 1 })).toEqual({ type: 'StartGame' });
    expect(decodeEvent({ type: 'PointerLockChanged', locked: true, cause: 'x' })).toEqual({
      type: 'PointerLockChanged',
      locked: true,
    });
    expect(Object.keys(decodeEvent({ type: 'PointerLockChanged', locked: true, cause: 'x' }) ?? {})).toEqual([
      'type',
      'locked',
    ]);
    expect(decodeEvent({ type: 'PointerLockChanged', locked: 'yes' })).toBeNull();
    expect(decodeEvent({ type: 'VisibilityChanged', hidden: 1 })).toBeNull();
    expect(decodeEvent({ type: 'EnginePhaseChanged', phase: 'Ended' })).toBeNull();
    expect(decodeEvent({ type: 'StorageChanged', status: 'Blocked' })).toBeNull();
    expect(decodeEvent({ type: 'LoadProgress', done: 1 })).toBeNull();
  });

  it('T-AF-105: no caught value, message or stack reaches the state or the effects', () => {
    const marker = 'MARKER-' + 'a1b2c3';
    const error = new Error(marker);
    const seen = new Set<unknown>();
    const text: string[] = [];
    const walk = (v: unknown): void => {
      if (typeof v === 'string') text.push(v);
      if (typeof v !== 'object' || v === null || seen.has(v)) return;
      seen.add(v);
      for (const name of Object.getOwnPropertyNames(v)) {
        text.push(name);
        walk(Reflect.get(v, name));
      }
    };
    const fields = { error, stack: error.stack, cause: error, message: marker, detail: { marker } };
    for (const screen of ['Loading', 'Countdown', 'Playing', 'Paused', 'ErrorLockLost'] as const) {
      for (const e of [
        { type: 'LoadFailed', ...fields },
        { type: 'RuntimeFault', ...fields },
        { type: 'RoundEnded', result: { ...fields } },
      ]) {
        const r = reduce(stateOn(screen), e as unknown as AppEvent);
        walk(r.state);
        walk(r.effects);
      }
    }
    const joined = text.join('\n');
    expect(joined).not.toContain(marker);
    expect(joined).not.toContain('stack');
    expect(joined).not.toContain('message');
  });

  it('T-AF-107: the result is stored by reference after one read of its result word', () => {
    let reads = 0;
    const result = {
      get result(): string {
        reads += 1;
        return reads === 1 ? 'Victory' : 'Defeat';
      },
    };
    const first = reduce(stateOn('Playing'), { type: 'RoundEnded', result } as unknown as AppEvent);
    expect(first.state.screen).toBe('Ended');
    expect(first.state.result).toBe(result);
    expect(reads).toBe(1);
    for (let i = 0; i < 100; i += 1) {
      expect(reduce(first.state, { type: 'EscPressed' }).state).toBe(first.state);
    }
    expect(reads).toBe(1);
    const again = reduce(first.state, { type: 'RoundEnded', result: RESULT } as unknown as AppEvent);
    expect(again.state.result).toBe(result);
    expect(reads).toBe(1);
  });
});

describe('patch narrowing and platform canonicalisation (T-AF-139, T-AF-140)', () => {
  const corpus: readonly unknown[] = [
    undefined,
    null,
    0,
    -0,
    Number.NaN,
    5,
    '5',
    5n,
    Symbol('s'),
    {},
    [],
    revoked,
    'desert-compound',
    '__proto__',
    'constructor',
    'industrial-warehouse',
    'hard',
    'Hard',
    true,
    new String('hard'),
    20,
    1e308,
  ];

  it('T-AF-139: the session after SetupChanged equals the resolver on the merged raw values', () => {
    const current = { mapId: 'desert-compound', botCount: 20, difficulty: 'hard' } as const;
    const base: AppState = Object.freeze({ ...stateOn('MainMenu'), session: Object.freeze({ ...current }) });
    let cells = 0;
    for (const m of corpus) {
      for (const b of corpus) {
        for (const d of corpus) {
          const patch = { mapId: m, botCount: b, difficulty: d };
          const merged = {
            mapId: m === undefined ? current.mapId : m,
            botCount: b === undefined ? current.botCount : b,
            difficulty: d === undefined ? current.difficulty : d,
          };
          const expected = resolveSessionConfig(merged, MAP_CATALOG).config;
          const r = reduce(base, { type: 'SetupChanged', patch });
          expect(r.state.session).toEqual(expected);
          cells += 1;
        }
      }
    }
    expect(cells).toBe(22 * 22 * 22);
    for (const m of corpus) {
      const decoded = decodeEvent({ type: 'SetupChanged', patch: { mapId: m, botCount: m, difficulty: m } });
      const patch = decoded !== null && decoded.type === 'SetupChanged' ? decoded.patch : null;
      expect(Object.keys(patch ?? {}).sort()).toEqual(['botCount', 'difficulty', 'mapId']);
      for (const value of Object.values(patch ?? {})) {
        expect(value === undefined || value === null || typeof value === 'string' || typeof value === 'number').toBe(true);
      }
    }
    expect(Object.keys(decodeEvent({ type: 'SetupChanged', patch: 5 }) ?? {})).toEqual(['type', 'patch']);
  });

  it('T-AF-140: a report is canonicalised and from Boot gives the outcome of BR-AF-10 and BR-AF-11', () => {
    const payloads: unknown[] = [
      { supported: true, missing: [] },
      { supported: false, missing: ['webgl2'] },
      { supported: true, missing: ['webgl2'] },
      { supported: 'yes', missing: [] },
      { supported: true, missing: 'none' },
      { supported: true, missing: revoked },
      { supported: true },
      {},
    ];
    const shared = new Set<unknown>();
    let cells = 0;
    for (const p of payloads) {
      for (const storage of ['ok', 'blocked', 'bogus', undefined]) {
        const decoded = decodeEvent({ type: 'PlatformReported', ...(p as object), storage });
        expect(decoded?.type).toBe('PlatformReported');
        if (decoded === null || decoded.type !== 'PlatformReported') throw new Error('not decoded');
        expect(typeof decoded.supported).toBe('boolean');
        expect(decoded.storage === 'blocked' || decoded.storage === 'ok').toBe(true);
        expect(decoded.storage).toBe(storage === 'blocked' ? 'blocked' : 'ok');
        expect(Object.isFrozen(decoded.missing)).toBe(true);
        shared.add(decoded.missing);
        const clean = (p as { supported?: unknown; missing?: unknown }).supported === true && isEmptyList((p as { missing?: unknown }).missing);
        expect(decoded.supported).toBe(clean);
        const r = reduce(INIT, { type: 'PlatformReported', ...(p as object), storage } as unknown as AppEvent);
        expect(r.state.screen).toBe(clean ? 'MainMenu' : 'ErrorUnsupported');
        cells += 1;
      }
    }
    expect(cells).toBe(32);
    expect(shared.size).toBe(2);
  });
});
