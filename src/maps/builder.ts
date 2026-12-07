import type { BoxDef, MaterialId, Rgb } from './mapTypes';

/** Fluent helper for authoring box-based maps. */
export class MapBuilder {
  readonly boxes: BoxDef[] = [];

  box(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    material: MaterialId,
    options: Omit<BoxDef, 'min' | 'max' | 'material'> = {},
  ): this {
    this.boxes.push({
      min: [Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)],
      max: [Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1)],
      material,
      ...options,
    });
    return this;
  }

  /** Axis-aligned wall from (x0,z0) to (x1,z1) — one of the axes must be constant. */
  wall(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    height: number,
    material: MaterialId,
    thickness = 0.5,
    options: Omit<BoxDef, 'min' | 'max' | 'material'> = {},
  ): this {
    const h = thickness / 2;
    if (z0 === z1) return this.box(x0, 0, z0 - h, x1, height, z0 + h, material, options);
    if (x0 === x1) return this.box(x0 - h, 0, z0, x0 + h, height, z1, material, options);
    throw new Error(`wall must be axis-aligned: (${x0},${z0}) -> (${x1},${z1})`);
  }

  /** Crate of edge `size` with its base at height `y`. */
  crate(x: number, z: number, size = 1.2, y = 0, tint?: Rgb): this {
    const h = size / 2;
    return this.box(x - h, y, z - h, x + h, y + size, z + h, 3 as MaterialId, { tint, textureScale: size });
  }

  /**
   * Solid stair block rising `totalHeight` over `steps` steps.
   * `direction` is the walking direction while ascending.
   */
  stairs(
    x: number,
    z: number,
    width: number,
    run: number,
    totalHeight: number,
    steps: number,
    direction: '+x' | '-x' | '+z' | '-z',
    material: MaterialId,
  ): this {
    const depth = run / steps;
    for (let i = 0; i < steps; i++) {
      const top = (totalHeight * (i + 1)) / steps;
      const a = i * depth;
      const b = (i + 1) * depth;
      const hw = width / 2;
      switch (direction) {
        case '+x':
          this.box(x + a, 0, z - hw, x + b, top, z + hw, material);
          break;
        case '-x':
          this.box(x - b, 0, z - hw, x - a, top, z + hw, material);
          break;
        case '+z':
          this.box(x - hw, 0, z + a, x + hw, top, z + b, material);
          break;
        case '-z':
          this.box(x - hw, 0, z - b, x + hw, top, z - a, material);
          break;
      }
    }
    return this;
  }
}
