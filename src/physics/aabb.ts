import type { Vec3 } from '../core/math';

/** Axis-aligned bounding box in world metres (1 unit = 1 m). */
export interface AABB {
  min: Vec3;
  max: Vec3;
}

export function aabb(
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): AABB {
  return { min: { x: minX, y: minY, z: minZ }, max: { x: maxX, y: maxY, z: maxZ } };
}

/** Box from a footprint centre, size and base height. */
export function boxAt(
  cx: number,
  cz: number,
  sx: number,
  sz: number,
  y0: number,
  sy: number,
): AABB {
  return aabb(cx - sx / 2, y0, cz - sz / 2, cx + sx / 2, y0 + sy, cz + sz / 2);
}

export function overlaps(a: AABB, b: AABB, eps = 1e-4): boolean {
  return (
    a.min.x < b.max.x - eps &&
    a.max.x > b.min.x + eps &&
    a.min.y < b.max.y - eps &&
    a.max.y > b.min.y + eps &&
    a.min.z < b.max.z - eps &&
    a.max.z > b.min.z + eps
  );
}

export function containsPoint(b: AABB, p: Vec3, eps = 0): boolean {
  return (
    p.x >= b.min.x - eps &&
    p.x <= b.max.x + eps &&
    p.y >= b.min.y - eps &&
    p.y <= b.max.y + eps &&
    p.z >= b.min.z - eps &&
    p.z <= b.max.z + eps
  );
}

export interface RayBoxHit {
  t: number;
  normal: Vec3;
}

/**
 * Slab-method ray/AABB intersection. `dir` need not be normalised; `t` is in units of `dir`.
 * Returns the entry distance and face normal, or null when the ray misses within [0, maxT].
 * A ray starting inside the box reports t = 0 with the normal opposing the ray.
 */
export function rayAABB(origin: Vec3, dir: Vec3, box: AABB, maxT: number): RayBoxHit | null {
  let tMin = 0;
  let tMax = maxT;
  let axis = -1;
  let sign = 0;
  const o = [origin.x, origin.y, origin.z];
  const d = [dir.x, dir.y, dir.z];
  const mn = [box.min.x, box.min.y, box.min.z];
  const mx = [box.max.x, box.max.y, box.max.z];
  for (let i = 0; i < 3; i++) {
    const oi = o[i] as number;
    const di = d[i] as number;
    const lo = mn[i] as number;
    const hi = mx[i] as number;
    if (Math.abs(di) < 1e-12) {
      if (oi < lo || oi > hi) return null;
      continue;
    }
    const inv = 1 / di;
    let t1 = (lo - oi) * inv;
    let t2 = (hi - oi) * inv;
    let s = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      s = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      axis = i;
      sign = s;
    }
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }
  const normal = { x: 0, y: 0, z: 0 };
  if (axis === -1) {
    // Origin inside the box.
    const l = Math.hypot(dir.x, dir.y, dir.z) || 1;
    return { t: 0, normal: { x: -dir.x / l, y: -dir.y / l, z: -dir.z / l } };
  }
  if (axis === 0) normal.x = sign;
  else if (axis === 1) normal.y = sign;
  else normal.z = sign;
  return { t: tMin, normal };
}
