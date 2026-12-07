/** Axis-aligned bounding box primitives shared by collision, hitscan and navigation. */

export interface Aabb {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface RayHit {
  /** Distance along the (normalised) ray. */
  t: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  /** Index of the box that was hit (world raycasts) or -1. */
  boxIndex: number;
}

export const OVERLAP_EPSILON = 1e-4;

export function aabb(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): Aabb {
  if (minX > maxX || minY > maxY || minZ > maxZ) {
    throw new Error(`Invalid AABB: min (${minX},${minY},${minZ}) exceeds max (${maxX},${maxY},${maxZ})`);
  }
  return { minX, minY, minZ, maxX, maxY, maxZ };
}

export function createRayHit(): RayHit {
  return { t: Infinity, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, boxIndex: -1 };
}

/** Strict overlap test with a small tolerance so touching faces do not count as overlap. */
export function aabbOverlaps(a: Aabb, b: Aabb, eps = OVERLAP_EPSILON): boolean {
  return (
    a.minX < b.maxX - eps &&
    a.maxX > b.minX + eps &&
    a.minY < b.maxY - eps &&
    a.maxY > b.minY + eps &&
    a.minZ < b.maxZ - eps &&
    a.maxZ > b.minZ + eps
  );
}

export function aabbContainsPoint(a: Aabb, x: number, y: number, z: number): boolean {
  return x >= a.minX && x <= a.maxX && y >= a.minY && y <= a.maxY && z >= a.minZ && z <= a.maxZ;
}

/**
 * Slab-method ray/box intersection. Direction need not be normalised but `t` is in units of it.
 * Returns the entry distance (0 when the origin is inside) or -1 when there is no hit within maxT.
 * Writes the surface normal into `hit` when provided.
 */
export function rayAabb(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  box: Aabb,
  maxT: number,
  hit?: RayHit,
): number {
  let tMin = -Infinity;
  let tMax = Infinity;
  let axis = -1;
  let sign = 0;

  // X slab
  if (Math.abs(dx) < 1e-12) {
    if (ox < box.minX || ox > box.maxX) return -1;
  } else {
    const inv = 1 / dx;
    let t1 = (box.minX - ox) * inv;
    let t2 = (box.maxX - ox) * inv;
    let s = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      s = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      axis = 0;
      sign = s;
    }
    if (t2 < tMax) tMax = t2;
  }
  // Y slab
  if (Math.abs(dy) < 1e-12) {
    if (oy < box.minY || oy > box.maxY) return -1;
  } else {
    const inv = 1 / dy;
    let t1 = (box.minY - oy) * inv;
    let t2 = (box.maxY - oy) * inv;
    let s = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      s = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      axis = 1;
      sign = s;
    }
    if (t2 < tMax) tMax = t2;
  }
  // Z slab
  if (Math.abs(dz) < 1e-12) {
    if (oz < box.minZ || oz > box.maxZ) return -1;
  } else {
    const inv = 1 / dz;
    let t1 = (box.minZ - oz) * inv;
    let t2 = (box.maxZ - oz) * inv;
    let s = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      s = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      axis = 2;
      sign = s;
    }
    if (t2 < tMax) tMax = t2;
  }

  if (tMax < tMin || tMax < 0) return -1;
  const t = tMin < 0 ? 0 : tMin;
  if (t > maxT) return -1;
  if (hit) {
    hit.t = t;
    hit.x = ox + dx * t;
    hit.y = oy + dy * t;
    hit.z = oz + dz * t;
    hit.nx = axis === 0 ? sign : 0;
    hit.ny = axis === 1 ? sign : 0;
    hit.nz = axis === 2 ? sign : 0;
    if (tMin < 0) {
      // Origin inside the box: report a normal facing back along the ray.
      hit.nx = -Math.sign(dx);
      hit.ny = 0;
      hit.nz = -Math.sign(dz);
    }
  }
  return t;
}
