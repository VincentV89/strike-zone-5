// Radar (T-HX-01 to T-HX-12, T-HX-101, T-HX-105, T-HX-109a, T-HX-135; AM-NFR-HX-1, AM-NFR-HX-2,
// AM-NFR-HX-6; SEC-HX-10). Yaw 0 faces -Z, so +X is to the right and -Z is ahead (player unit).
// Fixtures are built inside this file.

import { describe, expect, it } from 'vitest';
import { createRng } from '../sim-core/index';
import { HUD_EXTRA_CONFIG } from './hud-extra-config';
import { HIDDEN_RADAR, selectRadarModel } from './radar';

const R = HUD_EXTRA_CONFIG.RADAR_RANGE_M;

function bot(id: string, x: number, z: number, alive = true): Record<string, unknown> {
  return {
    id,
    state: 'Patrol',
    pos: { x, y: 0, z },
    facing: { x: 0, y: 0, z: 1 },
    health: 100,
    alive,
  };
}

function view(
  bots: readonly unknown[],
  over: { readonly phase?: unknown; readonly dir?: unknown; readonly pos?: unknown },
): Record<string, unknown> {
  return {
    tick: 50,
    phase: 'phase' in over ? over.phase : 'Combat',
    player: {
      id: 'player',
      pos: 'pos' in over ? over.pos : { x: 0, y: 0, z: 0 },
      dir: 'dir' in over ? over.dir : { x: 0, y: 0, z: -1 },
    },
    bots,
  };
}

function aimed(yawDeg: number): { x: number; y: number; z: number } {
  const rad = (yawDeg * Math.PI) / 180;
  return { x: -Math.sin(rad), y: 0, z: -Math.cos(rad) };
}

describe('selectRadarModel: geometry (T-HX-01, T-HX-02, T-HX-03)', () => {
  it('a bot 10 m ahead is at x 0 and y -10/35', () => {
    const model = selectRadarModel(view([bot('bot-01', 0, -10)], {}));
    expect(model.visible).toBe(true);
    expect(model.rangeM).toBe(35);
    expect(model.blips).toEqual([{ id: 'bot-01', x: 0, y: -10 / 35 }]);
    expect(Object.is(model.blips[0]?.x, 0)).toBe(true);
  });

  it('a bot level with the player has y +0, not -0', () => {
    const model = selectRadarModel(view([bot('bot-01', 7, 0)], {}));
    expect(Object.is(model.blips[0]?.y, 0)).toBe(true);
    expect(model.blips[0]?.x).toBeCloseTo(7 / 35, 15);
  });

  it('right and left give positive and negative x; behind gives positive y', () => {
    const model = selectRadarModel(
      view([bot('bot-01', 10, 0), bot('bot-02', -10, 0), bot('bot-03', 0, 10)], {}),
    );
    expect(model.blips.map((b) => b.id)).toEqual(['bot-01', 'bot-02', 'bot-03']);
    expect(model.blips[0]?.x).toBeGreaterThan(0);
    expect(model.blips[1]?.x).toBeLessThan(0);
    expect(model.blips[2]?.y).toBeGreaterThan(0);
  });

  it('is relative to the player position', () => {
    const model = selectRadarModel(
      view([bot('bot-01', 105, 50)], { pos: { x: 100, y: 0, z: 60 } }),
    );
    expect(model.blips[0]?.x).toBeCloseTo(5 / 35, 12);
    expect(model.blips[0]?.y).toBeCloseTo(-10 / 35, 12);
  });

  it('yaw sweep: each bot lands where the yaw formula puts it (error below 1e-12)', () => {
    const points: readonly [number, number][] = [
      [10, 0],
      [0, -12],
      [-8, 6],
      [3, 20],
      [-20, -15],
    ];
    for (let yaw = -360; yaw <= 360; yaw += 7.5) {
      const rad = (yaw * Math.PI) / 180;
      const model = selectRadarModel(
        view(
          points.map(([x, z], i) => bot('bot-0' + (i + 1), x, z)),
          { dir: aimed(yaw) },
        ),
      );
      expect(model.blips).toHaveLength(points.length);
      points.forEach(([x, z], i) => {
        const right = x * Math.cos(rad) - z * Math.sin(rad);
        const forward = -x * Math.sin(rad) - z * Math.cos(rad);
        expect(Math.abs((model.blips[i]?.x ?? 9) - right / R), 'x at ' + yaw).toBeLessThan(1e-12);
        expect(Math.abs((model.blips[i]?.y ?? 9) + forward / R), 'y at ' + yaw).toBeLessThan(1e-12);
      });
    }
  });

  it('pitch -89 and 89 give the same blips as pitch 0 (T-HX-11)', () => {
    const bots = [bot('bot-01', 6, -9), bot('bot-02', -4, 3)];
    const flat = selectRadarModel(view(bots, {}));
    for (const pitch of [-89, 89]) {
      const p = (pitch * Math.PI) / 180;
      const tilted = selectRadarModel(view(bots, { dir: { x: 0, y: Math.sin(p), z: -Math.cos(p) } }));
      expect(tilted.blips).toHaveLength(2);
      tilted.blips.forEach((b, i) => {
        expect(Math.abs(b.x - (flat.blips[i]?.x ?? 9))).toBeLessThan(1e-12);
        expect(Math.abs(b.y - (flat.blips[i]?.y ?? 9))).toBeLessThan(1e-12);
      });
    }
  });
});

