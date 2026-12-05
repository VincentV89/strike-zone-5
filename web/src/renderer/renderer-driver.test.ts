// T-RN-45 to T-RN-55 (frame driver over a recording port), T-RN-130 (fault at each frame port
// call), T-RN-131 (throwing callbacks), T-RN-132 (dispose with every step throwing), T-RN-136
// (restore with a throwing size call). The port is a recording fake with fault injection.
// Status: written, run only under a Bun stand-in.

import { describe, expect, it } from 'vitest';
import type { GameView } from '../round-engine/index';
import { QUALITY_PROFILES } from '../quality-profile/index';
import { SETTINGS_SCHEMA } from '../settings/index';
import { createRendererDriver } from './renderer-driver';
import type { GpuInfo, GpuPort, RendererCore } from './renderer-driver';
import { planQuality } from './quality-plan';
import { RENDERER_CONFIG } from './renderer-config';
import { planScene } from './scene-plan';

const TINY_MAP = {
  id: 'tiny',
  materials: [],
  solids: [],
  bounds: { min: { x: -10, y: 0, z: -10 }, max: { x: 10, y: 5, z: 10 } },
  lighting: {
    sunDirection: { x: -0.5, y: -0.8, z: -0.3 },
    sunIntensity: 1,
    sunColor: 0xffffff,
    ambientIntensity: 0.5,
    skyColor: 0x8899aa,
    groundColor: 0x443322,
    backgroundColor: 0x112233,
    fog: { color: 0x112233, near: 10, far: 50 },
  },
};
const SCENE = planScene(TINY_MAP, { geometry: [] });
const QUALITY = (() => {
  const plan = planQuality(QUALITY_PROFILES.medium, 1280, 720);
  if (plan === null) throw new Error('plan');
  return plan;
})();

interface Rig {
  readonly port: GpuPort;
  readonly log: string[];
  readonly faults: Set<string>;
  readonly calls: Record<string, unknown[][]>;
  size: { width: unknown; height: unknown } | null;
  info: GpuInfo;
}

function makeRig(): Rig {
  const log: string[] = [];
  const faults = new Set<string>();
  const calls: Record<string, unknown[][]> = {};
  const rig: Rig = {
    port: undefined as unknown as GpuPort,
    log,
    faults,
    calls,
    size: null,
    info: { drawCalls: 17, triangles: 4000, geometries: 8, textures: 8 },
  };
  const hit = (name: string, args: unknown[]): void => {
    // readInfo is a read, not an action, so it stays out of the action log.
    if (name !== 'readInfo') log.push(name);
    (calls[name] ??= []).push(args);
    if (faults.has(name)) throw new Error('fault ' + name);
  };
  const port: GpuPort = {
    setBackingSize(width, height) {
      hit('setBackingSize', [width, height]);
      return rig.size === null ? { width, height } : (rig.size as { width: number; height: number });
    },
    setShadowMapSize(size) {
      hit('setShadowMapSize', [size]);
    },
    setCameraTransform(eye, yaw, pitch) {
      hit('setCameraTransform', [eye, yaw, pitch]);
    },
    setProjection(fov, aspect, near, far) {
      hit('setProjection', [fov, aspect, near, far]);
    },
    draw() {
      hit('draw', []);
    },
    compile() {
      hit('compile', []);
    },
    prepareTextures() {
      hit('prepareTextures', []);
    },
    readInfo() {
      hit('readInfo', []);
      return rig.info;
    },
    detach() {
      hit('detach', []);
    },
    disposeScene() {
      hit('disposeScene', []);
    },
    disposeRenderer() {
      hit('disposeRenderer', []);
    },
    loseContext() {
      hit('loseContext', []);
    },
  };
  return Object.assign(rig, { port });
}

interface Hooks {
  lost: number;
  restored: number;
}

function makeDriver(rig: Rig, hooks?: Partial<{ onLost: () => void; onRestored: () => void }>) {
  const counts: Hooks = { lost: 0, restored: 0 };
  const driver = createRendererDriver({
    gpu: rig.port,
    host: { name: 'host' },
    scene: SCENE,
    quality: QUALITY,
    baseFovDeg: 75,
    onContextLost: hooks?.onLost ?? (() => void (counts.lost += 1)),
    onContextRestored: hooks?.onRestored ?? (() => void (counts.restored += 1)),
  });
  return { driver, counts };
}

