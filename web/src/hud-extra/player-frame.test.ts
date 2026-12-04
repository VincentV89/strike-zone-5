// Player frame, visibility, offsets and bearing (T-HX-11, T-HX-12, T-HX-100, T-HX-102, T-HX-136;
// AM-NFR-HX-1, AM-NFR-HX-3; gate GT-HX-1). Fixtures live in this file.

import { describe, expect, it } from 'vitest';
import { createRng } from '../sim-core/index';
import {
  bearingDegrees,
  isHudExtraVisible,
  offsetInFrame,
  readPlayerFrame,
} from './player-frame';

interface ViewOptions {
  readonly phase: unknown;
  readonly tick: unknown;
  readonly dir: unknown;
  readonly pos: unknown;
}

function makeView(over: Partial<ViewOptions>): Record<string, unknown> {
  return {
    tick: 'tick' in over ? over.tick : 100,
    phase: 'phase' in over ? over.phase : 'Combat',
    player: {
      id: 'player',
      pos: 'pos' in over ? over.pos : { x: 0, y: 0, z: 0 },
      dir: 'dir' in over ? over.dir : { x: 0, y: 0, z: -1 },
    },
    bots: [],
  };
}

function dirOf(x: number, z: number): { x: number; y: number; z: number } {
  return { x, y: 0, z };
}

