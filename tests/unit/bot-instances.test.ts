import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BotInstances } from '../../src/render/botInstances';
import { BotModel } from '../../src/render/botModel';

function instanceMatrix(mesh: THREE.InstancedMesh, slot: number): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  mesh.getMatrixAt(slot, m);
  return m;
}

/** Instance matrices are stored as Float32, so compare element-wise within float precision. */
function expectMatrixClose(actual: THREE.Matrix4, expected: THREE.Matrix4 | undefined): void {
  expect(expected).toBeDefined();
  actual.elements.forEach((v, i) => expect(v).toBeCloseTo(expected!.elements[i] as number, 5));
}

function instancedMeshes(instances: BotInstances): THREE.InstancedMesh[] {
  return instances.group.children as THREE.InstancedMesh[];
}

describe('BotInstances (instanced bot rendering)', () => {
  it('uses one draw call per body part regardless of bot count', () => {
    const parts = new BotModel(false).parts.length;
    const instances = new BotInstances(20, false);
    for (const n of [1, 5, 20]) {
      instances.sync(Array.from({ length: n }, () => new BotModel(false)));
      const meshes = instancedMeshes(instances);
      expect(meshes).toHaveLength(parts);
      for (const mesh of meshes) expect(mesh.count).toBe(n);
    }
  });

  it("copies each posed part's world matrix into the bot's instance slot", () => {
    const instances = new BotInstances(4, false);
    const a = new BotModel(false);
    const b = new BotModel(false);
    a.update(1 / 60, { x: 3, y: 0, z: -7 }, 0.5, 0, 0);
    b.update(1 / 60, { x: -12, y: 1, z: 4 }, -1.2, 0.2, 3);
    instances.sync([a, b]);
    const meshes = instancedMeshes(instances);
    meshes.forEach((mesh, i) => {
      if (!a.parts[i]?.visible) return;
      expectMatrixClose(instanceMatrix(mesh, 0), a.parts[i]?.matrixWorld);
      expectMatrixClose(instanceMatrix(mesh, 1), b.parts[i]?.matrixWorld);
    });
    const torso = new THREE.Vector3().setFromMatrixPosition(instanceMatrix(meshes[3]!, 1));
    expect(torso.x).toBeCloseTo(-12, 0);
    expect(torso.z).toBeCloseTo(4, 0);
  });

  it('collapses hidden parts (muzzle flash) to a zero-scale instance and shows them on fire', () => {
    const instances = new BotInstances(1, false);
    const bot = new BotModel(false);
    const flashIndex = bot.parts.findIndex((p) => !p.visible);
    expect(flashIndex).toBeGreaterThanOrEqual(0);
    const flashMesh = instancedMeshes(instances)[flashIndex]!;
    const scale = () => new THREE.Vector3().setFromMatrixScale(instanceMatrix(flashMesh, 0)).x;

    bot.update(1 / 60, { x: 0, y: 0, z: 0 }, 0, 0, 0);
    instances.sync([bot]);
    expect(scale()).toBe(0);

    bot.fire();
    bot.update(1 / 60, { x: 0, y: 0, z: 0 }, 0, 0, 0);
    instances.sync([bot]);
    expect(scale()).toBeGreaterThan(0);
  });

  it('rejects more bots than its capacity instead of silently dropping them', () => {
    const instances = new BotInstances(2, false);
    const bots = [new BotModel(false), new BotModel(false), new BotModel(false)];
    expect(() => instances.sync(bots)).toThrow(/capacity 2/);
  });

  it('toggles shadow casting only on parts that cast shadows', () => {
    const instances = new BotInstances(1, true);
    const casters = () => instancedMeshes(instances).filter((m) => m.castShadow).length;
    const expected = new BotModel(true).parts.filter((p) => p.castShadow).length;
    expect(expected).toBeGreaterThan(0);
    expect(casters()).toBe(expected);
    instances.setShadows(false);
    expect(casters()).toBe(0);
    instances.setShadows(true);
    expect(casters()).toBe(expected);
  });
});