function view(tick: number, x = 0, extra: { fov?: number; yaw?: number; eyeY?: number } = {}): GameView {
  return {
    tick,
    mapId: 'tiny',
    player: {
      eye: { x, y: extra.eyeY ?? 1.65, z: 0 },
      yawDeg: extra.yaw ?? 0,
      pitchDeg: 0,
      fovDeg: extra.fov ?? 75,
    },
  } as unknown as GameView;
}

const FRAME = ['setCameraTransform', 'setProjection', 'draw'];

function drain(rig: Rig): string[] {
  return rig.log.splice(0, rig.log.length);
}

describe('render (T-RN-45 to T-RN-47, T-RN-55)', () => {
  it('draws in the fixed order and sends the projection only when it changed', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    driver.render(view(1), view(2), 0.5);
    expect(drain(rig)).toEqual(FRAME);
    driver.render(view(2), view(3), 0.25);
    expect(drain(rig)).toEqual(['setCameraTransform', 'draw']);
    driver.render(view(3), view(4, 0, { fov: 20 }), 1);
    expect(drain(rig)).toEqual(FRAME);
    driver.render(view(4), view(5, 0, { fov: 20 }), 1);
    expect(drain(rig)).toEqual(['setCameraTransform', 'draw']);
    expect(driver.stats().framesRendered).toBe(4);
  });

  it('hands the interpolated eye, yaw and pitch in radians to the port', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    driver.render(view(1, 0, { yaw: 0 }), view(2, 0.8, { yaw: 90 }), 0.5);
    const [eye, yaw, pitch] = rig.calls['setCameraTransform']?.[0] ?? [];
    expect((eye as { x: number }).x).toBeCloseTo(0.4, 12);
    expect(yaw).toBeCloseTo(Math.PI / 4, 12);
    expect(pitch).toBe(0);
    const projection = rig.calls['setProjection']?.[0] ?? [];
    expect(projection[0]).toBe(75);
    expect(projection[1]).toBeCloseTo(QUALITY.backingWidth / QUALITY.backingHeight, 12);
    expect(projection[3]).toBe(SCENE.cameraFar);
  });

  it('skips the frame outside ready and counts it only while the context is lost (T-RN-45)', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    driver.contextLost();
    driver.render(view(1), view(2), 1);
    driver.render(view(1), view(3), 1);
    expect(drain(rig).filter((name) => name === 'draw')).toEqual([]);
    expect(driver.stats().framesSkipped).toBe(2);
    driver.dispose();
    drain(rig);
    driver.render(view(1), view(4), 1);
    expect(drain(rig)).toEqual([]);
    expect(driver.stats().framesSkipped).toBe(2);
  });

  it('skips and counts an unusable curr and replaces an unusable prev (T-RN-47)', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    for (const bad of [null, undefined, 5, {}, { tick: 1, mapId: 'tiny' }, { tick: -1, mapId: 'tiny', player: {} }]) {
      driver.render(view(1), bad as unknown as GameView, 1);
    }
    expect(drain(rig)).toEqual([]);
    expect(driver.stats().framesSkipped).toBe(6);
    driver.render(null as unknown as GameView, view(2), 0.5);
    expect(drain(rig)).toEqual(FRAME);
  });

  it('keeps the last good pose and counts a repair when the pose is not finite (T-RN-55)', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    driver.render(view(1), view(2, 5), 1);
    rig.calls['setCameraTransform'] = [];
    driver.render(view(2), view(3, Number.NaN), 1);
    const eye = rig.calls['setCameraTransform']?.[0]?.[0] as { x: number };
    expect(eye.x).toBe(5);
    expect(driver.stats().framesRepaired).toBe(1);
  });

  it('uses the plan initial pose before any good pose exists', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    driver.render(view(1), view(2, Number.NaN), 1);
    const [eye, yaw, pitch] = rig.calls['setCameraTransform']?.[0] ?? [];
    expect(eye).toEqual(SCENE.initialEye);
    expect(yaw).toBe(0);
    expect(pitch).toBe(0);
    expect(driver.stats().framesRepaired).toBe(1);
    expect(drain(rig)).toEqual(FRAME);
  });

  it('counts frames whose aspect is outside the guaranteed domain', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    driver.render(view(1), view(2), 1);
    expect(driver.stats().framesNearUnclear).toBe(0);
    driver.resize(10000, 100);
    driver.render(view(2), view(3), 1);
    expect(driver.stats().framesNearUnclear).toBe(1);
  });
});

