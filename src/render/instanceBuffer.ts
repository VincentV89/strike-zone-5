import type { Mat4 } from '../core/math';

/** Per-instance layout: model matrix (16) + color rgb + emissive flag (4) + texture layer (1). */
export const INSTANCE_FLOATS = 21;

/** CPU-side growable buffer of box instances, uploaded once per frame. */
export class InstanceBuffer {
  data: Float32Array;
  count = 0;

  constructor(initialCapacity = 256) {
    this.data = new Float32Array(initialCapacity * INSTANCE_FLOATS);
  }

  get capacity(): number {
    return this.data.length / INSTANCE_FLOATS;
  }

  clear(): void {
    this.count = 0;
  }

  push(model: Mat4, r: number, g: number, b: number, emissive: boolean, layer: number): void {
    if (this.count >= this.capacity) {
      const grown = new Float32Array(this.data.length * 2);
      grown.set(this.data);
      this.data = grown;
    }
    const o = this.count * INSTANCE_FLOATS;
    this.data.set(model, o);
    this.data[o + 16] = r;
    this.data[o + 17] = g;
    this.data[o + 18] = b;
    this.data[o + 19] = emissive ? 1 : 0;
    this.data[o + 20] = layer;
    this.count++;
  }
}