describe('selectRadarModel: range and boundary (T-HX-04, T-HX-101)', () => {
  it('a bot at exactly 35 m is included, at 35.0000001 m excluded; both sides evaluated', () => {
    const inside = selectRadarModel(view([bot('bot-01', 35, 0)], {}));
    const outside = selectRadarModel(view([bot('bot-01', 35.0000001, 0)], {}));
    const justInside = selectRadarModel(view([bot('bot-01', 35 - 1e-9, 0)], {}));
    expect(inside.blips).toHaveLength(1);
    expect(outside.blips).toHaveLength(0);
    expect(justInside.blips).toHaveLength(1);
    expect(inside.ignored + outside.ignored + justInside.ignored).toBe(0);
  });

  it('boundary sweep: 2,000 yaw and position cases; inside gives hypot within 1 + 1e-12, outside gives none', () => {
    const rng = createRng(0x5241);
    let included = 0;
    let excluded = 0;
    for (let i = 0; i < 2000; i += 1) {
      const yaw = (rng.next() - 0.5) * 720;
      const px = (rng.next() - 0.5) * 2000;
      const pz = (rng.next() - 0.5) * 2000;
      const angle = rng.next() * 2 * Math.PI;
      const distances = [35, 35 - 1e-9, 35.0000001, 17.5];
      const distance = distances[i % distances.length] ?? 35;
      const x = px + Math.cos(angle) * distance;
      const z = pz + Math.sin(angle) * distance;
      const squared = (x - px) * (x - px) + (z - pz) * (z - pz);
      const model = selectRadarModel(
        view([bot('bot-01', x, z)], { dir: aimed(yaw), pos: { x: px, y: 0, z: pz } }),
      );
      if (squared <= R * R) {
        expect(model.blips, 'inside ' + i).toHaveLength(1);
        const b = model.blips[0];
        expect(Math.hypot(b?.x ?? 9, b?.y ?? 9)).toBeLessThanOrEqual(1 + HUD_EXTRA_CONFIG.UNIT_TOLERANCE);
        included += 1;
      } else {
        expect(model.blips, 'outside ' + i).toHaveLength(0);
        excluded += 1;
      }
    }
    expect(included).toBeGreaterThan(500);
    expect(excluded).toBeGreaterThan(100);
  });
});

