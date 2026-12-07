import { describe, expect, it } from 'vitest';
import { MATERIAL_COUNT } from '../../src/maps/mapTypes';
import { getMapDefinition } from '../../src/maps';
import { TEXTURE_SIZE, fbm, generateTexture, generateTextureArray, valueNoise } from '../../src/render/textures';
import { VERTEX_FLOATS, buildStaticMesh, buildUnitCube } from '../../src/render/meshBuilder';
import { QUALITY_PRESETS, effectivePixelRatio } from '../../src/render/quality';
import { INSTANCE_FLOATS, InstanceBuffer } from '../../src/render/instanceBuffer';
import { mat4 } from '../../src/core/math';
import { EffectsSystem } from '../../src/effects/effects';
import { writeBotModel, writeViewModel } from '../../src/render/models';
import { Bot } from '../../src/ai/bot';
import { DIFFICULTY_PROFILES } from '../../src/ai/difficulty';

describe('procedural textures', () => {
  it('noise is in [0,1] and tileable', () => {
    for (let i = 0; i < 50; i++) {
      const v = valueNoise(i * 0.37, i * 0.91, 8, 1);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(fbm(0, 0.3, 4, 3, 7)).toBeCloseTo(fbm(1, 0.3, 4, 3, 7), 6);
  });

  it('generates every material layer as opaque RGBA', () => {
    const all = generateTextureArray(16);
    expect(all.length).toBe(16 * 16 * 4 * MATERIAL_COUNT);
    for (let i = 3; i < all.length; i += 4) expect(all[i]).toBe(255);
    expect(generateTexture(0).length).toBe(TEXTURE_SIZE * TEXTURE_SIZE * 4);
    expect(() => generateTexture(99)).toThrow();
  });
});

describe('mesh builder', () => {
  it('emits casters first and culls floor-resting bottom faces', () => {
    const mesh = buildStaticMesh([
      { min: [0, 0, 0], max: [1, 1, 1], material: 1, castShadow: false },
      { min: [2, 0, 0], max: [3, 1, 1], material: 2 },
    ]);
    // 5 faces each (bottom culled) * 4 vertices.
    expect(mesh.vertices.length).toBe(2 * 5 * 4 * VERTEX_FLOATS);
    expect(mesh.casterIndexCount).toBe(5 * 6);
    const firstX = mesh.vertices[0]!;
    expect(firstX).toBeGreaterThanOrEqual(2);
  });

  it('builds both maps into a single indexed mesh', () => {
    for (const id of ['desert', 'warehouse'] as const) {
      const mesh = buildStaticMesh(getMapDefinition(id).boxes);
      expect(mesh.indices.length % 3).toBe(0);
      const vertexCount = mesh.vertices.length / VERTEX_FLOATS;
      for (const i of mesh.indices) expect(i).toBeLessThan(vertexCount);
    }
  });

  it('unit cube has 24 vertices and 36 indices', () => {
    const cube = buildUnitCube();
    expect(cube.vertices.length / 8).toBe(24);
    expect(cube.indices.length).toBe(36);
  });
});

describe('quality presets', () => {
  it('low disables shadows; high has the largest shadow map and pixel ratio', () => {
    expect(QUALITY_PRESETS.low.shadowMapSize).toBe(0);
    expect(QUALITY_PRESETS.medium.shadowMapSize).toBeGreaterThan(0);
    expect(QUALITY_PRESETS.high.shadowMapSize).toBeGreaterThan(QUALITY_PRESETS.medium.shadowMapSize);
    expect(effectivePixelRatio(QUALITY_PRESETS.low, 2)).toBeLessThan(effectivePixelRatio(QUALITY_PRESETS.high, 2));
    expect(effectivePixelRatio(QUALITY_PRESETS.medium, Number.NaN)).toBe(1);
  });
});

describe('instance buffer and models', () => {
  it('grows on demand', () => {
    const b = new InstanceBuffer(2);
    for (let i = 0; i < 10; i++) b.push(mat4(), 1, 0, 0, false, 3);
    expect(b.count).toBe(10);
    expect(b.data[9 * INSTANCE_FLOATS + 20]).toBe(3);
  });

  it('bot model uses fewer parts when distant and keeps rendering after death', () => {
    const bot = new Bot(DIFFICULTY_PROFILES.normal, { x: 0, y: 0, z: 0 }, 0);
    const near = new InstanceBuffer();
    writeBotModel(near, bot, { x: 2, y: 1.6, z: 0 }, 40);
    const far = new InstanceBuffer();
    writeBotModel(far, bot, { x: 100, y: 1.6, z: 0 }, 40);
    expect(far.count).toBeLessThan(near.count);
    bot.takeDamage(500, { x: 0, y: 0, z: 5 }, { chance: () => false } as never);
    const dead = new InstanceBuffer();
    writeBotModel(dead, bot, { x: 2, y: 1.6, z: 0 }, 40);
    expect(dead.count).toBeGreaterThan(0);
  });

  it('view model renders every weapon with a muzzle flash', () => {
    for (const weapon of ['rifle', 'pistol', 'sniper'] as const) {
      const b = new InstanceBuffer();
      writeViewModel(b, { weapon, kick: 1, reload: 0.3, draw: 0, bobPhase: 0, bobAmount: 0, muzzleFlash: 0.05, crouchBlend: 0 }, { x: 0, y: 1.6, z: 0 }, 0, 0);
      expect(b.count).toBeGreaterThan(2);
      expect(b.data[(b.count - 1) * INSTANCE_FLOATS + 19]).toBe(1);
    }
  });
});

describe('effects', () => {
  it('spawns, caps and expires particles, tracers and decals', () => {
    const fx = new EffectsSystem(20, () => 0.5);
    for (let i = 0; i < 10; i++) fx.impact({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 });
    expect(fx.particleCount).toBe(20);
    fx.tracer({ x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: -20 });
    fx.bloodHit({ x: 0, y: 1, z: 0 }, true);
    const b = new InstanceBuffer();
    fx.write(b);
    expect(b.count).toBeGreaterThan(20);
    for (let i = 0; i < 60 * 15; i++) fx.update(1 / 60);
    expect(fx.particleCount).toBe(0);
    expect(fx.decalCount).toBe(0);
  });
});
