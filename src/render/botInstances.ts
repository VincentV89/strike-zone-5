import * as THREE from 'three';
import { BotModel } from './botModel';

const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

/**
 * Draws all bots with one InstancedMesh per body part, so bot draw calls stay constant
 * (one per part) no matter how many bots are in the round. Each frame, {@link sync} copies the
 * world matrix of every posed {@link BotModel} part into that bot's instance slot.
 */
export class BotInstances {
  readonly group = new THREE.Group();
  private readonly meshes: THREE.InstancedMesh[] = [];
  /** Whether each part casts a shadow when shadows are enabled. */
  private readonly partShadows: boolean[] = [];

  constructor(
    readonly capacity: number,
    shadows: boolean,
  ) {
    const template = new BotModel(true);
    for (const part of template.parts) {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, capacity);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      // Instances move every frame; a stale bounding sphere would cull visible bots.
      mesh.frustumCulled = false;
      this.partShadows.push(part.castShadow);
      this.meshes.push(mesh);
      this.group.add(mesh);
    }
    this.setShadows(shadows);
  }

  setShadows(enabled: boolean): void {
    this.meshes.forEach((m, i) => (m.castShadow = enabled && (this.partShadows[i] ?? false)));
  }

  /** Writes the current pose of each model into its instance slot. */
  sync(models: readonly BotModel[]): void {
    if (models.length > this.capacity) {
      throw new Error(`BotInstances capacity ${this.capacity} exceeded by ${models.length} bots`);
    }
    for (const model of models) model.root.updateMatrixWorld(true);
    this.meshes.forEach((mesh, partIndex) => {
      models.forEach((model, slot) => {
        const part = model.parts[partIndex];
        mesh.setMatrixAt(slot, part && part.visible ? part.matrixWorld : HIDDEN);
      });
      mesh.count = models.length;
      mesh.instanceMatrix.needsUpdate = true;
    });
  }

  dispose(): void {
    for (const m of this.meshes) m.dispose();
  }
}