describe('resize and applyQuality (T-RN-48, T-RN-49, BR-RN-34, BR-RN-35)', () => {
  it('ignores invalid sizes and equal plans, applies real changes', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    for (const bad of [0, -1, Number.NaN, Infinity, 0.5]) driver.resize(bad, 720);
    driver.resize(1280, 720);
    driver.resize('1920' as unknown as number, 1080);
    expect(drain(rig)).toEqual([]);
    driver.resize(1920, 1080);
    expect(drain(rig)).toEqual(['setBackingSize']);
    expect(rig.calls['setBackingSize']?.[0]).toEqual([
      Math.floor(1920 * QUALITY_PROFILES.medium.renderScale),
      Math.floor(1080 * QUALITY_PROFILES.medium.renderScale),
    ]);
    expect(driver.stats().cssWidth).toBe(1920);
  });

  it('commits a css-only change without a port call', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    const before = planQuality(QUALITY_PROFILES.medium, 1280, 720);
    const after = planQuality(QUALITY_PROFILES.medium, 1281, 721);
    expect(after?.backingWidth).toBe(before?.backingWidth);
    expect(after?.backingHeight).toBe(before?.backingHeight);
    driver.resize(1281, 721);
    expect(drain(rig)).toEqual([]);
    expect(driver.stats().cssWidth).toBe(1281);
    expect(driver.stats().cssHeight).toBe(721);
  });

  it('applies a preset change at once with only the needed port calls, also while paused', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    driver.applyQuality(QUALITY_PROFILES.high, 90);
    expect(drain(rig).sort()).toEqual(['setBackingSize', 'setShadowMapSize']);
    expect(driver.stats().qualityId).toBe('high');
    expect(driver.stats().shadowMapSize).toBe(QUALITY_PROFILES.high.shadowMapSize);
    driver.applyQuality(QUALITY_PROFILES.high, 90);
    expect(drain(rig)).toEqual([]);
    driver.applyQuality({ id: 'high', shadowMapSize: 1024, renderScale: QUALITY_PROFILES.high.renderScale }, 90);
    expect(drain(rig)).toEqual(['setShadowMapSize']);
    driver.render(view(1), view(2), 1);
    expect(drain(rig)).toEqual(FRAME);
  });

  it('repairs the base FOV and uses it when the view FOV is unusable', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    driver.applyQuality(QUALITY_PROFILES.medium, 500);
    driver.render(view(1), view(2, 0, { fov: Number.NaN }), 1);
    expect(rig.calls['setProjection']?.[0]?.[0]).toBe(SETTINGS_SCHEMA.fieldOfView.max);
    driver.applyQuality(QUALITY_PROFILES.medium, Number.NaN);
    driver.render(view(2), view(3, 0, { fov: Number.NaN }), 1);
    expect(rig.calls['setProjection']?.length).toBe(1);
  });

  it('follows the size the GL renderer reports, else the plan', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    rig.size = { width: 800, height: 400 };
    driver.resize(1920, 1080);
    expect(driver.stats().backingWidth).toBe(800);
    expect(driver.stats().backingHeight).toBe(400);
    rig.size = { width: Number.NaN, height: -3 };
    driver.resize(1000, 1000);
    expect(driver.stats().backingWidth).toBe(Math.floor(1000 * QUALITY_PROFILES.medium.renderScale));
  });

  it('stores desired values while the context is lost and applies them on restore (BR-RN-03)', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    driver.contextLost();
    drain(rig);
    driver.resize(1920, 1080);
    driver.applyQuality(QUALITY_PROFILES.high, 90);
    expect(drain(rig)).toEqual([]);
    driver.contextRestored();
    expect(drain(rig)).toEqual(['setBackingSize', 'setShadowMapSize']);
    expect(rig.calls['setBackingSize']?.at(-1)).toEqual([1920, 1080]);
    expect(rig.calls['setShadowMapSize']?.at(-1)).toEqual([QUALITY_PROFILES.high.shadowMapSize]);
  });
});

