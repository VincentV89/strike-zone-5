// Ray tests against a body cylinder and a head sphere (rules BR-WC-67; decision D-WC-5).
//
// dir must have unit length and every number must be finite and inside the volume domain (the
// callers check both before they get here). Only + - * / and sqrt are used. The result is the
// entry distance, at least 0, or null. An origin inside a volume gives 0.

import type { Vec3 } from '../sim-core/index';
import { COMBAT_CONFIG } from './combat-config';
import type { BodyVolume, HeadVolume } from './damage-target';

export function rayVsCylinder(origin: Vec3, dir: Vec3, body: BodyVolume): number | null {
  const ox = origin.x - body.pos.x;
  const oz = origin.z - body.pos.z;
  const r2 = body.radius * body.radius;
  const a = dir.x * dir.x + dir.z * dir.z;
  let lo = -Infinity;
  let hi = Infinity;
  if (a < COMBAT_CONFIG.VERTICAL_RAY_EPS) {
    // A vertical ray: inside the circle for its whole length or never.
    if (ox * ox + oz * oz > r2) return null;
  } else {
    const b = 2 * (ox * dir.x + oz * dir.z);
    const c = ox * ox + oz * oz - r2;
    const disc = b * b - 4 * a * c;
    if (disc < 0) return null;
    const s = Math.sqrt(disc);
    lo = (-b - s) / (2 * a);
    hi = (-b + s) / (2 * a);
  }
  const yMin = body.pos.y;
  const yMax = body.pos.y + body.height;
  if (dir.y === 0) {
    if (origin.y < yMin || origin.y > yMax) return null;
  } else {
    const t1 = (yMin - origin.y) / dir.y;
    const t2 = (yMax - origin.y) / dir.y;
    lo = Math.max(lo, Math.min(t1, t2));
    hi = Math.min(hi, Math.max(t1, t2));
  }
  if (hi < 0 || lo > hi) return null;
  return Math.max(lo, 0);
}

export function rayVsSphere(origin: Vec3, dir: Vec3, head: HeadVolume): number | null {
  const ox = origin.x - head.center.x;
  const oy = origin.y - head.center.y;
  const oz = origin.z - head.center.z;
  const b = ox * dir.x + oy * dir.y + oz * dir.z;
  const c = ox * ox + oy * oy + oz * oz - head.radius * head.radius;
  // Inside the sphere: the entry distance is 0 (the exit distance would be wrong).
  if (c <= 0) return 0;
  const disc = b * b - c;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  return t < 0 ? null : t;
}
