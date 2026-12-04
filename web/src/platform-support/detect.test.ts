import { describe, expect, it } from 'vitest';
import { detectPlatform } from './detect';
import type { PlatformEnv } from './detect';
import * as barrel from './index';

// The shape the app-flow unit declares for its PlatformReported payload (hand-off H-IP-4). The
// assignment below is the compile-time half of T-IP-28: a readonly array would not compile.
interface MirrorPayload {
  supported: boolean;
  missing: ('webgl2' | 'pointer-lock' | 'fine-pointer')[];
  storage: 'ok' | 'blocked';
}

const GOOD: PlatformEnv = {
  webgl2: () => true,
  pointerLock: () => true,
  finePointer: () => true,
  storage: () => 'ok',
};

function env(over: Partial<PlatformEnv>): PlatformEnv {
  return { ...GOOD, ...over };
}

describe('detectPlatform', () => {
  it('table 10.3: all capabilities present and storage ok', () => {
    expect(detectPlatform(GOOD)).toEqual({ supported: true, missing: [], storage: 'ok' });
  });

  it('T-IP-25: all capabilities present and storage blocked is still supported', () => {
    expect(detectPlatform(env({ storage: () => 'blocked' }))).toEqual({
      supported: true,
      missing: [],
      storage: 'blocked',
    });
    const throwing = detectPlatform(
      env({
        storage: () => {
          throw new Error('SecurityError');
        },
      }),
    );
    expect(throwing).toEqual({ supported: true, missing: [], storage: 'blocked' });
  });

  it('T-IP-27: each missing capability is listed alone', () => {
    expect(detectPlatform(env({ finePointer: () => false })).missing).toEqual(['fine-pointer']);
    expect(detectPlatform(env({ webgl2: () => false })).missing).toEqual(['webgl2']);
    expect(detectPlatform(env({ pointerLock: () => false })).missing).toEqual(['pointer-lock']);
    expect(detectPlatform(env({ finePointer: () => false })).supported).toBe(false);
  });

  it('table 10.3: everything missing lists all three in the fixed order', () => {
    const report = detectPlatform({
      webgl2: () => false,
      pointerLock: () => false,
      finePointer: () => false,
      storage: () => 'blocked',
    });
    expect(report).toEqual({
      supported: false,
      missing: ['webgl2', 'pointer-lock', 'fine-pointer'],
      storage: 'blocked',
    });
  });

  it('T-IP-24: a throwing probe counts as missing or blocked', () => {
    const boom = (): never => {
      throw new Error('probe');
    };
    const report = detectPlatform({ webgl2: boom, pointerLock: boom, finePointer: boom, storage: boom });
    expect(report).toEqual({
      supported: false,
      missing: ['webgl2', 'pointer-lock', 'fine-pointer'],
      storage: 'blocked',
    });
  });

  it('T-IP-24, T-IP-45: an answer that is not exactly true counts as missing', () => {
    const answers: unknown[] = ['true', 1, {}, undefined, null, 'yes', [], NaN];
    for (const answer of answers) {
      const report = detectPlatform(
        env({
          webgl2: () => answer as boolean,
          pointerLock: () => answer as boolean,
          finePointer: () => answer as boolean,
        }),
      );
      expect(report.missing).toEqual(['webgl2', 'pointer-lock', 'fine-pointer']);
    }
  });

  it('T-IP-45: a storage answer other than ok is blocked', () => {
    const answers: unknown[] = ['OK', 'ok ', true, 1, undefined, null, {}, 'blocked'];
    for (const answer of answers) {
      const report = detectPlatform(env({ storage: () => answer as 'ok' }));
      expect(report.storage).toBe('blocked');
      expect(report.supported).toBe(true);
    }
  });

  it('T-IP-45: an env whose property getters throw gives all missing and never throws', () => {
    const hostile = {
      get webgl2(): () => boolean {
        throw new Error('getter');
      },
      get pointerLock(): () => boolean {
        throw new Error('getter');
      },
      get finePointer(): () => boolean {
        throw new Error('getter');
      },
      get storage(): () => 'ok' {
        throw new Error('getter');
      },
    };
    expect(detectPlatform(hostile)).toEqual({
      supported: false,
      missing: ['webgl2', 'pointer-lock', 'fine-pointer'],
      storage: 'blocked',
    });
    expect(detectPlatform(null as unknown as PlatformEnv).supported).toBe(false);
    expect(detectPlatform(undefined as unknown as PlatformEnv).missing.length).toBe(3);
  });

  it('T-IP-28: the report is a new object each call with exactly three keys', () => {
    const first = detectPlatform(GOOD);
    const second = detectPlatform(GOOD);
    expect(first).not.toBe(second);
    expect(first.missing).not.toBe(second.missing);
    expect(Object.keys(first)).toEqual(['supported', 'missing', 'storage']);
    expect(Object.isFrozen(first)).toBe(false);
    expect(Object.isFrozen(first.missing)).toBe(false);
  });

  it('T-IP-28: the report is assignable to the app-flow mirror payload, and supported follows missing', () => {
    const payload: MirrorPayload = detectPlatform(env({ webgl2: () => false }));
    payload.missing.push('fine-pointer');
    expect(payload.supported).toBe(false);
    const cases: [Partial<PlatformEnv>, boolean][] = [
      [{}, true],
      [{ webgl2: () => false }, false],
      [{ storage: () => 'blocked' }, true],
    ];
    for (const [over, supported] of cases) {
      const report = detectPlatform(env(over));
      expect(report.supported).toBe(report.missing.length === 0);
      expect(report.supported).toBe(supported);
    }
  });

  it('T-IP-45: all 3 probe answers over a small grid keep missing a subsequence of the fixed order', () => {
    const order = ['webgl2', 'pointer-lock', 'fine-pointer'];
    for (let bits = 0; bits < 8; bits += 1) {
      const report = detectPlatform({
        webgl2: () => (bits & 1) !== 0,
        pointerLock: () => (bits & 2) !== 0,
        finePointer: () => (bits & 4) !== 0,
        storage: () => 'ok',
      });
      const indexes = report.missing.map((name) => order.indexOf(name));
      expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
      expect(report.missing.length).toBe(3 - [1, 2, 4].filter((bit) => (bits & bit) !== 0).length);
    }
  });
});

describe('platform-support barrel', () => {
  it('exports detectPlatform and nothing else as a value', () => {
    expect(Object.keys(barrel)).toEqual(['detectPlatform']);
    expect(barrel.detectPlatform).toBe(detectPlatform);
  });
});