describe('readPlayerFrame (T-HX-100)', () => {
  it('builds a unit forward vector and its right vector from the horizontal part of dir', () => {
    const frame = readPlayerFrame(makeView({ dir: { x: 0, y: 0.7, z: -2 } }));
    expect(frame).not.toBeNull();
    expect(frame?.fx).toBe(0);
    expect(frame?.fz).toBe(-1);
    expect(frame?.rx).toBe(1);
    expect(frame?.rz).toBe(0);
    expect(frame?.combat).toBe(true);
    expect(frame?.tick).toBe(100);
  });

  it('turns the right vector with the yaw formula of the player unit (error below 1e-12)', () => {
    for (let yaw = -360; yaw <= 360; yaw += 7.5) {
      const rad = (yaw * Math.PI) / 180;
      for (const pitch of [-89, -45, 0, 45, 89]) {
        const p = (pitch * Math.PI) / 180;
        const dir = { x: -Math.sin(rad) * Math.cos(p), y: Math.sin(p), z: -Math.cos(rad) * Math.cos(p) };
        const frame = readPlayerFrame(makeView({ dir }));
        expect(frame).not.toBeNull();
        expect(Math.abs((frame?.rx ?? 9) - Math.cos(rad))).toBeLessThan(1e-12);
        expect(Math.abs((frame?.rz ?? 9) + Math.sin(rad))).toBeLessThan(1e-12);
      }
    }
  });

  it('never returns a negative zero for the right vector', () => {
    const frame = readPlayerFrame(makeView({ dir: dirOf(1, 0) }));
    expect(Object.is(frame?.rx, 0)).toBe(true);
  });

  it('direction corpus: both sides of the 1e-6 and of the overflow boundary are evaluated', () => {
    const cases: readonly [number, number, boolean][] = [
      [1e200, 0, false],
      [1e154, 1e154, false],
      [1e155, 1e155, false],
      [1e150, 1e150, true],
      [3e-4, 0, false],
      [1e-3, 0, true],
      [0.000999, 0, false],
      [0, 0, false],
      [NaN, 1, false],
      [Infinity, 0, false],
      [-Infinity, 0, false],
      [0, -1, true],
    ];
    let accepted = 0;
    let rejected = 0;
    for (const [x, z, ok] of cases) {
      const frame = readPlayerFrame(makeView({ dir: dirOf(x, z) }));
      expect(frame !== null, x + ',' + z).toBe(ok);
      if (frame === null) rejected += 1;
      else {
        accepted += 1;
        expect(Math.abs(frame.fx * frame.fx + frame.fz * frame.fz - 1)).toBeLessThan(1e-12);
      }
    }
    expect(accepted).toBeGreaterThan(0);
    expect(rejected).toBeGreaterThan(0);
  });

  it('rejects a bad tick and a non-finite coordinate', () => {
    for (const tick of [-1, 1.5, NaN, 2 ** 53, '5', 5n, null, undefined]) {
      expect(readPlayerFrame(makeView({ tick })), String(tick)).toBeNull();
    }
    for (const bad of [NaN, Infinity, '1', null, undefined]) {
      expect(readPlayerFrame(makeView({ pos: { x: bad, y: 0, z: 0 } }))).toBeNull();
      expect(readPlayerFrame(makeView({ pos: { x: 0, y: 0, z: bad } }))).toBeNull();
      expect(readPlayerFrame(makeView({ dir: { x: bad, y: 0, z: -1 } }))).toBeNull();
      expect(readPlayerFrame(makeView({ dir: { x: 0, y: 0, z: bad } }))).toBeNull();
    }
  });

  it('rejects an unusable view of any shape without throwing', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const corpus: unknown[] = [undefined, null, 0, 'view', true, [], {}, { player: 1 }, revoked.proxy];
    for (const view of corpus) expect(readPlayerFrame(view)).toBeNull();
  });

  it('reads each field of the view once (T-HX-107 for the frame)', () => {
    let tickReads = 0;
    let phaseReads = 0;
    let playerReads = 0;
    let posReads = 0;
    let xReads = 0;
    const view = {
      get tick(): number {
        tickReads += 1;
        return 5;
      },
      get phase(): string {
        phaseReads += 1;
        return 'Combat';
      },
      get player(): unknown {
        playerReads += 1;
        return {
          get pos(): unknown {
            posReads += 1;
            return {
              get x(): number {
                xReads += 1;
                return 0;
              },
              z: 0,
            };
          },
          dir: { x: 0, y: 0, z: -1 },
        };
      },
    };
    expect(readPlayerFrame(view)).not.toBeNull();
    expect([tickReads, phaseReads, playerReads, posReads, xReads]).toEqual([1, 1, 1, 1, 1]);
  });

  it('gives the first answer of a field that flips on a second read', () => {
    let reads = 0;
    const view = {
      tick: 10,
      phase: 'Combat',
      player: {
        pos: {
          get x(): number {
            reads += 1;
            return reads === 1 ? 0 : NaN;
          },
          z: 0,
        },
        dir: { x: 0, y: 0, z: -1 },
      },
    };
    expect(readPlayerFrame(view)?.px).toBe(0);
  });

  it('only reads tick, phase, player.pos and player.dir (T-HX-109 for the frame)', () => {
    const throwing = (): never => {
      throw new Error('read of a field the unit must not use');
    };
    const player = {
      pos: { x: 1, y: 0, z: 2 },
      dir: { x: 0, y: 0, z: -1 },
    };
    for (const name of ['eye', 'yawDeg', 'alive', 'id', 'health']) {
      Object.defineProperty(player, name, { get: throwing, enumerable: true });
    }
    expect(readPlayerFrame({ tick: 3, phase: 'Combat', player })).not.toBeNull();
  });
});

describe('isHudExtraVisible (T-HX-07, T-HX-115)', () => {
  it('is true only in Combat with a usable frame', () => {
    expect(isHudExtraVisible(makeView({}))).toBe(true);
    for (const phase of ['Countdown', 'AwaitingLock', 'Ended', 'combat', '', 5, null, undefined]) {
      expect(isHudExtraVisible(makeView({ phase })), String(phase)).toBe(false);
    }
  });

  it('is false for an unusable view (T-HX-11, T-HX-12: a vertical direction gives no frame)', () => {
    expect(isHudExtraVisible(makeView({ dir: dirOf(0, 0) }))).toBe(false);
    expect(isHudExtraVisible(makeView({ dir: { x: 0, y: 1, z: 0 } }))).toBe(false);
    expect(isHudExtraVisible(null)).toBe(false);
    expect(isHudExtraVisible(undefined)).toBe(false);
  });

  it('pitch -89 and 89 give the same frame as pitch 0 (the vertical part is ignored)', () => {
    const flat = readPlayerFrame(makeView({ dir: { x: 0, y: 0, z: -1 } }));
    for (const pitch of [-89, 89]) {
      const p = (pitch * Math.PI) / 180;
      const frame = readPlayerFrame(makeView({ dir: { x: 0, y: Math.sin(p), z: -Math.cos(p) } }));
      expect(frame).not.toBeNull();
      expect(Math.abs((frame?.fz ?? 0) - (flat?.fz ?? 0))).toBeLessThan(1e-12);
      expect(frame?.fx).toBe(0);
    }
  });
});