describe('context loss and restore (T-RN-50, T-RN-136, AM-SDD-RN-10)', () => {
  it('calls each hook once per real transition and makes no port call while lost', () => {
    const rig = makeRig();
    const { driver, counts } = makeDriver(rig);
    driver.contextRestored();
    expect(counts.restored).toBe(0);
    driver.contextLost();
    driver.contextLost();
    expect(counts.lost).toBe(1);
    expect(driver.state()).toBe('context-lost');
    driver.render(view(1), view(2), 1);
    driver.warmup();
    expect(drain(rig)).toEqual([]);
    driver.contextRestored();
    expect(driver.state()).toBe('ready');
    expect(counts.restored).toBe(1);
    drain(rig);
    driver.render(view(2), view(3), 1);
    expect(drain(rig)).toEqual(FRAME);
  });

  it('forgets the last projection on restore so the next frame sends it again', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    driver.render(view(1), view(2), 1);
    driver.render(view(2), view(3), 1);
    drain(rig);
    driver.contextLost();
    driver.contextRestored();
    drain(rig);
    driver.render(view(3), view(4), 1);
    expect(drain(rig)).toEqual(FRAME);
  });

  it('returns to ready and calls the hook even when the size call throws', () => {
    const rig = makeRig();
    const { driver, counts } = makeDriver(rig);
    driver.contextLost();
    rig.faults.add('setBackingSize');
    expect(() => driver.contextRestored()).not.toThrow();
    expect(driver.state()).toBe('ready');
    expect(counts.restored).toBe(1);
    expect(driver.stats().callbackFaults).toBe(1);
    rig.faults.clear();
    drain(rig);
    driver.render(view(1), view(2), 1);
    expect(drain(rig)).toEqual(FRAME);
  });
});

describe('contained callbacks and dispose (T-RN-51, T-RN-131, T-RN-132)', () => {
  it('contains throwing hooks, counts them and keeps the state correct', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig, {
      onLost: () => {
        throw new Error('lost hook');
      },
      onRestored: () => {
        throw new Error('restored hook');
      },
    });
    expect(() => driver.contextLost()).not.toThrow();
    expect(driver.state()).toBe('context-lost');
    expect(() => driver.contextRestored()).not.toThrow();
    expect(driver.state()).toBe('ready');
    expect(driver.stats().callbackFaults).toBe(2);
  });

  it('survives a hook that disposes the renderer', () => {
    const rig = makeRig();
    const holder: { current: RendererCore<unknown> | null } = { current: null };
    const { driver } = makeDriver(rig, { onLost: () => holder.current?.dispose() });
    holder.current = driver;
    driver.contextLost();
    expect(driver.state()).toBe('disposed');
    driver.contextRestored();
    expect(driver.state()).toBe('disposed');
    expect(drain(rig)).toEqual(['detach', 'disposeScene', 'disposeRenderer', 'loseContext']);
  });

  it('disposes in the fixed order, once, and does nothing afterwards', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    driver.dispose();
    driver.dispose();
    expect(drain(rig)).toEqual(['detach', 'disposeScene', 'disposeRenderer', 'loseContext']);
    driver.resize(100, 100);
    driver.applyQuality(QUALITY_PROFILES.low, 70);
    driver.warmup();
    driver.render(view(1), view(2), 1);
    driver.contextLost();
    expect(drain(rig)).toEqual([]);
    expect(driver.state()).toBe('disposed');
  });

  it('runs all four steps once when every step throws, counting each fault', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    for (const name of ['detach', 'disposeScene', 'disposeRenderer', 'loseContext']) rig.faults.add(name);
    expect(() => driver.dispose()).not.toThrow();
    expect(drain(rig)).toEqual(['detach', 'disposeScene', 'disposeRenderer', 'loseContext']);
    expect(driver.stats().callbackFaults).toBe(4);
    driver.dispose();
    expect(drain(rig)).toEqual([]);
  });

  it('sets disposed before the first step so a late callback is a no-op', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    const seen: string[] = [];
    rig.port.detach = () => {
      seen.push(driver.state());
    };
    driver.dispose();
    expect(seen).toEqual(['disposed']);
  });
});

