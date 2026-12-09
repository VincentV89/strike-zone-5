import type { Vec3 } from '../core/math';
import type { BoxDef, MaterialId, NavLink } from './types';

/** Small DSL for authoring box-based level geometry. All units are metres. */
export class MapBuilder {
  readonly boxes: BoxDef[] = [];
  readonly navLinks: NavLink[] = [];

  box(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    material: MaterialId,
    extra: Partial<BoxDef> = {},
  ): this {
    if (maxX <= minX || maxY <= minY || maxZ <= minZ) {
      throw new Error(`Degenerate box ${minX},${minY},${minZ} → ${maxX},${maxY},${maxZ}`);
    }
    this.boxes.push({
      min: { x: minX, y: minY, z: minZ },
      max: { x: maxX, y: maxY, z: maxZ },
      material,
      castShadow: true,
      ...extra,
    });
    return this;
  }

  /** Box centred on (cx, cz) with footprint sx × sz from y0 to y0 + sy. */
  block(
    cx: number,
    cz: number,
    sx: number,
    sz: number,
    sy: number,
    material: MaterialId,
    y0 = 0,
    extra: Partial<BoxDef> = {},
  ): this {
    return this.box(
      cx - sx / 2,
      y0,
      cz - sz / 2,
      cx + sx / 2,
      y0 + sy,
      cz + sz / 2,
      material,
      extra,
    );
  }

  /**
   * Axis-aligned wall from (x1, z1) to (x2, z2) (one of the coordinates must match) with
   * optional door gaps given as [start, end] offsets along the wall. Doors get a lintel.
   */
  wall(
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    height: number,
    thickness: number,
    material: MaterialId,
    doors: [number, number][] = [],
    doorHeight = 2.4,
  ): this {
    const alongX = z1 === z2;
    if (!alongX && x1 !== x2) throw new Error('walls must be axis aligned');
    const start = alongX ? Math.min(x1, x2) : Math.min(z1, z2);
    const end = alongX ? Math.max(x1, x2) : Math.max(z1, z2);
    const fixed = alongX ? z1 : x1;
    const half = thickness / 2;
    const sorted = [...doors].sort((a, b) => a[0] - b[0]);
    let cursor = start;
    const segment = (a: number, b: number, y0: number, y1: number): void => {
      if (b - a < 1e-6 || y1 - y0 < 1e-6) return;
      if (alongX) this.box(a, y0, fixed - half, b, y1, fixed + half, material);
      else this.box(fixed - half, y0, a, fixed + half, y1, b, material);
    };
    for (const [ds, de] of sorted) {
      const a = start + ds;
      const b = start + de;
      segment(cursor, a, 0, height);
      if (height > doorHeight) segment(a, b, doorHeight, height);
      cursor = b;
    }
    segment(cursor, end, 0, height);
    return this;
  }

  /**
   * Enterable building: four walls (thickness t) around [minX,maxX]×[minZ,maxZ], doors per side
   * as [start, end] offsets, and an optional roof slab whose top sits at `height`.
   */
  building(
    minX: number,
    minZ: number,
    maxX: number,
    maxZ: number,
    height: number,
    material: MaterialId,
    doors: {
      north?: [number, number][];
      south?: [number, number][];
      east?: [number, number][];
      west?: [number, number][];
    },
    opts: {
      roof?: boolean;
      roofMaterial?: MaterialId;
      thickness?: number;
      wallHeight?: number;
    } = {},
  ): this {
    const t = opts.thickness ?? 0.4;
    const roof = opts.roof ?? true;
    const roofThickness = 0.25;
    const wallH = opts.wallHeight ?? (roof ? height - roofThickness : height);
    const h = t / 2;
    // South (min z) and north (max z) run along X; offsets measured from minX.
    this.wall(minX, minZ + h, maxX, minZ + h, wallH, t, material, doors.south ?? []);
    this.wall(minX, maxZ - h, maxX, maxZ - h, wallH, t, material, doors.north ?? []);
    // West (min x) and east (max x) run along Z between the long walls; offsets from minZ.
    const shift = (d: [number, number][] = []): [number, number][] =>
      d.map(([a, b]) => [a - t, b - t]);
    this.wall(minX + h, minZ + t, minX + h, maxZ - t, wallH, t, material, shift(doors.west));
    this.wall(maxX - h, minZ + t, maxX - h, maxZ - t, wallH, t, material, shift(doors.east));
    if (roof) this.box(minX, wallH, minZ, maxX, height, maxZ, opts.roofMaterial ?? 'concrete');
    return this;
  }

  /**
   * Solid staircase rising along `dir` from `start` (the foot of the first step, centre of its
   * width). Steps are flagged noNav and a nav link is registered from `bottom` to `top` points.
   */
  stairs(
    startX: number,
    startZ: number,
    dir: '+x' | '-x' | '+z' | '-z',
    width: number,
    rise: number,
    run: number,
    stepRise: number,
    material: MaterialId,
    link: Vec3[],
  ): this {
    const steps = Math.round(rise / stepRise);
    const stepRun = run / steps;
    for (let i = 0; i < steps; i++) {
      const a = i * stepRun;
      const b = (i + 1) * stepRun;
      const top = (i + 1) * stepRise;
      const hw = width / 2;
      switch (dir) {
        case '+x':
          this.box(startX + a, 0, startZ - hw, startX + b, top, startZ + hw, material, {
            noNav: true,
          });
          break;
        case '-x':
          this.box(startX - b, 0, startZ - hw, startX - a, top, startZ + hw, material, {
            noNav: true,
          });
          break;
        case '+z':
          this.box(startX - hw, 0, startZ + a, startX + hw, top, startZ + b, material, {
            noNav: true,
          });
          break;
        case '-z':
          this.box(startX - hw, 0, startZ - b, startX + hw, top, startZ - a, material, {
            noNav: true,
          });
          break;
      }
    }
    this.navLinks.push({ points: link });
    return this;
  }

  /** Stack of crates: `count` cubes of `size` placed on top of each other. */
  crates(cx: number, cz: number, size: number, count = 1, material: MaterialId = 'wood'): this {
    for (let i = 0; i < count; i++) this.block(cx, cz, size, size, size, material, i * size);
    return this;
  }

  /** Shipping container (2.44 m wide, 2.6 m tall) of given length along X or Z. */
  container(
    cx: number,
    cz: number,
    along: 'x' | 'z',
    length: number,
    material: MaterialId,
    y0 = 0,
  ): this {
    const w = 2.44;
    return along === 'x'
      ? this.block(cx, cz, length, w, 2.6, material, y0)
      : this.block(cx, cz, w, length, 2.6, material, y0);
  }

  /** Perimeter walls enclosing [minX,maxX]×[minZ,maxZ]. */
  perimeter(
    minX: number,
    minZ: number,
    maxX: number,
    maxZ: number,
    height: number,
    material: MaterialId,
  ): this {
    const t = 1;
    this.box(minX - t, 0, minZ - t, maxX + t, height, minZ, material);
    this.box(minX - t, 0, maxZ, maxX + t, height, maxZ + t, material);
    this.box(minX - t, 0, minZ, minX, height, maxZ, material);
    this.box(maxX, 0, minZ, maxX + t, height, maxZ, material);
    return this;
  }
}