describe('offsetInFrame', () => {
  const frame = readPlayerFrame(makeView({ pos: { x: 1, y: 0, z: 1 } }));

  it('gives right, forward and the squared distance (yaw 0: +X is right, -Z is ahead)', () => {
    expect(frame).not.toBeNull();
    if (frame === null) return;
    const offset = offsetInFrame(frame, 4, -2);
    expect(offset).toEqual({ right: 3, forward: 3, d2: 18 });
  });

  it('returns null when the squared distance is not finite', () => {
    if (frame === null) return;
    expect(offsetInFrame(frame, 1e200, 0)).toBeNull();
    expect(offsetInFrame(frame, NaN, 0)).toBeNull();
    expect(offsetInFrame(frame, 0, Infinity)).toBeNull();
    expect(offsetInFrame(frame, 1e150, 1e150)).not.toBeNull();
  });
});

describe('bearingDegrees (T-HX-102, T-HX-136; AM-NFR-HX-3)', () => {
  it('is 0 ahead, 90 right, -90 left and exactly 180 behind', () => {
    expect(bearingDegrees(0, 1)).toBe(0);
    expect(bearingDegrees(1, 0)).toBeCloseTo(90, 12);
    expect(bearingDegrees(-1, 0)).toBeCloseTo(-90, 12);
    expect(bearingDegrees(0, -1)).toBe(180);
    expect(bearingDegrees(-0, -1)).toBe(180);
  });

  it('maps a tiny negative right component directly behind to 180, not -180', () => {
    for (const right of [-1e-300, -1e-17, -0, 0, 1e-17, 1e-300]) {
      const degrees = bearingDegrees(right, -1);
      expect(degrees > -180 && degrees <= 180, String(right)).toBe(true);
      expect(Math.abs(degrees), String(right)).toBeGreaterThan(179.999);
    }
    expect(bearingDegrees(-1e-300, -1)).toBe(180);
    expect(bearingDegrees(-1e-17, -1)).toBeGreaterThan(179.99999);
  });

  it('never returns a negative zero', () => {
    expect(Object.is(bearingDegrees(-0, 1), 0)).toBe(true);
    expect(Object.is(bearingDegrees(0, 1), 0)).toBe(true);
  });

  it('gives 0 for a non-finite input', () => {
    expect(bearingDegrees(NaN, 1)).toBe(0);
    expect(bearingDegrees(1, Infinity)).toBe(0);
  });

  it('sweep: 200,000 seeded offsets, half near the behind or ahead axes, all inside (-180, 180]', () => {
    const rng = createRng(0x4858);
    let nearBehind = 0;
    let outside = 0;
    for (let i = 0; i < 200000; i += 1) {
      const near = i % 2 === 0;
      const forward = (rng.next() - 0.5) * 100;
      const right = near ? (rng.next() - 0.5) * 1e-12 : (rng.next() - 0.5) * 100;
      const f = near && forward > 0 ? -forward : forward;
      const degrees = bearingDegrees(right, f);
      if (!(degrees > -180 && degrees <= 180)) outside += 1;
      if (near && f < 0) nearBehind += 1;
    }
    expect(nearBehind).toBeGreaterThan(40000);
    expect(outside).toBe(0);
  });

  it('a heading grid from -360 to 360 degrees never leaves the interval', () => {
    for (let heading = -360; heading <= 360; heading += 1) {
      const rad = (heading * Math.PI) / 180;
      const degrees = bearingDegrees(Math.sin(rad), Math.cos(rad));
      expect(degrees > -180 && degrees <= 180, String(heading)).toBe(true);
    }
  });
});