describe('selectRadarModel: which bots show (T-HX-05, T-HX-06, T-HX-09, T-HX-105)', () => {
  it('dead bots are skipped silently', () => {
    const model = selectRadarModel(view([bot('bot-01', 3, 3, false), bot('bot-02', 4, 4)], {}));
    expect(model.blips.map((b) => b.id)).toEqual(['bot-02']);
    expect(model.ignored).toBe(0);
  });

  it('malformed bots are skipped and counted in ignored', () => {
    const bots = [
      bot('', 1, 1),
      bot('x'.repeat(65), 1, 1),
      bot('bot-03', NaN, 1),
      bot('bot-04', 1, Infinity),
      { id: 'bot-05', alive: true },
      null,
      7,
      bot('bot-06', 1e200, 0),
      bot('bot-07', 2, 2),
    ];
    const model = selectRadarModel(view(bots, {}));
    expect(model.blips.map((b) => b.id)).toEqual(['bot-07']);
    expect(model.ignored).toBe(8);
  });

  it('a bot whose alive is not exactly true is not drawn', () => {
    const odd = { ...bot('bot-01', 1, 1), alive: 1 };
    expect(selectRadarModel(view([odd, { ...odd, alive: 'true' }], {})).blips).toEqual([]);
  });

  it('two living bots with one id give one blip and ignored 1 (AM-NFR-HX-6)', () => {
    const model = selectRadarModel(view([bot('bot-01', 1, 1), bot('bot-01', 2, 2)], {}));
    expect(model.blips).toHaveLength(1);
    expect(model.ignored).toBe(1);
  });

  it('the 64-bot cap counts the rest in ignored, both sides of the cap evaluated', () => {
    const many = (n: number): unknown[] =>
      Array.from({ length: n }, (_, i) => bot('bot-' + String(i).padStart(2, '0'), 1 + (i % 10) * 0.1, 1));
    expect(selectRadarModel(view(many(63), {})).blips).toHaveLength(63);
    const at = selectRadarModel(view(many(64), {}));
    expect(at.blips).toHaveLength(64);
    expect(at.ignored).toBe(0);
    const over = selectRadarModel(view(many(65), {}));
    expect(over.blips).toHaveLength(64);
    expect(over.ignored).toBe(1);
  });

  it('a bad bots list gives no blip and ignored 0', () => {
    for (const bots of [undefined, null, 3, 'abc', {}, { length: 3 }, new Set([1])]) {
      const model = selectRadarModel({ ...view([], {}), bots });
      expect(model.visible).toBe(true);
      expect(model.blips).toEqual([]);
      expect(model.ignored).toBe(0);
    }
  });

  it('a length that is not a safe integer at or above 0 gives no blip (T-HX-105)', () => {
    for (const claimed of [-1, 1.5, NaN, 1e300, '3', undefined, 3n]) {
      const list = new Proxy([bot('bot-01', 1, 1)], {
        get: (t, k, r) => (k === 'length' ? claimed : Reflect.get(t, k, r)),
      });
      const model = selectRadarModel({ ...view([], {}), bots: list });
      expect(model.blips, String(claimed)).toEqual([]);
      expect(model.ignored, String(claimed)).toBe(0);
    }
  });

  it('a proxy reporting length 1e9 over an empty array costs at most 64 element reads', () => {
    let elementReads = 0;
    const list = new Proxy([], {
      get: (t, k, r) => {
        if (k === 'length') return 1e9;
        elementReads += 1;
        return Reflect.get(t, k, r);
      },
    });
    const model = selectRadarModel({ ...view([], {}), bots: list });
    expect(elementReads).toBeLessThanOrEqual(64);
    expect(model.blips).toEqual([]);
    // 64 empty slots are read and rejected, and the rest of the claimed length is added.
    expect(model.ignored).toBe(1e9);
  }, 2000);
});

