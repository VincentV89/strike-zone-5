// @vitest-environment happy-dom
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { getMapDefinition } from '../../src/maps/index';
import { buildMapScene } from '../../src/render/mapRenderer';
import { qualitySettings } from '../../src/render/quality';

beforeAll(() => {
  // Node has no 2D canvas; texture generation only needs the drawing calls to exist.
  HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy({} as Record<string | symbol, unknown>, {
      get: (target, prop) => (prop in target ? target[prop] : () => undefined),
      set: (target, prop, value) => {
        target[prop] = value;
        return true;
      },
    });
  } as never;
});

function sceneParts(group: THREE.Group) {
  const materials = new Set<THREE.Material>();
  const pointLights: THREE.PointLight[] = [];
  let hemi: THREE.HemisphereLight | undefined;
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) materials.add(mesh.material as THREE.Material);
    if ((o as THREE.PointLight).isPointLight) pointLights.push(o as THREE.PointLight);
    if ((o as THREE.HemisphereLight).isHemisphereLight) hemi = o as THREE.HemisphereLight;
  });
  return { materials: [...materials], pointLights, hemi };
}

describe('graphics quality presets (fr-graphics-quality, nfr-fps-20-bots)', () => {
  it('Low renders fewer pixels than Medium and High and uses simple lighting', () => {
    const low = qualitySettings('low', 2);
    const medium = qualitySettings('medium', 2);
    const high = qualitySettings('high', 2);
    expect(low.pixelRatio).toBeLessThan(medium.pixelRatio);
    expect(medium.pixelRatio).toBeLessThanOrEqual(high.pixelRatio);
    expect(low.simpleLighting).toBe(true);
    expect(medium.simpleLighting).toBe(false);
    expect(high.simpleLighting).toBe(false);
    expect(low.shadows).toBe(false);
  });

  it('unknown presets fall back to Medium', () => {
    expect(qualitySettings('ultra' as never).preset).toBe('medium');
  });
});

describe('map scene lighting per preset', () => {
  const warehouse = getMapDefinition('warehouse');

  it('Medium warehouse uses PBR materials and the four roof fill lights', () => {
    const built = buildMapScene(warehouse, qualitySettings('medium'));
    const { materials, pointLights, hemi } = sceneParts(built.group);
    expect(materials.length).toBeGreaterThan(0);
    for (const m of materials) expect(m).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(pointLights).toHaveLength(4);
    expect(hemi?.intensity).toBe(warehouse.lighting.ambientIntensity);
    built.dispose();
  });

  it('Low warehouse uses Lambert materials, drops the fill lights and boosts ambient instead', () => {
    const built = buildMapScene(warehouse, qualitySettings('low'));
    const { materials, pointLights, hemi } = sceneParts(built.group);
    expect(materials.length).toBeGreaterThan(0);
    for (const m of materials) expect(m).toBeInstanceOf(THREE.MeshLambertMaterial);
    expect(pointLights).toHaveLength(0);
    expect(hemi?.intensity).toBeGreaterThan(warehouse.lighting.ambientIntensity);
    // Textured surfaces keep their textures on Low.
    expect(materials.some((m) => (m as THREE.MeshLambertMaterial).map)).toBe(true);
    built.dispose();
  });

  it('Low desert (outdoor) keeps its ambient level because it has no fill lights to replace', () => {
    const desert = getMapDefinition('desert');
    const built = buildMapScene(desert, qualitySettings('low'));
    const { pointLights, hemi } = sceneParts(built.group);
    expect(pointLights).toHaveLength(0);
    expect(hemi?.intensity).toBe(desert.lighting.ambientIntensity);
    built.dispose();
  });
});