describe('warmup and stats (T-RN-52, T-RN-53)', () => {
  it('compiles then prepares textures, only while ready', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    driver.warmup();
    expect(drain(rig)).toEqual(['compile', 'prepareTextures']);
    driver.contextLost();
    driver.warmup();
    expect(drain(rig)).toEqual([]);
  });

  it('returns a frozen snapshot with monotonic counters and no object references', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    const first = driver.stats();
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.repairs)).toBe(true);
    expect(first).toMatchObject({
      state: 'ready',
      framesRendered: 0,
      drawCalls: 17,
      triangles: 4000,
      geometries: 8,
      textures: 8,
      cssWidth: 1280,
      cssHeight: 720,
      backingWidth: QUALITY.backingWidth,
      backingHeight: QUALITY.backingHeight,
      renderScale: QUALITY.renderScale,
      shadowMapSize: QUALITY.shadowMapSize,
      qualityId: 'medium',
    });
    for (const value of Object.values(first)) {
      expect(typeof value === 'object' && value !== null ? Array.isArray(value) : true).toBe(true);
    }
    let previous = 0;
    for (let tick = 2; tick < 8; tick += 1) {
      driver.render(view(tick - 1), view(tick), 1);
      const n = driver.stats().framesRendered;
      expect(n).toBeGreaterThan(previous);
      previous = n;
    }
    expect(first.framesRendered).toBe(0);
  });

  it('never throws from stats and reports zero GPU counters for a bad port reading', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    rig.faults.add('readInfo');
    expect(driver.stats().drawCalls).toBe(0);
    rig.faults.clear();
    rig.info = { drawCalls: Number.NaN, triangles: -4, geometries: Infinity, textures: 'x' as unknown as number };
    expect(driver.stats()).toMatchObject({ drawCalls: 0, triangles: 0, geometries: 0, textures: 0 });
    driver.dispose();
    drain(rig);
    expect(driver.stats().state).toBe('disposed');
    expect(drain(rig)).toEqual([]);
  });

  it('exposes the host unchanged', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    expect(driver.host).toEqual({ name: 'host' });
  });
});

describe('garbage and faults (T-RN-54, T-RN-130)', () => {
  it('never throws for garbage arguments', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    const garbage: unknown[] = [null, undefined, 0, -1, Number.NaN, Infinity, 'x', {}, [], () => 1, Symbol('s'), 1n];
    for (const a of garbage) {
      for (const b of garbage) {
        expect(() => driver.render(a as GameView, b as GameView, a as number)).not.toThrow();
        expect(() => driver.resize(a as number, b as number)).not.toThrow();
        expect(() => driver.applyQuality(a as never, b as number)).not.toThrow();
      }
    }
    expect(driver.state()).toBe('ready');
  });

  it('propagates a throwing draw to the caller', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    rig.faults.add('draw');
    expect(() => driver.render(view(1), view(2), 1)).toThrow('fault draw');
  });

  it('repeats the whole sequence after a fault at each of the three frame calls', () => {
    for (const faulty of ['setCameraTransform', 'setProjection', 'draw']) {
      const rig = makeRig();
      const { driver } = makeDriver(rig);
      rig.faults.add(faulty);
      expect(() => driver.render(view(1), view(2), 1)).toThrow();
      expect(driver.stats().framesRendered).toBe(0);
      rig.faults.clear();
      drain(rig);
      driver.render(view(1), view(2), 1);
      expect(drain(rig).filter((name) => FRAME.includes(name))).toEqual(FRAME);
      expect(driver.stats().framesRendered).toBe(1);
    }
  });

  it('does not store a new quality plan when the size call throws', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    rig.faults.add('setBackingSize');
    expect(() => driver.resize(1920, 1080)).toThrow('fault setBackingSize');
    expect(driver.stats().cssWidth).toBe(1280);
    rig.faults.clear();
    driver.resize(1920, 1080);
    expect(driver.stats().cssWidth).toBe(1920);
  });

  it('keeps the frame count and the quality plan independent of repeated resizes', () => {
    const rig = makeRig();
    const { driver } = makeDriver(rig);
    for (let i = 0; i < 50; i += 1) driver.resize(1280 + (i % 2), 720);
    expect(driver.stats().framesRendered).toBe(0);
    expect(RENDERER_CONFIG.MAX_PIXEL_RATIO).toBe(1);
  });
});