describe('selectRadarModel: phases and totality (T-HX-07, T-HX-08, T-HX-12, T-HX-135)', () => {
  it('other phases give the shared hidden constant without reading bots', () => {
    let botReads = 0;
    for (const phase of ['Countdown', 'AwaitingLock', 'Ended', 'combat', undefined]) {
      const spy = {
        tick: 50,
        phase,
        player: { pos: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: -1 } },
        get bots(): unknown[] {
          botReads += 1;
          return [bot('bot-01', 1, 1)];
        },
      };
      expect(selectRadarModel(spy)).toBe(HIDDEN_RADAR);
    }
    expect(botReads).toBe(0);
  });

  it('an unusable view gives the shared hidden constant', () => {
    expect(selectRadarModel(null)).toBe(HIDDEN_RADAR);
    expect(selectRadarModel(undefined)).toBe(HIDDEN_RADAR);
    expect(selectRadarModel(view([], { dir: { x: 0, y: 1, z: 0 } }))).toBe(HIDDEN_RADAR);
  });

  it('the hidden constant is deep frozen, and every other result is a new object', () => {
    expect(Object.isFrozen(HIDDEN_RADAR)).toBe(true);
    expect(Object.isFrozen(HIDDEN_RADAR.blips)).toBe(true);
    expect(HIDDEN_RADAR).toEqual({ visible: false, rangeM: 35, blips: [], ignored: 0 });
    const input = view([bot('bot-01', 1, 1)], {});
    const a = selectRadarModel(input);
    const b = selectRadarModel(input);
    expect(a).not.toBe(b);
    expect(a.blips).not.toBe(b.blips);
    expect(a).toEqual(b);
    expect(Object.isFrozen(a)).toBe(true);
    expect(Object.isFrozen(a.blips)).toBe(true);
    expect(Object.isFrozen(a.blips[0])).toBe(true);
  });

  it('totality corpus: nothing throws', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const throwing = Object.defineProperty({}, 'player', {
      get(): never {
        throw new Error('hostile');
      },
    });
    const corpus: unknown[] = [
      undefined,
      null,
      0,
      NaN,
      'x',
      true,
      10n,
      Symbol('s'),
      [],
      {},
      () => 1,
      revoked.proxy,
      throwing,
      Object.create(null),
      Object.freeze(view([bot('bot-01', 1, 1)], {})),
      { ...view([], {}), bots: revoked.proxy },
      { ...view([], {}), bots: [{ get id(): never { throw new Error('x'); } }] },
    ];
    for (const value of corpus) expect(() => selectRadarModel(value)).not.toThrow();
  });
});

describe('selectRadarModel: what is read (T-HX-10, T-HX-109a, SEC-HX-10)', () => {
  it('a bot whose state, health and facing throw on read still gives a blip', () => {
    const hostile: Record<string, unknown> = { id: 'bot-01', alive: true, pos: { x: 3, y: 0, z: 4 } };
    for (const name of ['state', 'health', 'facing', 'armor', 'kind']) {
      Object.defineProperty(hostile, name, {
        enumerable: true,
        get(): never {
          throw new Error('radar must not read ' + name);
        },
      });
    }
    expect(selectRadarModel(view([hostile], {})).blips).toHaveLength(1);
  });

  it('a player view with throwing eye, yawDeg, alive and id still draws', () => {
    const player: Record<string, unknown> = { pos: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: -1 } };
    for (const name of ['eye', 'yawDeg', 'alive', 'id', 'health']) {
      Object.defineProperty(player, name, {
        enumerable: true,
        get(): never {
          throw new Error('radar must not read ' + name);
        },
      });
    }
    const model = selectRadarModel({ tick: 1, phase: 'Combat', player, bots: [bot('bot-01', 0, -5)] });
    expect(model.blips).toHaveLength(1);
  });

  it('reads id, alive and pos of each bot once', () => {
    let reads = 0;
    const counted = {
      get id(): string {
        reads += 1;
        return 'bot-01';
      },
      get alive(): boolean {
        reads += 1;
        return true;
      },
      get pos(): unknown {
        reads += 1;
        return { x: 1, y: 0, z: 1 };
      },
    };
    selectRadarModel(view([counted], {}));
    expect(reads).toBe(3);
  });
});

describe('selectRadarModel: direction overflow (T-HX-100 for the radar, F-HXN-1)', () => {
  it('an overflowing direction hides the radar instead of drawing every bot at the centre', () => {
    const bots = [bot('bot-01', 10, 0)];
    expect(selectRadarModel(view(bots, { dir: { x: 1e200, y: 0, z: 0 } }))).toBe(HIDDEN_RADAR);
    expect(selectRadarModel(view(bots, { dir: { x: 1e154, y: 0, z: 1e154 } }))).toBe(HIDDEN_RADAR);
    expect(selectRadarModel(view(bots, { dir: { x: 1e150, y: 0, z: 1e150 } })).visible).toBe(true);
    expect(selectRadarModel(view(bots, { dir: { x: 1e-3, y: 0, z: 0 } })).visible).toBe(true);
    expect(selectRadarModel(view(bots, { dir: { x: 3e-4, y: 0, z: 0 } }))).toBe(HIDDEN_RADAR);
  });
});
